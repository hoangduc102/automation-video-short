import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AzureTtsProvider } from '../../src/adapters/azure-tts.ts';
import { TtsError } from '../../src/ports/tts.ts';

/**
 * Adapter contract test against the real Azure Speech service (spec: secondary suites).
 * Opt-in: runs only with CONTRACT_AZURE=1 and AZURE_SPEECH_KEY and AZURE_SPEECH_REGION set
 * in the shell (never read from .env here), e.g.
 * `CONTRACT_AZURE=1 npx vitest run test/contract/azure.test.ts`. AZURE_VOICE picks the voice
 * (default en-US-AndrewNeural). Each run synthesizes about 200 characters of the F0 allowance.
 */
const enabled = process.env.CONTRACT_AZURE === '1';
const key = (process.env.AZURE_SPEECH_KEY ?? '').trim();
const region = (process.env.AZURE_SPEECH_REGION ?? '').trim();
const voice = process.env.AZURE_VOICE ?? 'en-US-AndrewNeural';
const segments = ['Nobody buys the third plan, and that is the point.', 'People compare the middle plan against it & pick it.'];

describe.skipIf(!enabled)('Azure Speech synthesis contract', () => {
  const dir = mkdtempSync(join(tmpdir(), 'azure-contract-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  beforeAll(() => {
    if (key === '' || region === '') throw new Error('CONTRACT_AZURE=1 needs AZURE_SPEECH_KEY and AZURE_SPEECH_REGION in this shell');
  });

  it('returns WAV audio, word timings in milliseconds and each segment’s start, with the pause between them', async () => {
    const outputPath = join(dir, 'narration.wav');
    const result = await new AzureTtsProvider({ key, region, voice }).synthesize({ segments, pauseMs: 400, ratePct: 8, outputPath });

    expect(readFileSync(outputPath).subarray(0, 4).toString('ascii')).toBe('RIFF');
    // About 20 words at roughly 2.6 words per second.
    expect(result.durationMs).toBeGreaterThan(3_000);
    expect(result.durationMs).toBeLessThan(15_000);
    // Words only: no punctuation boundaries, and "&" arrives as text, not markup.
    expect(result.wordBoundaries.map((word) => word.text).slice(0, 3)).toEqual(['Nobody', 'buys', 'the']);
    expect(result.wordBoundaries.every((word) => /\w/.test(word.text))).toBe(true);
    const offsets = result.wordBoundaries.map((word) => word.offsetMs);
    expect(offsets).toEqual([...offsets].sort((a, b) => a - b));
    expect(offsets.at(-1)!).toBeLessThan(result.durationMs);
    expect(result.segmentStartsMs).toHaveLength(2);
    const lastWordOfHook = result.wordBoundaries.find((word) => word.text === 'point')!;
    // The second segment starts at least the 400 ms break after the hook's last word ends.
    expect(result.segmentStartsMs[1]! - (lastWordOfHook.offsetMs + lastWordOfHook.durationMs)).toBeGreaterThanOrEqual(350);
    expect(result.billedChars).toBe(segments.join(' ').length);
    expect(result.provider).toBe(`azure:${voice}`);
  });

  it('speaks a faster rate in less time', async () => {
    const provider = new AzureTtsProvider({ key, region, voice });
    const slow = await provider.synthesize({ segments, pauseMs: 250, ratePct: 4, outputPath: join(dir, 'slow.wav') });
    const fast = await provider.synthesize({ segments, pauseMs: 250, ratePct: 12, outputPath: join(dir, 'fast.wav') });

    expect(fast.durationMs).toBeLessThan(slow.durationMs);
  });

  it('rejects a wrong key as an auth error, which is never retried', async () => {
    const provider = new AzureTtsProvider({ key: '0'.repeat(32), region, voice });

    const error = await provider.synthesize({ segments, pauseMs: 250, ratePct: 8, outputPath: join(dir, 'x.wav') }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(TtsError);
    expect((error as TtsError).kind).toBe('auth');
  });
});
