import type { Db } from './database.ts';

/** `usage_counters.name` values (plan §11). */
export type UsageCounter = 'yt_quota' | 'azure_chars' | 'llm_tokens';

/** Adds `amount` to a counter of one period and returns its value before and after. */
export function addUsage(db: Db, period: string, name: UsageCounter, amount: number): { before: number; after: number } {
  const after = db
    .prepare(
      `INSERT INTO usage_counters (period, name, used) VALUES (?, ?, ?)
       ON CONFLICT (period, name) DO UPDATE SET used = used + excluded.used
       RETURNING used`,
    )
    .pluck()
    .get(period, name, amount) as number;
  return { before: after - amount, after };
}
