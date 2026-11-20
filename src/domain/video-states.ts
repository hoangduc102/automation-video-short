/**
 * The video state machine of docs/plan-v3.md §10.1, with ADR-0001 (recovery, duration
 * overshoot), ADR-0014 (Parked Failures) and ADR-0015 (Gate 2 "Edit script"). This table is
 * the only definition of which `videos.state` changes are legal; the column has no CHECK.
 * States with no exits are the Terminal States; FAILED_TTS, FAILED_RENDER, FAILED_AUTH and
 * FAILED_UPLOAD are Parked Failures (ADR-0014).
 */
const TRANSITIONS = {
  CREATED: ['BRIEF_READY', 'FAILED_LLM'],
  BRIEF_READY: ['SCRIPT_DRAFTED', 'FAILED_LLM'],
  SCRIPT_DRAFTED: ['SCRIPT_VERIFIED', 'FAILED_LLM'],
  SCRIPT_VERIFIED: ['SCRIPT_REVIEW', 'FAILED_LLM'],
  SCRIPT_REVIEW: ['SCRIPT_APPROVED', 'SCRIPT_REJECTED', 'EXPIRED'],
  SCRIPT_APPROVED: ['TTS_RUNNING'],
  // Back to SCRIPT_APPROVED: startup recovery of an interrupted synthesis.
  TTS_RUNNING: ['TTS_DONE', 'SCRIPT_APPROVED', 'FAILED_TTS'],
  // To SCRIPT_REVIEW: duration still outside the bucket window after fitting.
  TTS_DONE: ['RENDERING', 'SCRIPT_REVIEW'],
  // Back to TTS_DONE: startup recovery of an interrupted render.
  RENDERING: ['RENDERED', 'TTS_DONE', 'FAILED_RENDER'],
  RENDERED: ['VIDEO_REVIEW'],
  // To SCRIPT_REVIEW: Gate 2 "Edit script".
  VIDEO_REVIEW: ['APPROVED', 'VIDEO_REJECTED', 'SCRIPT_REVIEW', 'EXPIRED'],
  APPROVED: ['UPLOADING'],
  UPLOADING: ['PUBLISHED', 'FAILED_AUTH', 'FAILED_UPLOAD'],
  // Parked Failures: Retry to the start of the failed stage, Discard, or TTL expiry.
  FAILED_TTS: ['SCRIPT_APPROVED', 'ABANDONED', 'EXPIRED'],
  FAILED_RENDER: ['TTS_DONE', 'ABANDONED', 'EXPIRED'],
  FAILED_AUTH: ['APPROVED', 'ABANDONED', 'EXPIRED'],
  FAILED_UPLOAD: ['APPROVED', 'ABANDONED', 'EXPIRED'],
  // Terminal States
  PUBLISHED: [],
  SCRIPT_REJECTED: [],
  VIDEO_REJECTED: [],
  EXPIRED: [],
  ABANDONED: [],
  FAILED_LLM: [],
} as const satisfies Record<string, readonly string[]>;

export type VideoState = keyof typeof TRANSITIONS;

export function canTransition(from: VideoState, to: VideoState): boolean {
  return (TRANSITIONS[from] as readonly VideoState[]).includes(to);
}

const ALL_STATES = Object.keys(TRANSITIONS) as VideoState[];

/** States with no exits (GLOSSARY: Terminal State); only these release the In-Flight slot. */
export const TERMINAL_STATES: readonly VideoState[] = ALL_STATES.filter((state) => TRANSITIONS[state].length === 0);

/**
 * Terminal States reached without publication: they return the Duration Bucket slot to its
 * Permuted Block (ADR-0011 §2) and do not count toward the Weekly Commitment (ADR-0009 §2).
 */
export const UNPUBLISHED_TERMINAL_STATES: readonly VideoState[] = TERMINAL_STATES.filter((state) => state !== 'PUBLISHED');

/** The scripting phase: at most one video may be in it (ADR-0009 §1). */
export const SCRIPTING_STATES: readonly VideoState[] = ['CREATED', 'BRIEF_READY', 'SCRIPT_DRAFTED', 'SCRIPT_VERIFIED', 'SCRIPT_REVIEW'];

/**
 * Past Gate 1 and not ended unpublished: `SCRIPT_APPROVED` onward on the forward path, the
 * Parked Failures, and `PUBLISHED`. With the video in `SCRIPT_REVIEW` these form the
 * anti-repetition context (ADR-0009 §1).
 */
export const AFTER_GATE1_STATES: readonly VideoState[] = [
  'SCRIPT_APPROVED',
  'TTS_RUNNING',
  'TTS_DONE',
  'RENDERING',
  'RENDERED',
  'VIDEO_REVIEW',
  'APPROVED',
  'UPLOADING',
  'PUBLISHED',
  'FAILED_TTS',
  'FAILED_RENDER',
  'FAILED_AUTH',
  'FAILED_UPLOAD',
];

/** A state list as an SQL `IN (...)` body; states are constants, never input. */
export function sqlStates(states: readonly VideoState[]): string {
  return states.map((state) => `'${state}'`).join(', ');
}
