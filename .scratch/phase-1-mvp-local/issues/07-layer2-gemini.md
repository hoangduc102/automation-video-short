# 07: Layer 2 verification with Gemini and Cross-Family Verification

**What to build:** After Layer 1 passes, exactly two batched LLM calls (`verify` on all claims, `policy` on the full script) run on a verifier from a different Model Family. Gemini is added as provider 2, with startup health checks and the generation fallback order of ADR-0003.

**Blocked by:** 06 (Layer 1 verification and regeneration loop)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 27, 28, 36-40.

- [x] Gemini adapter with strict schema; startup health check lists models and fires a small schema request per provider, alerting on a missing primary.
- [x] Generation fallback order: `GROQ_MODEL` → `LLM_PROVIDER_2_MODEL` → `GROQ_FALLBACK_MODEL`.
- [x] Verifier is cross-family; otherwise a different same-family model with a "verifier không độc lập" warning shown at Gate 1; never the generator; none available → `FAILED_LLM`.
- [x] `verify` returns exactly the sent claim-ID set or counts as a failed attempt; unsupported claims regenerate, max 3.
- [x] Gate 1 message shows generator and verifier models.
- [x] Scenario tests cover each verifier-selection branch.

## Comments

### 2026-11-19: operator decision on fail_count for provider failures

- Keep plan §10.1 and §7.2: every `FAILED_LLM` increments `topics.fail_count`, including failures caused by the provider (a revoked `GROQ_API_KEY` or a removed model, LlmError kinds `auth` and `model_unavailable`), and the third failure blocks the Topic.
- So the startup health check in this ticket is the guard that keeps healthy Topics from being penalized. It must run before admission and stop the run without creating a video when no generator is usable (plan §7.2: "Cả hai thất bại thì dừng lượt, không tạo video", both failing means stop the run and create no video).
- `GroqLlmClient.healthCheck` already exists from ticket 05 (`src/adapters/groq-http.ts`) but nothing calls it yet.

### 2026-11-20: operator decisions on the health check

- **When it runs.** The LLM health check runs only when the run is about to admit a video, right before admission. It does not run at the start of every run. Runs that render an approved video, or that have nothing to admit, spend no LLM requests. A removed model is therefore noticed only when it is about to be needed. This is a deliberate reading of the spec's run order "config and health checks".
- **When it stops the run.** The run stops before admission, creating no video, when fewer than 2 configured models pass. One model writes and a different one verifies. With a single usable model the video would end `FAILED_LLM` with no verifier, and a healthy Topic would be charged a fail. This is stricter than plan §7.2 "Cả hai thất bại thì dừng lượt" (both failing means stop the run) and was confirmed by the operator.

### 2026-11-20: implemented

**Commits:** 9a78ead (feature), a1f659d (review fixes).

**What was built**

- `src/adapters/gemini-http.ts`: Gemini `generateContent` with `responseMimeType: application/json` and `responseJsonSchema`. It uses the same strict schema as Groq, and the answer is validated by Zod. The key is sent in the `x-goog-api-key` header, never in the URL. HTTP errors map to LlmError kinds: 429/5xx → `transient` (honouring `retry-after` or RetryInfo `retryDelay`), 401/403/`API_KEY_INVALID` → `auth`, 404 → `model_unavailable`, `MAX_TOKENS` → `schema`, and a safety stop or other 400 → `other`. `healthCheck` pages through `GET /v1beta/models` and sends one small schema request per listed model.
- `src/adapters/llm-router.ts`: the single `LlmClient` the core sees. It routes each call by provider; `bin.ts` wires Groq and Gemini.
- `src/llm/models.ts`: the configured models in ADR-0003 order (GROQ_MODEL → LLM_PROVIDER_2_MODEL → GROQ_FALLBACK_MODEL) and a per-run `ModelPool`. `verifiersFor(generator)` lists other-family models first, then same-family models, and never the generator itself.
- `src/llm/health.ts`: the startup check. Each unusable model produces a Vietnamese alert in the run report; the GROQ_MODEL alert also names the fallback that takes over.
- `src/llm/generation.ts` (moved from `src/pipeline/`): `generate` takes a list of candidate models.
  - A provider failure takes the model out of the pool for the rest of the run and moves to the next candidate. Provider failures are `auth`, `model_unavailable`, transient errors past 3 backoffs, and a `retry-after` that is too long.
  - An `other` refusal moves to the next candidate for this call only.
  - When the feedback budget runs out, the call fails; it does not fall back.
- `src/verification/layer2.ts` is pure, importing only from domain and verification. It holds the answer schemas, the `verify` prompt (each claim with its quote, source URL and ±300 characters of snapshot context) and the `policy` prompt (title, hook, narration, closing question, description, tags). It also holds the claim-ID set check (missing, repeated, unknown) and the code that turns answers into problems.
- `src/llm/layer2.ts` `checkLayer2` runs one `verify` call and then one `policy` call. It picks the verifier against the generator recorded in `llm_calls`. With no candidate it throws `NoVerifierError`, which ends the video in `FAILED_LLM` (fail closed).
- Scripting runs Layer 2 inside the script's `problems` check, after Layer 1 passes. Unsupported claims and policy findings share the 3 fed-back retries (ticket 06 decision). Within one script attempt, a `verify` answer with the wrong claim-ID set is a failed attempt of the `verify` call itself, fed back up to 3 times.
- `videos.verifier_llm_model` is written at `SCRIPT_VERIFIED` (ADR-0002). Gate 1 shows `Generator: … · Verifier: …`. It adds "⚠️ verifier không độc lập" (verifier not independent) when a verifier shares the generator's Model Family; that is derived from `llm_calls` (ADR-0003 §2).

**Evidence per checkbox.** All tests run through `runOnce()` with real SQLite and `FakeLlmClient`.

1. Gemini adapter and health check:
   - `test/layer2-verification.test.ts` › startup health check: same-family warning, missing GROQ_MODEL alert, stop with fewer than 2 models, no health-check requests with nothing to admit.
   - The opt-in `test/contract/gemini.test.ts` is set by `CONTRACT_GEMINI=1`. The operator ran it later; see "Operator step" below.
2. Fallback order:
   - `test/script-generation.test.ts`: long retry-after, 3 transient retries, auth refused by every generator.
   - `test/layer2-verification.test.ts` › during the run: GROQ_MODEL down mid-run, GROQ_FALLBACK_MODEL third.
3. Verifier selection: cross-family (first test), same family with the warning, generator never used as verifier, none available → `FAILED_LLM` with `fail_count` 1 and no Gate 1.
4. Claim-ID set: "counts a verify answer that skips, repeats or invents a claim ID…" and "fails the video when the verifier never covers exactly the claims sent". Regeneration: "regenerates the script with each unsupported claim fed back…", "feeds a policy finding back…", "fails … after 3 regenerations".
5. Gate 1 models: asserted in the first test and in each selection test.
6. Every verifier-selection branch above has its own scenario. A mutation check (letting the generator verify itself, or dropping the missing-ID check) turns them red.

**Run on 2026-11-20:** `npx tsc --noEmit` exit 0. `npx vitest run`: 9 files passed, 3 skipped. 197 tests passed, 14 skipped. The skipped tests are the opt-in contract suites: Groq 5, Gemini 6, Wikipedia 3.

**Safety:** no `.env`, `data/` or secrets path was touched. No real LLM or YouTube call was made. The Gemini adapter was exercised only against a fake `fetch` in a scratch script.

**Remaining work and drift for later tickets**

- Ticket 08: the approver needs a `ModelPool`, either from its own health check or from all configured models, before it can call `checkLayer2` on Gate 1 edits.
- Ticket 18: the run report does not list the models used yet.
- ADR-0003 §1 still says "at startup"; the decision above refines it. An ADR note is proposed, not made.
- Review smells left as judgement calls: the Groq and Gemini adapters duplicate their HTTP and health-check helpers, and `LlmResult.family` is unused because the core maps provider to family itself.

**Operator step:** done on 2026-11-20. The operator ran `CONTRACT_GEMINI=1 npx vitest run test/contract/gemini.test.ts` with an AI Studio key (`AIza…`) set in the shell: 6 of 6 passed against the real Gemini API in 27.9 s. Covered: brief under strict JSON Schema with token usage, the full script schema accepted, `verify` returning exactly the claim IDs sent plus `policy`, the model listed with a passing schema request, an unknown model reported as `model_unavailable`, and a bad key reported as `auth`. A first attempt with a Vertex AI key (`AQ.…`) got HTTP 401 from the Gemini API, as expected for that key type.

### 2026-11-20: acceptance

**Range:** BASE is `f0b3c36`, the commit before the first "(ticket 07)" commit. `f0b3c36..HEAD` contains 9a78ead, a1f659d, d9c2165 and f5772b2. The operator confirmed this range.

**Evidence per checkbox.** Every scenario test runs through `runOnce()` with real SQLite and `FakeLlmClient`.

1. **Gemini adapter with strict schema; startup health check lists models and fires a small schema request per provider, alerting on a missing primary.** Met.
   - `test/contract/gemini.test.ts`, run by the operator on 2026-11-20 against the real Gemini API: 6/6 passed. The run covered strict JSON Schema, listing the model, a small schema request, `model_unavailable` and `auth`.
   - `test/layer2-verification.test.ts` › startup health check and verifier selection:
     - "alerts on a missing GROQ_MODEL and writes with Gemini, verified cross-family on GROQ_FALLBACK_MODEL"
     - "stops the run without creating a video when fewer than two models pass the health check"
     - "spends no health-check requests when there is nothing to admit"
   - The adapters send one schema request per configured model, so Groq gets two. That is a superset of "per provider".
2. **Generation fallback order `GROQ_MODEL` → `LLM_PROVIDER_2_MODEL` → `GROQ_FALLBACK_MODEL`.** Met.
   - `test/script-generation.test.ts` › script generation retries:
     - "leaves GROQ_MODEL at once, without waiting, when retry-after is longer than the backoff ceiling"
     - "retries a transient error 3 times before leaving the model"
     - "does not retry an authentication error, and fails the video when every generator refuses"
   - `test/layer2-verification.test.ts` › Cross-Family Verification during the run:
     - "verifies a Gemini script on Groq when GROQ_MODEL failed mid-run, never on the failed model"
     - "falls back to GROQ_FALLBACK_MODEL third and verifies its script on Gemini"
3. **Verifier cross-family; otherwise a different same-family model with the "verifier không độc lập" warning; never the generator; none available → `FAILED_LLM`.** Met.
   - Cross-family: "runs one verify call on all claims, then one policy call, on Gemini when Groq wrote the script".
   - Same family with the warning: "verifies on another Groq model with the "verifier không độc lập" warning when Gemini fails the health check".
   - Never the generator, and none available → `FAILED_LLM`: "fails closed as FAILED_LLM when no model other than the generator is left to verify". It asserts that no `verify` or `policy` call was made, that there is no Gate 1 message, and `fail_count` 1.
4. **`verify` returns exactly the sent claim-ID set or counts as a failed attempt; unsupported claims regenerate, max 3.** Met. All in `test/layer2-verification.test.ts` › Layer 2 verification:
   - "counts a verify answer that skips, repeats or invents a claim ID as a failed attempt and asks again"
   - "fails the video when the verifier never covers exactly the claims sent"
   - "regenerates the script with each unsupported claim fed back, then sends the verified one to Gate 1"
   - "feeds a policy finding back to the scriptwriter"
   - "fails the video as FAILED_LLM when claims stay unsupported after 3 regenerations, without Gate 1"
5. **Gate 1 message shows generator and verifier models.** Met.
   - Asserted in the first Layer 2 test (`Generator: …`, `Verifier: …`, plus `videos.verifier_llm_model`) and in every selection test.
   - Also in `test/walking-skeleton.test.ts` at the two Gate 1 truncation tests: the footer `Generator: openai/gpt-oss-120b · Verifier: gemini-3.5-flash-lite · 25s` survives truncation.
6. **Scenario tests cover each verifier-selection branch.** Met. The branches are cross-family, same family with the warning, cross-family after a missing primary, cross-family after a mid-run failure, third generator verified on Gemini, and none available. Each has its own test, listed under items 1–3.

**Rerun on 2026-11-20**

- `npx tsc --noEmit`: exit 0.
- `npx vitest run`: 9 files passed, 3 skipped. 197 tests passed, 0 failed, 14 skipped. The skipped tests are the opt-in contract suites: Groq 5, Gemini 6, Wikipedia 3.

**Code review:** not rerun. The checklist asks for it only on tickets 08, 15, 16 and 21. The two-axis review done during implementation was fixed in a1f659d.

**Drift against the documentation.** Nothing was edited; these are proposals.

- **ADR-0003 §1** says "At startup the pipeline lists models…". The spec's run order puts "config and health checks" before startup recovery. The code runs the check only right before admission. This is an operator decision (2026-11-20). Proposal: an amendment note in ADR-0003, or a new ADR on when the LLM health check runs.
- **Plan §7.2** says "Cả hai thất bại thì dừng lượt" (both failing means stop the run). The code stops when fewer than 2 models are usable. This is an operator decision (2026-11-20). Proposal: record it in the same ADR note.
- **Plan §7.5** says "Với từng claim, hỏi một LLM" (ask an LLM for each claim). ADR-0003 §3 replaced this with one batched `verify` call, and the code follows the ADR. Proposal: update the plan's wording.
- **`SCRIPT_DRAFTED` and `SCRIPT_VERIFIED`.** Layer 2 runs inside the script generation loop, so a script reaches `SCRIPT_DRAFTED` only after Layer 1 and Layer 2 have both passed, and `SCRIPT_VERIFIED` follows immediately. The documents do not define a separate meaning for `SCRIPT_DRAFTED`, so there is no direct conflict. It is worth stating in the glossary if a meaning is ever needed.
- **Policy prompt.** It sends `closing_question` along with the ADR-0003 fields, treated as part of "full narration" because it is spoken.
- **GLOSSARY "Layer 2 Check"** matches the code. The "Layer 1 Check" drift noted in ticket 06 remains.

**Safety**

- `f0b3c36..HEAD` touches no `.env`, `data/` or secrets path.
- No key-shaped string was added, apart from the placeholder `AIza_invalid_key_for_contract_test` in the contract test. The ticket records only key prefixes (`AIza…`, `AQ.…`).
- No YouTube, upload or publish file was touched, and no real YouTube upload was made.

**Remaining work:** unchanged from the "implemented" section. Ticket 08 needs a `ModelPool` in the approver. Ticket 18 adds models to the run report. The ADR notes above are proposed, not made.

**Operator step:** none left. The Gemini contract run is done. The operator should also put the new AI Studio key into `LLM_PROVIDER_2_KEY` in `.env` (not checked, since `.env` is not read) and revoke the Vertex AI key that was pasted into the conversation.
