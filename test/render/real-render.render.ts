import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { SilentTtsProvider } from '../../src/adapters/dev/silent-tts.ts';
import { FfmpegEncoder, FfprobeMediaProbe } from '../../src/adapters/ffmpeg.ts';
import { RemotionRenderer } from '../../src/adapters/remotion-renderer.ts';
import { NodeSystemProbe, systemClock } from '../../src/adapters/system.ts';
import { cannedScript } from '../../src/dev/fixture.ts';
import { narrationOf } from '../../src/domain/script.ts';

/**
 * FFMPEG_PATH / FFPROBE_PATH when set; otherwise the binaries Remotion ships in its
 * compositor package, so the adapters can be checked on a machine without FFmpeg installed.
 */
function binary(name: 'ffmpeg' | 'ffprobe'): string {
  const configured = process.env[name === 'ffmpeg' ? 'FFMPEG_PATH' : 'FFPROBE_PATH'];
  if (configured) return configured;
  const compositor = dirname(createRequire(import.meta.url).resolve('@remotion/compositor-win32-x64-msvc/package.json'));
  return join(compositor, `${name}.exe`);
}

describe('real Remotion render and FFmpeg encode of the fixture text scene', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shorts-render-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('produces an H.264 + AAC 1080x1920 file whose duration matches the narration', async () => {
    const browser = new NodeSystemProbe(process.cwd()).findBrowser(process.env.CHROMIUM_EXECUTABLE_PATH || undefined);
    expect(browser, 'run `npm run browser:ensure` first').not.toBeNull();
    const script = cannedScript(1, 25);
    const audioPath = join(dir, 'narration.wav');
    const tts = await new SilentTtsProvider().synthesize({ segments: narrationOf(script), pauseMs: 250, ratePct: 8, outputPath: audioPath });

    const rendered = await new RemotionRenderer({ browserExecutable: browser!, chromiumFlags: [], clock: systemClock }).render({
      videoId: '0123456789ab',
      script,
      timings: { durationMs: tts.durationMs, wordBoundaries: tts.wordBoundaries },
      audioPath,
      outputPath: join(dir, 'render.mp4'),
      timeoutMs: 5 * 60 * 1000,
    });
    const finalPath = join(dir, 'final.mp4');
    await new FfmpegEncoder(binary('ffmpeg')).encode({
      videoPath: rendered.outputPath,
      audioPath,
      outputPath: finalPath,
      maxrateKbps: 4500,
    });
    const media = await new FfprobeMediaProbe(binary('ffprobe')).probe(finalPath);

    expect(existsSync(finalPath)).toBe(true);
    expect(media.sizeBytes).toBe(statSync(finalPath).size);
    expect(Math.abs(media.durationMs - tts.durationMs)).toBeLessThan(150);
    const streams = JSON.parse(
      execFileSync(binary('ffprobe'), [
        '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate', '-of', 'json', finalPath,
      ]).toString(),
    ).streams as Record<string, unknown>[];
    expect(streams).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ codec_type: 'video', codec_name: 'h264', width: 1080, height: 1920, pix_fmt: 'yuv420p', r_frame_rate: '30/1' }),
        expect.objectContaining({ codec_type: 'audio', codec_name: 'aac' }),
      ]),
    );
    // Faststart: the moov atom precedes the media data.
    const bytes = readFileSync(finalPath);
    expect(bytes.indexOf('moov')).toBeGreaterThan(0);
    expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'));
  });
});
