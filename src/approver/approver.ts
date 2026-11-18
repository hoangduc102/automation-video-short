import { loadApproverConfig, type ApproverConfig } from '../config/config.ts';
import type { Env } from '../config/env-reader.ts';
import { databaseFile, openDatabase, type Db } from '../db/database.ts';
import { transitionVideoState } from '../db/video-state-store.ts';
import { findVideoByNonce, setColumns, type VideoRecord } from '../db/videos.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import type { VideoState } from '../domain/video-states.ts';
import { GateAction, parseCallbackData } from '../gates/callback-data.ts';
import { createLogger, secretsFromEnv, type LogSink, type Logger } from '../logging/logger.ts';
import { ExitCode, exitOnConfigError } from '../process/exit-codes.ts';
import type { Clock } from '../ports/clock.ts';
import type { TelegramClient, TelegramUpdate, UpdateBatch } from '../ports/telegram.ts';
import type { YouTubeClient } from '../ports/youtube.ts';
import { publishVideo } from './publish.ts';

export const EXPIRED_BUTTON = 'Nút đã hết hạn';

export interface ApproverPorts {
  telegram: TelegramClient;
  clock: Clock;
  youtube: YouTubeClient;
}

export interface ApproverDeps {
  env: Env;
  ports: ApproverPorts;
  logSink: LogSink;
}

export interface Approver {
  /** Handles one Telegram update; never throws for a bad or foreign update. */
  handleUpdate(update: TelegramUpdate): Promise<void>;
  close(): void;
}

interface ButtonAction {
  /** The only state in which the button is still valid. */
  from: VideoState;
  to: VideoState;
  answer: string;
  /** Extra columns set in the same transaction as the CAS. */
  set?: Record<string, string>;
  /** Work after the decision is recorded and acknowledged. */
  after?: (video: VideoRecord) => Promise<void>;
}

/**
 * Validates configuration and migrates the database, then returns the approver core. Throws
 * ConfigError when the configuration is invalid.
 */
export function openApprover(deps: ApproverDeps): Approver {
  const log = createLogger({ sink: deps.logSink, clock: deps.ports.clock, secrets: secretsFromEnv(deps.env) });
  const config = loadApproverConfig(deps.env);
  const db = openDatabase(databaseFile(config.dataDir));
  return new ApproverCore(db, config, deps.ports, log);
}

class ApproverCore implements Approver {
  readonly #db: Db;
  readonly #config: ApproverConfig;
  readonly #ports: ApproverPorts;
  readonly #log: Logger;
  readonly #actions: Record<string, ButtonAction>;

  constructor(db: Db, config: ApproverConfig, ports: ApproverPorts, log: Logger) {
    this.#db = db;
    this.#config = config;
    this.#ports = ports;
    this.#log = log;
    this.#actions = {
      [GateAction.APPROVE_SCRIPT]: { from: 'SCRIPT_REVIEW', to: 'SCRIPT_APPROVED', answer: 'Đã duyệt kịch bản' },
      // Topic cooldown and blocking on rejection arrive with ticket 08.
      [GateAction.REJECT_SCRIPT]: { from: 'SCRIPT_REVIEW', to: 'SCRIPT_REJECTED', answer: 'Đã loại kịch bản' },
      [GateAction.PUBLISH_NOW]: {
        from: 'VIDEO_REVIEW',
        to: 'APPROVED',
        answer: 'Đã duyệt, đang đăng công khai…',
        set: { privacy_requested: 'public' },
        after: (video) =>
          publishVideo(
            {
              db: this.#db,
              config: this.#config,
              clock: this.#ports.clock,
              telegram: this.#ports.telegram,
              youtube: this.#ports.youtube,
              log: this.#log,
            },
            video.id,
          ),
      },
    };
  }

  async handleUpdate(update: TelegramUpdate): Promise<void> {
    if (!this.#isOperator(update)) {
      this.#log.warn(`ignored update ${update.updateId} from chat ${update.chat.id}, user ${update.from.id}`);
      return;
    }
    // Edit Sheet replies arrive with ticket 08.
    if (update.kind !== 'callback_query') return;

    const parsed = parseCallbackData(update.data);
    const action = parsed ? this.#actions[parsed.action] : undefined;
    const video = parsed ? findVideoByNonce(this.#db, parsed.nonce) : undefined;
    if (!action || !video || video.state !== action.from || !this.#decide(video, action)) {
      await this.#answer(update.callbackQueryId, EXPIRED_BUTTON);
      return;
    }

    await this.#answer(update.callbackQueryId, action.answer);
    if (video.tg_message_id !== null) {
      await this.#removeButtons(video.tg_message_id);
    }
    await action.after?.(video);
  }

  close(): void {
    this.#db.close();
  }

  #isOperator(update: TelegramUpdate): boolean {
    return update.chat.id === this.#config.telegram.chatId && this.#config.telegram.allowedUserIds.includes(update.from.id);
  }

  /** CAS plus the nonce cleared, so the same button can never act twice (ADR-0004). */
  #decide(video: VideoRecord, action: ButtonAction): boolean {
    const db = this.#db;
    return writeTransaction(db, () => {
      if (!transitionVideoState(db, this.#ports.clock, { videoId: video.id, from: action.from, to: action.to })) return false;
      setColumns(db, video.id, { ...action.set, callback_nonce: null });
      return true;
    });
  }

  async #answer(callbackQueryId: string, text: string): Promise<void> {
    try {
      await this.#ports.telegram.answerCallbackQuery({ callbackQueryId, text });
    } catch (error) {
      this.#log.error('answerCallbackQuery failed', error);
    }
  }

  async #removeButtons(messageId: number): Promise<void> {
    try {
      await this.#ports.telegram.editReplyMarkup({ chatId: this.#config.telegram.chatId, messageId });
    } catch (error) {
      this.#log.error(`could not remove the buttons of message ${messageId}`, error);
    }
  }
}

/** How long one long-polling request waits for updates. */
const POLL_TIMEOUT_SECONDS = 30;
/** Pause after a failed poll so a network outage does not spin. */
const POLL_RETRY_MS = 5000;

/**
 * The long-running `approver` process: long-polls Telegram and hands each update to
 * `handleUpdate`, in order, until stopped. The heartbeat arrives with ticket 18.
 */
export async function runApprover(deps: ApproverDeps & { signal: AbortSignal }): Promise<ExitCode> {
  const log = createLogger({ sink: deps.logSink, clock: deps.ports.clock, secrets: secretsFromEnv(deps.env) });
  let approver: Approver;
  try {
    approver = openApprover(deps);
  } catch (error) {
    return exitOnConfigError(log, error);
  }
  log.info('approver started');
  try {
    let offset: number | undefined;
    while (!deps.signal.aborted) {
      let batch: UpdateBatch;
      try {
        batch = await deps.ports.telegram.getUpdates({
          ...(offset === undefined ? {} : { offset }),
          timeoutSeconds: POLL_TIMEOUT_SECONDS,
        });
      } catch (error) {
        log.error('getUpdates failed; retrying', error);
        await sleep(POLL_RETRY_MS, deps.signal);
        continue;
      }
      for (const update of batch.updates) {
        try {
          await approver.handleUpdate(update);
        } catch (error) {
          log.error(`update ${update.updateId} failed`, error);
        }
      }
      // Advance past every returned update, handled or not; replays are harmless (CAS).
      offset = batch.nextOffset ?? offset;
    }
    log.info('approver stopped');
    return ExitCode.OK;
  } finally {
    approver.close();
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });
}
