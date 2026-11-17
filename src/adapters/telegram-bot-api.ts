import type {
  AnswerCallbackQueryRequest,
  EditReplyMarkupRequest,
  GetUpdatesRequest,
  ReplyMarkup,
  SendMessageRequest,
  SendVideoRequest,
  SentMessage,
  TelegramClient,
  TelegramUpdate,
} from '../ports/telegram.ts';

/**
 * Telegram Bot API over fetch. Ticket 01 needs only `sendMessage` (the run report); the
 * remaining calls are implemented with the approver in ticket 02.
 */
export class BotApiTelegramClient implements TelegramClient {
  readonly #token: string;

  constructor(token: string) {
    this.#token = token;
  }

  async sendMessage(request: SendMessageRequest): Promise<SentMessage> {
    const result = (await this.#call('sendMessage', {
      chat_id: request.chatId,
      text: request.text,
      parse_mode: 'HTML',
      disable_notification: request.silent ?? false,
      ...(request.replyMarkup && { reply_markup: toApiMarkup(request.replyMarkup) }),
      ...(request.replyToMessageId !== undefined && {
        reply_parameters: { message_id: request.replyToMessageId },
      }),
    })) as { message_id: number };
    return { messageId: result.message_id };
  }

  sendVideo(_request: SendVideoRequest): Promise<SentMessage> {
    return notYet('sendVideo');
  }

  editReplyMarkup(_request: EditReplyMarkupRequest): Promise<void> {
    return notYet('editReplyMarkup');
  }

  answerCallbackQuery(_request: AnswerCallbackQueryRequest): Promise<void> {
    return notYet('answerCallbackQuery');
  }

  getUpdates(_request: GetUpdatesRequest): Promise<TelegramUpdate[]> {
    return notYet('getUpdates');
  }

  async #call(method: string, body: unknown): Promise<unknown> {
    const response = await fetch(`https://api.telegram.org/bot${this.#token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: unknown;
      description?: string;
    };
    if (!response.ok || payload.ok !== true) {
      // The URL holds the bot token, so it is never part of the message.
      throw new Error(`Telegram ${method} failed: HTTP ${response.status} ${payload.description ?? ''}`.trim());
    }
    return payload.result;
  }
}

function toApiMarkup(markup: ReplyMarkup): unknown {
  if (markup.kind === 'force_reply') return { force_reply: true };
  return {
    inline_keyboard: markup.rows.map((row) =>
      row.map((button) => ({ text: button.text, callback_data: button.callbackData })),
    ),
  };
}

function notYet(method: string): Promise<never> {
  return Promise.reject(new Error(`TelegramClient.${method} is not implemented yet (ticket 02)`));
}
