/** YouTube limits the description to 5000 bytes. */
const DESCRIPTION_LIMIT_BYTES = 5000;

/**
 * The upload description: body, sources with the CC BY-SA attribution when a source is
 * Wikipedia, and a final `ref:{video_id}` line used by Channel Reconciliation (ADR-0005).
 * The body is truncated first, so the `ref:` line is never cut (story 87).
 */
export function buildDescription(input: { body: string; sourceUrls: readonly string[]; videoId: string }): string {
  const sources = [...new Set(input.sourceUrls)];
  const credits = [
    ...(sources.length > 0 ? ['Sources:', ...sources.map((url) => `- ${url}`)] : []),
    ...(sources.some((url) => /(^|\.)wikipedia\.org\//.test(new URL(url).host + '/'))
      ? ['Text from Wikipedia is available under CC BY-SA 4.0.']
      : []),
  ].join('\n');
  const tail = `${credits === '' ? '' : `\n\n${credits}`}\n\nref:${input.videoId}`;
  const room = DESCRIPTION_LIMIT_BYTES - Buffer.byteLength(tail);
  return truncateToBytes(input.body, Math.max(0, room)) + tail;
}

function truncateToBytes(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text) <= maxBytes) return text;
  let out = '';
  for (const char of text) {
    if (Buffer.byteLength(out + char) > maxBytes - Buffer.byteLength('…')) break;
    out += char;
  }
  return `${out}…`;
}
