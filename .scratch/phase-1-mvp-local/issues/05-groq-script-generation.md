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
