/** Machine facts the pipeline checks before work: free resources and required binaries. */
export interface SystemProbe {
  freeMemoryMb(): number;
  /** Free space on the volume that holds `directory`. */
  freeDiskGb(directory: string): number;
  /** True when `command` (a bare name on PATH or a path) runs and exits 0 with `-version`. */
  canRunExecutable(command: string): boolean;
  /**
   * Resolves the headless browser used by the Renderer: `configuredPath` when set,
   * otherwise the renderer-managed browser. Returns null when none is found.
   */
  findBrowser(configuredPath: string | undefined): string | null;
}
