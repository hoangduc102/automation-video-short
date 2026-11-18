import type {
  AnswerCallbackQueryRequest,
  EditReplyMarkupRequest,
  SendMessageRequest,
  SendVideoRequest,
  SentMessage,
  TelegramClient,
  TelegramUpdate,
  UpdateBatch,
} from '../../src/ports/telegram.ts';

/** Records every outgoing call; `failNextSend` and `holdSends` script failures and delays. */
export class FakeTelegramClient implements TelegramClient {
  readonly messages: SendMessageRequest[] = [];
  readonly videos: SendVideoRequest[] = [];
  readonly markupEdits: EditReplyMarkupRequest[] = [];
  readonly callbackAnswers: AnswerCallbackQueryRequest[] = [];
  readonly #pendingUpdates: TelegramUpdate[] = [];
  #nextMessageId = 1000;
  #sendError: Error | null = null;
  #gate: Promise<void> | null = null;
  #failPattern: RegExp | null = null;
  readonly #ids = new WeakMap<object, number>();
  /** sendMessage calls currently waiting on `holdSends`. */
  heldSends = 0;

  /** The next sendMessage call rejects with `error`. */
  failNextSend(error: Error): void {
    this.#sendError = error;
  }

  /** Every sendMessage/sendVideo whose text or caption matches `pattern` fails; null stops it. */
  failSendsMatching(pattern: RegExp | null): void {
    this.#failPattern = pattern;
  }

  /** The message ID this fake returned for a recorded request. */
  sentMessageIdOf(request: SendMessageRequest | SendVideoRequest): number {
    const id = this.#ids.get(request);
    if (id === undefined) throw new Error('request was not sent through this fake');
    return id;
  }

  /** sendMessage calls wait until the returned release function is called. */
  holdSends(): () => void {
    let release!: () => void;
    this.#gate = new Promise((resolve) => (release = resolve));
    return () => {
      this.#gate = null;
      release();
    };
  }

  queueUpdates(...updates: TelegramUpdate[]): void {
    this.#pendingUpdates.push(...updates);
  }

  async sendMessage(request: SendMessageRequest): Promise<SentMessage> {
    if (this.#gate) {
      this.heldSends++;
      await this.#gate;
      this.heldSends--;
    }
    if (this.#sendError) {
      const error = this.#sendError;
      this.#sendError = null;
      throw error;
    }
    if (this.#failPattern?.test(request.text)) throw new Error('scripted Telegram failure');
    this.messages.push(request);
    return this.#record(request);
  }

  async sendVideo(request: SendVideoRequest): Promise<SentMessage> {
    if (this.#failPattern?.test(request.caption ?? '')) throw new Error('scripted Telegram failure');
    this.videos.push(request);
    return this.#record(request);
  }

  #record(request: object): SentMessage {
    const messageId = this.#nextMessageId++;
    this.#ids.set(request, messageId);
    return { messageId };
  }

  async editReplyMarkup(request: EditReplyMarkupRequest): Promise<void> {
    this.markupEdits.push(request);
  }

  async answerCallbackQuery(request: AnswerCallbackQueryRequest): Promise<void> {
    this.callbackAnswers.push(request);
  }

  async getUpdates(): Promise<UpdateBatch> {
    const updates = this.#pendingUpdates.splice(0);
    const last = updates.at(-1);
    return { updates, nextOffset: last === undefined ? undefined : last.updateId + 1 };
  }
}
