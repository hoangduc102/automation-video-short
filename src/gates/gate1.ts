import type { Db } from '../db/database.ts';
import { getVideo, scriptOf } from '../db/videos.ts';
import type { Brief } from '../domain/script.ts';
import { layer2ModelsOf } from '../llm/layer2.ts';
import type { TelegramClient } from '../ports/telegram.ts';
import { gate1Message, type ClaimSource } from './messages.ts';

/**
 * Sends the Gate 1 message of a video in `SCRIPT_REVIEW` with the buttons of `nonce` and stores
 * its message ID while the nonce is still current. Shared by `pipeline` (first send and resend)
 * and `approver` (after an accepted edit). Throws when Telegram refuses the message; the video
 * then keeps `tg_message_id IS NULL` and the next run resends it (ADR-0001 §2).
 */
export async function sendGate1Message(
  deps: { db: Db; telegram: TelegramClient; chatId: string },
  videoId: string,
  nonce: string,
): Promise<void> {
  const { db } = deps;
  const video = getVideo(db, videoId);
  const topicTitle = db.prepare(`SELECT title FROM topics WHERE id = ?`).pluck().get(video.topic_id) as string;
  const message = gate1Message({
    videoId,
    topicTitle,
    brief: JSON.parse(video.brief_json!) as Brief,
    script: scriptOf(video),
    scriptVersion: video.script_version,
    sources: claimSources(db, videoId),
    generatorModel: video.llm_model,
    verifierModel: video.verifier_llm_model,
    // Independence comes from `llm_calls`, not from a column (ADR-0003 §2).
    verifierIndependent: layer2ModelsOf(db, videoId).independent,
    nonce,
  });
  const sent = await deps.telegram.sendMessage({ chatId: deps.chatId, text: message.text, replyMarkup: message.replyMarkup });
  db.prepare(`UPDATE videos SET tg_message_id = ? WHERE id = ? AND callback_nonce = ?`).run(sent.messageId, videoId, nonce);
}

function claimSources(db: Db, videoId: string): ClaimSource[] {
  return db
    .prepare(
      `SELECT c.id AS claimId, c.source_quote AS quote, s.url FROM claims c
       JOIN source_snapshots s ON s.id = c.snapshot_id WHERE c.video_id = ? ORDER BY c.id`,
    )
    .all(videoId) as ClaimSource[];
}
