import { createReadStream, readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import type { Clock } from '../ports/clock.ts';
import {
  YouTubeError,
  type PrivacyStatus,
  type UploadedVideo,
  type UploadMetadata,
  type UploadSessionStatus,
  type VideoStatusSnippet,
  type YouTubeClient,
} from '../ports/youtube.ts';

const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/youtube/v3/videos';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
/** Refresh the access token this long before Google says it expires. */
const EXPIRY_MARGIN_MS = 60_000;

export interface HttpYouTubeClientOptions {
  /** Google OAuth Desktop client JSON (`installed` or `web`). */
  oauthClientFile: string;
  /** Token file written by the Phase 0 wizard: `access_token`, `refresh_token`, `expiry_date`. */
  tokenFile: string;
  clock: Clock;
  fetch?: typeof fetch;
}

interface AccessToken {
  value: string;
  expiresAt: number;
}

/**
 * YouTube Data API v3 over raw `fetch` (ADR-0005 Phase 0 item 1): resumable `videos.insert`
 * with the Upload Session URI exposed, status queries, read-back, and the channel lookup for
 * the guard (ADR-0013). Bound to one token file; scopes are those of ADR-0007. The refreshed
 * access token stays in memory and is never written back to the token file. Error messages
 * never contain tokens or the Upload Session URI.
 */
export class HttpYouTubeClient implements YouTubeClient {
  readonly #options: HttpYouTubeClientOptions;
  readonly #fetch: typeof fetch;
  #token: AccessToken | null = null;

  constructor(options: HttpYouTubeClientOptions) {
    this.#options = options;
    this.#fetch = options.fetch ?? globalThis.fetch;
  }

  async getOwnChannelId(): Promise<string> {
    const body = await this.#getJson(`${API}/channels?part=id&mine=true`, 'channels.list');
    const id = (body as { items?: { id?: string }[] }).items?.[0]?.id;
    if (typeof id !== 'string') throw new YouTubeError('other', 'channels.list(mine=true) returned no channel for the token');
    return id;
  }

  async createUploadSession(metadata: UploadMetadata, sizeBytes: number): Promise<{ sessionUri: string }> {
    const response = await this.#request('videos.insert', `${UPLOAD_API}?uploadType=resumable&part=snippet,status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(sizeBytes),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify(toVideoResource(metadata)),
    });
    if (!response.ok) throw await apiError('videos.insert', response);
    const sessionUri = response.headers.get('location');
    if (!sessionUri) throw new YouTubeError('other', 'videos.insert returned no Upload Session URI');
    return { sessionUri };
  }

  async uploadBytes(sessionUri: string, filePath: string, start: number, sizeBytes: number): Promise<UploadSessionStatus> {
    if (start >= sizeBytes) return this.querySessionStatus(sessionUri, sizeBytes);
    const file = createReadStream(filePath, { start });
    try {
      const response = await this.#request('upload', sessionUri, {
        method: 'PUT',
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Length': String(sizeBytes - start),
          'Content-Range': `bytes ${start}-${sizeBytes - 1}/${sizeBytes}`,
        },
        body: Readable.toWeb(file) as ReadableStream<Uint8Array>,
        duplex: 'half',
      } as RequestInit);
      return await sessionStatus('upload', response);
    } finally {
      // Closes the file even when the request failed before reading it.
      file.destroy();
    }
  }

  async querySessionStatus(sessionUri: string, sizeBytes: number): Promise<UploadSessionStatus> {
    const response = await this.#request('upload status query', sessionUri, {
      method: 'PUT',
      headers: { 'Content-Length': '0', 'Content-Range': `bytes */${sizeBytes}` },
    });
    return sessionStatus('upload status query', response);
  }

  async listRecentUploads(maxResults: number): Promise<UploadedVideo[]> {
    const channels = (await this.#getJson(`${API}/channels?part=contentDetails&mine=true`, 'channels.list')) as {
      items?: { contentDetails?: { relatedPlaylists?: { uploads?: string } } }[];
    };
    const playlistId = channels.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!playlistId) throw new YouTubeError('other', 'channels.list returned no uploads playlist');
    const items = (await this.#getJson(
      `${API}/playlistItems?part=contentDetails&maxResults=${maxResults}&playlistId=${encodeURIComponent(playlistId)}`,
      'playlistItems.list',
    )) as { items?: { contentDetails?: { videoId?: string } }[] };
    const ids = (items.items ?? []).map((item) => item.contentDetails?.videoId).filter((id): id is string => !!id);
    if (ids.length === 0) return [];
    const videos = (await this.#getJson(
      `${API}/videos?part=snippet&id=${ids.map(encodeURIComponent).join(',')}`,
      'videos.list',
    )) as { items?: { id: string; snippet?: { description?: string; publishedAt?: string } }[] };
    const byId = new Map((videos.items ?? []).map((video) => [video.id, video]));
    return ids.flatMap((id) => {
      const video = byId.get(id);
      return video
        ? [{ youtubeVideoId: id, description: video.snippet?.description ?? '', publishedAt: video.snippet?.publishedAt ?? '' }]
        : [];
    });
  }

  async getVideo(youtubeVideoId: string): Promise<VideoStatusSnippet | null> {
    const body = (await this.#getJson(
      `${API}/videos?part=status,snippet&id=${encodeURIComponent(youtubeVideoId)}`,
      'videos.list',
    )) as {
      items?: {
        id: string;
        snippet?: { title?: string; description?: string };
        status?: { privacyStatus?: PrivacyStatus; publishAt?: string; containsSyntheticMedia?: boolean };
      }[];
    };
    const video = body.items?.[0];
    if (!video) return null;
    // Never assume a privacy the read-back did not show (story 88).
    if (video.status?.privacyStatus === undefined) {
      throw new YouTubeError('other', 'videos.list returned the video without status.privacyStatus');
    }
    return {
      youtubeVideoId: video.id,
      privacyStatus: video.status.privacyStatus,
      ...(video.status?.publishAt === undefined ? {} : { publishAt: video.status.publishAt }),
      title: video.snippet?.title ?? '',
      description: video.snippet?.description ?? '',
      ...(video.status?.containsSyntheticMedia === undefined
        ? {}
        : { containsSyntheticMedia: video.status.containsSyntheticMedia }),
    };
  }

  async #getJson(url: string, call: string): Promise<unknown> {
    const response = await this.#request(call, url, { method: 'GET' });
    if (!response.ok) throw await apiError(call, response);
    return response.json();
  }

  /** An authorized request; network failures become `network` errors without the URL. */
  async #request(call: string, url: string, init: RequestInit): Promise<Response> {
    const token = await this.#accessToken();
    try {
      return await this.#fetch(url, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
      });
    } catch (error) {
      throw new YouTubeError('network', `${call}: request failed (${errorName(error)})`, { cause: error });
    }
  }

  async #accessToken(): Promise<string> {
    const now = this.#options.clock.now().getTime();
    if (this.#token && this.#token.expiresAt - EXPIRY_MARGIN_MS > now) return this.#token.value;
    const stored = readJson(this.#options.tokenFile, 'token file') as {
      access_token?: string;
      refresh_token?: string;
      expiry_date?: number;
    };
    if (this.#token === null && stored.access_token && (stored.expiry_date ?? 0) - EXPIRY_MARGIN_MS > now) {
      this.#token = { value: stored.access_token, expiresAt: stored.expiry_date! };
      return this.#token.value;
    }
    if (!stored.refresh_token) throw new YouTubeError('invalid_grant', 'the token file holds no refresh_token');
    const client = readClient(this.#options.oauthClientFile);
    let response: Response;
    try {
      response = await this.#fetch(client.tokenUri, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: client.clientId,
          client_secret: client.clientSecret,
          refresh_token: stored.refresh_token,
          grant_type: 'refresh_token',
        }).toString(),
      });
    } catch (error) {
      throw new YouTubeError('network', `token refresh: request failed (${errorName(error)})`, { cause: error });
    }
    const body = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
    };
    if (!response.ok || !body.access_token) {
      const reason = body.error ?? `HTTP ${response.status}`;
      throw new YouTubeError(reason === 'invalid_grant' ? 'invalid_grant' : classifyStatus(response.status), `token refresh failed: ${reason}`);
    }
    this.#token = { value: body.access_token, expiresAt: now + (body.expires_in ?? 3600) * 1000 };
    return this.#token.value;
  }
}

/** The `videos.insert` resource: every field explicit (plan §10.4, story 86). */
function toVideoResource(metadata: UploadMetadata) {
  return {
    snippet: {
      title: metadata.title,
      description: metadata.description,
      tags: metadata.tags,
      categoryId: metadata.categoryId,
    },
    status: {
      privacyStatus: metadata.privacyStatus,
      ...(metadata.publishAt === undefined ? {} : { publishAt: metadata.publishAt }),
      selfDeclaredMadeForKids: metadata.selfDeclaredMadeForKids,
      containsSyntheticMedia: metadata.containsSyntheticMedia,
    },
  };
}

/** Interprets a resumable-session response (ADR-0005 Step 1). */
async function sessionStatus(call: string, response: Response): Promise<UploadSessionStatus> {
  if (response.status === 200 || response.status === 201) {
    const body = (await response.json()) as { id?: string };
    if (typeof body.id !== 'string') throw new YouTubeError('other', `${call}: completed without a video ID`);
    return { kind: 'complete', youtubeVideoId: body.id };
  }
  if (response.status === 308) {
    // `Range: bytes=0-<last>`; absent when no byte was stored yet.
    const last = /^bytes=0-(\d+)$/.exec(response.headers.get('range') ?? '')?.[1];
    return { kind: 'incomplete', received: last === undefined ? 0 : Number(last) + 1 };
  }
  if (response.status === 404 || response.status === 410) return { kind: 'gone' };
  throw await apiError(call, response);
}

async function apiError(call: string, response: Response): Promise<YouTubeError> {
  const body = (await response.json().catch(() => ({}))) as {
    error?: { message?: string; errors?: { reason?: string }[] } | string;
  };
  const error = typeof body.error === 'object' ? body.error : undefined;
  const reasons = (error?.errors ?? []).map((item) => item.reason).filter(Boolean);
  const kind = reasons.some((reason) => reason === 'quotaExceeded' || reason === 'dailyLimitExceeded')
    ? 'quota_exceeded'
    : classifyStatus(response.status);
  const detail = [error?.message ?? (typeof body.error === 'string' ? body.error : undefined), ...reasons]
    .filter(Boolean)
    .join('; ');
  return new YouTubeError(kind, `${call}: HTTP ${response.status}${detail ? ` (${detail})` : ''}`);
}

function classifyStatus(status: number): 'network' | 'other' {
  return status >= 500 ? 'network' : 'other';
}

function readClient(file: string): { clientId: string; clientSecret: string; tokenUri: string } {
  const json = readJson(file, 'OAuth client file') as Record<
    string,
    { client_id?: string; client_secret?: string; token_uri?: string } | undefined
  >;
  const client = json.installed ?? json.web;
  if (!client?.client_id || !client.client_secret) {
    throw new YouTubeError('other', 'the OAuth client file holds no client_id and client_secret');
  }
  return { clientId: client.client_id, clientSecret: client.client_secret, tokenUri: client.token_uri ?? DEFAULT_TOKEN_URI };
}

function readJson(file: string, what: string): unknown {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    throw new YouTubeError('other', `cannot read the ${what} ${file} (${errorName(error)})`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new YouTubeError('other', `the ${what} ${file} is not valid JSON`);
  }
}

function errorName(error: unknown): string {
  if (error instanceof Error) return (error as { code?: string }).code ?? error.name;
  return 'unknown error';
}
