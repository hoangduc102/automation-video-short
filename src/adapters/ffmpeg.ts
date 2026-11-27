import { execFile } from 'node:child_process';
import { rmSync, statSync } from 'node:fs';
import { promisify } from 'node:util';
import type { EncodeRequest, Encoder, MediaInfo, MediaProbe, MixRequest, ProxyRequest } from '../ports/media.ts';

const run = promisify(execFile);
/** A 55 s encode takes well under this on the target machines. */
const TIMEOUT_MS = 10 * 60 * 1000;
const MAX_BUFFER = 16 * 1024 * 1024;

/** Loudness targets of plan §8 for the delivered (AAC-encoded) file. */
const TARGET_LUFS = -14;
const TARGET_TRUE_PEAK = -1.5;
const LRA = 11;
/**
 * AAC raises true peaks, by how much depends on the music: 0.1 dB on test tones, 1.4–3 dB on a
 * heavily mastered track (measured). The mix starts this far under the target and is limited
 * lower, by what the AAC check measured plus a margin, until the encoded mix meets it.
 */
const FIRST_PEAK_HEADROOM_DB = 0.5;
const PEAK_MARGIN_DB = 0.3;
const MAX_MIX_PASSES = 4;
/** The delivered audio codec; the peak check encodes with exactly these settings. */
const AAC = ['-c:a', 'aac', '-b:a', '128k'];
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
 * two passes to -14 LUFS, limited so that the mix encoded as AAC 128k stays at or below
 * -1.5 dBTP. `encode` muxes the silent render with the mix: libx264
 * CRF 20 with a maxrate cap, 30 FPS, yuv420p, AAC 128k, faststart. `makeProxy` makes the
 * small Telegram preview.
 */
export class FfmpegEncoder implements Encoder {
  readonly #ffmpeg: string;

  constructor(ffmpeg: string) {
    this.#ffmpeg = ffmpeg;
  }

  async mixAudio(request: MixRequest): Promise<void> {
    let limitDb = TARGET_TRUE_PEAK - FIRST_PEAK_HEADROOM_DB;
    for (let pass = 1; ; pass++) {
      await this.#normalizedMix(request, limitDb);
      const deliveredPeak = await this.#aacTruePeak(request.outputPath);
      if (deliveredPeak <= TARGET_TRUE_PEAK) return;
      if (pass >= MAX_MIX_PASSES) {
        throw new Error(`the mix encoded as AAC peaks at ${deliveredPeak} dBTP, above ${TARGET_TRUE_PEAK} dBTP, after ${pass} passes`);
      }
      limitDb -= deliveredPeak - TARGET_TRUE_PEAK + PEAK_MARGIN_DB;
    }
  }

  /** Two-pass loudnorm of the mix to -14 LUFS with its true peak limited to `limitDb`. */
  async #normalizedMix(request: MixRequest, limitDb: number): Promise<void> {
    const inputs = [
      '-i', request.narrationPath,
      '-stream_loop', '-1', '-i', request.musicPath,
      ...request.sfx.flatMap((cue) => ['-i', cue.path]),
    ];
    const graph = mixGraph(request.sfx);
    const loudness = `I=${TARGET_LUFS}:TP=${limitDb.toFixed(2)}:LRA=${LRA}`;
    const { stderr } = await this.#run([
      '-hide_banner', '-nostats', '-loglevel', 'info',
      ...inputs,
      '-filter_complex', `${graph};[mixed]loudnorm=${loudness}:print_format=json[out]`,
      '-map', '[out]', '-f', 'null', '-',
    ]);
    const measured = parseLoudnorm(stderr);
    const secondPass = [
      `loudnorm=${loudness}`,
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

  /** The true peak of `mixPath` once encoded as the delivered AAC, in dBTP. */
  async #aacTruePeak(mixPath: string): Promise<number> {
    const check = `${mixPath}.peak-check.m4a`;
    try {
      await this.#run(['-y', '-hide_banner', '-loglevel', 'error', '-i', mixPath, ...AAC, check]);
      const { stderr } = await this.#run(['-hide_banner', '-nostats', '-i', check, '-filter_complex', 'ebur128=peak=true', '-f', 'null', '-']);
      const value = /Peak:\s+(-?[\d.]+|-inf)/.exec(stderr.slice(stderr.lastIndexOf('Summary:')))?.[1];
      if (value === undefined) throw new Error('ffmpeg ebur128 printed no true peak');
      // A silent mix has no peak at all.
      return value === '-inf' ? -Infinity : Number(value);
    } finally {
      rmSync(check, { force: true });
    }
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
      ...AAC,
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
