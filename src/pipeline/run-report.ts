import type { Clock } from '../ports/clock.ts';
import { escapeHtml } from '../telegram/html.ts';

/**
 * Collects what one run did for the Telegram run report: the video, its final state and the
 * time each step took (thin version of story 102; RAM, disk and models arrive in ticket 18).
 */
export class RunReport {
  readonly #clock: Clock;
  readonly #startedAt: Date;
  readonly #steps: { name: string; ms: number }[] = [];
  readonly #notes: string[] = [];
  #video: { id: string; state: string } | undefined;

  constructor(clock: Clock) {
    this.#clock = clock;
    this.#startedAt = clock.now();
  }

  /** Runs `work` as a named step and records how long it took, even when it throws. */
  async step<T>(name: string, work: () => T | Promise<T>): Promise<T> {
    const started = this.#clock.now().getTime();
    try {
      return await work();
    } finally {
      this.#steps.push({ name, ms: this.#clock.now().getTime() - started });
    }
  }

  video(id: string, state: string): void {
    this.#video = { id, state };
  }

  note(text: string): void {
    this.#notes.push(text);
  }

  format(): string {
    const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
    const total = seconds(this.#clock.now().getTime() - this.#startedAt.getTime());
    const lines = [
      this.#video === undefined
        ? '<b>run-once</b> · không có việc'
        : `<b>run-once</b> · video <code>${escapeHtml(this.#video.id)}</code> → <b>${escapeHtml(this.#video.state)}</b>`,
    ];
    if (this.#steps.length > 0) {
      lines.push(`Bước: ${this.#steps.map((step) => `${escapeHtml(step.name)} ${seconds(step.ms)}`).join(' · ')}`);
    }
    for (const note of this.#notes) lines.push(escapeHtml(note));
    lines.push(`Thời gian chạy: ${total}`);
    return lines.join('\n');
  }
}
