import { statSync } from 'node:fs';
import type {
  UploadedVideo,
  UploadMetadata,
  UploadSessionStatus,
  VideoStatusSnippet,
  YouTubeClient,
} from '../../src/ports/youtube.ts';

interface Session {
  metadata: UploadMetadata;
  sizeBytes: number;
  received: number;
  youtubeVideoId?: string;
}

/**
 * An in-memory channel. Uploads complete in one call unless `scriptUpload` /
 * `scriptStatusQuery` queue outcomes (errors or session statuses) to model interruptions.
 */
export class FakeYouTubeClient implements YouTubeClient {
  channelId = 'UCtestChannel00000000001';
  readonly sessions = new Map<string, Session>();
  /** Published videos, newest first. */
  readonly uploads: (UploadedVideo & VideoStatusSnippet)[] = [];
  readonly calls: string[] = [];
  readonly #uploadScript: (Error | UploadSessionStatus)[] = [];
  readonly #statusScript: (Error | UploadSessionStatus)[] = [];
  #nextSession = 1;
  #nextVideo = 1;

  #hold: Promise<void> | null = null;

  /** Byte uploads wait until the returned release function is called (a slow upload). */
  holdUploads(): () => void {
    let release!: () => void;
    this.#hold = new Promise((resolve) => (release = resolve));
    return () => {
      this.#hold = null;
      release();
    };
  }

  scriptUpload(...outcomes: (Error | UploadSessionStatus)[]): void {
    this.#uploadScript.push(...outcomes);
  }

  scriptStatusQuery(...outcomes: (Error | UploadSessionStatus)[]): void {
    this.#statusScript.push(...outcomes);
  }

  async getOwnChannelId(): Promise<string> {
    this.calls.push('channels.list');
    return this.channelId;
  }

  async createUploadSession(metadata: UploadMetadata, sizeBytes: number): Promise<{ sessionUri: string }> {
    this.calls.push('videos.insert:create');
    const sessionUri = `https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=fake${this.#nextSession++}`;
    this.sessions.set(sessionUri, { metadata, sizeBytes, received: 0 });
    return { sessionUri };
  }

  async uploadBytes(sessionUri: string, filePath: string, start: number, sizeBytes: number): Promise<UploadSessionStatus> {
    this.calls.push(`videos.insert:upload@${start}`);
    statSync(filePath);
    if (this.#hold) await this.#hold;
    const scripted = this.#uploadScript.shift();
    if (scripted instanceof Error) throw scripted;
    if (scripted !== undefined) return this.#apply(sessionUri, scripted);
    return this.#complete(sessionUri, sizeBytes);
  }

  async querySessionStatus(sessionUri: string, sizeBytes: number): Promise<UploadSessionStatus> {
    this.calls.push('videos.insert:status');
    const scripted = this.#statusScript.shift();
    if (scripted instanceof Error) throw scripted;
    if (scripted !== undefined) return this.#apply(sessionUri, scripted);
    const session = this.sessions.get(sessionUri);
    if (!session) return { kind: 'gone' };
    if (session.youtubeVideoId) return { kind: 'complete', youtubeVideoId: session.youtubeVideoId };
    return session.received >= sizeBytes ? this.#complete(sessionUri, sizeBytes) : { kind: 'incomplete', received: session.received };
  }

  async listRecentUploads(maxResults: number): Promise<UploadedVideo[]> {
    this.calls.push('playlistItems.list');
    return this.uploads.slice(0, maxResults).map(({ youtubeVideoId, description, publishedAt }) => ({
      youtubeVideoId,
      description,
      publishedAt,
    }));
  }

  /** When true, videos.list does not see uploads yet (propagation delay). */
  hideUploadsFromReadBack = false;

  /** Changes what videos.list reports, as if YouTube held other values than were sent. */
  alterReadBack: ((video: VideoStatusSnippet) => VideoStatusSnippet) | null = null;

  async getVideo(youtubeVideoId: string): Promise<VideoStatusSnippet | null> {
    this.calls.push('videos.list');
    if (this.hideUploadsFromReadBack) return null;
    const video = this.uploads.find((candidate) => candidate.youtubeVideoId === youtubeVideoId);
    if (!video) return null;
    return this.alterReadBack ? this.alterReadBack({ ...video }) : video;
  }

  #apply(sessionUri: string, status: UploadSessionStatus): UploadSessionStatus {
    const session = this.sessions.get(sessionUri);
    if (status.kind === 'gone') this.sessions.delete(sessionUri);
    else if (status.kind === 'incomplete' && session) session.received = status.received;
    else if (status.kind === 'complete' && session && !session.youtubeVideoId) this.#publish(session, status.youtubeVideoId);
    return status;
  }

  #complete(sessionUri: string, sizeBytes: number): UploadSessionStatus {
    const session = this.sessions.get(sessionUri);
    if (!session) return { kind: 'gone' };
    session.received = sizeBytes;
    if (!session.youtubeVideoId) this.#publish(session, `yt${String(this.#nextVideo++).padStart(9, '0')}`);
    return { kind: 'complete', youtubeVideoId: session.youtubeVideoId! };
  }

  #publish(session: Session, youtubeVideoId: string): void {
    session.youtubeVideoId = youtubeVideoId;
    const { metadata } = session;
    this.uploads.unshift({
      youtubeVideoId,
      title: metadata.title,
      description: metadata.description,
      privacyStatus: metadata.privacyStatus,
      ...(metadata.publishAt === undefined ? {} : { publishAt: metadata.publishAt }),
      containsSyntheticMedia: metadata.containsSyntheticMedia,
      publishedAt: '2026-11-18T00:00:00.000Z',
    });
  }
}
