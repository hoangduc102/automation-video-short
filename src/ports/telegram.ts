/**
 * Telegram Bot API, reduced to what the two processes use. Messages are always sent in
 * HTML parse mode with escaping, never MarkdownV2 (spec: Gate interactions).
 */
export interface TelegramClient {
  sendMessage(request: SendMessageRequest): Promise<SentMessage>;
  sendVideo(request: SendVideoRequest): Promise<SentMessage>;
  editReplyMarkup(request: EditReplyMarkupRequest): Promise<void>;
  answerCallbackQuery(request: AnswerCallbackQueryRequest): Promise<void>;
  /** One long-polling round: returns updates after `offset`, waiting up to `timeoutSeconds`. */
  getUpdates(request: GetUpdatesRequest): Promise<UpdateBatch>;
}

export interface InlineButton {
  text: string;
  /** `<action>:<nonce>`, at most 64 bytes (ADR-0004). */
  callbackData: string;
}

export type ReplyMarkup =
  | { kind: 'inline_keyboard'; rows: InlineButton[][] }
  | { kind: 'force_reply' };

export interface SendMessageRequest {
  chatId: string;
  /** HTML; callers escape untrusted text. */
  text: string;
  /** Sent without sound (quiet hours). */
  silent?: boolean;
  replyMarkup?: ReplyMarkup;
  replyToMessageId?: number;
}

export interface SendVideoRequest {
  chatId: string;
  /** Absolute local path of the file to upload. */
  filePath: string;
  caption?: string;
  silent?: boolean;
  replyMarkup?: ReplyMarkup;
}

export interface SentMessage {
  messageId: number;
}

export interface EditReplyMarkupRequest {
  chatId: string;
  messageId: number;
  /** Omitted to remove all buttons. */
  replyMarkup?: ReplyMarkup;
}

export interface AnswerCallbackQueryRequest {
  callbackQueryId: string;
  text?: string;
}

export interface GetUpdatesRequest {
  offset?: number;
  timeoutSeconds: number;
}

export interface UpdateBatch {
  /** The updates the approver handles (callback queries and text messages). */
  updates: TelegramUpdate[];
  /**
   * Offset for the next poll: one past the highest update ID Telegram returned, including
   * updates of other kinds that were dropped, so they are confirmed and never re-delivered.
   */
  nextOffset: number | undefined;
}

export interface TelegramChat {
  id: string;
}

export interface TelegramUser {
  id: string;
}

export type TelegramUpdate =
  | {
      updateId: number;
      kind: 'callback_query';
      callbackQueryId: string;
      from: TelegramUser;
      chat: TelegramChat;
      messageId: number;
      data: string;
    }
  | {
      updateId: number;
      kind: 'message';
      from: TelegramUser;
      chat: TelegramChat;
      messageId: number;
      text: string;
      replyToMessageId?: number;
    };

export type CallbackQueryUpdate = Extract<TelegramUpdate, { kind: 'callback_query' }>;
export type MessageUpdate = Extract<TelegramUpdate, { kind: 'message' }>;
