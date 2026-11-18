import type { Clock } from '../ports/clock.ts';
import { canTransition, type VideoState } from '../domain/video-states.ts';
import type { Db } from './database.ts';
import { writeTransaction } from './write-transaction.ts';

export class IllegalTransitionError extends Error {
  constructor(from: VideoState, to: VideoState) {
    super(`Illegal video state transition ${from} → ${to}`);
    this.name = 'IllegalTransitionError';
  }
}

export interface TransitionRequest {
  videoId: string;
  from: VideoState;
  to: VideoState;
  note?: string;
}

/**
 * The only way to change `videos.state`. Checks the edge against the transition table, then
 * compare-and-swaps (`UPDATE … WHERE id = ? AND state = ?`) and appends to `state_log` in one
 * write transaction (a savepoint when the caller already holds one, so it rolls back with it).
 * A competing writer is waited out with bounded SQLITE_BUSY retries (`writeTransaction`).
 *
 * Returns false when the video was not in `from` any more: someone else won, and nothing
 * changed. Throws IllegalTransitionError for an edge the table does not allow (a bug).
 */
export function transitionVideoState(db: Db, clock: Clock, request: TransitionRequest): boolean {
  const { videoId, from, to, note } = request;
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
  const at = clock.now().toISOString();
  return writeTransaction(db, () => {
    const swapped = db
      .prepare(`UPDATE videos SET state = ?, state_updated_at = ? WHERE id = ? AND state = ?`)
      .run(to, at, videoId, from);
    if (swapped.changes === 0) return false;
    db.prepare(`INSERT INTO state_log (video_id, from_state, to_state, at, note) VALUES (?, ?, ?, ?, ?)`).run(
      videoId,
      from,
      to,
      at,
      note ?? null,
    );
    return true;
  });
}
