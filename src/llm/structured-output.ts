import type { ZodType } from 'zod';
import { LlmError, type LlmErrorDetails } from '../ports/llm.ts';

/** Most Zod issues fed back to the model in one retry; the rest only add tokens. */
const MAX_ISSUES = 10;

/**
 * Validates a model's parsed JSON answer with the request's Zod schema (plan §7.2: strict
 * schema on the wire, Zod in code). A mismatch is an LlmError of kind `schema` whose message
 * lists the issues by path, ready to be fed back to the model.
 */
export function parseStructuredOutput<T>(schema: ZodType<T>, answer: unknown, details: LlmErrorDetails = {}): T {
  const parsed = schema.safeParse(answer);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.slice(0, MAX_ISSUES).map((issue) => {
    const path = issue.path.length === 0 ? '<root>' : issue.path.join('.');
    return `${path}: ${issue.message}`;
  });
  const more = parsed.error.issues.length - issues.length;
  if (more > 0) issues.push(`…and ${more} more`);
  throw new LlmError('schema', `the answer does not match the schema: ${issues.join('; ')}`, details);
}
