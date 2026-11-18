import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { makeCancelSignal, renderMedia, selectComposition } from '@remotion/renderer';
import type { Script } from '../domain/script.ts';
import type { Clock } from '../ports/clock.ts';
import type { RenderRequest, RenderResult, Renderer } from '../ports/media.ts';
import { CHROME_HEADLESS_SHELL_FILE } from './system.ts';
import { SKELETON_COMPOSITION_ID, type SkeletonProps } from '../../remotion/SkeletonScene.tsx';

const ENTRY_POINT = fileURLToPath(new URL('../../remotion/index.ts', import.meta.url));
const FPS = 30;
/**
 * The operator confirmed on 2026-11-18 that this project qualifies for Remotion's Free
 * License (an individual); see node_modules/remotion/LICENSE.md. Silences the license warning.
 */
const REMOTION_LICENSE = 'free-license';

export interface RemotionRendererOptions {
  /** The browser resolved by configuration (CHROMIUM_EXECUTABLE_PATH or the managed one). */
  browserExecutable: string;
  /** CHROMIUM_FLAGS, e.g. `--no-sandbox --disable-gpu` in Docker (ADR-0008). */
  chromiumFlags: readonly string[];
  /** A bundle made by `bundleRemotionProject` (the image's, plan §9); otherwise bundled here. */
  bundleDir?: string;
  clock: Clock;
}

/** Bundles the Remotion project into `outDir`, once per image build (plan §9). */
export async function bundleRemotionProject(outDir: string): Promise<string> {
  return bundle({ entryPoint: ENTRY_POINT, outDir });
}

/**
 * Renders the walking-skeleton composition with Remotion: the image's prebuilt bundle is
 * used when given, otherwise the project is bundled once per process and reused.
 * Concurrency is 1, and the per-video timeout cancels the render, which closes the browser (plan §9, §10.2). The output is a silent H.264 file; the Encoder adds
 * the narration.
 */
export class RemotionRenderer implements Renderer {
  readonly #options: RemotionRendererOptions;
  #serveUrl: Promise<string> | undefined;

  constructor(options: RemotionRendererOptions) {
    this.#options = options;
  }

  async render(request: RenderRequest): Promise<RenderResult> {
    const started = this.#options.clock.now().getTime();
    // Bundle once and reuse; a failed bundle is forgotten so the next render tries again.
    const { bundleDir } = this.#options;
    this.#serveUrl ??=
      bundleDir !== undefined
        ? Promise.resolve(bundleDir)
        : bundle({ entryPoint: ENTRY_POINT }).catch((error: unknown) => {
            this.#serveUrl = undefined;
            throw error;
          });
    const serveUrl = await this.#serveUrl;
    const inputProps = skeletonProps(request);
    const { cancelSignal, cancel } = makeCancelSignal();
    const timer = setTimeout(cancel, request.timeoutMs);
    try {
      const common = {
        serveUrl,
        inputProps,
        browserExecutable: this.#options.browserExecutable,
        chromeMode: chromeModeFor(this.#options.browserExecutable),
        chromiumOptions: { flags: chromiumFlagsRecord(this.#options.chromiumFlags) },
      };
      const composition = await selectComposition({ ...common, id: SKELETON_COMPOSITION_ID });
      await renderMedia({
        ...common,
        composition,
        codec: 'h264',
        outputLocation: request.outputPath,
        muted: true,
        concurrency: 1,
        cancelSignal,
        logLevel: 'warn',
        licenseKey: REMOTION_LICENSE,
      });
    } finally {
      clearTimeout(timer);
    }
    return { outputPath: request.outputPath, renderSeconds: (this.#options.clock.now().getTime() - started) / 1000 };
  }
}

function skeletonProps(request: RenderRequest): SkeletonProps {
  const script = request.script as Script;
  const timings = request.timings as { durationMs: number };
  return {
    title: script.title,
    hook: script.hook,
    headlines: script.scenes.map((scene) => scene.headline),
    durationInFrames: Math.max(1, Math.ceil((timings.durationMs / 1000) * FPS)),
  };
}

/**
 * Remotion's default mode targets Chrome Headless Shell (the managed browser on Windows) and
 * launches it with `--headless=old`. Any other browser, such as the image's full
 * `/usr/bin/chromium` (ADR-0008), runs in Chrome's new headless mode, the one Chrome
 * supports for full builds; the P1 smoke test renders in this mode.
 */
function chromeModeFor(browserExecutable: string): 'headless-shell' | 'chrome-for-testing' {
  return CHROME_HEADLESS_SHELL_FILE.test(basename(browserExecutable)) ? 'headless-shell' : 'chrome-for-testing';
}

/** `--no-sandbox --disable-gpu` → `{ 'no-sandbox': true, 'disable-gpu': true }`. */
function chromiumFlagsRecord(flags: readonly string[]): Record<string, string | boolean> {
  const record: Record<string, string | boolean> = {};
  for (const flag of flags) {
    const [name, value] = flag.replace(/^--/, '').split('=', 2);
    if (name) record[name] = value ?? true;
  }
  return record;
}
