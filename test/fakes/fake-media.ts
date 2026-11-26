import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  EncodeRequest,
  Encoder,
  MediaInfo,
  MediaProbe,
  MixRequest,
  ProxyRequest,
  RenderRequest,
  RenderResult,
  Renderer,
} from '../../src/ports/media.ts';

function touch(path: string, bytes: number): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.alloc(bytes));
}

/** Writes a placeholder file per render; `failNext` scripts errors (timeouts, crashes). */
export class FakeRenderer implements Renderer {
  readonly requests: RenderRequest[] = [];
  readonly #errors: Error[] = [];

  failNext(...errors: Error[]): void {
    this.#errors.push(...errors);
  }

  async render(request: RenderRequest): Promise<RenderResult> {
    this.requests.push(request);
    const error = this.#errors.shift();
    if (error) throw error;
    touch(request.outputPath, 1024);
    return { outputPath: request.outputPath, renderSeconds: 42 };
  }
}

/**
 * Writes placeholder outputs of `encodedBytes` so size rules can be exercised;
 * `nextEncodesWrite` scripts the sizes of the next encodes, one per call.
 */
export class FakeEncoder implements Encoder {
  readonly mixes: MixRequest[] = [];
  readonly encodes: EncodeRequest[] = [];
  readonly proxies: ProxyRequest[] = [];
  encodedBytes = 10 * 1024 * 1024;
  readonly #nextSizes: number[] = [];
  readonly #errors: Error[] = [];

  nextEncodesWrite(...bytes: number[]): void {
    this.#nextSizes.push(...bytes);
  }

  /** The next mix fails with each error in turn. */
  failNextMix(...errors: Error[]): void {
    this.#errors.push(...errors);
  }

  async mixAudio(request: MixRequest): Promise<void> {
    this.mixes.push(request);
    const error = this.#errors.shift();
    if (error) throw error;
    touch(request.outputPath, 1024);
  }

  async encode(request: EncodeRequest): Promise<void> {
    this.encodes.push(request);
    touch(request.outputPath, this.#nextSizes.shift() ?? this.encodedBytes);
  }

  async makeProxy(request: ProxyRequest): Promise<void> {
    this.proxies.push(request);
    touch(request.outputPath, 1024 * 1024);
  }
}

/** Reports the real file size and a scripted duration (default 35 s). */
export class FakeMediaProbe implements MediaProbe {
  durationMs = 35_000;

  async probe(path: string): Promise<MediaInfo> {
    return { durationMs: this.durationMs, sizeBytes: statSync(path).size };
  }
}
