export type PrivacyStatus = 'private' | 'unlisted' | 'public';

/** Every field is set explicitly so nothing defaults to public or undisclosed (plan §10.4). */
export interface UploadMetadata {
  title: string;
  /** Ends with the `ref:{video_id}` line used by Channel Reconciliation (ADR-0005). */
  description: string;
  tags: string[];
  categoryId: string;
  privacyStatus: PrivacyStatus;
  /** ISO 8601 UTC; only with privacyStatus `private`. */
  publishAt?: string;
  selfDeclaredMadeForKids: false;
  containsSyntheticMedia: boolean;
}

/** Result of sending bytes to, or querying, a resumable Upload Session. */
export type UploadSessionStatus =
  | { kind: 'complete'; youtubeVideoId: string }
  /** Bytes `[0, received)` are stored; resume from `received`. */
  | { kind: 'incomplete'; received: number }
  /** The session is gone (404/410); only Channel Reconciliation can tell whether it finished. */
  | { kind: 'gone' };

export interface UploadedVideo {
  youtubeVideoId: string;
  description: string;
  publishedAt: string;
}

export interface VideoStatusSnippet {
  youtubeVideoId: string;
  privacyStatus: PrivacyStatus;
  publishAt?: string;
  title: string;
  description: string;
  containsSyntheticMedia?: boolean;
}

/**
 * The only YouTube calls the system makes (ADR-0005, ADR-0007): no `videos.update`, no
 * `search.list`. Each instance is bound to one OAuth token file. Rejects with YouTubeError.
 */
export interface YouTubeClient {
  /** `channels.list(mine=true)`: the channel the loaded token belongs to (ADR-0013 guard). */
  getOwnChannelId(): Promise<string>;
  createUploadSession(metadata: UploadMetadata, sizeBytes: number): Promise<{ sessionUri: string }>;
  uploadBytes(sessionUri: string, filePath: string, start: number, sizeBytes: number): Promise<UploadSessionStatus>;
  /** Empty `PUT` with `Content-Range: bytes *\/<size>`. */
  querySessionStatus(sessionUri: string, sizeBytes: number): Promise<UploadSessionStatus>;
  /** Most recent uploads-playlist items with their descriptions (`playlistItems.list` + `videos.list`). */
  listRecentUploads(maxResults: number): Promise<UploadedVideo[]>;
  /** `videos.list(part=status,snippet)`; null when the video does not exist. */
  getVideo(youtubeVideoId: string): Promise<VideoStatusSnippet | null>;
}

export type YouTubeErrorKind = 'invalid_grant' | 'quota_exceeded' | 'network' | 'other';

export class YouTubeError extends Error {
  readonly kind: YouTubeErrorKind;

  constructor(kind: YouTubeErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'YouTubeError';
    this.kind = kind;
  }
}
