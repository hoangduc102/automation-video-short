/**
 * The 3-zone grid of the 1080x1920 frame (plan §9): header 18%, Dynamic Stage 47%, caption
 * and safe zone 35%. The bottom 20% and the right 12% are dead zones the Shorts UI covers:
 * nothing but the background is ever drawn there, so every box below stays inside SAFE.
 */
export const FRAME = { width: 1080, height: 1920 } as const;

const pct = (share: number, of: number) => Math.round((share / 100) * of);

/** Where text and graphics may go: left margin 6%, right edge at 88%, bottom edge at 80%. */
export const SAFE = {
  left: pct(6, FRAME.width),
  right: pct(88, FRAME.width),
  top: pct(3, FRAME.height),
  bottom: pct(80, FRAME.height),
} as const;

export const SAFE_WIDTH = SAFE.right - SAFE.left;

/** A box in frame pixels. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const HEADER_END = pct(18, FRAME.height);
const STAGE_END = pct(65, FRAME.height);

export const ZONES = {
  header: { left: SAFE.left, top: SAFE.top, width: SAFE_WIDTH, height: HEADER_END - SAFE.top },
  stage: { left: SAFE.left, top: HEADER_END, width: SAFE_WIDTH, height: STAGE_END - HEADER_END },
  /** The caption and safe zone above the bottom dead zone. */
  caption: { left: SAFE.left, top: STAGE_END, width: SAFE_WIDTH, height: SAFE.bottom - STAGE_END },
} as const satisfies Record<string, Box>;
