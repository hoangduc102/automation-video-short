# 05: Real script generation with Groq

**What to build:** The fake LLM is replaced for brief and script generation: the pipeline calls Groq with strict JSON Schema for the Originality Brief and then the script, validates both with Zod, retries transient errors and schema errors within limits, and records every call in `llm_calls`.

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 19, 20, 23, 24, 29, 30.

- [x] Brief and script are produced by `GROQ_MODEL` with strict structured output and validated by Zod against the versioned script schema (`schema_version`).
- [x] Scene count and word bounds are derived from the assigned Duration Bucket, `WPM_BASE`, and `PAUSE_MS`, and enforced.
- [x] Transient errors back off up to 3 times; schema errors are fed back up to 3 times; then `FAILED_LLM`, `topics.fail_count++`, Telegram alert, and `blocked` after 3 failures.
- [x] Every call (purpose, provider, model, attempt, tokens, latency, ok, error) is written to `llm_calls`; `videos.llm_model` holds the winning generator.
- [x] Scenario tests via fake LlmClient; opt-in contract test against real Groq.

## Comments

### 2026-11-19: implemented

**Commits:** 29bdc2e (feature), d9906d5 (review fixes), 4c37118 (contract test guard).

**Operator decisions (2026-11-19)**

- Word bounds are calibrated on the ADR-0011 table: exact at `WPM_BASE=2.6` and `PAUSE_MS=250`, scaled by the ratio of speakable words `(T − scenes · PAUSE_MS) · WPM_BASE` otherwise. Only buckets 25/35/50 are supported; any other `DURATION_BUCKETS` is refused at startup.
- Scene counts stay the ADR-0011 table (25s: 4, 35s: 4–5, 50s: 5–6).

**Implementation choices**

- Scene `data` goes to the model as `{path, value}` leaves (the Edit Sheet's `data{i}.*` paths) because strict JSON Schema cannot describe a free-form object; code rebuilds the object, so `script_json` keeps its shape.
- "Up to 3 times" means 3 retries after the first call, with separate budgets for transient errors and fed-back errors (at most 4 calls per class).
- The run report sent after every run is the Telegram alert for `FAILED_LLM`, and says when the Topic became `blocked`.
- A `retry-after` longer than 60 s (a daily quota) gives up at once rather than holding the Run Lock.

**Evidence**

- `test/script-generation.test.ts` (14 scenarios through `runOnce()`): strict schema and leaf data, bucket word and scene bounds fed back, `WPM_BASE` scaling, `llm_calls` rows, schema feedback, giving up after 3 feedbacks, blocking on the third failure, transient backoff with `retry-after`, giving up after 3 transient retries, no retry on auth, refusing unsupported buckets.
- `test/contract/groq.test.ts` (opt-in, `CONTRACT_GROQ=1` with `GROQ_API_KEY` in the shell): the operator ran it on 2026-11-19 with `GROQ_MODEL` from the shell (default `openai/gpt-oss-120b`) and all 5 passed (brief under strict schema with token usage; Groq accepts the full strict script schema; health check lists the model; unknown model → `model_unavailable`; bad key → `auth`). A first run without a key failed with 401 on every request, which 4c37118 now reports up front.

**Open questions for the operator**

- Plan §10.1 and §7.2 add `fail_count++` on every `FAILED_LLM`, so a revoked key or a removed model also counts against a healthy Topic (blocked after 3 runs). **Decided 2026-11-19: keep the plan.** The startup health check of ticket 07 is the guard (recorded on ticket 07).
- Ticket 06 adds a "max 3" regeneration loop for Layer 1. If it wraps this one, a script could take up to ~16 calls against Groq's 8,000 tokens per minute. **Decided 2026-11-19: one shared budget of 3** (recorded on ticket 06).
- `countWords` counts a figure such as "$1,299" as one word; Elastic Duration Fitting (ticket 10) has to absorb that.

### 2026-11-19: acceptance

**Range:** BASE `cd54670` (the commit before the first "(ticket 05)" commit); `cd54670..HEAD` = 29bdc2e, d9906d5, 4c37118, 5a89c13, 8cae65d, 42edf27, confirmed by the operator.

**Evidence per checkbox**

1. **Strict structured output from `GROQ_MODEL`, Zod, `schema_version`:**
   - `test/script-generation.test.ts` › script generation with Groq › "asks GROQ_MODEL for the brief and the script and stores scene data given as leaf paths as an object". The fake LLM converts every request schema to strict JSON Schema, as the adapter does, and the stored script has `schema_version: 1`.
   - › script generation retries › "feeds a schema error back to the model with the failing path".
   - `test/contract/groq.test.ts` (operator run, 5/5 passed): "returns an Originality Brief under strict JSON Schema, with token usage" and "accepts the full script schema in strict mode".
2. **Scene and word bounds from the Duration Bucket, `WPM_BASE` and `PAUSE_MS`, enforced:** › script generation with Groq:
   - "feeds a script outside the Duration Bucket's word bounds back to the model and keeps the corrected one"
   - "feeds a scene count the Duration Bucket does not allow back to the model"
   - "derives the word bounds from WPM_BASE and PAUSE_MS"
   - › Duration Bucket configuration › "refuses DURATION_BUCKETS outside the calibrated 25, 35 and 50 seconds"
3. **Backoff ×3, feedback ×3, `FAILED_LLM`, `fail_count++`, Telegram alert, `blocked` after 3:** › script generation retries:
   - "backs off on transient errors, honouring retry-after, and then succeeds"
   - "gives up after 3 transient retries"
   - "gives up at once, without waiting, when retry-after is longer than the backoff ceiling"
   - "gives up after 3 fed-back errors: FAILED_LLM, fail_count + 1 and an alert" (the alert is the run report on the fake Telegram)
   - "blocks the Topic on its third failure and says so in the alert"
   - "does not retry an authentication error"
4. **Every call in `llm_calls`; `videos.llm_model` is the winning generator:**
   - › script generation with Groq › "records tokens, latency and outcome of every call, and the winning generator on the video"
   - The attempt and ok columns are also checked in the retry scenarios above.
5. **Scenario tests via the fake LlmClient; opt-in contract test against real Groq:**
   - All of the above go through `runOnce()` with real SQLite and `FakeLlmClient`.
   - The contract test is `test/contract/groq.test.ts` (opt-in, `CONTRACT_GROQ=1`); the operator's run on 2026-11-19 passed 5/5.

All five checkboxes are met. Status stays `resolved`.

**Rerun on 2026-11-19**

- `npx tsc --noEmit`: exit 0.
- `npx vitest run`: 7 files passed, 2 skipped. 132 tests passed, 0 failed, 8 skipped (the opt-in contract suites: Groq 5, Wikipedia 3).

**Safety**

- No `.env`, `data/` or secrets path in `cd54670..HEAD`, and no key-shaped string added.
- No YouTube code changed: the only YouTube-related file touched is `test/youtube-upload.test.ts`, where the fake LLM's answer now goes through `toGeneratedScript`.
- The only real external calls in this ticket were the operator's Groq contract runs; nothing was uploaded to YouTube.

**Drift from the docs (not edited; awaiting the operator)**

- **ADR-0011 §1 and the GLOSSARY entry for Duration Bucket:**
  - Both say scene count and word bounds are "derived by formula". The code calibrates word bounds on the ADR table and keeps scene counts as a fixed table.
  - The code also refuses any `DURATION_BUCKETS` other than 25/35/50.
  - These are the operator's 2026-11-19 decisions. Proposal: a short new ADR, "Calibrated word bounds and supported Duration Buckets", and a glossary wording change ("scene count fixed per bucket; word-count bounds scaled from the ADR-0011 baseline").
- **Plan §7.3 and ADR-0010 §2 (scene `data`):** `script_json` keeps `data` as an object, but the model sends it as `{path, value}` leaves. Proposal: a note in plan §7.3 that this is the transport form. A possible glossary term is "Data Leaf": one `data{i}.*` path and its value, shared by the Edit Sheet and the scriptwriter's answer.
- **Plan §7.2 (retries):**
  - The plan does not say that "tối đa 3 lần" (at most 3 times) means 3 retries after the first call, that the transient and feedback budgets are separate, or that Layer 1 shares the feedback budget (ticket 06 decision).
  - It also does not say that a `retry-after` over 60 s gives up at once.
  - Proposal: one sentence in §7.2.
- **Plan §7.2 (startup check):** "Khi khởi động: lấy danh sách model…" (at startup: list the models…). `GroqLlmClient.healthCheck` exists, but `run-once` does not call it yet; it belongs to ticket 07 (recorded there).
- **docs/research/groq-limits.md §1.2 and §5.2:** these suggest pacing between steps and recording Groq tokens in `usage_counters`. Neither is implemented; tokens live only in `llm_calls`, and a 429's `retry-after` is the only pacing. This ticket did not require them. Plan §11 lists `llm_tokens` as a `usage_counters` name for later use.
- **`llm_calls.ok`:** a call whose answer was valid JSON but outside the Duration Bucket's bounds is recorded with `ok = 0` and `error = "rejected: …"`. Plan §11 does not define `ok` for this case.

**Remaining:** none for this ticket. Follow-ups belong to ticket 06 (Layer 1 inside the shared budget), ticket 07 (wire the health check before admission) and ticket 10 (word count of figures).

**Operator steps:** none left. The Groq contract run is done.
