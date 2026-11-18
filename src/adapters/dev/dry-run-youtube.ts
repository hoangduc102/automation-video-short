import { statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import type {
  UploadedVideo,
  UploadMetadata,
  UploadSessionStatus,
  VideoStatusSnippet,
  YouTubeClient,
} from '../../ports/youtube.ts';

/**
 * Walking-skeleton stand-in for YouTube (ticket 02). It never opens a network connection:
 * "uploads" live in memory for the life of the approver process, and IDs start with `DRY`
 * so a link can never be mistaken for a real video. Ticket 15 replaces it with the real
 * client bound to the Test Channel, under the channel guard.
 */
export class DryRunYouTubeClient implements YouTubeClient {
  readonly #sessions = new Map<string, { metadata: UploadMetadata; youtubeVideoId?: string }>();
  readonly #videos = new Map<string, VideoStatusSnippet & { publishedAt: string }>();

  async getOwnChannelId(): Promise<string> {
    return 'UCdryRunNoRealChannel';
  }

  async createUploadSession(metadata: UploadMetadata): Promise<{ sessionUri: string }> {
    const sessionUri = `dry-run://upload/${randomBytes(8).toString('hex')}`;
    this.#sessions.set(sessionUri, { metadata });
    return { sessionUri };
  }

  async uploadBytes(sessionUri: string, filePath: string): Promise<UploadSessionStatus> {
    statSync(filePath);
    const session = this.#sessions.get(sessionUri);
    if (!session) return { kind: 'gone' };
    session.youtubeVideoId ??= `DRY${randomBytes(4).toString('hex')}`;
    const { metadata } = session;
    this.#videos.set(session.youtubeVideoId, {
      youtubeVideoId: session.youtubeVideoId,
      title: metadata.title,
      description: metadata.description,
      privacyStatus: metadata.privacyStatus,
      ...(metadata.publishAt === undefined ? {} : { publishAt: metadata.publishAt }),
      containsSyntheticMedia: metadata.containsSyntheticMedia,
      publishedAt: new Date().toISOString(),
    });
    return { kind: 'complete', youtubeVideoId: session.youtubeVideoId };
  }

  async querySessionStatus(sessionUri: string): Promise<UploadSessionStatus> {
    const id = this.#sessions.get(sessionUri)?.youtubeVideoId;
    return id === undefined ? { kind: 'gone' } : { kind: 'complete', youtubeVideoId: id };
  }

  async listRecentUploads(maxResults: number): Promise<UploadedVideo[]> {
    return [...this.#videos.values()]
      .reverse()
      .slice(0, maxResults)
      .map(({ youtubeVideoId, description, publishedAt }) => ({ youtubeVideoId, description, publishedAt }));
  }

  async getVideo(youtubeVideoId: string): Promise<VideoStatusSnippet | null> {
    return this.#videos.get(youtubeVideoId) ?? null;
  }
}
