import { join } from 'node:path';
import { parseVideoId } from '../domain/ids.ts';

/**
 * Work files of one video live in `DATA_DIR/pending/{video_id}/` (ADR-0002, ADR-0008). Paths
 * are always derived, never stored; the Video ID is validated before it touches a path.
 */
export function pendingPaths(dataDir: string, videoId: string) {
  const dir = join(dataDir, 'pending', parseVideoId(videoId));
  return {
    dir,
    narration: join(dir, 'narration.wav'),
    timings: join(dir, 'timings.json'),
    render: join(dir, 'render.mp4'),
    /** Narration, ducked music and SFX after two-pass loudness normalization. */
    mix: join(dir, 'mix.wav'),
    final: join(dir, 'final.mp4'),
    /** 540x960 copy sent to Telegram when final.mp4 exceeds TELEGRAM_MAX_MB. */
    proxy: join(dir, 'proxy.mp4'),
  };
}
