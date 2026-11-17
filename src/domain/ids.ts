import type { RandomSource } from '../ports/random.ts';

/** Lowercase Crockford base32: digits plus a–z without i, l, o, u (ADR-0004). */
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
const ID_LENGTH = 12;
const VIDEO_ID_PATTERN = /^[0-9a-hjkmnp-tv-z]{12}$/;

export class InvalidVideoIdError extends Error {
  constructor(input: string) {
    super(`Invalid Video ID: ${JSON.stringify(input.slice(0, 40))}`);
    this.name = 'InvalidVideoIdError';
  }
}

function generate(random: RandomSource): string {
  // 256 is a multiple of 32, so `byte & 31` is unbiased.
  const bytes = random.bytes(ID_LENGTH);
  let out = '';
  for (const byte of bytes) out += ALPHABET[byte & 31];
  return out;
}

export function generateVideoId(random: RandomSource): string {
  return generate(random);
}

export function generateCallbackNonce(random: RandomSource): string {
  return generate(random);
}

/** Validates a Video ID that arrived from outside (CLI argument, `ref:` line) before any use. */
export function parseVideoId(input: string): string {
  if (!VIDEO_ID_PATTERN.test(input)) throw new InvalidVideoIdError(input);
  return input;
}
