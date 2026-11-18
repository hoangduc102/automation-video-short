import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { promisify } from 'node:util';
import type { EncodeRequest, Encoder, MediaInfo, MediaProbe, MixRequest, ProxyRequest } from '../ports/media.ts';

const run = promisify(execFile);
/** A 55 s encode takes well under this on the target machines. */
const TIMEOUT_MS = 10 * 60 * 1000;
const MAX_BUFFER = 16 * 1024 * 1024;

/**
 * FFmpeg behind the Encoder port. `encode` applies the plan §8 delivery settings: libx264
 * CRF 20 with a maxrate cap, 30 FPS, yuv420p, AAC 128k, faststart. Music, ducking, SFX and
 * two-pass loudness (`mixAudio`) and the 540p proxy arrive in ticket 11.
 */
export class FfmpegEncoder implements Encoder {
  readonly #ffmpeg: string;

  constructor(ffmpeg: string) {
    this.#ffmpeg = ffmpeg;
  }

  mixAudio(_request: MixRequest): Promise<void> {
    return Promise.reject(new Error('Encoder.mixAudio is not implemented yet (ticket 11)'));
  }

  async encode(request: EncodeRequest): Promise<void> {
    const maxrate = `${request.maxrateKbps}k`;
    const bufsize = `${request.maxrateKbps * 2}k`;
    await this.#run([
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', request.videoPath,
      '-i', request.audioPath,
      '-map', '0:v:0', '-map', '1:a:0',
      // Remotion's JPEG frames are full range (yuvj420p); convert to limited-range yuv420p.
      '-vf', 'scale=out_range=tv,format=yuv420p', '-color_range', 'tv',
      '-c:v', 'libx264', '-crf', '20', '-maxrate', maxrate, '-bufsize', bufsize,
      '-pix_fmt', 'yuv420p', '-r', '30',
      '-c:a', 'aac', '-b:a', '128k',
      '-shortest', '-movflags', '+faststart',
      request.outputPath,
    ]);
  }

  makeProxy(_request: ProxyRequest): Promise<void> {
    return Promise.reject(new Error('Encoder.makeProxy is not implemented yet (ticket 11)'));
  }

  async #run(args: string[]): Promise<void> {
    try {
      await run(this.#ffmpeg, args, { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true });
    } catch (error) {
      const stderr = (error as { stderr?: string }).stderr?.trim();
      throw new Error(`ffmpeg failed: ${stderr || (error as Error).message}`, { cause: error });
    }
  }
}

/** FFprobe behind the MediaProbe port: container duration plus the file size on disk. */
export class FfprobeMediaProbe implements MediaProbe {
  readonly #ffprobe: string;

  constructor(ffprobe: string) {
    this.#ffprobe = ffprobe;
  }

  async probe(path: string): Promise<MediaInfo> {
    const { stdout } = await run(
      this.#ffprobe,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', path],
      { timeout: 60_000, maxBuffer: MAX_BUFFER, windowsHide: true },
    );
    const duration = Number((JSON.parse(stdout) as { format?: { duration?: string } }).format?.duration);
    if (!Number.isFinite(duration)) throw new Error(`ffprobe reported no duration for ${path}`);
    return { durationMs: Math.round(duration * 1000), sizeBytes: statSync(path).size };
  }
}
