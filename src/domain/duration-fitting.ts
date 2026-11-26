import type { DurationWindow } from './duration-bucket.ts';

/** Elastic Duration Fitting moves the pause between segments only within this range (ADR-0001 §1). */
export const PAUSE_RANGE_MS = { min: 150, max: 400 } as const;

/**
 * The rate moves at most this many points either side of TTS_RATE: +4%…+12% around the
 * default +8% (operator decision 2026-11-26; ADR-0001 says only "a narrow band").
 */
export const RATE_BAND_PCT = 4;

/**
 * Fitting aims this far inside the window, so the measured re-synthesis has room to differ
 * a little from the prediction.
 */
const AIM_MARGIN_MS = 500;

/** One synthesis of the narration: its measured length and the settings it was spoken with. */
export interface Synthesis {
  durationMs: number;
  pauseMs: number;
  ratePct: number;
}

export interface FitSettings {
  pauseMs: number;
  ratePct: number;
}

export function isInsideWindow(durationMs: number, window: DurationWindow): boolean {
  return durationMs >= window.minMs && durationMs <= window.maxMs;
}

/**
 * Elastic Duration Fitting (ADR-0001 §1, plan §8): the settings for the one re-synthesis that
 * should bring a measured narration into its bucket's window, or null when it is already
 * inside. The pauses between segments move first, within 150–400 ms; only when that alone
 * cannot reach the window does the rate move as well. The target is the nearest point a
 * margin inside the window, so a small drift costs a small change.
 *
 * `gaps` is the number of pauses: one between each pair of consecutive segments; `baseRatePct`
 * is TTS_RATE, the centre of the rate band. Speech length is taken as inversely proportional
 * to `1 + rate/100`.
 */
export function fitNarration(
  measured: Synthesis,
  gaps: number,
  window: DurationWindow,
  baseRatePct: number,
): FitSettings | null {
  if (isInsideWindow(measured.durationMs, window)) return null;
  const aimMs = measured.durationMs > window.maxMs ? window.maxMs - AIM_MARGIN_MS : window.minMs + AIM_MARGIN_MS;
  const speechMs = measured.durationMs - gaps * measured.pauseMs;
  const pauseMs = clamp(Math.round((aimMs - speechMs) / gaps), PAUSE_RANGE_MS.min, PAUSE_RANGE_MS.max);
  if (isInsideWindow(speechMs + gaps * pauseMs, window)) return { pauseMs, ratePct: measured.ratePct };
  const speed = ((1 + measured.ratePct / 100) * speechMs) / (aimMs - gaps * pauseMs);
  const ratePct = clamp(Math.round((speed - 1) * 1000) / 10, baseRatePct - RATE_BAND_PCT, baseRatePct + RATE_BAND_PCT);
  return { pauseMs, ratePct };
}

/** A rate as SSML and the operator read it: `+8%`, `+10.6%`, `-2%`. */
export function formatRatePct(ratePct: number): string {
  const rounded = Math.round(ratePct * 10) / 10;
  return `${rounded >= 0 ? '+' : ''}${rounded}%`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
