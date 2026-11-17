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
 * Google API keys, OAuth access/refresh tokens, bearer headers, OAuth JSON fields, and
 * resumable Upload Session URIs, which grant upload access on their own (ADR-0005).
 * Each pattern has exactly one capture group: a prefix that is kept (often empty).
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /()\b\d{6,12}:[A-Za-z0-9_-]{30,}/g,
  /()\bgsk_[A-Za-z0-9]{20,}/g,
  /()\bAIza[0-9A-Za-z_-]{30,}/g,
  /()\bya29\.[0-9A-Za-z._-]+/g,
  /()\b1\/\/[0-9A-Za-z._-]{20,}/g,
  /\b(Bearer\s+)[0-9A-Za-z._~+/-]+=*/gi,
  /("(?:access_token|refresh_token|client_secret|id_token)"\s*:\s*")[^"]+/g,
  /()https:\/\/[a-z0-9.-]*googleapis\.com\/upload\/[^\s"'<>]+/gi,
  /\b(upload_id=)[^&\s"'<>]+/gi,
];

/** Collects secret values from the environment (only values long enough to be secrets). */
export function secretsFromEnv(env: Record<string, string | undefined>): string[] {
  return Object.entries(env)
    .filter(([key, value]) => SECRET_KEY.test(key) && value !== undefined && value.length >= 8)
    .map(([, value]) => value!);
}

export function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  // Longest first, so a secret that contains another is removed whole.
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join(REDACTED);
  }
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, `$1${REDACTED}`);
  return out;
}

export function createLogger(options: {
  sink: LogSink;
  clock: Clock;
  secrets: readonly string[];
}): Logger {
  const { sink, clock, secrets } = options;
  const write = (level: string, message: string) =>
    sink.write(redact(`${clock.now().toISOString()} ${level} ${message}`, secrets));
  return {
    info: (message) => write('INFO', message),
    warn: (message) => write('WARN', message),
    error: (message, error) => write('ERROR', error === undefined ? message : `${message}\n${describeError(error)}`),
    redact: (text) => redact(text, secrets),
  };
}

export function describeError(error: unknown): string {
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`;
  return String(error);
}
