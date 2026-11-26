import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { TtsProvider, TtsRequest, TtsResult, WordBoundary } from '../../src/ports/tts.ts';

/**
 * Speaks every word in `msPerWord` at a rate of 0%, scaled by the requested rate, with the
 * requested pause between segments, so Elastic Duration Fitting behaves predictably. Writes a
 * placeholder audio file. `failNext` scripts errors one call at a time; `failAlways` fails
 * every call until it is given null.
 */
export class FakeTtsProvider implements TtsProvider {
  readonly requests: TtsRequest[] = [];
  msPerWord = 380;
  /** A shorter pause comes out this long, so a prediction from the requested pause misses. */
  minPauseMs = 0;
  readonly #errors: Error[] = [];
  #always: Error | null = null;

  failNext(...errors: Error[]): void {
    this.#errors.push(...errors);
  }

  failAlways(error: Error | null): void {
    this.#always = error;
  }

  async synthesize(request: TtsRequest): Promise<TtsResult> {
    this.requests.push(request);
    const error = this.#errors.shift() ?? this.#always;
    if (error) throw error;
    const step = this.msPerWord / (1 + request.ratePct / 100);
    const wordBoundaries: WordBoundary[] = [];
    const segmentStartsMs: number[] = [];
    let at = 0;
    request.segments.forEach((segment, index) => {
      if (index > 0) at += Math.max(request.pauseMs, this.minPauseMs);
      segmentStartsMs.push(Math.round(at));
      for (const text of segment.split(/\s+/).filter(Boolean)) {
        wordBoundaries.push({ text, offsetMs: Math.round(at), durationMs: Math.round(step * 0.8) });
        at += step;
      }
    });
    mkdirSync(dirname(request.outputPath), { recursive: true });
    writeFileSync(request.outputPath, 'fake-audio');
    return {
      outputPath: request.outputPath,
      durationMs: Math.round(at),
      wordBoundaries,
      segmentStartsMs,
      billedChars: request.segments.join(' ').length,
      provider: 'fake-tts',
    };
  }
}
