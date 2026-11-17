import { describe, expect, it } from 'vitest';
import { generateCallbackNonce, generateVideoId, parseVideoId } from '../src/domain/ids.ts';
import { FakeRandomSource } from './fakes/fake-random.ts';

describe('Video ID and Callback Nonce', () => {
  it('maps random bytes onto 12 lowercase Crockford base32 characters', () => {
    // Bytes 0..11 select alphabet positions 0..11: "0123456789ab".
    const random = new FakeRandomSource(1, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(generateVideoId(random)).toBe('0123456789ab');
  });

  it('skips i, l, o and u and wraps bytes modulo 32', () => {
    // Positions 18, 20, 22, 27, 31 are j, m, p, v, z; 32 wraps to 0, 255 to 31.
    const random = new FakeRandomSource(1, [18, 20, 22, 27, 31, 32, 255, 17, 19, 21, 26, 28]);
    expect(generateCallbackNonce(random)).toBe('jmpvz0zhkntw');
  });

  it('produces IDs that pass external validation', () => {
    const random = new FakeRandomSource(42);
    for (let i = 0; i < 200; i++) {
      const id = generateVideoId(random);
      expect(parseVideoId(id)).toBe(id);
    }
  });

  it.each([
    ['too short', '0123456789a'],
    ['too long', '0123456789abc'],
    ['uppercase', '0123456789AB'],
    ['excluded letter i', '0123456789ai'],
    ['excluded letter l', 'l123456789ab'],
    ['excluded letter o', '0123456789ao'],
    ['excluded letter u', 'u123456789ab'],
    ['path traversal', '../../etc/pa'],
    ['leading hyphen', '-123456789ab'],
    ['trailing newline', '0123456789ab\n'],
  ])('rejects an external Video ID that is %s', (_label, input) => {
    expect(() => parseVideoId(input)).toThrow(/Invalid Video ID/);
  });
});
