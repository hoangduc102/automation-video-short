import { rotateNonce } from '../db/videos.ts';
import type { PipelineContext } from './context.ts';

/**
 * Resends every Gate message of `state` whose message ID was never stored (the send failed or
 * the process died first; ADR-0001), each with a fresh nonce (ADR-0004). `blocker` may veto a
 * resend that cannot succeed (it returns the reason), so a hopeless resend does not loop.
 */
export async function resendUnsentReviews(
  ctx: PipelineContext,
  options: {
    state: 'SCRIPT_REVIEW' | 'VIDEO_REVIEW';
    step: string;
    send: (videoId: string, nonce: string) => Promise<void>;
    blocker?: (videoId: string) => string | null;
  },
): Promise<void> {
  const unsent = ctx.db
    .prepare(`SELECT id FROM videos WHERE state = ? AND tg_message_id IS NULL ORDER BY created_at`)
    .pluck()
    .all(options.state) as string[];
  for (const videoId of unsent) {
    const blocked = options.blocker?.(videoId) ?? null;
    if (blocked !== null) {
      ctx.log.warn(`${options.step} skipped for ${videoId}: ${blocked}`);
      ctx.report.note(`Không gửi lại được tin của ${videoId}: ${blocked}`);
      continue;
    }
    const nonce = rotateNonce(ctx.db, ctx.ports.random, videoId);
    ctx.report.video(videoId, options.state);
    await ctx.report.step(options.step, () => options.send(videoId, nonce));
  }
}
