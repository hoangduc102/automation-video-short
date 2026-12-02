import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SilentTtsProvider } from '../../src/adapters/dev/silent-tts.ts';
import { loadAudioLibrary } from '../../src/assets/audio-library.ts';
import { FfmpegEncoder, FfprobeMediaProbe } from '../../src/adapters/ffmpeg.ts';
import { RemotionRenderer, RenderTimeoutError } from '../../src/adapters/remotion-renderer.ts';
import { NodeSystemProbe, systemClock } from '../../src/adapters/system.ts';
import { cannedScript } from '../../src/dev/fixture.ts';
import { narrationOf } from '../../src/domain/script.ts';
import type { TtsResult } from '../../src/ports/tts.ts';
import { buildRenderPlan, type RenderPlan } from '../../src/render/render-plan.ts';

/**
 * FFMPEG_PATH / FFPROBE_PATH when set, otherwise the binaries on PATH. Remotion's own FFmpeg
 * lacks sidechaincompress and ebur128, so a full build is needed (the image installs one).
 */
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const ffprobe = process.env.FFPROBE_PATH || 'ffprobe';

/** Test signals generated here; they are not bundled assets and never leave this directory. */
function generate(path: string, source: string): void {
  execFileSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', source, '-ac', '1', '-ar', '24000', path]);
}

/** The music in the repository's assets/LICENSES.md, or none before the operator adds it. */
function bundledMusic(): string[] {
  try {
    return loadAudioLibrary('assets').music.map((track) => track.file);
  } catch {
    return [];
  }
}

function browser(): string {
  const found = new NodeSystemProbe(process.cwd()).findBrowser(process.env.CHROMIUM_EXECUTABLE_PATH || undefined);
  if (found === null) throw new Error('run `npm run browser:ensure` first');
  return found;
}

function streamsOf(path: string): Record<string, unknown>[] {
  return JSON.parse(
    execFileSync(ffprobe, [
      '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,bit_rate', '-of', 'json', path,
    ]).toString(),
  ).streams as Record<string, unknown>[];
}

/** Integrated loudness and true peak of a file, as FFmpeg's EBU R128 meter reports them. */
function loudnessOf(path: string): { integrated: number; truePeak: number } {
  const result = spawnSync(ffmpeg, ['-hide_banner', '-nostats', '-i', path, '-filter_complex', 'ebur128=peak=true', '-f', 'null', '-'], {
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`ebur128 failed: ${result.stderr}`);
  return parseSummary(result.stderr);
}

function parseSummary(output: string): { integrated: number; truePeak: number } {
  const summary = output.slice(output.lastIndexOf('Summary:'));
  const integrated = Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]);
  const truePeak = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]);
  return { integrated, truePeak };
}

/**
 * RGB pixels of `crop` (w:h:x:y) in two frames per second of a video. Converted to RGB first:
 * on 4:2:0 frames FFmpeg rounds a crop to even sizes and offsets.
 */
function cropPixels(path: string, crop: string): Buffer {
  return execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', path, '-vf', `fps=2,format=rgb24,crop=${crop}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], {
    maxBuffer: 1024 * 1024 * 1024,
  });
}

type Rgb = [number, number, number];
interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One frame of a video, cropped to `region`, as RGB pixels with the region's width. */
function framePixels(path: string, frame: number, region: Region): { pixels: Buffer; width: number } {
  // Converted to RGB first: on 4:2:0 frames FFmpeg rounds a crop to even sizes and offsets.
  const crop = `format=rgb24,crop=${region.width}:${region.height}:${region.x}:${region.y}`;
  const pixels = execFileSync(
    ffmpeg,
    ['-hide_banner', '-loglevel', 'error', '-i', path, '-vf', `select=eq(n\\,${frame}),${crop}`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return { pixels, width: region.width };
}

/** How many pixels match, and their mean color. */
function meanColor({ pixels }: { pixels: Buffer }, matches: (rgb: Rgb) => boolean): { count: number; rgb: Rgb } {
  let count = 0;
  let [r, g, b] = [0, 0, 0];
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    const rgb: Rgb = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!];
    if (!matches(rgb)) continue;
    count++;
    r += rgb[0];
    g += rgb[1];
    b += rgb[2];
  }
  const mean = (total: number) => (count === 0 ? 0 : total / count);
  return { count, rgb: [mean(r), mean(g), mean(b)] };
}

/** The horizontal extent of the matching pixels, or null when none match. */
function boundingBox({ pixels, width }: { pixels: Buffer; width: number }, matches: (rgb: Rgb) => boolean): { left: number; right: number } | null {
  let left = Infinity;
  let right = -Infinity;
  for (let i = 0; i + 2 < pixels.length; i += 3) {
    if (!matches([pixels[i]!, pixels[i + 1]!, pixels[i + 2]!])) continue;
    const x = (i / 3) % width;
    left = Math.min(left, x);
    right = Math.max(right, x + 1);
  }
  return Number.isFinite(left) ? { left, right } : null;
}

/** RMS level in dB of an audio file after `filters`, as FFmpeg's astats reports it. */
function rmsDb(path: string, filters: string): number {
  const result = spawnSync(ffmpeg, ['-hide_banner', '-nostats', '-i', path, '-af', `${filters},astats=measure_perchannel=none`, '-f', 'null', '-'], {
    encoding: 'utf8',
  });
  const value = /RMS level dB:\s*(-?[\d.]+)/.exec(result.stderr.slice(result.stderr.lastIndexOf('Overall')))?.[1];
  if (result.status !== 0 || value === undefined) throw new Error(`astats failed: ${result.stderr.slice(-500)}`);
  return Number(value);
}

describe('real render, mix and encode of the fixture video', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shorts-render-'));
  const paths = {
    narration: join(dir, 'narration.wav'),
    music: join(dir, 'assets', 'music.wav'),
    whoosh: join(dir, 'assets', 'whoosh.wav'),
    render: join(dir, 'render.mp4'),
    mix: join(dir, 'mix.wav'),
    final: join(dir, 'final.mp4'),
    proxy: join(dir, 'proxy.mp4'),
  };
  const renderer = new RemotionRenderer({ browserExecutable: browser(), chromiumFlags: [], clock: systemClock });
  const encoder = new FfmpegEncoder(ffmpeg);
  let tts: TtsResult;
  let plan: RenderPlan;

  beforeAll(async () => {
    const script = cannedScript(1, 25);
    // Silent TTS gives the Word Boundaries; a speech-like tone replaces its silence so the
    // ducking and loudness stages have a voice to work with.
    tts = await new SilentTtsProvider().synthesize({ segments: narrationOf(script), pauseMs: 250, ratePct: 8, outputPath: paths.narration });
    generate(paths.narration, `sine=frequency=180:duration=${tts.durationMs / 1000},tremolo=f=3:d=0.9,volume=0.4`);
    mkdirSync(join(dir, 'assets'));
    generate(paths.music, 'anoisesrc=color=brown:amplitude=0.6:duration=8');
    generate(paths.whoosh, 'anoisesrc=color=pink:amplitude=0.8:duration=0.4,afade=t=in:d=0.1,afade=t=out:st=0.2:d=0.2');
    const starts = tts.segmentStartsMs;
    ({ plan } = buildRenderPlan({
      script,
      category: 'pricing',
      timings: {
        durationMs: tts.durationMs,
        segments: starts.map((startMs, i) => ({ startMs, endMs: starts[i + 1] ?? tts.durationMs })),
        wordBoundaries: tts.wordBoundaries,
      },
    }));
    await renderer.render({ videoId: '0123456789ab', plan, outputPath: paths.render, timeoutMs: 8 * 60 * 1000 });
    await encoder.mixAudio({
      narrationPath: paths.narration,
      musicPath: paths.music,
      sfx: starts.slice(1).map((atMs) => ({ atMs, path: paths.whoosh })),
      outputPath: paths.mix,
    });
    await encoder.encode({ videoPath: paths.render, audioPath: paths.mix, outputPath: paths.final, maxrateKbps: 4500 });
    await encoder.makeProxy({ sourcePath: paths.final, outputPath: paths.proxy, width: 540 });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('produces an H.264 + AAC 1080x1920 30 FPS yuv420p faststart file whose duration matches the narration', async () => {
    const media = await new FfprobeMediaProbe(ffprobe).probe(paths.final);

    expect(media.sizeBytes).toBe(statSync(paths.final).size);
    expect(media.sizeBytes).toBeLessThan(45_000_000);
    expect(Math.abs(media.durationMs - tts.durationMs)).toBeLessThan(150);
    expect(streamsOf(paths.final)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ codec_type: 'video', codec_name: 'h264', width: 1080, height: 1920, pix_fmt: 'yuv420p', r_frame_rate: '30/1' }),
        expect.objectContaining({ codec_type: 'audio', codec_name: 'aac' }),
      ]),
    );
    const bytes = readFileSync(paths.final);
    expect(bytes.indexOf('moov')).toBeGreaterThan(0);
    expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'));
  });

  it('normalizes the mix to -14 LUFS ±1 LU with the true peak at or below -1.5 dBTP', () => {
    const mix = loudnessOf(paths.mix);
    expect(Math.abs(mix.integrated + 14)).toBeLessThanOrEqual(1);
    expect(mix.truePeak).toBeLessThanOrEqual(-1.9);
    // The delivered file, after AAC, still meets the targets (plan §8 acceptance: ±1 LU).
    const delivered = loudnessOf(paths.final);
    expect(Math.abs(delivered.integrated + 14)).toBeLessThanOrEqual(1);
    expect(delivered.truePeak).toBeLessThanOrEqual(-1.5);
  });

  it('draws nothing but the background in the bottom 20% and the right 12% of any frame', () => {
    const background = [0x0f, 0x11, 0x15];
    // 80% of 1920 is y = 1536; 88% of 1080 is x = 950.4, so x = 951 is the first whole pixel.
    for (const [width, height, x, y] of [
      [1080, 384, 0, 1536],
      [129, 1536, 951, 0],
    ] as const) {
      const pixels = cropPixels(paths.render, `${width}:${height}:${x}:${y}`);
      expect(pixels.length).toBeGreaterThan(0);
      let worst = { diff: 0, at: '' };
      for (let i = 0; i < pixels.length; i += 3) {
        for (let c = 0; c < 3; c++) {
          const diff = Math.abs(pixels[i + c]! - background[c]!);
          if (diff > worst.diff) {
            const pixel = (i / 3) % (width * height);
            worst = { diff, at: `frame ${Math.floor(i / 3 / (width * height))} x=${x + (pixel % width)} y=${y + Math.floor(pixel / width)}` };
          }
        }
      }
      // H.264 noise (strongest in the padded macroblocks at the frame edge) stays below 40
      // levels; the core of any glyph, light text or accent, is more than 200 levels away.
      expect(worst.diff, `dead zone at ${worst.at}`).toBeLessThan(64);
    }
  });

  it('draws text in the header, the Dynamic Stage and the caption zone', () => {
    const background = [0x0f, 0x11, 0x15];
    for (const crop of ['885:250:65:60', '885:800:65:400', '885:260:65:1260']) {
      const pixels = cropPixels(paths.render, crop);
      let bright = 0;
      for (let i = 0; i < pixels.length; i += 3) {
        if (Math.abs(pixels[i]! - background[0]!) > 80) bright++;
      }
      expect(bright, `zone ${crop}`).toBeGreaterThan(1000);
    }
  });

  it('makes a 540x960 H.264 proxy', () => {
    expect(streamsOf(paths.proxy)).toEqual(
      expect.arrayContaining([expect.objectContaining({ codec_type: 'video', codec_name: 'h264', width: 540, height: 960 })]),
    );
  });

  // Every bundled track under the speech-like narration with the transition SFX. AAC raised the
  // true peak of heavily mastered tracks by 1.4–3 dB (measured), which generated test signals
  // do not reproduce, so this uses the real assets when the operator has added them.
  const musicTracks = bundledMusic();
  it.skipIf(musicTracks.length === 0).each(musicTracks)('meets -14 LUFS and -1.5 dBTP after AAC with %s', async (file) => {
    const mix = join(dir, 'bed-mix.wav');
    const final = join(dir, 'bed-final.mp4');
    await encoder.mixAudio({
      narrationPath: paths.narration,
      musicPath: join('assets', file),
      sfx: tts.segmentStartsMs.slice(1).map((atMs) => ({ atMs, path: paths.whoosh })),
      outputPath: mix,
    });
    await encoder.encode({ videoPath: paths.render, audioPath: mix, outputPath: final, maxrateKbps: 4500 });

    const delivered = loudnessOf(final);
    expect(Math.abs(delivered.integrated + 14)).toBeLessThanOrEqual(1);
    expect(delivered.truePeak).toBeLessThanOrEqual(-1.5);
  });

  it('draws color emoji from the bundled font and enlarges the active caption word to 115% in the accent color', async () => {
    // Blue squares: neither the white text, the dark background nor the yellow accent is blue,
    // so blue pixels can only come from the Twemoji color font. The caption repeats one word,
    // so the active copy can be compared with the same word inactive.
    const output = join(dir, 'emoji-captions.mp4');
    const word = (startFrame: number, endFrame: number) => ({ text: 'Word', startFrame, endFrame });
    await renderer.render({
      videoId: '0123456789ab',
      plan: {
        width: 1080,
        height: 1920,
        fps: 30,
        durationInFrames: 60,
        header: { category: 'pricing', title: 'Emoji check' },
        scenes: [{ startFrame: 0, endFrame: 60, content: { component: 'Hook', text: 'Blue 🟦 🟦 🟦' } }],
        captions: [{ startFrame: 0, endFrame: 60, words: [word(0, 20), word(20, 40), word(40, 60)] }],
      },
      outputPath: output,
      timeoutMs: 5 * 60 * 1000,
    });

    // Twemoji fills its blue square with #55ACEE. A system emoji font, which Chrome falls back to
    // when the bundled font is missing, draws another blue (Segoe UI Emoji: about 64,125,210).
    const stage = framePixels(output, 10, { x: 65, y: 346, width: 885, height: 902 });
    const blue = meanColor(stage, ([r, g, b]) => b > 150 && b > r + 60 && b > g + 20);
    expect(blue.count, 'blue emoji pixels').toBeGreaterThan(2000);
    const twemojiBlue = [0x55, 0xac, 0xee];
    blue.rgb.forEach((channel, i) => expect(Math.abs(channel - twemojiBlue[i]!), 'Twemoji #55ACEE').toBeLessThan(12));

    // Frame 10: the first word is active (accent); frame 30: the second is, so the first is white.
    const caption = { x: 65, y: 1248, width: 885, height: 288 };
    const accent = ([r, g, b]: Rgb) => r > 200 && g > 160 && b < 90;
    const white = ([r, g, b]: Rgb) => r > 200 && g > 200 && b > 200;
    const active = boundingBox(framePixels(output, 10, caption), accent);
    expect(active, 'accent-colored active word').not.toBeNull();
    const sameSlot = { ...caption, x: caption.x + active!.left - 20, width: active!.right - active!.left + 40 };
    const inactive = boundingBox(framePixels(output, 30, sameSlot), white);
    expect(inactive, 'the same word, inactive, in white').not.toBeNull();
    const ratio = (active!.right - active!.left) / (inactive!.right - inactive!.left);
    expect(ratio).toBeGreaterThan(1.1);
    expect(ratio).toBeLessThan(1.2);
  });

  it('ducks the music under the voice and keeps it about 24 dB below the voice', async () => {
    // A 1 kHz "voice" that pauses from 3 s to 6 s, over music with nothing above 200 Hz, so
    // filters can measure each one inside the mix.
    const voice = join(dir, 'duck-voice.wav');
    const music = join(dir, 'assets', 'duck-music.wav');
    const mix = join(dir, 'duck-mix.wav');
    generate(voice, "sine=frequency=1000:duration=9,volume='if(between(t,3,6),0,0.5)':eval=frame");
    generate(music, 'anoisesrc=color=brown:amplitude=0.8:duration=12,lowpass=f=200,lowpass=f=200');
    await encoder.mixAudio({ narrationPath: voice, musicPath: music, sfx: [], outputPath: mix });

    const musicBand = 'lowpass=f=150,lowpass=f=150';
    const voiceBand = 'highpass=f=600,highpass=f=600';
    const musicUnderVoice = rmsDb(mix, `atrim=start=1:end=2.5,${musicBand}`);
    const musicInPause = rmsDb(mix, `atrim=start=4.5:end=5.5,${musicBand}`);
    const voiceInMix = rmsDb(mix, `atrim=start=1:end=2.5,${voiceBand}`);
    const sourceGap = rmsDb(voice, 'atrim=start=1:end=2.5') - rmsDb(music, musicBand);

    expect(musicInPause - musicUnderVoice, 'ducking under the voice, dB').toBeGreaterThan(4);
    // Undocked music sits 24 dB below the voice, beyond the level difference of the two sources.
    expect(voiceInMix - musicInPause - sourceGap).toBeGreaterThan(21);
    expect(voiceInMix - musicInPause - sourceGap).toBeLessThan(27);
  });

  it('kills the browser when the per-video timeout elapses', async () => {
    const started = Date.now();
    const long: RenderPlan = { ...plan, durationInFrames: 30 * 60 };
    await expect(
      renderer.render({ videoId: '0123456789ab', plan: long, outputPath: join(dir, 'timeout.mp4'), timeoutMs: 5_000 }),
    ).rejects.toBeInstanceOf(RenderTimeoutError);
    expect(Date.now() - started).toBeLessThan(60_000);
  });
});
