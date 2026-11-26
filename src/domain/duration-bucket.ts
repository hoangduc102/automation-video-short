import type { Script } from './script.ts';
import { narrationOf } from './script.ts';

/** A video's slot in a Permuted Block: its block and its Duration Bucket (ADR-0011 §2). */
export interface BucketSlot {
  blockNo: number;
  targetSeconds: number;
}

/** What a script for one Duration Bucket must fit before TTS (ADR-0011). */
export interface ScriptBounds {
  targetSeconds: number;
  minScenes: number;
  maxScenes: number;
  /** Spoken words: the hook plus every scene's narration (ADR-0010). */
  minWords: number;
  maxWords: number;
}

export interface SpeechRate {
  /** WPM_BASE: spoken words per second at the Channel Voice's rate. */
  wpmBase: number;
  /** PAUSE_MS: pause at the end of each scene. */
  pauseMs: number;
}

/**
 * ADR-0011 baseline per bucket, valid at the reference WPM_BASE and PAUSE_MS below. Scene
 * counts are an editorial choice and stay fixed; word bounds scale with the measured rate
 * (operator decision 2026-11-19: calibrate on the ADR table, buckets 25/35/50 only).
 */
const BASELINE: Readonly<
  Record<number, { scenes: readonly [number, number]; words: readonly [number, number]; windowSeconds: readonly [number, number] }>
> = {
  25: { scenes: [4, 4], words: [55, 68], windowSeconds: [22, 28] },
  35: { scenes: [4, 5], words: [80, 96], windowSeconds: [31, 39] },
  50: { scenes: [5, 6], words: [115, 135], windowSeconds: [45, 55] },
};
const REFERENCE: SpeechRate = { wpmBase: 2.6, pauseMs: 250 };

export const SUPPORTED_BUCKETS: readonly number[] = Object.keys(BASELINE).map(Number);

/**
 * Scene and word bounds for a bucket. Word bounds are the ADR-0011 baseline scaled by the
 * ratio of speakable words, `(T − scenes · PAUSE_MS) · WPM_BASE`, at the configured rate over
 * the reference rate (scenes = the midpoint of the bucket's scene range), so the baseline
 * holds exactly at WPM_BASE=2.6 and PAUSE_MS=250.
 */
export function scriptBounds(targetSeconds: number, rate: SpeechRate): ScriptBounds {
  const baseline = BASELINE[targetSeconds];
  if (baseline === undefined) {
    throw new Error(`Duration Bucket ${targetSeconds}s is not supported; use ${SUPPORTED_BUCKETS.join(', ')}`);
  }
  const [minScenes, maxScenes] = baseline.scenes;
  const scenes = (minScenes + maxScenes) / 2;
  const speakable = ({ wpmBase, pauseMs }: SpeechRate) => (targetSeconds - (scenes * pauseMs) / 1000) * wpmBase;
  const factor = speakable(rate) / speakable(REFERENCE);
  return {
    targetSeconds,
    minScenes,
    maxScenes,
    minWords: Math.round(baseline.words[0] * factor),
    maxWords: Math.round(baseline.words[1] * factor),
  };
}

/** Accepted narration length after Elastic Duration Fitting, in ms (ADR-0011 §1). */
export interface DurationWindow {
  minMs: number;
  maxMs: number;
}

/**
 * The bucket's accepted duration window of ADR-0011. It is fixed per bucket: it bounds the
 * real spoken length, which the measured WPM_BASE and PAUSE_MS only predict.
 */
export function durationWindow(targetSeconds: number): DurationWindow {
  const baseline = BASELINE[targetSeconds];
  if (baseline === undefined) {
    throw new Error(`Duration Bucket ${targetSeconds}s is not supported; use ${SUPPORTED_BUCKETS.join(', ')}`);
  }
  return { minMs: baseline.windowSeconds[0] * 1000, maxMs: baseline.windowSeconds[1] * 1000 };
}

/**
 * Words as TTS speaks them: tokens separated by whitespace or a dash and holding a letter or
 * a digit. A figure such as "$1,299" counts as one word although it is spoken as several;
 * Elastic Duration Fitting (ticket 10) absorbs that drift.
 */
export function countWords(text: string): number {
  return text.split(/[\s–—]+/).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

/** The allowed scene count in words: "exactly 4" or "4 to 5". */
export function sceneRange(bounds: ScriptBounds): string {
  return bounds.minScenes === bounds.maxScenes ? `exactly ${bounds.minScenes}` : `${bounds.minScenes} to ${bounds.maxScenes}`;
}

/** Why a script does not fit its bucket; empty when it fits. */
export function boundsProblems(script: Script, bounds: ScriptBounds): string[] {
  const problems: string[] = [];
  const scenes = script.scenes.length;
  if (scenes < bounds.minScenes || scenes > bounds.maxScenes) {
    problems.push(`the script has ${scenes} scenes; a ${bounds.targetSeconds}s video needs ${sceneRange(bounds)}`);
  }
  const words = narrationOf(script).reduce((sum, text) => sum + countWords(text), 0);
  if (words < bounds.minWords || words > bounds.maxWords) {
    problems.push(
      `the hook and narrations have ${words} spoken words; a ${bounds.targetSeconds}s video needs ${bounds.minWords}–${bounds.maxWords}`,
    );
  }
  return problems;
}
