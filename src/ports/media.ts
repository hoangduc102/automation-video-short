import type { RenderPlan } from '../render/render-plan.ts';

/**
 * Rendering and FFmpeg/FFprobe work. Inputs and outputs are files under `pending/{video_id}/`;
 * the core builds every path from DATA_DIR and the Video ID (ADR-0008).
 */

export interface RenderRequest {
  videoId: string;
  /** What to draw, frame by frame: zones, scenes, components and karaoke captions. */
  plan: RenderPlan;
  /** A silent H.264 file; the Encoder adds the mixed audio. */
  outputPath: string;
  /** The adapter kills the browser when this elapses (plan §10.2). */
  timeoutMs: number;
}

export interface RenderResult {
  outputPath: string;
  renderSeconds: number;
}

export interface Renderer {
  render(request: RenderRequest): Promise<RenderResult>;
}

export interface MixRequest {
  narrationPath: string;
  /** Looped under the narration at -24 dB, ducked by a sidechain on the narration. */
  musicPath: string;
  /** Scene transition times and SFX files. */
  sfx: { atMs: number; path: string }[];
  /** The mix lasts exactly as long as the narration. */
  outputPath: string;
}

export interface EncodeRequest {
  videoPath: string;
  audioPath: string;
  outputPath: string;
  maxrateKbps: number;
}

export interface ProxyRequest {
  sourcePath: string;
  outputPath: string;
  /** Width of the scaled-down copy: 540 for the 540x960 proxy of a 1080x1920 original. */
  width: number;
}

export interface Encoder {
  /** Narration + music ducking + SFX, two-pass loudness to -14 LUFS / -1.5 dBTP (plan §8). */
  mixAudio(request: MixRequest): Promise<void>;
  /** H.264 CRF 20 with a maxrate cap, 30 FPS, yuv420p, AAC 128k, faststart (plan §8). */
  encode(request: EncodeRequest): Promise<void>;
  /** Small preview for Telegram when the original exceeds TELEGRAM_MAX_MB. */
  makeProxy(request: ProxyRequest): Promise<void>;
}

export interface MediaInfo {
  durationMs: number;
  sizeBytes: number;
}

export interface MediaProbe {
  probe(path: string): Promise<MediaInfo>;
}
