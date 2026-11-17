import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { TtsProvider, TtsRequest, TtsResult, WordBoundary } from '../../src/ports/tts.ts';

/**
 * Writes a placeholder audio file and evenly spaced word timings at `msPerWord`, scaled by
 * the requested rate, so duration fitting behaves predictably. `failNext` scripts errors.
 */
export class FakeTtsProvider implements TtsProvider {
  readonly requests: TtsRequest[] = [];
  msPerWord = 380;
  readonly #errors: Error[] = [];

  failNext(...errors: Error[]): void {
    this.#errors.push(...errors);
  }

  async synthesize(request: TtsRequest): Promise<TtsResult> {
    this.requests.push(request);
    const error = this.#errors.shift();
    if (error) throw error;
    const words = request.ssml.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean);
    const step = this.msPerWord / (1 + request.ratePct / 100);
    const wordBoundaries: WordBoundary[] = words.map((text, i) => ({
      text,
      offsetMs: Math.round(i * step),
      durationMs: Math.round(step * 0.8),
    }));
    mkdirSync(dirname(request.outputPath), { recursive: true });
    writeFileSync(request.outputPath, 'fake-audio');
    return {
      outputPath: request.outputPath,
      durationMs: Math.round(words.length * step),
      wordBoundaries,
      billedChars: request.ssml.length,
      provider: 'fake-tts',
    };
  }
}
