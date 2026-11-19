# 06: Layer 1 verification and regeneration loop

**What to build:** Scripts are checked by code before Gate 1: quotes must be substrings of their snapshots, numbers and units must match, every on-screen or spoken number must map to a claim, length limits and the non-duplicated hook rule hold, and regex policy catches advice and guarantee language. Failures are fed back to the generator up to 3 times.

**Blocked by:** 05 (Real script generation with Groq)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 31-35, 40.

- [x] `source_quote` substring check after NFC, whitespace, quote, dash, and ellipsis normalization.
- [x] Numeric claims: number, currency, and unit appear in the quote, accepting 1,000 / 1000 / 1 thousand variants.
- [x] Any number in narration, headline, or scene data without a claim fails with a specific message.
- [x] Title, hook (<= 14 words), headline, label, and tag limits enforced; `scenes[0].narration` must not start with the hook.
- [x] Regex policy checks run in Layer 1.
- [x] Failures regenerate with the error list, max 3 attempts, then `FAILED_LLM`; claims are replaced in the same transaction on every script change.
- [x] Verification is a shared library callable by both pipeline and approver.

## Comments

### 2026-11-19: operator decision on the regeneration budget

- Layer 1 failures share the feedback budget that ticket 05 built for schema errors and Duration Bucket bound violations: at most 3 fed-back retries in total per generation, so at most 4 script calls per video for content problems. Transient retries (rate limits, 5xx) keep their own separate budget of 3.
- So Layer 1 runs inside the `problems` check of `generate` (`src/pipeline/generation.ts`), not in a second loop around it. "max 3 attempts" in the checkbox above is read as these 3 shared retries.
- Why: separate nested loops allow about 16 script calls per video against Groq's free tier of 8,000 tokens per minute (docs/research/groq-limits.md). Plan §7.2 also gives one limit for "Lỗi schema hoặc kiểm chứng" (schema or verification errors).

### 2026-11-19: implemented

**Commits:** 70be40f (feature), 4e86873 (review fixes).

**What was built**

- `src/verification/` holds the Layer 1 Check as pure functions over a Zod-valid `Script` and its Source Pack:
  - `verifyLayer1(script, pack)` returns `{path, message}` problems.
  - `formatProblem` turns each problem into `path: message` for the model.
  - `normalize.ts` normalizes text for comparison.
  - `numbers.ts` extracts figures.
  - `policy.ts` is the regex screen.
- `src/db/source-pack.ts` (`loadSourcePack`) and `src/domain/source-pack.ts` (`SourcePackEntry`) let the approver load the same pack in ticket 08.
- `scriptProblems` in `src/pipeline/scripting.ts` runs the Duration Bucket checks and then `verifyLayer1`, inside the `problems` check of `generate`. Layer 1 therefore uses the shared budget of 3 fed-back retries, as decided above. The old snapshot and claim-ID checks moved into Layer 1.
- `SCRIPT_LIMITS` in `src/domain/script.ts` holds the plan §7.3 limits:
  - Zod enforces title (70 characters), headline (35 characters) and tags (8).
  - Layer 1 enforces the hook (14 words) and chart labels (15 characters, on any `data` leaf named `label`).

**Implementation choices**

- Quotes are matched case-sensitively after NFC, whitespace, quote, dash and ellipsis normalization. That is exactly the spec's list. Stored text keeps what the model wrote.
- A figure is backed when it equals one of these:
  - a numeric claim's value, scaled when the unit names a scale (`2.5` with `million USD`);
  - any figure in a numeric claim's quote.

  Backing comes from any numeric claim of the script, not only from the scene's `claim_ids`.
- What counts as a figure:
  - Digits: `1,000`, `1000`, `9,99`, `$2.5 million`, `16%`, `5k`, and also years and `21st`.
  - Words: `sixteen`, `a hundred`, `twenty-five thousand`.
  - A lone number word from zero to ten without a unit (`two plans`, `one of them`) is ordinary language and is not counted. With a unit (`five percent`, `ten dollars`) it is counted.
  - `fifty-fifty` is not a number.
- The hook rule compares lowercase words without punctuation. So `NOBODY buys the third plan - and…` still counts as repeating `Nobody buys the third plan, and…`.
- The regex policy matches only advice or promises addressed to the viewer, because every false hit spends a shared retry. Pricing talk passes: "money-back guarantee", "risk-free trial", "brands invest in decoys", "get-rich-quick ads". Layer 2 `policy` (ticket 07) and Gate 1 judge everything else.
- Problems point at Zod-style paths such as `scenes.1.data.bars.0.value`, so ticket 08 can map them to Edit Sheet keys.

### 2026-11-19: acceptance

**Range:** BASE is `95bf2a4`, the commit before the first "(ticket 06)" commit. `95bf2a4..HEAD` contains 70be40f and 4e86873. The operator confirmed this range.

**Evidence per checkbox.** All tests are in `test/layer1-verification.test.ts` and run through `runOnce()` with real SQLite and `FakeLlmClient`.

1. **Substring check after normalization.**
   - › Layer 1: source quotes › "feeds back a source_quote that is not in its Source Snapshot".
   - › Layer 1: source quotes › "accepts a quote that differs from the snapshot only in Unicode form, whitespace, quotes, dashes and ellipses". This test also checks that the stored quote is unchanged.
   - › Layer 1: numeric claims › "feeds back 12 EUR quoted as "   "", which covers an empty quote.
2. **Number, currency and unit in the quote, with format variants.** All under › Layer 1: numeric claims.
   - "accepts …" × 10: 1,000 / 1000 / 1 thousand; $2.5 million as 2500000 USD and as 2.5 million USD; 2.5 million dollars; €12; 16 percent; 16%; 9,99 euros.
   - "feeds back …" × 7: a wrong value; a null value; a missing USD; a missing percent; EUR quoted for a USD claim; EUR quoted for a `months` claim; an empty quote.
3. **An unbacked number fails with a specific message.** All under › Layer 1: numbers without a claim.
   - "feeds back a number in … that no claim backs" × 7: headline, narration, words in a narration, the hook, scene data, a small number word with a unit, a data label. Each test checks for the message `<path>: number "<x>" has no matching claim`, both in `llm_calls.error` and in the retry prompt.
   - "accepts figures backed by a numeric claim in another format, and ordinary small number words".
   - "reads a scale word after digits as part of the figure, not as a figure of its own".
4. **Title, hook, headline, label and tag limits, and no repeated hook.** All under › Layer 1: limits and the non-duplicated hook:
   - "feeds back a hook over 14 words"
   - "feeds back a first scene that repeats the hook"
   - "feeds back a repeated hook with other punctuation and case"
   - "feeds back a chart label over 15 characters"
   - "feeds back a nested chart label over 15 characters"
   - "feeds back a title over 70 characters"
   - "feeds back a headline over 35 characters"
   - "feeds back more than 8 tags"
   - "accepts a first scene that only shares its opening word with the hook"
5. **Regex policy runs in Layer 1.** All under › Layer 1: regex policy.
   - "feeds back …" × 8: guarantee language, a risk-free promise, investment advice, medical advice, legal advice in a tag, advice in a closing question, a promised outcome, guaranteed results.
   - "accepts pricing and psychology talk: …" × 5.
6. **Regenerate with the error list, at most 3 times, then `FAILED_LLM`; claims replaced in the same transaction.**
   - › Layer 1: regeneration budget › "shares the 3 fed-back retries with schema errors, then fails the video as FAILED_LLM with the Layer 1 errors". The scripted answers are a schema error, a transient error (which has its own budget), then 3 Layer 1 rejections. The result is `FAILED_LLM`, `fail_count` 1, no `claims` rows, and a run report naming the Layer 1 error.
   - › Layer 1: regeneration budget › "stores the claims of the accepted script only, replacing those of rejected answers".
   - Every "feeds back" test above also checks that the retry prompt carries the error list.
   - `replaceClaims` runs in the same `writeTransaction` as the `script_json` write, in `src/pipeline/scripting.ts`.
7. **A shared library that both pipeline and approver can call.**
   - `grep "^import" src/verification/*.ts` shows imports only from `src/domain/` and from inside `src/verification/`. There is no pipeline context, port or database import.
   - `verifyLayer1(script, pack)` is a pure function, and `loadSourcePack(db, videoId)` takes any database handle.
   - The pipeline calls it from `src/pipeline/scripting.ts`. The approver's first call comes with the Gate 1 edits of ticket 08.

All seven checkboxes are met, so Status is set to `resolved`.

**Rerun on 2026-11-19**

- `npx tsc --noEmit`: exit 0.
- `npx vitest run`: 8 files passed, 2 skipped. 184 tests passed, 0 failed, 8 skipped. The skipped tests are the opt-in contract suites (Groq 5, Wikipedia 3).

**Safety**

- `95bf2a4..HEAD` has no `.env`, `data/` or secrets path, and adds no key-shaped string.
- No YouTube code was touched and no real external service was called. Everything ran on fakes.

**Remaining work and drift for later tickets**

- Ticket 08:
  - The operator-facing message for an unbacked number should use the ADR-0010 wording: "Number X has no matching claim; remove the number or Reject the script".
  - The approver must run Zod before `verifyLayer1`, because the title, headline and tag limits live in Zod.
- Ticket 12: the 40-character limit on comparison-card content (plan §7.3) is not enforced yet.
- Glossary drift (a glossary update is proposed, not made):
  - GLOSSARY "Layer 1 Check" includes Zod, and leaves out the limits, the hook rule and the regex policy.
  - The spec's order "Zod → Layer 1 → regex policy" puts the policy after Layer 1, while story 35 and this ticket put it inside Layer 1. The code follows the ticket.

**Operator step:** none. No checkbox needs a manual action.

**Open questions for the operator**

- Plan §7.4 says every number maps to a claim. Should lone number words from zero to ten, without a unit, stay exempt from that rule?
- Is it enough for a figure to be backed by any numeric claim of the script? Or must it map to a claim in that scene's `claim_ids`?
- Should quote matching also ignore case? The spec's list does not include it.
