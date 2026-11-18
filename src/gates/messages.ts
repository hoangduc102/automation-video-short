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

/**
 * Gate 1 (Script Review), thin version for the walking skeleton: brief, hook, scenes, claim
 * table with quotes and URLs, Angle Type, Structure Template and the generator model. The
 * Edit button, similarity warnings and the 4096-character split arrive in ticket 08.
 */
export function gate1Message(input: {
  videoId: string;
  topicTitle: string;
  brief: Brief;
  script: Script;
  sources: readonly ClaimSource[];
  generatorModel: string;
  nonce: string;
}): { text: string; replyMarkup: ReplyMarkup } {
  const { brief, script } = input;
  const head = [
    `<b>Cổng 1 · Duyệt kịch bản</b>`,
    `Video <code>${escapeHtml(input.videoId)}</code> · ${escapeHtml(input.topicTitle)}`,
    '',
    `<b>Brief</b>`,
    `Luận điểm: ${escapeHtml(brief.thesis)}`,
    `Cơ chế: ${escapeHtml(brief.mechanism)}`,
    `Giới hạn: ${escapeHtml(brief.boundary_condition)}`,
    `Phản ví dụ: ${escapeHtml(brief.counterexample)}`,
    '',
    `<b>Tiêu đề:</b> ${escapeHtml(script.title)}`,
    `<b>Hook:</b> ${escapeHtml(script.hook)}`,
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
    `Góc nhìn: ${escapeHtml(script.angle_type)} · Khuôn: ${escapeHtml(script.structure_id)}`,
    `Generator: ${escapeHtml(input.generatorModel)} · ${script.target_seconds}s`,
  ];
  return {
    text: joinWithinLimit(head, body, foot, MESSAGE_LIMIT),
    replyMarkup: {
      kind: 'inline_keyboard',
      rows: [
        [button('Duyệt kịch bản', GateAction.APPROVE_SCRIPT, input.nonce)],
        [button('Loại', GateAction.REJECT_SCRIPT, input.nonce)],
      ],
    },
  };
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
  nonce: string;
}): { caption: string; replyMarkup: ReplyMarkup } {
  const { script } = input;
  const head = [
    `<b>Cổng 2 · Duyệt video</b> <code>${escapeHtml(input.videoId)}</code>`,
    `<b>${escapeHtml(script.title)}</b>`,
    `Tags: ${escapeHtml(script.tags.join(', '))}`,
    `containsSyntheticMedia: ${input.containsSyntheticMedia} · TTS: ${escapeHtml(input.ttsProvider)} · ${(input.durationMs / 1000).toFixed(1)}s`,
  ].join('\n');
  const room = CAPTION_LIMIT - head.length - 2;
  return {
    caption: `${head}\n\n${truncateEscaped(escapeHtml(script.description), room)}`,
    replyMarkup: {
      kind: 'inline_keyboard',
      rows: [[button('Duyệt và đăng công khai', GateAction.PUBLISH_NOW, input.nonce)]],
    },
  };
}

/**
 * Joins complete lines (each closes its own tags) and, when the result would exceed `limit`,
 * drops body lines from the end instead of cutting mid-line, so the HTML stays valid and the
 * header and footer always survive. The full split view arrives with the Edit Sheet (ticket 08).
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

/** Truncates escaped text to `limit` without splitting an HTML entity. */
function truncateEscaped(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let cut = text.slice(0, Math.max(0, limit - 1));
  const amp = cut.lastIndexOf('&');
  if (amp > cut.lastIndexOf(';')) cut = cut.slice(0, amp);
  return `${cut}…`;
}
