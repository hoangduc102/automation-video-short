import { loadApproverConfig, type ApproverConfig } from '../config/config.ts';
import type { Env } from '../config/env-reader.ts';
import { databaseFile, openDatabase, type Db } from '../db/database.ts';
import { transitionVideoState } from '../db/video-state-store.ts';
import {
  findVideoByNonce,
  getVideo,
  recordVideoError,
  releaseTopicAfterRejection,
  rotateNonce,
  setColumns,
  type VideoRecord,
} from '../db/videos.ts';
import { writeTransaction } from '../db/write-transaction.ts';
import type { VideoState } from '../domain/video-states.ts';
import { GateAction, parseCallbackData } from '../gates/callback-data.ts';
import { sendGate1Message } from '../gates/gate1.ts';
import { createLogger, secretsFromEnv, type LogSink, type Logger } from '../logging/logger.ts';
import { ExitCode, exitOnConfigError } from '../process/exit-codes.ts';
import type { Clock } from '../ports/clock.ts';
import type { LlmClient } from '../ports/llm.ts';
import type { RandomSource } from '../ports/random.ts';
import type { CallbackQueryUpdate, MessageUpdate, TelegramClient, TelegramUpdate, UpdateBatch } from '../ports/telegram.ts';
import type { YouTubeClient } from '../ports/youtube.ts';
import { escapeHtml } from '../telegram/html.ts';
import { publishVideo, type PublishDeps } from './publish.ts';
import { handleEditReply, recordEditMetrics, sendEditSheet, type EditDeps } from './script-edit.ts';

interface Decision {
  video: VideoRecord;
  action: ButtonAction;
  answer: string;
}


export const EXPIRED_BUTTON = 'Nút đã hết hạn';
export const FAILED_BUTTON = 'Có lỗi khi ghi nhận, hãy bấm lại';

export interface ApproverPorts {
  telegram: TelegramClient;
  clock: Clock;
  /** Callback Nonces of the Gate 1 messages an accepted edit resends (ADR-0004). */
  random: RandomSource;
  /** Builds the LLM client that verifies Gate 1 edits with Layer 2 (ADR-0001 §3). */
  llm: (config: ApproverConfig) => LlmClient;
  /** Builds the client bound to the token of `config.youtube.uploadTarget` (ADR-0013). */
  youtube: (config: ApproverConfig) => YouTubeClient;
}

export interface ApproverDeps {
  env: Env;
  ports: ApproverPorts;
  logSink: LogSink;
}

export interface Approver {
  /**
   * Handles one Telegram update and never throws. Slow work a decision starts (an upload)
   * runs in the background, one job at a time, so long polling is never blocked.
   */
  handleUpdate(update: TelegramUpdate): Promise<void>;
  /** Resolves when every background job started so far has finished. */
  settled(): Promise<void>;
  close(): void;
}

interface ButtonAction {
  /** The only state in which the button is still valid. */
  from: VideoState;
  to: VideoState;
  answer: string;
  /** Work in the same transaction as the CAS; may return the answer to show instead. */
  apply?: (video: VideoRecord) => string | void;
  /** Background work after the decision is recorded and acknowledged. */
  after?: (video: VideoRecord) => Promise<void>;
}

/**
 * Validates configuration, migrates the database and recovers uploads a previous approver
 * process left unfinished, then returns the approver core. Throws ConfigError when the
 * configuration is invalid.
 */
export async function openApprover(deps: ApproverDeps): Promise<Approver> {
  const log = createLogger({ sink: deps.logSink, clock: deps.ports.clock, secrets: secretsFromEnv(deps.env) });
  const config = loadApproverConfig(deps.env);
  const db = openDatabase(databaseFile(config.dataDir));
  const core = new ApproverCore(db, config, deps.ports, log);
  await core.recoverInterruptedUploads();
  return core;
}

class ApproverCore implements Approver {
  readonly #db: Db;
  readonly #config: ApproverConfig;
  readonly #ports: ApproverPorts;
  readonly #youtube: YouTubeClient;
  readonly #llm: LlmClient;
  readonly #log: Logger;
  readonly #actions: Record<string, ButtonAction>;
  #background: Promise<void> = Promise.resolve();

  constructor(db: Db, config: ApproverConfig, ports: ApproverPorts, log: Logger) {
    this.#db = db;
    this.#config = config;
    this.#ports = ports;
    this.#youtube = ports.youtube(config);
    this.#llm = ports.llm(config);
    this.#log = log;
    this.#actions = {
      [GateAction.APPROVE_SCRIPT]: {
        from: 'SCRIPT_REVIEW',
        to: 'SCRIPT_APPROVED',
        answer: 'Đã duyệt kịch bản',
        // Recomputed at every approval, so the last one counts (ADR-0015 §2).
        apply: (video) => recordEditMetrics(this.#db, video.id),
      },
      [GateAction.REJECT_SCRIPT]: {
        from: 'SCRIPT_REVIEW',
        to: 'SCRIPT_REJECTED',
        answer: 'Đã loại kịch bản',
        apply: (video) => this.#releaseRejectedTopic(video),
      },
      [GateAction.PUBLISH_NOW]: {
        from: 'VIDEO_REVIEW',
        to: 'APPROVED',
        answer: 'Đã duyệt, đang đăng công khai…',
        apply: (video) => setColumns(this.#db, video.id, { privacy_requested: 'public' }),
        after: (video) => publishVideo(this.#publishDeps(), video.id),
      },
      [GateAction.RETURN_TO_SCRIPT_REVIEW]: {
        from: 'TTS_DONE',
        to: 'SCRIPT_REVIEW',
        answer: 'Đã đưa kịch bản về Cổng 1; đang gửi Edit Sheet…',
        // A fresh nonce for the Gate 1 buttons; the bucket and Topic stay (ADR-0001 §1, ADR-0011 §1).
        apply: (video) => void rotateNonce(this.#db, this.#ports.random, video.id),
        after: (video) => this.#resendGate1(video.id),
      },
    };
  }

  async handleUpdate(update: TelegramUpdate): Promise<void> {
    if (!this.#isOperator(update)) {
      this.#log.warn(`ignored update ${update.updateId} from chat ${update.chat.id}, user ${update.from.id}`);
      return;
    }
    if (update.kind === 'message') return this.#onMessage(update);
    const pressed = parseCallbackData(update.data);
    if (pressed?.action === GateAction.EDIT_SCRIPT) return this.#onEditPress(update, pressed.nonce);

    let decided: Decision | null;
    try {
      decided = this.#decideFromButton(update.data);
    } catch (error) {
      // The decision was not recorded (its transaction rolled back): say so, never stay silent.
      this.#log.error(`could not record the press in update ${update.updateId}`, error);
      await this.#answer(update.callbackQueryId, FAILED_BUTTON);
      return;
    }
    if (decided === null) {
      await this.#answer(update.callbackQueryId, EXPIRED_BUTTON);
      return;
    }

    const { video, action, answer } = decided;
    await this.#answer(update.callbackQueryId, answer);
    if (video.tg_message_id !== null) {
      await this.#removeButtons(video.tg_message_id);
    }
    if (action.after) {
      const after = action.after;
      this.#enqueue(`after ${action.to} of ${video.id}`, () => after(video));
    }
  }

  /** Edit at Gate 1: sends the Edit Sheet while the nonce is current; changes no state. */
  async #onEditPress(update: CallbackQueryUpdate, nonce: string): Promise<void> {
    let video: VideoRecord | undefined;
    try {
      video = findVideoByNonce(this.#db, nonce);
    } catch (error) {
      this.#log.error(`could not look up the Edit press in update ${update.updateId}`, error);
      await this.#answer(update.callbackQueryId, FAILED_BUTTON);
      return;
    }
    if (!video || video.state !== 'SCRIPT_REVIEW') {
      await this.#answer(update.callbackQueryId, EXPIRED_BUTTON);
      return;
    }
    await this.#answer(update.callbackQueryId, 'Đang gửi Edit Sheet…');
    try {
      await sendEditSheet(this.#editDeps(), video);
    } catch (error) {
      this.#log.error(`could not send the Edit Sheet of ${video.id}`, error);
      await this.#notify(`Không gửi được Edit Sheet của <code>${escapeHtml(video.id)}</code>; hãy bấm Sửa lại.`);
    }
  }

  /** Replies to an Edit Sheet or a Gate 1 message carry a Gate 1 edit (ADR-0010). */
  async #onMessage(update: MessageUpdate): Promise<void> {
    try {
      await handleEditReply(this.#editDeps(), update);
    } catch (error) {
      // A database failure: nothing was applied (the edit is one transaction). Say so.
      this.#log.error(`could not handle message ${update.updateId}`, error);
      await this.#notify('Có lỗi khi xử lý bản sửa; kịch bản giữ nguyên. Hãy gửi lại.');
    }
  }

  #editDeps(): EditDeps {
    return {
      db: this.#db,
      config: this.#config,
      telegram: this.#ports.telegram,
      clock: this.#ports.clock,
      random: this.#ports.random,
      llm: this.#llm,
      log: this.#log,
    };
  }

  /**
   * Gate 1 again for a video just returned to SCRIPT_REVIEW, with the Edit Sheet, so the
   * operator can change the script right away. When the Gate 1 message is refused, the next
   * pipeline run resends it (its message ID stays NULL, ADR-0001 §2).
   */
  async #resendGate1(videoId: string): Promise<void> {
    const video = getVideo(this.#db, videoId);
    if (video.state !== 'SCRIPT_REVIEW' || video.callback_nonce === null) return;
    const id = `<code>${escapeHtml(videoId)}</code>`;
    try {
      await sendGate1Message({ db: this.#db, telegram: this.#ports.telegram, chatId: this.#config.telegram.chatId }, videoId, video.callback_nonce);
    } catch (error) {
      this.#log.error(`could not resend Gate 1 of ${videoId}`, error);
      await this.#notify(`Video ${id} đã về Cổng 1 nhưng chưa gửi được tin duyệt; lượt pipeline sau sẽ gửi lại.`);
      return;
    }
    try {
      await sendEditSheet(this.#editDeps(), getVideo(this.#db, videoId));
    } catch (error) {
      this.#log.error(`could not send the Edit Sheet of ${videoId}`, error);
      await this.#notify(`Không gửi được Edit Sheet của ${id}; hãy bấm Sửa trên tin Cổng 1.`);
    }
  }

  settled(): Promise<void> {
    return this.#background;
  }

  close(): void {
    this.#db.close();
  }

  /**
   * Startup recovery for uploads (ADR-0005). `APPROVED` means no session was opened yet, so the
   * upload simply starts. `UPLOADING` means a session may exist and may even have finished;
   * opening a new one could duplicate the video, so the video is parked in `FAILED_UPLOAD`
   * until the session check and Channel Reconciliation of ticket 16 can resolve it.
   */
  async recoverInterruptedUploads(): Promise<void> {
    const ids = (state: VideoState) =>
      this.#db.prepare(`SELECT id FROM videos WHERE state = ? ORDER BY state_updated_at, id`).pluck().all(state) as string[];

    for (const videoId of ids('UPLOADING')) {
      const parked = writeTransaction(this.#db, () => {
        const note = 'upload interrupted when the approver stopped';
        if (!transitionVideoState(this.#db, this.#ports.clock, { videoId, from: 'UPLOADING', to: 'FAILED_UPLOAD', note })) {
          return false;
        }
        recordVideoError(this.#db, this.#log, videoId, new Error(note));
        return true;
      });
      if (!parked) continue;
      this.#log.warn(`video ${videoId} was left UPLOADING; parked in FAILED_UPLOAD`);
      await this.#notify(
        `Upload <code>${escapeHtml(videoId)}</code> bị gián đoạn khi approver dừng; video ở FAILED_UPLOAD. ` +
          'Không tự upload lại để tránh trùng video.',
      );
    }
    for (const videoId of ids('APPROVED')) {
      this.#log.info(`video ${videoId} was left APPROVED; uploading it now`);
      this.#enqueue(`upload of ${videoId}`, () => publishVideo(this.#publishDeps(), videoId));
    }
  }

  #isOperator(update: TelegramUpdate): boolean {
    return update.chat.id === this.#config.telegram.chatId && this.#config.telegram.allowedUserIds.includes(update.from.id);
  }

  /**
   * Looks the video up by the nonce in `<action>:<nonce>` and records the decision by CAS,
   * clearing the nonce in the same transaction so the button can never act twice (ADR-0004).
   * Returns null when the button is unknown, stale, or lost the CAS.
   */
  #decideFromButton(data: string): Decision | null {
    const parsed = parseCallbackData(data);
    const action = parsed ? this.#actions[parsed.action] : undefined;
    const video = parsed ? findVideoByNonce(this.#db, parsed.nonce) : undefined;
    if (!action || !video || video.state !== action.from) return null;
    const db = this.#db;
    const answer = writeTransaction(db, () => {
      if (!transitionVideoState(db, this.#ports.clock, { videoId: video.id, from: action.from, to: action.to })) return null;
      setColumns(db, video.id, { callback_nonce: null });
      return action.apply?.(video) ?? action.answer;
    });
    return answer === null ? null : { video, action, answer };
  }

  /** The shared reject rule (ADR-0015 §3), in the rejection's transaction; returns the answer. */
  #releaseRejectedTopic(video: VideoRecord): string {
    const days = this.#config.ops.rejectCooldownDays;
    const topic = releaseTopicAfterRejection(this.#db, this.#ports.clock, video.topic_id, days);
    return topic.status === 'blocked'
      ? `Đã loại kịch bản; topic ${topic.slug} bị blocked sau 2 lần loại`
      : `Đã loại kịch bản; topic ${topic.slug} nghỉ ${days} ngày`;
  }

  /** Chains background work so jobs run one at a time; a failing job never breaks the chain. */
  #enqueue(name: string, job: () => Promise<void>): void {
    this.#background = this.#background.then(job).catch((error: unknown) => {
      this.#log.error(`${name} failed`, error);
    });
  }

  #publishDeps(): PublishDeps {
    return {
      db: this.#db,
      config: this.#config,
      clock: this.#ports.clock,
      telegram: this.#ports.telegram,
      youtube: this.#youtube,
      log: this.#log,
    };
  }

  async #answer(callbackQueryId: string, text: string): Promise<void> {
    try {
      await this.#ports.telegram.answerCallbackQuery({ callbackQueryId, text });
    } catch (error) {
      this.#log.error('answerCallbackQuery failed', error);
    }
  }

  async #notify(text: string): Promise<void> {
    try {
      await this.#ports.telegram.sendMessage({ chatId: this.#config.telegram.chatId, text });
    } catch (error) {
      this.#log.error('could not notify the operator', error);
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
 * `handleUpdate`, in order, until stopped; then waits for running uploads before exiting.
 * The heartbeat arrives with ticket 18.
 */
export async function runApprover(deps: ApproverDeps & { signal: AbortSignal }): Promise<ExitCode> {
  const log = createLogger({ sink: deps.logSink, clock: deps.ports.clock, secrets: secretsFromEnv(deps.env) });
  let approver: Approver;
  try {
    approver = await openApprover(deps);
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
      for (const update of batch.updates) await approver.handleUpdate(update);
      // Advance past every returned update, handled or not; replays are harmless (CAS).
      offset = batch.nextOffset ?? offset;
    }
    await approver.settled();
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
