import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { TtsProvider, TtsRequest, TtsResult, WordBoundary } from '../../ports/tts.ts';

const SAMPLE_RATE = 24_000;
/** About 2.6 words per second at +8%, the plan's WPM_BASE (plan §7.3). */
const MS_PER_WORD_AT_NORMAL_RATE = 415;

/**
 * Walking-skeleton stand-in for Azure TTS (ticket 02): writes a silent 16-bit mono WAV whose
 * length matches the word count, with evenly spaced Word Boundaries. Ticket 10 replaces it
 * with the locked Channel Voice.
 */
export class SilentTtsProvider implements TtsProvider {
  async synthesize(request: TtsRequest): Promise<TtsResult> {
    const words = request.ssml.replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean);
    const step = MS_PER_WORD_AT_NORMAL_RATE / (1 + request.ratePct / 100);
    const durationMs = Math.max(1000, Math.round(words.length * step));
    const wordBoundaries: WordBoundary[] = words.map((text, i) => ({
      text,
      offsetMs: Math.round(i * step),
      durationMs: Math.round(step * 0.8),
    }));
    mkdirSync(dirname(request.outputPath), { recursive: true });
    writeFileSync(request.outputPath, silentWav(durationMs));
    return { outputPath: request.outputPath, durationMs, wordBoundaries, billedChars: 0, provider: 'silent-dev' };
  }
}

function silentWav(durationMs: number): Buffer {
  const samples = Math.round((SAMPLE_RATE * durationMs) / 1000);
  const dataBytes = samples * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);
  return Buffer.concat([header, Buffer.alloc(dataBytes)]);
}
