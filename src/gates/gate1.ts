import type { Db } from '../db/database.ts';
import { recentVideos } from '../db/recent-videos.ts';
import { getVideo, scriptOf } from '../db/videos.ts';
import { componentHash, SIMILARITY_WINDOW, WORD_OVERLAP_WARNING, wordOverlap } from '../domain/anti-repetition.ts';
import type { Brief, Script } from '../domain/script.ts';
import { layer2ModelsOf } from '../llm/layer2.ts';
import type { TelegramClient } from '../ports/telegram.ts';
import { gate1Message, type ClaimSource, type SimilarityWarning } from './messages.ts';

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
  const topic = db.prepare(`SELECT title, category FROM topics WHERE id = ?`).get(video.topic_id) as {
    title: string;
    category: string | null;
  };
  const script = scriptOf(video);
  const message = gate1Message({
    videoId,
    topicTitle: topic.title,
    brief: JSON.parse(video.brief_json!) as Brief,
    script,
    similarity: similarityWarnings(db, videoId, topic.category, script),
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

/**
 * How the script resembles each of the 2 previous videos (plan §7.6; operator decision,
 * 2026-11-20): a shared category, Angle Type, Structure Template or component order, or a
 * content-word overlap of at least 35%. Only videos with something in common are listed.
 */
function similarityWarnings(db: Db, videoId: string, category: string | null, script: Script): SimilarityWarning[] {
  const hash = componentHash(script);
  const warnings: SimilarityWarning[] = [];
  for (const other of recentVideos(db, { limit: SIMILARITY_WINDOW, excludeVideoId: videoId }).slice(0, SIMILARITY_WINDOW)) {
    const overlap = other.script === null ? 0 : wordOverlap(script, other.script);
    const warning: SimilarityWarning = {
      videoId: other.id,
      ...(category !== null && other.category === category ? { category } : {}),
      ...(other.angleType === script.angle_type ? { angleType: script.angle_type } : {}),
      ...(other.structureId === script.structure_id ? { structureId: script.structure_id } : {}),
      ...(other.componentHash === hash ? { sameComponents: true } : {}),
      ...(overlap >= WORD_OVERLAP_WARNING ? { wordOverlap: overlap } : {}),
    };
    if (Object.keys(warning).length > 1) warnings.push(warning);
  }
  return warnings;
}
