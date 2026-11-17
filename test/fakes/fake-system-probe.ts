import type { SystemProbe } from '../../src/ports/system-probe.ts';

/** Every binary and the browser exist and resources are plentiful unless a test says otherwise. */
export class FakeSystemProbe implements SystemProbe {
  freeMemory = 8000;
  freeDisk = 100;
  /** Commands (bare names or paths) that fail to run. */
  readonly missingExecutables = new Set<string>();
  browserFound = true;

  freeMemoryMb(): number {
    return this.freeMemory;
  }

  freeDiskGb(): number {
    return this.freeDisk;
  }

  canRunExecutable(command: string): boolean {
    return !this.missingExecutables.has(command);
  }

  findBrowser(configuredPath: string | undefined): string | null {
    if (!this.browserFound) return null;
    return configuredPath ?? 'C:/fake/chrome-headless-shell.exe';
  }
}
