import { Api, InputFile } from 'grammy';
import type { InlineKeyboardMarkup, ForceReply, Update } from 'grammy/types';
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
  UpdateBatch,
} from '../ports/telegram.ts';

/**
 * Telegram Bot API through grammY's `Api` client (plan §10.3), long polling only. Messages
 * use HTML parse mode; callers escape untrusted text.
 */
export class GrammyTelegramClient implements TelegramClient {
  readonly #api: Api;

  constructor(token: string) {
    this.#api = new Api(token);
  }

  async sendMessage(request: SendMessageRequest): Promise<SentMessage> {
    const message = await this.#api.sendMessage(request.chatId, request.text, {
      parse_mode: 'HTML',
      disable_notification: request.silent ?? false,
      link_preview_options: { is_disabled: true },
      ...(request.replyMarkup && { reply_markup: toApiMarkup(request.replyMarkup) }),
      ...(request.replyToMessageId !== undefined && { reply_parameters: { message_id: request.replyToMessageId } }),
    });
    return { messageId: message.message_id };
  }

  async sendVideo(request: SendVideoRequest): Promise<SentMessage> {
    const message = await this.#api.sendVideo(request.chatId, new InputFile(request.filePath), {
      parse_mode: 'HTML',
      supports_streaming: true,
      disable_notification: request.silent ?? false,
      ...(request.caption !== undefined && { caption: request.caption }),
      ...(request.replyMarkup && { reply_markup: toApiMarkup(request.replyMarkup) }),
    });
    return { messageId: message.message_id };
  }

  async editReplyMarkup(request: EditReplyMarkupRequest): Promise<void> {
    const markup = request.replyMarkup ? toApiMarkup(request.replyMarkup) : { inline_keyboard: [] };
    if ('force_reply' in markup) throw new Error('editReplyMarkup takes an inline keyboard only');
    await this.#api.editMessageReplyMarkup(request.chatId, request.messageId, { reply_markup: markup });
  }

  async answerCallbackQuery(request: AnswerCallbackQueryRequest): Promise<void> {
    await this.#api.answerCallbackQuery(request.callbackQueryId, {
      ...(request.text !== undefined && { text: request.text }),
    });
  }

  async getUpdates(request: GetUpdatesRequest): Promise<UpdateBatch> {
    const updates = await this.#api.getUpdates({
      ...(request.offset !== undefined && { offset: request.offset }),
      timeout: request.timeoutSeconds,
      allowed_updates: ['message', 'callback_query'],
    });
    const last = updates.at(-1);
    return {
      updates: updates.flatMap((update) => {
        const mapped = fromApiUpdate(update);
        return mapped ? [mapped] : [];
      }),
      nextOffset: last === undefined ? request.offset : last.update_id + 1,
    };
  }
}

function toApiMarkup(markup: ReplyMarkup): InlineKeyboardMarkup | ForceReply {
  if (markup.kind === 'force_reply') return { force_reply: true };
  return {
    inline_keyboard: markup.rows.map((row) =>
      row.map((button) => ({ text: button.text, callback_data: button.callbackData })),
    ),
  };
}

/** Keeps the two update kinds the approver handles; anything else is dropped. */
function fromApiUpdate(update: Update): TelegramUpdate | null {
  const query = update.callback_query;
  if (query?.message && query.data !== undefined) {
    return {
      updateId: update.update_id,
      kind: 'callback_query',
      callbackQueryId: query.id,
      from: { id: String(query.from.id) },
      chat: { id: String(query.message.chat.id) },
      messageId: query.message.message_id,
      data: query.data,
    };
  }
  const message = update.message;
  if (message?.text !== undefined && message.from) {
    return {
      updateId: update.update_id,
      kind: 'message',
      from: { id: String(message.from.id) },
      chat: { id: String(message.chat.id) },
      messageId: message.message_id,
      text: message.text,
      ...(message.reply_to_message && { replyToMessageId: message.reply_to_message.message_id }),
    };
  }
  return null;
}
