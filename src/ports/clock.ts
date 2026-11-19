/** All time goes through this port so TTL, quiet hours, DST weeks, slots and backoff are testable. */
export interface Clock {
  now(): Date;
  /** Waits `ms` milliseconds (retry backoff). */
  sleep(ms: number): Promise<void>;
}
