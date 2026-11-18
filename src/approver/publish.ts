import { rmSync, statSync } from 'node:fs';
import type { ApproverConfig } from '../config/config.ts';
import type { Db } from '../db/database.ts';
import { transitionVideoState } from '../db/video-state-store.ts';
import { getVideo, recordVideoError, scriptOf, setColumns } from '../db/videos.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import type { Logger } from '../logging/logger.ts';
import type { Clock } from '../ports/clock.ts';
import type { TelegramClient } from '../ports/telegram.ts';
import type { PrivacyStatus, UploadMetadata, YouTubeClient } from '../ports/youtube.ts';
import { pendingPaths } from '../storage/paths.ts';
import { escapeHtml } from '../telegram/html.ts';
import { buildDescription } from '../youtube/description.ts';

/**
 * YouTube category "Education" for every upload. Plan §10.4 lists categoryId without a
 * value; the operator chose 27 on 2026-11-18.
 */
const CATEGORY_EDUCATION = '27';

export interface PublishDeps {
  db: Db;
  config: ApproverConfig;
  clock: Clock;
  telegram: TelegramClient;
  youtube: YouTubeClient;
  log: Logger;
}

/**
 * Uploads an `APPROVED` video and ends it `PUBLISHED` (plan §10.4, thin version): CAS to
 * `UPLOADING`, explicit metadata, Upload Session URI persisted before the first byte, read
 * back, `youtube_video_id` recorded, Topic marked used, link sent.
 *
 * Walking-skeleton version: one attempt; any failure parks the video in `FAILED_UPLOAD`.
 * Resume, Channel Reconciliation, error classes and the channel guard arrive in tickets 15–16.
 */
export async function publishVideo(deps: PublishDeps, videoId: string): Promise<void> {
  const { db, clock, telegram, youtube, config, log } = deps;
  const started = writeTransaction(db, () => {
    if (!transitionVideoState(db, clock, { videoId, from: 'APPROVED', to: 'UPLOADING' })) return false;
    db.prepare(`UPDATE videos SET upload_attempts = upload_attempts + 1 WHERE id = ?`).run(videoId);
    return true;
  });
  if (!started) return;

  try {
    const video = getVideo(db, videoId);
    const script = scriptOf(video);
    const file = pendingPaths(config.dataDir, videoId).final;
    const size = statSync(file).size;
    const sourceUrls = db
      .prepare(
        `SELECT DISTINCT s.url FROM claims c JOIN source_snapshots s ON s.id = c.snapshot_id
         WHERE c.video_id = ? ORDER BY s.url`,
      )
      .pluck()
      .all(videoId) as string[];
    const metadata: UploadMetadata = {
      title: script.title,
      description: buildDescription({ body: script.description, sourceUrls, videoId }),
      tags: script.tags,
      categoryId: CATEGORY_EDUCATION,
      privacyStatus: (video.privacy_requested ?? 'private') as PrivacyStatus,
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: config.youtube.syntheticMediaFlag,
    };

    const { sessionUri } = await youtube.createUploadSession(metadata, size);
    setColumns(db, videoId, { upload_session_uri: sessionUri });
    const status = await youtube.uploadBytes(sessionUri, file, 0, size);
    if (status.kind !== 'complete') throw new Error(`upload did not complete (${status.kind})`);
    // The video exists on YouTube from here on: record it before anything else can fail,
    // so a later Retry never uploads a second copy (ADR-0005).
    setColumns(db, videoId, { youtube_video_id: status.youtubeVideoId });

    const readBack = await youtube.getVideo(status.youtubeVideoId);
    if (readBack === null) throw new Error(`uploaded video ${status.youtubeVideoId} cannot be read back`);
    if (readBack.privacyStatus !== metadata.privacyStatus) {
      throw new Error(`YouTube holds privacyStatus ${readBack.privacyStatus}, not ${metadata.privacyStatus}`);
    }

    const now = clock.now().toISOString();
    writeTransaction(db, () => {
      setColumns(db, videoId, { published_at: now });
      if (!transitionVideoState(db, clock, { videoId, from: 'UPLOADING', to: 'PUBLISHED' })) {
        throw new Error(`Video ${videoId} left UPLOADING during the upload`);
      }
      db.prepare(`UPDATE topics SET status = 'used', used_at = ? WHERE id = ?`).run(now, video.topic_id);
    });
    // Work files go once the video reaches a Terminal State, after the CAS (ADR-0002).
    rmSync(pendingPaths(config.dataDir, videoId).dir, { recursive: true, force: true });
    const link = `https://youtu.be/${status.youtubeVideoId}`;
    await telegram.sendMessage({
      chatId: config.telegram.chatId,
      text: `Đã đăng <code>${escapeHtml(videoId)}</code>: ${escapeHtml(link)}`,
    });
  } catch (error) {
    log.error(`upload of ${videoId} failed`, error);
    const parked = writeTransaction(db, () => {
      if (!transitionVideoState(db, clock, { videoId, from: 'UPLOADING', to: 'FAILED_UPLOAD' })) return false;
      recordVideoError(db, log, videoId, error);
      return true;
    });
    if (parked) {
      await telegram.sendMessage({
        chatId: config.telegram.chatId,
        text: `Upload <code>${escapeHtml(videoId)}</code> lỗi, video ở FAILED_UPLOAD:\n<pre>${escapeHtml(
          log.redact(error instanceof Error ? error.message : String(error)).slice(0, 500),
        )}</pre>`,
      });
    }
  }
}
