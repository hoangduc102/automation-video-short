export type Env = Record<string, string | undefined>;

/**
 * Reads typed values from the environment and collects every problem instead of stopping at
 * the first, so one startup error lists everything the operator has to fix. Messages name the
 * key and never echo the value (it may be a secret).
 */
export class EnvReader {
  readonly #issues: string[] = [];
  readonly #env: Env;

  constructor(env: Env) {
    this.#env = env;
  }

  get issues(): readonly string[] {
    return this.#issues;
  }

  /** Records a problem found by a cross-key or host check (never include the value). */
  addIssue(issue: string): void {
    this.#issues.push(issue);
  }

  /** The trimmed value, or undefined when unset or blank. */
  raw(key: string): string | undefined {
    const value = this.#env[key]?.trim();
    return value === undefined || value === '' ? undefined : value;
  }

  required(key: string): string {
    const value = this.raw(key);
    if (value === undefined) this.addIssue(`${key} is required`);
    return value ?? '';
  }

  string(key: string, fallback: string): string {
    return this.raw(key) ?? fallback;
  }

  oneOf<const T extends string>(key: string, allowed: readonly T[], fallback: T): T {
    const value = this.raw(key) ?? fallback;
    if ((allowed as readonly string[]).includes(value)) return value as T;
    this.addIssue(`${key} must be one of: ${allowed.join(', ')}`);
    return fallback;
  }

  bool(key: string, fallback: boolean): boolean {
    const value = this.raw(key);
    if (value === undefined) return fallback;
    if (value === 'true') return true;
    if (value === 'false') return false;
    this.addIssue(`${key} must be true or false`);
    return fallback;
  }

  int(key: string, fallback: number, range: { min?: number; max?: number } = {}): number {
    const value = this.raw(key);
    if (value === undefined) return fallback;
    const parsed = /^-?\d+$/.test(value) ? Number(value) : NaN;
    return this.#checkRange(key, parsed, fallback, range, 'an integer');
  }

  optionalInt(key: string, range: { min?: number; max?: number } = {}): number | undefined {
    return this.raw(key) === undefined ? undefined : this.int(key, 0, range);
  }

  number(key: string, fallback: number, range: { min?: number; max?: number } = {}): number {
    const value = this.raw(key);
    if (value === undefined) return fallback;
    const parsed = /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
    return this.#checkRange(key, parsed, fallback, range, 'a number');
  }

  /** Comma-separated positive integers, e.g. `25,35,50`. */
  intList(key: string, fallback: readonly number[]): number[] {
    const value = this.raw(key);
    if (value === undefined) return [...fallback];
    const parts = value.split(',').map((part) => part.trim());
    if (parts.every((part) => /^[1-9]\d*$/.test(part))) return parts.map(Number);
    this.addIssue(`${key} must be a comma-separated list of positive integers`);
    return [...fallback];
  }

  /** Comma-separated Telegram IDs (integers, possibly negative for group chats). */
  requiredIdList(key: string): string[] {
    const value = this.required(key);
    if (value === '') return [];
    const parts = value.split(',').map((part) => part.trim());
    if (parts.every((part) => /^-?\d+$/.test(part))) return parts;
    this.addIssue(`${key} must be a comma-separated list of numeric Telegram IDs`);
    return [];
  }

  requiredId(key: string): string {
    const value = this.required(key);
    if (value !== '' && !/^-?\d+$/.test(value)) this.addIssue(`${key} must be a numeric Telegram ID`);
    return value;
  }

  timezone(key: string, fallback: string): string {
    const value = this.raw(key) ?? fallback;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value });
      return value;
    } catch {
      this.addIssue(`${key} must be an IANA time zone such as America/New_York`);
      return fallback;
    }
  }

  /** Comma-separated local times `HH:MM`. */
  timeList(key: string, fallback: readonly string[]): string[] {
    const value = this.raw(key);
    if (value === undefined) return [...fallback];
    const parts = value.split(',').map((part) => part.trim());
    if (parts.every((part) => /^([01]\d|2[0-3]):[0-5]\d$/.test(part))) return parts;
    this.addIssue(`${key} must be a comma-separated list of HH:MM times`);
    return [...fallback];
  }

  /** A signed percentage such as `+8%` or `-2%`, returned as a number (8, -2). */
  percent(key: string, fallback: number): number {
    const value = this.raw(key);
    if (value === undefined) return fallback;
    const match = /^([+-]?\d+(?:\.\d+)?)%$/.exec(value);
    if (match) return Number(match[1]);
    this.addIssue(`${key} must be a signed percentage such as +8%`);
    return fallback;
  }

  #checkRange(
    key: string,
    parsed: number,
    fallback: number,
    { min, max }: { min?: number; max?: number },
    kind: string,
  ): number {
    const bounds =
      min !== undefined && max !== undefined
        ? ` between ${min} and ${max}`
        : min !== undefined
          ? ` >= ${min}`
          : max !== undefined
            ? ` <= ${max}`
            : '';
    if (Number.isNaN(parsed) || (min !== undefined && parsed < min) || (max !== undefined && parsed > max)) {
      this.addIssue(`${key} must be ${kind}${bounds}`);
      return fallback;
    }
    return parsed;
  }
}
