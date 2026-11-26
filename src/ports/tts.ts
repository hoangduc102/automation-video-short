/** A spoken word with its timing in milliseconds (adapters convert from 100 ns ticks). */
export interface WordBoundary {
  text: string;
  offsetMs: number;
  durationMs: number;
}

export interface TtsRequest {
  /**
   * The narration as plain text, one segment per scene of speech: the hook, then each scene's
   * narration. The adapter builds the SSML (voice, prosody, pauses, segment marks).
   */
  segments: readonly string[];
  /** Silence between two consecutive segments (Elastic Duration Fitting adjusts it). */
  pauseMs: number;
  /** Speech rate relative to normal, e.g. 8 for `+8%` (Elastic Duration Fitting adjusts it). */
  ratePct: number;
  /** Where the adapter writes the audio file. */
  outputPath: string;
}

export interface TtsResult {
  outputPath: string;
  durationMs: number;
  /** Spoken words only, in order (no punctuation or sentence boundaries). */
  wordBoundaries: WordBoundary[];
  /** Where each request segment starts in the audio, in milliseconds, one per segment. */
  segmentStartsMs: number[];
  /** Billable characters, counted into `usage_counters` (plan §8). */
  billedChars: number;
  /** Recorded as `videos.tts_provider`. */
  provider: string;
}

/**
 * - `transient`: throttling (429), 5xx, timeout or network; the core backs off and retries
 *   for up to 6 hours across runs (plan §8).
 * - `auth`: the key or region is wrong; retrying cannot help.
 * - `other`: the request itself is bad (for example invalid SSML); retrying cannot help.
 */
export type TtsErrorKind = 'transient' | 'auth' | 'other';

export class TtsError extends Error {
  readonly kind: TtsErrorKind;

  constructor(kind: TtsErrorKind, message: string) {
    super(message);
    this.name = 'TtsError';
    this.kind = kind;
  }
}

/**
 * The single locked Channel Voice; no fallback provider (ADR-0017). One call synthesizes the
 * whole narration. Rejects with TtsError so the core can tell transient from fatal.
 */
export interface TtsProvider {
  synthesize(request: TtsRequest): Promise<TtsResult>;
}
