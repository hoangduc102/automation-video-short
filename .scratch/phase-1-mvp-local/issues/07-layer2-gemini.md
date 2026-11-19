# 07: Layer 2 verification with Gemini and Cross-Family Verification

**What to build:** After Layer 1 passes, exactly two batched LLM calls (`verify` on all claims, `policy` on the full script) run on a verifier from a different Model Family. Gemini is added as provider 2, with startup health checks and the generation fallback order of ADR-0003.

**Blocked by:** 06 (Layer 1 verification and regeneration loop)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 27, 28, 36-40.

- [ ] Gemini adapter with strict schema; startup health check lists models and fires a small schema request per provider, alerting on a missing primary.
- [ ] Generation fallback order: `GROQ_MODEL` → `LLM_PROVIDER_2_MODEL` → `GROQ_FALLBACK_MODEL`.
- [ ] Verifier is cross-family; otherwise a different same-family model with a "verifier không độc lập" warning shown at Gate 1; never the generator; none available → `FAILED_LLM`.
- [ ] `verify` returns exactly the sent claim-ID set or counts as a failed attempt; unsupported claims regenerate, max 3.
- [ ] Gate 1 message shows generator and verifier models.
- [ ] Scenario tests cover each verifier-selection branch.

## Comments

### 2026-11-19: operator decision on fail_count for provider failures

- Keep plan §10.1 and §7.2: every `FAILED_LLM` increments `topics.fail_count`, including failures caused by the provider (a revoked `GROQ_API_KEY` or a removed model, LlmError kinds `auth` and `model_unavailable`), and the third failure blocks the Topic.
- So the startup health check in this ticket is the guard that keeps healthy Topics from being penalized. It must run before admission and stop the run without creating a video when no generator is usable (plan §7.2: "Cả hai thất bại thì dừng lượt, không tạo video", both failing means stop the run and create no video).
- `GroqLlmClient.healthCheck` already exists from ticket 05 (`src/adapters/groq-http.ts`) but nothing calls it yet.
