import type { RandomSource } from '../../src/ports/random.ts';

/** Deterministic RandomSource: a seeded xorshift stream, or an explicit byte script. */
export class FakeRandomSource implements RandomSource {
  #state: number;
  #script: number[];

  constructor(seed = 1, script: number[] = []) {
    this.#state = seed >>> 0 || 1;
    this.#script = [...script];
  }

  /** Queues exact bytes to be returned before the seeded stream resumes. */
  enqueue(bytes: number[]): void {
    this.#script.push(...bytes);
  }

  bytes(length: number): Uint8Array {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      out[i] = this.#script.length > 0 ? this.#script.shift()! & 0xff : this.#next();
    }
    return out;
  }

  #next(): number {
    let x = this.#state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.#state = x >>> 0;
    return this.#state & 0xff;
  }
}
