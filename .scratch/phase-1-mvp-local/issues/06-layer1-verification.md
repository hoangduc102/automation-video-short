# 06: Layer 1 verification and regeneration loop

**What to build:** Scripts are checked by code before Gate 1: quotes must be substrings of their snapshots, numbers and units must match, every on-screen or spoken number must map to a claim, length limits and the non-duplicated hook rule hold, and regex policy catches advice and guarantee language. Failures are fed back to the generator up to 3 times.

**Blocked by:** 05 (Real script generation with Groq)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 31-35, 40.

- [ ] `source_quote` substring check after NFC, whitespace, quote, dash, and ellipsis normalization.
- [ ] Numeric claims: number, currency, and unit appear in the quote, accepting 1,000 / 1000 / 1 thousand variants.
- [ ] Any number in narration, headline, or scene data without a claim fails with a specific message.
- [ ] Title, hook (<= 14 words), headline, label, and tag limits enforced; `scenes[0].narration` must not start with the hook.
- [ ] Regex policy checks run in Layer 1.
- [ ] Failures regenerate with the error list, max 3 attempts, then `FAILED_LLM`; claims are replaced in the same transaction on every script change.
- [ ] Verification is a shared library callable by both pipeline and approver.

## Comments

### 2026-11-19: operator decision on the regeneration budget

- Layer 1 failures share the feedback budget that ticket 05 built for schema errors and Duration Bucket bound violations: at most 3 fed-back retries in total per generation, so at most 4 script calls per video for content problems. Transient retries (rate limits, 5xx) keep their own separate budget of 3.
- So Layer 1 runs inside the `problems` check of `generate` (`src/pipeline/generation.ts`), not in a second loop around it. "max 3 attempts" in the checkbox above is read as these 3 shared retries.
- Why: separate nested loops allow about 16 script calls per video against Groq's free tier of 8,000 tokens per minute (docs/research/groq-limits.md). Plan §7.2 also gives one limit for "Lỗi schema hoặc kiểm chứng" (schema or verification errors).
