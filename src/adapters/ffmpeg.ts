import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { promisify } from 'node:util';
import type { EncodeRequest, Encoder, MediaInfo, MediaProbe, MixRequest, ProxyRequest } from '../ports/media.ts';

const run = promisify(execFile);
/** A 55 s encode takes well under this on the target machines. */
const TIMEOUT_MS = 10 * 60 * 1000;
const MAX_BUFFER = 16 * 1024 * 1024;

/**
 * Loudness targets of plan §8: -14 LUFS integrated, -1.5 dBTP true peak on the delivered file.
 * AAC encoding raises true peaks by a few tenths of a dB (measured +0.2 dB), so the mix is
 * limited 0.5 dB lower and the encoded file still stays at or below -1.5 dBTP.
 */
const LOUDNESS = 'I=-14:TP=-2.0:LRA=11';
/** Background music level before ducking (plan §8). */
const MUSIC_DB = -24;
/** Transition SFX sit under the voice. */
const SFX_DB = -10;
/** Every stream is converted to this before mixing. */
const FORMAT = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo';
/** Music ducks quickly when the voice starts and recovers between sentences. */
const DUCKING = 'sidechaincompress=threshold=0.02:ratio=6:attack=20:release=400';

/** The first-pass measurement loudnorm prints (`print_format=json`). */
interface LoudnormMeasurement {
  input_i: string;
  input_tp: string;
  input_lra: string;
  input_thresh: string;
  target_offset: string;
}

/**
 * FFmpeg behind the Encoder port (plan §8). `mixAudio` puts the music at -24 dB under the
 * narration with sidechain ducking, adds the SFX at their times and normalizes loudness in
 * two passes to -14 LUFS / -1.5 dBTP. `encode` muxes the silent render with the mix: libx264
 * CRF 20 with a maxrate cap, 30 FPS, yuv420p, AAC 128k, faststart. `makeProxy` makes the
 * small Telegram preview.
 */
export class FfmpegEncoder implements Encoder {
  readonly #ffmpeg: string;

  constructor(ffmpeg: string) {
    this.#ffmpeg = ffmpeg;
  }

  async mixAudio(request: MixRequest): Promise<void> {
    const inputs = [
      '-i', request.narrationPath,
      '-stream_loop', '-1', '-i', request.musicPath,
      ...request.sfx.flatMap((cue) => ['-i', cue.path]),
    ];
    const graph = mixGraph(request.sfx);
    const { stderr } = await this.#run([
      '-hide_banner', '-nostats', '-loglevel', 'info',
      ...inputs,
      '-filter_complex', `${graph};[mixed]loudnorm=${LOUDNESS}:print_format=json[out]`,
      '-map', '[out]', '-f', 'null', '-',
    ]);
    const measured = parseLoudnorm(stderr);
    const secondPass = [
      `loudnorm=${LOUDNESS}`,
      `measured_I=${measured.input_i}`,
      `measured_TP=${measured.input_tp}`,
      `measured_LRA=${measured.input_lra}`,
      `measured_thresh=${measured.input_thresh}`,
      `offset=${measured.target_offset}`,
      'linear=true',
    ].join(':');
    await this.#run([
      '-y', '-hide_banner', '-loglevel', 'error',
      ...inputs,
      '-filter_complex', `${graph};[mixed]${secondPass},aresample=48000[out]`,
      '-map', '[out]', '-c:a', 'pcm_s16le', '-ar', '48000',
      request.outputPath,
    ]);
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

  async makeProxy(request: ProxyRequest): Promise<void> {
    await this.#run([
      '-y', '-hide_banner', '-loglevel', 'error',
      '-i', request.sourcePath,
      '-vf', `scale=${request.width}:-2,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-maxrate', '1500k', '-bufsize', '3000k',
      '-pix_fmt', 'yuv420p', '-r', '30',
      '-c:a', 'aac', '-b:a', '96k',
      '-movflags', '+faststart',
      request.outputPath,
    ]);
  }

  async #run(args: string[]): Promise<{ stderr: string }> {
    try {
      const { stderr } = await run(this.#ffmpeg, args, { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true });
      return { stderr };
    } catch (error) {
      const stderr = (error as { stderr?: string }).stderr?.trim();
      throw new Error(`ffmpeg failed: ${stderr?.slice(-2000) || (error as Error).message}`, { cause: error });
    }
  }
}

/**
 * Inputs: 0 narration, 1 looped music, 2… one SFX per cue. The narration keys the music's
 * compressor and sets the mix length; the output is `[mixed]`.
 */
function mixGraph(sfx: MixRequest['sfx']): string {
  const chains = [
    `[0:a]${FORMAT},asplit=2[voice][key]`,
    `[1:a]${FORMAT},volume=${MUSIC_DB}dB[bed]`,
    `[bed][key]${DUCKING}[ducked]`,
    ...sfx.map((cue, i) => `[${i + 2}:a]${FORMAT},volume=${SFX_DB}dB,adelay=delays=${Math.max(0, Math.round(cue.atMs))}:all=1[sfx${i}]`),
  ];
  const labels = ['[voice]', '[ducked]', ...sfx.map((_cue, i) => `[sfx${i}]`)].join('');
  chains.push(`${labels}amix=inputs=${2 + sfx.length}:duration=first:dropout_transition=0:normalize=0[mixed]`);
  return chains.join(';');
}

function parseLoudnorm(stderr: string): LoudnormMeasurement {
  const start = stderr.lastIndexOf('{');
  const end = stderr.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('ffmpeg loudnorm printed no measurement');
  const measured = JSON.parse(stderr.slice(start, end + 1)) as Partial<LoudnormMeasurement>;
  for (const key of ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'] as const) {
    const value = Number(measured[key]);
    // Silence measures -inf; there is nothing to normalize then.
    if (!Number.isFinite(value)) throw new Error(`ffmpeg loudnorm measured ${key}=${String(measured[key])}; is the narration silent?`);
  }
  return measured as LoudnormMeasurement;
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
