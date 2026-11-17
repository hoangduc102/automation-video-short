import type {
  AnswerCallbackQueryRequest,
  EditReplyMarkupRequest,
  SendMessageRequest,
  SendVideoRequest,
  SentMessage,
  TelegramClient,
  TelegramUpdate,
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
  /** sendMessage calls currently waiting on `holdSends`. */
  heldSends = 0;

  /** The next sendMessage call rejects with `error`. */
  failNextSend(error: Error): void {
    this.#sendError = error;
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
    this.messages.push(request);
    return { messageId: this.#nextMessageId++ };
  }

  async sendVideo(request: SendVideoRequest): Promise<SentMessage> {
    this.videos.push(request);
    return { messageId: this.#nextMessageId++ };
  }

  async editReplyMarkup(request: EditReplyMarkupRequest): Promise<void> {
    this.markupEdits.push(request);
  }

  async answerCallbackQuery(request: AnswerCallbackQueryRequest): Promise<void> {
    this.callbackAnswers.push(request);
  }

  async getUpdates(): Promise<TelegramUpdate[]> {
    return this.#pendingUpdates.splice(0);
  }
}
