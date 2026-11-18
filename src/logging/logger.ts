import type { Clock } from '../ports/clock.ts';

export interface LogSink {
  write(line: string): void;
}

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
  /** Redacts free text (run reports, Telegram stack traces) with the same rules as log lines. */
  redact(text: string): string;
}

const REDACTED = '[REDACTED]';

/** Env keys whose values are secrets and must never reach a log line. */
const SECRET_KEY = /(_KEY|_TOKEN|_SECRET|PASSWORD)$/;

/**
 * Shapes of secrets that may appear even when their value is not in the env:
 * Telegram bot tokens (also inside `api.telegram.org/bot<token>/` URLs), Groq keys,
 * Google API keys, OAuth access/refresh tokens and client secrets (`GOCSPX-`), bearer headers,
 * OAuth fields in JSON or form-encoded bodies, and resumable Upload Session URIs, which grant
 * upload access on their own (ADR-0005).
 * Each pattern has exactly one capture group: a prefix that is kept (often empty).
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /()\b\d{6,12}:[A-Za-z0-9_-]{30,}/g,
  /()\bgsk_[A-Za-z0-9]{20,}/g,
  /()\bAIza[0-9A-Za-z_-]{30,}/g,
  /()\bGOCSPX-[0-9A-Za-z_-]{10,}/g,
  /()\bya29\.[0-9A-Za-z._-]+/g,
  /()\b1\/\/[0-9A-Za-z._-]{20,}/g,
  /\b(Bearer\s+)[0-9A-Za-z._~+/-]+=*/gi,
  /("(?:access_token|refresh_token|client_secret|id_token)"\s*:\s*")[^"]+/g,
  /\b((?:access_token|refresh_token|client_secret|id_token)=)[^&\s"'<>]+/g,
  /()https:\/\/[a-z0-9.-]*googleapis\.com\/upload\/[^\s"'<>]+/gi,
  /\b(upload_id=)[^&\s"'<>]+/gi,
];

/** Shorter values are too likely to match ordinary text to be treated as secrets. */
const MIN_SECRET_LENGTH = 8;

/**
 * Collects secret values from the environment. Each value is kept both as given and trimmed,
 * because configuration trims values (a CRLF `.env` leaves a trailing `\r`) and adapters
 * built from it echo the trimmed form in their errors.
 */
export function secretsFromEnv(env: Record<string, string | undefined>): string[] {
  const secrets = new Set<string>();
  for (const [key, value] of Object.entries(env)) {
    if (!SECRET_KEY.test(key) || value === undefined) continue;
    for (const candidate of [value, value.trim()]) {
      if (candidate.length >= MIN_SECRET_LENGTH) secrets.add(candidate);
    }
  }
  return [...secrets];
}

/** Builds a redactor for a fixed set of secret values. */
export function createRedactor(secrets: readonly string[]): (text: string) => string {
  // Longest first, so a secret that contains another is removed whole.
  const ordered = [...secrets].sort((a, b) => b.length - a.length);
  return (text) => {
    let out = text;
    for (const secret of ordered) out = out.split(secret).join(REDACTED);
    for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, `$1${REDACTED}`);
    return out;
  };
}

export function createLogger(options: {
  sink: LogSink;
  clock: Clock;
  secrets: readonly string[];
}): Logger {
  const { sink, clock } = options;
  const redact = createRedactor(options.secrets);
  const write = (level: string, message: string) =>
    sink.write(redact(`${clock.now().toISOString()} ${level} ${message}`));
  return {
    info: (message) => write('INFO', message),
    warn: (message) => write('WARN', message),
    error: (message, error) => write('ERROR', error === undefined ? message : `${message}\n${describeError(error)}`),
    redact,
  };
}

/** Deep enough for wrapped errors (fetch failed → socket error); guards against cycles. */
const MAX_CAUSE_DEPTH = 5;

/** The stack of `error` followed by its `cause` chain, which `error.stack` never includes. */
export function describeError(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current !== undefined && depth <= MAX_CAUSE_DEPTH; depth++) {
    const text =
      current instanceof Error ? (current.stack ?? `${current.name}: ${current.message}`) : String(current);
    parts.push(depth === 0 ? text : `Caused by: ${text}`);
    current = current instanceof Error ? innerError(current) : undefined;
  }
  return parts.join('\n');
}

/**
 * The error this one wraps: the standard `cause`, or `error`, where some clients keep it
 * (grammY's HttpError holds the underlying network failure there).
 */
function innerError(error: Error): unknown {
  if (error.cause !== undefined) return error.cause;
  const wrapped = (error as { error?: unknown }).error;
  return wrapped instanceof Error ? wrapped : undefined;
}
