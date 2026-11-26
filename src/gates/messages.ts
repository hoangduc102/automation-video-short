import type { DurationWindow } from '../domain/duration-bucket.ts';
import { formatRatePct } from '../domain/duration-fitting.ts';
import type { Brief, Script } from '../domain/script.ts';
import type { ReplyMarkup } from '../ports/telegram.ts';
import { escapeHtml } from '../telegram/html.ts';
import { button, GateAction } from './callback-data.ts';

/** Telegram limits: message text 4096 characters, media caption 1024. */
const MESSAGE_LIMIT = 4096;
const CAPTION_LIMIT = 1024;

export interface ClaimSource {
  claimId: string;
  quote: string;
  url: string;
}

/** What a script has in common with one of the previous videos (plan §7.6). */
export interface SimilarityWarning {
  videoId: string;
  category?: string;
  angleType?: string;
  structureId?: string;
  sameComponents?: boolean;
  /** Content-word overlap, 0–1. */
  wordOverlap?: number;
}

/**
 * Gate 1 (Script Review): brief, hook, scenes, claim table with quotes and URLs, Angle Type,
 * Structure Template, similarity warnings against the previous videos, the generator and
 * verifier models, and the "verifier không độc lập" warning when they share a Model Family
 * (ADR-0003).
 */
export function gate1Message(input: {
  videoId: string;
  topicTitle: string;
  brief: Brief;
  script: Script;
  /** `videos.script_version`; shown once an accepted edit raised it above 1. */
  scriptVersion: number;
  sources: readonly ClaimSource[];
  similarity: readonly SimilarityWarning[];
  generatorModel: string | null;
  verifierModel: string | null;
  /** False when the verifier shares the generator's Model Family. */
  verifierIndependent: boolean;
  nonce: string;
}): { text: string; replyMarkup: ReplyMarkup } {
  const { brief, script } = input;
  const head = [
    `<b>Cổng 1 · Duyệt kịch bản</b>`,
    `Video <code>${escapeHtml(input.videoId)}</code>${input.scriptVersion > 1 ? ` · phiên bản ${input.scriptVersion}` : ''} · ${field(input.topicTitle, 200)}`,
    '',
    `<b>Brief</b>`,
    `Luận điểm: ${field(brief.thesis, BRIEF_FIELD_LIMIT)}`,
    `Cơ chế: ${field(brief.mechanism, BRIEF_FIELD_LIMIT)}`,
    `Giới hạn: ${field(brief.boundary_condition, BRIEF_FIELD_LIMIT)}`,
    `Phản ví dụ: ${field(brief.counterexample, BRIEF_FIELD_LIMIT)}`,
    '',
    `<b>Tiêu đề:</b> ${field(script.title, 120)}`,
    `<b>Hook:</b> ${field(script.hook, 300)}`,
  ];
  const body = [
    ...script.scenes.map(
      (scene) => `<b>${scene.id}. ${escapeHtml(scene.headline)}</b> [${escapeHtml(scene.component)}]\n${escapeHtml(scene.narration)}`,
    ),
    `<b>Câu hỏi kết:</b> ${escapeHtml(script.closing_question)}`,
    '',
    `<b>Claims</b>`,
    ...input.sources.map(
      (source) => `${escapeHtml(source.claimId)}: “${escapeHtml(source.quote)}”\n${escapeHtml(source.url)}`,
    ),
  ];
  const foot = [
    '',
    `Góc nhìn: ${field(script.angle_type, 60)} · Khuôn: ${field(script.structure_id, 60)}`,
    ...input.similarity.map(similarityLine),
    `Generator: ${field(input.generatorModel ?? 'không rõ', 80)} · Verifier: ${field(input.verifierModel || 'không có', 160)} · ${script.target_seconds}s`,
    ...(input.verifierModel && !input.verifierIndependent ? ['⚠️ verifier không độc lập: cùng họ model với generator'] : []),
  ];
  return {
    text: joinWithinLimit(head, body, foot, MESSAGE_LIMIT),
    replyMarkup: {
      kind: 'inline_keyboard',
      rows: [
        [button('Duyệt kịch bản', GateAction.APPROVE_SCRIPT, input.nonce)],
        [button('Sửa', GateAction.EDIT_SCRIPT, input.nonce)],
        [button('Loại', GateAction.REJECT_SCRIPT, input.nonce)],
      ],
    },
  };
}

function similarityLine(warning: SimilarityWarning): string {
  const shared = [
    ...(warning.category === undefined ? [] : [`cùng danh mục ${field(warning.category, 40)}`]),
    ...(warning.angleType === undefined ? [] : [`cùng góc nhìn ${field(warning.angleType, 60)}`]),
    ...(warning.structureId === undefined ? [] : [`cùng khuôn ${field(warning.structureId, 60)}`]),
    ...(warning.sameComponents ? ['cùng chuỗi component'] : []),
    ...(warning.wordOverlap === undefined ? [] : [`lời đọc trùng ${Math.round(warning.wordOverlap * 100)}% từ`]),
  ];
  return `⚠️ Giống video <code>${escapeHtml(warning.videoId)}</code>: ${shared.join(' · ')}`;
}

/**
 * Gate 2 (Video Review) caption, thin version: title, description, tags, the
 * `containsSyntheticMedia` value, TTS provider and actual duration. Schedule, Edit script
 * and Reject arrive in tickets 08 and 14.
 */
export function gate2Caption(input: {
  videoId: string;
  script: Script;
  containsSyntheticMedia: boolean;
  ttsProvider: string;
  durationMs: number;
  /** Set when the message carries the 540p proxy: the size of the original YouTube receives. */
  proxyOfBytes?: number;
  nonce: string;
}): { caption: string; replyMarkup: ReplyMarkup } {
  const { script } = input;
  const head = [
    `<b>Cổng 2 · Duyệt video</b> <code>${escapeHtml(input.videoId)}</code>`,
    `<b>${field(script.title, 120)}</b>`,
    `Tags: ${field(script.tags.join(', '), 300)}`,
    `containsSyntheticMedia: ${input.containsSyntheticMedia} · TTS: ${field(input.ttsProvider, 40)} · ${(input.durationMs / 1000).toFixed(1)}s`,
    ...(input.proxyOfBytes === undefined
      ? []
      : [`Đây là bản xem trước 540p; YouTube nhận bản gốc ${(input.proxyOfBytes / 1_000_000).toFixed(1)} MB`]),
  ].join('\n');
  // Every head field is bounded, so the head always fits and the description gets the rest.
  const room = CAPTION_LIMIT - head.length - 2;
  return {
    caption: room > 1 ? `${head}\n\n${field(script.description, room)}` : head,
    replyMarkup: {
      kind: 'inline_keyboard',
      rows: [[button('Duyệt và đăng công khai', GateAction.PUBLISH_NOW, input.nonce)]],
    },
  };
}

/**
 * The alert for a narration still outside its Duration Bucket's window after Elastic Duration
 * Fitting (ADR-0001 §1, ADR-0011 §1): the actual duration, the window, the settings fitting
 * reached, and one button back to Gate 1. The video is never moved to another bucket.
 */
export function durationAlertMessage(input: {
  videoId: string;
  targetSeconds: number;
  durationMs: number;
  window: DurationWindow;
  pauseMs: number;
  ratePct: number;
  nonce: string;
}): { text: string; replyMarkup: ReplyMarkup } {
  const seconds = (ms: number) => (ms / 1000).toFixed(1);
  const whole = (ms: number) => String(Math.round(ms / 1000));
  const tooLong = input.durationMs > input.window.maxMs;
  return {
    text: [
      `⏱ <b>Video <code>${escapeHtml(input.videoId)}</code> lệch cửa sổ thời lượng</b>`,
      `Lời đọc dài ${seconds(input.durationMs)} s; nhóm ${input.targetSeconds} s chỉ nhận ${whole(input.window.minMs)}–${whole(input.window.maxMs)} s.`,
      `Sau co giãn: nghỉ ${input.pauseMs} ms giữa các cảnh, tốc độ ${formatRatePct(input.ratePct)}.`,
      `Video chưa render và vẫn thuộc nhóm ${input.targetSeconds} s. Đưa kịch bản về Cổng 1, sửa cho ${tooLong ? 'ngắn' : 'dài'} hơn rồi duyệt lại.`,
    ].join('\n'),
    replyMarkup: {
      kind: 'inline_keyboard',
      rows: [[button('Về Cổng 1 để sửa', GateAction.RETURN_TO_SCRIPT_REVIEW, input.nonce)]],
    },
  };
}

/**
 * Joins complete lines (each closes its own tags) and, when the result would exceed `limit`,
 * drops body lines from the end instead of cutting mid-line, so the HTML stays valid and the
 * header and footer always survive. The Edit Sheet (edit-sheet.ts) shows every editable field in full.
 */
function joinWithinLimit(head: readonly string[], body: readonly string[], foot: readonly string[], limit: number): string {
  const all = [...head, ...body, ...foot].join('\n');
  if (all.length <= limit) return all;
  const markerRoom = 64; // "… (bỏ bớt N dòng vì quá dài)" plus newlines
  const kept: string[] = [];
  let size = [...head, ...foot].join('\n').length + markerRoom;
  for (const line of body) {
    if (size + line.length + 1 > limit) break;
    kept.push(line);
    size += line.length + 1;
  }
  return [...head, ...kept, `… (bỏ bớt ${body.length - kept.length} dòng vì quá dài)`, ...foot].join('\n');
}

/** Each brief field is capped so the Gate 1 header always leaves room for the footer. */
const BRIEF_FIELD_LIMIT = 500;

/** Escapes untrusted text and caps it at `limit` characters of HTML. */
function field(value: string, limit: number): string {
  return truncateEscaped(escapeHtml(value), limit);
}

/** Truncates escaped text to `limit` without splitting an HTML entity. */
function truncateEscaped(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let cut = text.slice(0, Math.max(0, limit - 1));
  const amp = cut.lastIndexOf('&');
  if (amp > cut.lastIndexOf(';')) cut = cut.slice(0, amp);
  return `${cut}…`;
}
