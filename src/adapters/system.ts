import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, statfsSync } from 'node:fs';
import { freemem } from 'node:os';
import { join } from 'node:path';
import type { Clock } from '../ports/clock.ts';
import type { RandomSource } from '../ports/random.ts';
import type { SystemProbe } from '../ports/system-probe.ts';

export const systemClock: Clock = {
  now: () => new Date(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** Cryptographic randomness, as ADR-0004 requires for Video IDs and Callback Nonces. */
export const cryptoRandomSource: RandomSource = { bytes: (length) => new Uint8Array(randomBytes(length)) };

const GIB = 1024 ** 3;

export class NodeSystemProbe implements SystemProbe {
  readonly #projectRoot: string;

  constructor(projectRoot: string) {
    this.#projectRoot = projectRoot;
  }

  freeMemoryMb(): number {
    return Math.floor(freemem() / 1024 / 1024);
  }

  freeDiskGb(directory: string): number {
    const stats = statfsSync(directory);
    return (stats.bavail * stats.bsize) / GIB;
  }

  canRunExecutable(command: string): boolean {
    const result = spawnSync(command, ['-version'], { stdio: 'ignore', timeout: 15_000, windowsHide: true });
    return result.error === undefined && result.status === 0;
  }

  /**
   * The configured path when it exists; otherwise Remotion's managed Chrome Headless Shell
   * under `node_modules/.remotion/` (ADR-0008: empty CHROMIUM_EXECUTABLE_PATH on Windows).
   */
  findBrowser(configuredPath: string | undefined): string | null {
    if (configuredPath !== undefined) return existsSync(configuredPath) ? configuredPath : null;
    const root = join(this.#projectRoot, 'node_modules', '.remotion', 'chrome-headless-shell');
    return findFile(root, CHROME_HEADLESS_SHELL_FILE, 4);
  }
}

/** File name of Remotion's managed Chrome Headless Shell binary. */
export const CHROME_HEADLESS_SHELL_FILE = /^chrome-headless-shell(\.exe)?$/i;

function findFile(directory: string, name: RegExp, depth: number): string | null {
  if (depth < 0 || !existsSync(directory)) return null;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isFile() && name.test(entry.name)) return path;
    if (entry.isDirectory()) {
      const found = findFile(path, name, depth - 1);
      if (found !== null) return found;
    }
  }
  return null;
}
