/** All time goes through this port so TTL, quiet hours, DST weeks and slots are testable. */
export interface Clock {
  now(): Date;
}
