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
    final: join(dir, 'final.mp4'),
  };
}
