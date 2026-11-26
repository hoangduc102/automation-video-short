import type { AudioLibrary } from '../assets/audio-library.ts';
import type { PipelineConfig } from '../config/config.ts';
import type { Db } from '../db/database.ts';
import type { Logger } from '../logging/logger.ts';
import type { Clock } from '../ports/clock.ts';
import type { LlmClient } from '../ports/llm.ts';
import type { Encoder, MediaProbe, Renderer } from '../ports/media.ts';
import type { RandomSource } from '../ports/random.ts';
import type { SystemProbe } from '../ports/system-probe.ts';
import type { TelegramClient } from '../ports/telegram.ts';
import type { TtsProvider } from '../ports/tts.ts';
import type { RunReport } from './run-report.ts';

/** Ports needed before the configuration is validated (alerts, time, IDs, binary checks). */
export interface CorePorts {
  telegram: TelegramClient;
  clock: Clock;
  random: RandomSource;
  systemProbe: SystemProbe;
}

/** Ports that do the work; production adapters are built from the validated configuration. */
export interface WorkPorts {
  llm: LlmClient;
  tts: TtsProvider;
  renderer: Renderer;
  encoder: Encoder;
  mediaProbe: MediaProbe;
}

/** Every external system `run-once` talks to. */
export type PipelinePorts = CorePorts & WorkPorts;

/** What each pipeline step needs, built once per run after the configuration is valid. */
export interface PipelineContext {
  db: Db;
  config: PipelineConfig;
  /** The licensed music and SFX checked at startup (ADR-0006). */
  audio: AudioLibrary;
  ports: PipelinePorts;
  log: Logger;
  report: RunReport;
}
