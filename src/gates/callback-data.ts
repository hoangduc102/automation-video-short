import type { InlineButton } from '../ports/telegram.ts';

/** Button actions, as `<action>` in `<action>:<nonce>` callback data (ADR-0004). */
export const GateAction = {
  /** Gate 1: approve the script. */
  APPROVE_SCRIPT: 's1a',
  /** Gate 1: send the Edit Sheet; changes no state (ADR-0010 §3). */
  EDIT_SCRIPT: 's1e',
  /** Gate 1: reject the script. */
  REJECT_SCRIPT: 's1r',
  /** Gate 2: approve and publish publicly. */
  PUBLISH_NOW: 'v2p',
  /** Duration alert: return a narration outside its bucket's window to Gate 1 (ADR-0001 §1). */
  RETURN_TO_SCRIPT_REVIEW: 'd1r',
} as const;

export type GateAction = (typeof GateAction)[keyof typeof GateAction];

const CALLBACK_DATA = /^([a-z0-9]{2,4}):([0-9a-hjkmnp-tv-z]{12})$/;

export function button(text: string, action: GateAction, nonce: string): InlineButton {
  return { text, callbackData: `${action}:${nonce}` };
}

/** Parses `<action>:<nonce>`; null for anything else, which is answered as an expired button. */
export function parseCallbackData(data: string): { action: string; nonce: string } | null {
  const match = CALLBACK_DATA.exec(data);
  return match ? { action: match[1]!, nonce: match[2]! } : null;
}
