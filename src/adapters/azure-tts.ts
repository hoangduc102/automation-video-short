import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import * as sdk from 'microsoft-cognitiveservices-speech-sdk';
import { formatRatePct } from '../domain/duration-fitting.ts';
import { TtsError, type TtsProvider, type TtsRequest, type TtsResult, type WordBoundary } from '../ports/tts.ts';

/** Azure reports audio offsets and durations in ticks of 100 ns (docs/research/azure-speech-f0.md §4). */
const TICKS_PER_MS = 10_000;
/** A synthesis that has not finished by then is abandoned, so a hung socket cannot hold the Run Lock. */
const SYNTHESIS_TIMEOUT_MS = 120_000;
const TOKEN_TIMEOUT_MS = 15_000;
const MARK_PREFIX = 'segment-';

export interface AzureTtsOptions {
  key: string;
  region: string;
  /** AZURE_VOICE: the locked Channel Voice (ADR-0017). */
  voice: string;
}

/**
 * The Channel Voice through the Azure Speech SDK (plan §8, ADR-0017). One SSML request per
 * narration: the voice, `<prosody rate>`, a `<bookmark>` at the start of each segment and a
 * `<break>` between segments. Returns 24 kHz 16-bit mono WAV, the spoken words' Word
 * Boundaries and each segment's start, all converted from ticks to milliseconds.
 *
 * The key is first exchanged for a token over REST: over the synthesis websocket a refused
 * key looks exactly like a network failure (`ConnectionFailure`, close code 1006), while the
 * token endpoint answers 401, so a wrong key is never retried for hours as an outage.
 */
export class AzureTtsProvider implements TtsProvider {
  readonly #options: AzureTtsOptions;

  constructor(options: AzureTtsOptions) {
    this.#options = options;
  }

  async synthesize(request: TtsRequest): Promise<TtsResult> {
    const token = await this.#issueToken();
    const config = sdk.SpeechConfig.fromAuthorizationToken(token, this.#options.region);
    config.speechSynthesisOutputFormat = sdk.SpeechSynthesisOutputFormat.Riff24Khz16BitMonoPcm;
    // No audio config: the audio stays in memory instead of going to a speaker.
    const synthesizer = new sdk.SpeechSynthesizer(config, null);
    const wordBoundaries: WordBoundary[] = [];
    const marks = new Map<number, number>();
    synthesizer.wordBoundary = (_sender, event) => {
      if (event.boundaryType !== sdk.SpeechSynthesisBoundaryType.Word) return;
      wordBoundaries.push({ text: event.text, offsetMs: ticksToMs(event.audioOffset), durationMs: ticksToMs(event.duration) });
    };
    synthesizer.bookmarkReached = (_sender, event) => {
      if (event.text.startsWith(MARK_PREFIX)) marks.set(Number(event.text.slice(MARK_PREFIX.length)), ticksToMs(event.audioOffset));
    };
    try {
      const result = await speak(synthesizer, buildSsml(this.#options.voice, request));
      if (result.reason !== sdk.ResultReason.SynthesizingAudioCompleted) throw cancellationError(result);
      const segmentStartsMs = request.segments.map((_, index) => marks.get(index));
      if (segmentStartsMs.some((start) => start === undefined)) {
        throw new TtsError('other', `Azure returned ${marks.size} of ${request.segments.length} segment bookmarks`);
      }
      mkdirSync(dirname(request.outputPath), { recursive: true });
      writeFileSync(request.outputPath, Buffer.from(result.audioData));
      return {
        outputPath: request.outputPath,
        durationMs: ticksToMs(result.audioDuration),
        wordBoundaries,
        segmentStartsMs: segmentStartsMs as number[],
        // Azure bills the spoken text, not the SSML markup; its own meter is authoritative.
        billedChars: request.segments.join(' ').length,
        provider: `azure:${this.#options.voice}`,
      };
    } finally {
      synthesizer.close();
    }
  }

  /** A 10-minute authorization token for the key; classifies a refused key as `auth`. */
  async #issueToken(): Promise<string> {
    const url = `https://${encodeURIComponent(this.#options.region)}.api.cognitive.microsoft.com/sts/v1.0/issueToken`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Ocp-Apim-Subscription-Key': this.#options.key },
        signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
      });
    } catch (error) {
      // DNS, connection or timeout; a misspelt region also lands here (unknown host).
      throw new TtsError('transient', `Azure token request failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (response.ok) return response.text();
    const message = `Azure token request returned HTTP ${response.status}`;
    if (response.status === 401 || response.status === 403) throw new TtsError('auth', `${message}; check AZURE_SPEECH_KEY and AZURE_SPEECH_REGION`);
    if (response.status === 429 || response.status >= 500) throw new TtsError('transient', message);
    throw new TtsError('other', message);
  }
}

/** The SSML of one narration; the text is XML-escaped, never interpreted as markup. */
export function buildSsml(voice: string, request: Pick<TtsRequest, 'segments' | 'pauseMs' | 'ratePct'>): string {
  const lang = voice.split('-').slice(0, 2).join('-');
  const rate = formatRatePct(request.ratePct);
  const body = request.segments
    .map((text, index) => `${index > 0 ? `<break time="${Math.round(request.pauseMs)}ms"/>` : ''}<bookmark mark="${MARK_PREFIX}${index}"/>${escapeXml(text)}`)
    .join('');
  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${escapeXml(lang)}">` +
    `<voice name="${escapeXml(voice)}"><prosody rate="${rate}">${body}</prosody></voice></speak>`
  );
}

function speak(synthesizer: sdk.SpeechSynthesizer, ssml: string): Promise<sdk.SpeechSynthesisResult> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new TtsError('transient', `Azure synthesis did not finish within ${SYNTHESIS_TIMEOUT_MS / 1000}s`)),
      SYNTHESIS_TIMEOUT_MS,
    );
    synthesizer.speakSsmlAsync(
      ssml,
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      (error) => {
        clearTimeout(timer);
        // The SDK reports socket and protocol failures here, as text.
        reject(new TtsError('transient', `Azure synthesis failed: ${error}`));
      },
    );
  });
}

/** Maps a cancelled synthesis to transient (retry) or fatal by Azure's error code. */
function cancellationError(result: sdk.SpeechSynthesisResult): TtsError {
  const details = sdk.CancellationDetails.fromResult(result);
  const code = details.ErrorCode;
  const message = `Azure synthesis cancelled (${sdk.CancellationErrorCode[code] ?? code}): ${details.errorDetails}`;
  switch (code) {
    case sdk.CancellationErrorCode.AuthenticationFailure:
    case sdk.CancellationErrorCode.Forbidden:
      return new TtsError('auth', message);
    case sdk.CancellationErrorCode.TooManyRequests:
    case sdk.CancellationErrorCode.ConnectionFailure:
    case sdk.CancellationErrorCode.ServiceTimeout:
    case sdk.CancellationErrorCode.ServiceError:
      return new TtsError('transient', message);
    default:
      return new TtsError('other', message);
  }
}

function ticksToMs(ticks: number): number {
  return Math.round(ticks / TICKS_PER_MS);
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
