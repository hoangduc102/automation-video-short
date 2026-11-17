/** A spoken word with its timing in milliseconds (adapters convert from 100 ns ticks). */
export interface WordBoundary {
  text: string;
  offsetMs: number;
  durationMs: number;
}

export interface TtsRequest {
  /** SSML body of one scene or of the whole narration, without the prosody wrapper. */
  ssml: string;
  /** Speech rate relative to normal, e.g. 8 for `+8%` (ADR-0011 fitting adjusts it). */
  ratePct: number;
  /** Where the adapter writes the audio file. */
  outputPath: string;
}

export interface TtsResult {
  outputPath: string;
  durationMs: number;
  wordBoundaries: WordBoundary[];
  /** Billable characters, counted into `usage_counters` (plan §8). */
  billedChars: number;
  /** Recorded as `videos.tts_provider`. */
  provider: string;
}

/** The single locked Channel Voice; no fallback provider (ADR-0017). */
export interface TtsProvider {
  synthesize(request: TtsRequest): Promise<TtsResult>;
}
