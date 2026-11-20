import type { RandomSource } from '../ports/random.ts';

const RANGE = 2 ** 32;

/** A uniform integer in `[0, n)` from the RandomSource, by rejection sampling (no modulo bias). */
export function randomBelow(random: RandomSource, n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > RANGE) throw new Error(`randomBelow needs an integer in 1..2^32, got ${n}`);
  if (n === 1) return 0;
  const limit = Math.floor(RANGE / n) * n;
  for (;;) {
    const [a, b, c, d] = random.bytes(4);
    const value = ((a! << 24) >>> 0) + (b! << 16) + (c! << 8) + d!;
    if (value < limit) return value % n;
  }
}

/** One element of `items`, uniformly. */
export function pickUniform<T>(random: RandomSource, items: readonly T[]): T {
  if (items.length === 0) throw new Error('pickUniform needs at least one item');
  return items[randomBelow(random, items.length)]!;
}

/** One item, with probability proportional to its positive integer weight. */
export function pickWeighted<T>(random: RandomSource, items: readonly { item: T; weight: number }[]): T {
  const total = items.reduce((sum, { weight }) => sum + weight, 0);
  if (items.length === 0 || total < 1) throw new Error('pickWeighted needs at least one positive weight');
  let ticket = randomBelow(random, total);
  for (const { item, weight } of items) {
    if (ticket < weight) return item;
    ticket -= weight;
  }
  throw new Error('unreachable: the ticket is below the total weight');
}
