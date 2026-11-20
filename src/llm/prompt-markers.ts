/**
 * Prompt markers such as `[target_seconds:25]` or `[structure_id:before-after]`: the parts of
 * a scripting prompt that stand-in models (the dev CannedLlmClient, test fakes) read back, so
 * they are a contract of the prompt, not free text.
 */
export function promptMarker(name: string, value: string | number): string {
  return `[${name}:${value}]`;
}

/** The value of the first `[name:value]` marker in `prompt`, or undefined when there is none. */
export function readPromptMarker(prompt: string, name: string): string | undefined {
  const start = prompt.indexOf(`[${name}:`);
  if (start === -1) return undefined;
  const from = start + name.length + 2;
  const end = prompt.indexOf(']', from);
  return end === -1 ? undefined : prompt.slice(from, end);
}
