import type {
  AnswerCallbackQueryRequest,
  EditReplyMarkupRequest,
  SendMessageRequest,
  SendVideoRequest,
  SentMessage,
  TelegramClient,
  UpdateBatch,
} from '../../ports/telegram.ts';

/**
 * Smoke-test stand-in for Telegram (ticket 03): keeps every outgoing message in memory and
 * never opens a network connection, so the arm64 smoke run needs no bot token. Production
 * code cannot import test/fakes/fake-telegram.ts, hence this smaller twin without scripting.
 */
export class RecordingTelegramClient implements TelegramClient {
  readonly messages: (SendMessageRequest & SentMessage)[] = [];
  readonly videos: (SendVideoRequest & SentMessage)[] = [];
  #nextMessageId = 1;

  async sendMessage(request: SendMessageRequest): Promise<SentMessage> {
    const sent = { messageId: this.#nextMessageId++ };
    this.messages.push({ ...request, ...sent });
    return sent;
  }

  async sendVideo(request: SendVideoRequest): Promise<SentMessage> {
    const sent = { messageId: this.#nextMessageId++ };
    this.videos.push({ ...request, ...sent });
    return sent;
  }

  async editReplyMarkup(_request: EditReplyMarkupRequest): Promise<void> {}

  async answerCallbackQuery(_request: AnswerCallbackQueryRequest): Promise<void> {}

  async getUpdates(): Promise<UpdateBatch> {
    return { updates: [], nextOffset: undefined };
  }
}
