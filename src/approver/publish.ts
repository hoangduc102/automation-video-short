import { rmSync, statSync } from 'node:fs';
import type { ApproverConfig, UploadTarget } from '../config/config.ts';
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

/**
 * Channel guard (ADR-0013): before every `videos.insert`, the channel of the loaded token must
 * be the configured one, so a test upload can never land on the Production Channel and vice
 * versa. Fails closed.
 */
async function assertUploadChannel(youtube: YouTubeClient, target: UploadTarget): Promise<void> {
  const actual = await youtube.getOwnChannelId();
  if (actual !== target.expectedChannelId) {
    const label = target.channel === 'test' ? 'Test Channel' : 'Production Channel';
    throw new Error(
      `channel guard: the token belongs to channel ${actual}, not the ${label} ${target.expectedChannelId}; upload stopped`,
    );
  }
}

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
 * The channel guard runs before the session is opened (ADR-0013); the read-back confirms
 * `privacyStatus`, `publishAt` and `containsSyntheticMedia`. One attempt: any failure parks the video in
 * `FAILED_UPLOAD`. Resume, Channel Reconciliation and error classes arrive with ticket 16.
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
    const privacyStatus = (video.privacy_requested ?? 'private') as PrivacyStatus;
    // YouTube schedules only private videos (plan §10.3).
    if (video.publish_at !== null && privacyStatus !== 'private') {
      throw new Error(`video ${videoId} is scheduled for ${video.publish_at} but requested ${privacyStatus}`);
    }
    const metadata: UploadMetadata = {
      title: script.title,
      description: buildDescription({ body: script.description, sourceUrls, videoId }),
      tags: script.tags,
      categoryId: CATEGORY_EDUCATION,
      privacyStatus,
      ...(video.publish_at === null ? {} : { publishAt: video.publish_at }),
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: config.youtube.syntheticMediaFlag,
    };

    await assertUploadChannel(youtube, config.youtube.uploadTarget);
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
    // A missing value counts as a mismatch: the disclosure must be confirmed, not assumed (ADR-0006).
    if (readBack.containsSyntheticMedia !== metadata.containsSyntheticMedia) {
      throw new Error(
        `YouTube holds containsSyntheticMedia ${readBack.containsSyntheticMedia ?? 'unset'}, not ${metadata.containsSyntheticMedia}`,
      );
    }
    if (!sameInstant(readBack.publishAt, metadata.publishAt)) {
      throw new Error(`YouTube holds publishAt ${readBack.publishAt ?? 'none'}, not ${metadata.publishAt ?? 'none'}`);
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

/** YouTube may echo a timestamp in another ISO 8601 form (`...Z` without milliseconds). */
function sameInstant(a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return Date.parse(a) === Date.parse(b);
}
