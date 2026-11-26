import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { makeCancelSignal, openBrowser, renderMedia, selectComposition, type ChromiumOptions } from '@remotion/renderer';
import type { Clock } from '../ports/clock.ts';
import type { RenderRequest, RenderResult, Renderer } from '../ports/media.ts';
import { CHROME_HEADLESS_SHELL_FILE } from './system.ts';
import { SHORT_COMPOSITION_ID, type ShortProps } from '../../remotion/ShortVideo.tsx';

const ENTRY_POINT = fileURLToPath(new URL('../../remotion/index.ts', import.meta.url));
/**
 * The operator confirmed on 2026-11-18 that this project qualifies for Remotion's Free
 * License (an individual); see node_modules/remotion/LICENSE.md. Silences the license warning.
 */
const REMOTION_LICENSE = 'free-license';
/**
 * Every host name except the local server Remotion serves the bundle from resolves to
 * nothing, so a render can never fetch from the network: fonts, emoji, icons and images
 * must come from the bundle (plan §9).
 */
const OFFLINE_HOST_RULES = 'MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1';

export interface RemotionRendererOptions {
  /** The browser resolved by configuration (CHROMIUM_EXECUTABLE_PATH or the managed one). */
  browserExecutable: string;
  /** CHROMIUM_FLAGS, e.g. `--no-sandbox --disable-gpu` in Docker (ADR-0008). */
  chromiumFlags: readonly string[];
  /** A bundle made by `bundleRemotionProject` (the image's, plan §9); otherwise bundled here. */
  bundleDir?: string;
  clock: Clock;
}

export class RenderTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`render timed out after ${Math.round(timeoutMs / 1000)} s; the browser was killed`);
    this.name = 'RenderTimeoutError';
  }
}

/** Bundles the Remotion project into `outDir`, once per image build (plan §9). */
export async function bundleRemotionProject(outDir: string): Promise<string> {
  return bundle({ entryPoint: ENTRY_POINT, outDir });
}

/**
 * Renders a Render Plan with Remotion into a silent H.264 file; the Encoder adds the mixed
 * audio. The image's prebuilt bundle is used when given, otherwise the project is bundled
 * once per process and reused. Each render opens its own browser with concurrency 1 and
 * network access limited to the bundle server; when the per-video timeout elapses the
 * render is cancelled and the browser process is closed, whatever state it is in (plan §9,
 * §10.2).
 */
export class RemotionRenderer implements Renderer {
  readonly #options: RemotionRendererOptions;
  #serveUrl: Promise<string> | undefined;

  constructor(options: RemotionRendererOptions) {
    this.#options = options;
  }

  async render(request: RenderRequest): Promise<RenderResult> {
    const started = this.#options.clock.now().getTime();
    const serveUrl = await this.#bundle();
    const chromiumOptions: ChromiumOptions = {
      flags: { ...chromiumFlagsRecord(this.#options.chromiumFlags), 'host-resolver-rules': OFFLINE_HOST_RULES },
    };
    const chromeMode = chromeModeFor(this.#options.browserExecutable);
    const browser = await openBrowser('chrome', {
      browserExecutable: this.#options.browserExecutable,
      chromiumOptions,
      chromeMode,
      logLevel: 'warn',
    });
    const { cancelSignal, cancel } = makeCancelSignal();
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        cancel();
        reject(new RenderTimeoutError(request.timeoutMs));
      }, request.timeoutMs);
    });
    try {
      const inputProps: ShortProps = { plan: request.plan };
      const common = {
        serveUrl,
        inputProps,
        puppeteerInstance: browser,
        browserExecutable: this.#options.browserExecutable,
        chromeMode,
        chromiumOptions,
        logLevel: 'warn' as const,
      };
      const render = (async () => {
        const composition = await selectComposition({ ...common, id: SHORT_COMPOSITION_ID });
        await renderMedia({
          ...common,
          composition,
          codec: 'h264',
          outputLocation: request.outputPath,
          muted: true,
          concurrency: 1,
          cancelSignal,
          licenseKey: REMOTION_LICENSE,
        });
      })();
      // A cancelled render rejects on its own; this keeps that rejection from going unhandled.
      render.catch(() => undefined);
      await Promise.race([render, timedOut]);
    } finally {
      clearTimeout(timer);
      await browser.close({ silent: true }).catch(() => undefined);
    }
    return { outputPath: request.outputPath, renderSeconds: (this.#options.clock.now().getTime() - started) / 1000 };
  }

  /** Bundle once and reuse; a failed bundle is forgotten so the next render tries again. */
  #bundle(): Promise<string> {
    const { bundleDir } = this.#options;
    this.#serveUrl ??=
      bundleDir !== undefined
        ? Promise.resolve(bundleDir)
        : bundle({ entryPoint: ENTRY_POINT }).catch((error: unknown) => {
            this.#serveUrl = undefined;
            throw error;
          });
    return this.#serveUrl;
  }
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
