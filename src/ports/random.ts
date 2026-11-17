/**
 * All randomness (IDs, nonces, permutations, weighted Topic choice) goes through this port
 * so tests can make it deterministic. The production adapter must be cryptographic (ADR-0004).
 */
export interface RandomSource {
  /** Returns `length` uniformly random bytes. */
  bytes(length: number): Uint8Array;
}
