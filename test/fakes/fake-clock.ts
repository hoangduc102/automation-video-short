import type { Clock } from '../../src/ports/clock.ts';

/** Clock frozen at a given instant until advanced; `sleep` advances it at once. */
export class FakeClock implements Clock {
  #now: Date;
  /** Every `sleep` duration, in order. */
  readonly sleeps: number[] = [];

  constructor(iso = '2026-11-18T03:00:00.000Z') {
    this.#now = new Date(iso);
  }

  now(): Date {
    return new Date(this.#now);
  }

  set(iso: string): void {
    this.#now = new Date(iso);
  }

  advanceMs(ms: number): void {
    this.#now = new Date(this.#now.getTime() + ms);
  }

  async sleep(ms: number): Promise<void> {
    this.sleeps.push(ms);
    this.advanceMs(ms);
  }
}
