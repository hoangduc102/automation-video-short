# 05: Real script generation with Groq

**What to build:** The fake LLM is replaced for brief and script generation: the pipeline calls Groq with strict JSON Schema for the Originality Brief and then the script, validates both with Zod, retries transient errors and schema errors within limits, and records every call in `llm_calls`.

**Blocked by:** 02 (Walking skeleton: fixture topic to PUBLISHED with fakes)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 19, 20, 23, 24, 29, 30.

- [ ] Brief and script are produced by `GROQ_MODEL` with strict structured output and validated by Zod against the versioned script schema (`schema_version`).
- [ ] Scene count and word bounds are derived from the assigned Duration Bucket, `WPM_BASE`, and `PAUSE_MS`, and enforced.
- [ ] Transient errors back off up to 3 times; schema errors are fed back up to 3 times; then `FAILED_LLM`, `topics.fail_count++`, Telegram alert, and `blocked` after 3 failures.
- [ ] Every call (purpose, provider, model, attempt, tokens, latency, ok, error) is written to `llm_calls`; `videos.llm_model` holds the winning generator.
- [ ] Scenario tests via fake LlmClient; opt-in contract test against real Groq.
