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
