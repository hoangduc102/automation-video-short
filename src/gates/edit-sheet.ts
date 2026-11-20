import { flattenData, type Script } from '../domain/script.ts';
import { escapeHtml } from '../telegram/html.ts';

/**
 * The Gate 1 Edit Sheet (ADR-0010 §2–3, GLOSSARY: Edit Sheet): the script's editable fields as
 * flat `key: value` lines the operator copies, changes and sends back as a reply. Keys are
 * `title`, `hook`, `scene{i}` (the narration of scene i), `headline{i}`, the `data{i}.*` leaf
 * paths of each scene, `closing_question`, `description` and `tags` (comma-separated).
 */

/** Telegram limits message text to 4096 characters. */
const MESSAGE_LIMIT = 4096;

export interface SheetLine {
  key: string;
  value: string;
}

/** Every editable field of the script, in the order the sheet shows them. */
export function editSheetLines(script: Script): SheetLine[] {
  const lines: SheetLine[] = [
    { key: 'title', value: script.title },
    { key: 'hook', value: script.hook },
  ];
  script.scenes.forEach((scene, i) => {
    const n = i + 1;
    lines.push({ key: `scene${n}`, value: scene.narration }, { key: `headline${n}`, value: scene.headline });
    for (const leaf of flattenData(scene.data)) lines.push({ key: `data${n}.${leaf.path}`, value: String(leaf.value) });
  });
  lines.push(
    { key: 'closing_question', value: script.closing_question },
    { key: 'description', value: script.description },
    { key: 'tags', value: script.tags.join(', ') },
  );
  return lines;
}

/**
 * The Edit Sheet as HTML messages, each a header and a `<pre>` block within Telegram's 4096
 * characters. A sheet that does not fit one message is split between whole lines (ADR-0010 §3);
 * a single line too long for any message is shortened with a note, never cut mid-message.
 */
export function editSheetMessages(input: { videoId: string; version: number; script: Script }): string[] {
  // A multi-line value (only a description has one) keeps its further lines as continuation lines.
  const lines = editSheetLines(input.script).map(({ key, value }) => escapeHtml(`${key}: ${value}`));
  const header = (part: number, parts: number) =>
    `<b>Sửa kịch bản</b> <code>${escapeHtml(input.videoId)}</code> · phiên bản ${input.version}` +
    (parts > 1 ? ` · phần ${part}/${parts}` : '') +
    '\nReply tin này, chỉ gửi các dòng cần đổi (giữ nguyên <code>khóa:</code> ở đầu dòng).\n';
  // Room for the longest header (up to 99 parts) plus the <pre> tags.
  const room = MESSAGE_LIMIT - header(99, 99).length - '<pre></pre>'.length;
  const chunks: string[][] = [[]];
  let size = 0;
  for (const raw of lines) {
    const line = raw.length <= room ? raw : shorten(raw, room);
    const current = chunks.at(-1)!;
    if (current.length > 0 && size + 1 + line.length > room) {
      chunks.push([line]);
      size = line.length;
    } else {
      current.push(line);
      size += (current.length > 1 ? 1 : 0) + line.length;
    }
  }
  return chunks.map((chunk, i) => `${header(i + 1, chunks.length)}<pre>${chunk.join('\n')}</pre>`);
}

/** Ends a line too long to show; the parser refuses a value that still carries it. */
export const SHORTENED_NOTE = '(quá dài để hiển thị hết; gửi lại cả dòng nếu muốn sửa)';
const SHORTENED = ` … ${SHORTENED_NOTE}`;

/** Cuts an escaped line to `room` characters without splitting an HTML entity. */
function shorten(line: string, room: number): string {
  let cut = line.slice(0, room - SHORTENED.length);
  const amp = cut.lastIndexOf('&');
  if (amp > cut.lastIndexOf(';')) cut = cut.slice(0, amp);
  return cut + SHORTENED;
}
