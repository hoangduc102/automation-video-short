# 08: Gate 1 complete: Edit Sheet, edit verification, reject rules

**What to build:** The operator can edit a script from Telegram: pressing Edit sends an Edit Sheet, the operator replies with changed lines, the approver verifies the edit synchronously and either rejects it with per-line errors or applies it as a new version with fresh buttons. Reject follows the cooldown and blocking rule, and edit metrics are computed at the final approval (ADR-0010, ADR-0015).

**Blocked by:** 07 (Layer 2 verification with Gemini and Cross-Family Verification)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 46-53, 62.

- [x] Edit sends an HTML `<pre>` Edit Sheet with force-reply, split into two messages above 4096 characters; state is unchanged.
- [x] Parser accepts only whitelisted keys and flattened `data{i}.*` leaf paths; rejects unknown keys, prototype paths, raw JSON, and scene count changes; supports continuation lines.
- [x] Edits are all-or-nothing through Zod, Layer 1, Layer 2, and policy, with per-line errors; the unbacked-number message names the number.
- [x] Accepted edits bump `script_version`, rotate the nonce, write `script_edits`, and resend Gate 1; replies to outdated sheets are refused.
- [x] `script_original_json` is frozen at the first Gate 1 send; `edit_ratio`, `edit_words_ratio`, `edit_count`, `aux_edited_fields_count`, and First-Pass Approval are computed at the final approval.
- [x] Reject sets cooldown and `reject_count++`; the second rejection at either gate blocks the Topic.

## Comments

### 2026-11-20: implemented

**Commits:** a356d9b (feature), plus the review-fix commit that follows it.

**What was built**

- `src/gates/edit-sheet.ts`: the Edit Sheet. Each editable field is one `key: value` line inside `<pre>`, in this order: `title`, `hook`, then `scene{i}`, `headline{i}` and the `data{i}.*` leaves of each scene, then `closing_question`, `description`, `tags`. The sheet is split between whole lines when it exceeds 4096 characters.
- `src/gates/edit-parse.ts`: the reply parser and `applyEdits`. The whitelist is built from the current script's sheet.
- `src/gates/edit-metrics.ts`: `edit_ratio`, `edit_words_ratio` and `aux_edited_fields_count`.
- `src/gates/gate1.ts`: the Gate 1 sender, now shared by `pipeline` and `approver`.
- `src/approver/script-edit.ts`:
  - Edit press: sends the sheet and changes no state and no nonce. The sheet's message IDs go to `edit_sheet_message_ids_json` for the current `script_version`.
  - Reply handling: Zod → Duration Bucket fit → Layer 1 (with the regex policy) → Layer 2 `verify` + `policy`, all or nothing. Any failure lists the errors per reply line.
  - Accepted edit, in one transaction with a CAS on `script_version`: `script_json`, claims deleted and re-inserted, version + 1, a `script_edits` row, and a new nonce. Then the old buttons are removed and Gate 1 is resent. If the resend fails, run-once resends it because `tg_message_id` is NULL.
  - `recordEditMetrics`: runs inside the CAS transaction of every `SCRIPT_REVIEW → SCRIPT_APPROVED`. `edit_count` is the number of `script_edits` rows. First-Pass Approval is `edit_count = 0` at the last approval; it has no column of its own (GLOSSARY).
- `releaseTopicAfterRejection` (`src/db/videos.ts`): the shared reject rule, ready for Gate 2 in ticket 14. The Topic goes back to `ready` with `cooldown_until` and `reject_count + 1`; the second rejection at either gate sets `blocked`.
- The approver now takes `llm` and `random` ports. Layer 2 for an edit runs on a fresh `ModelPool` of every configured model, with no health check. A model that fails is left out for that edit only. The verifier is chosen against the script's generator found in `llm_calls` (ADR-0003).
- `script_original_json` is frozen only when it is still NULL.

**Decisions made during implementation (please confirm)**

- **Reject cooldown setting.** The spec left the name open ("Gaps to resolve during implementation"). It is now `REJECT_COOLDOWN_DAYS`, default 14, and is listed in `.env.example`.
- **Continuation lines against unknown keys.** ADR-0010 §2 says both "any subsequent line not starting with a valid key is appended to the previous key's value" and "any invalid key … rejects the entire submission". The code reads them like this:
  - A line shaped like `lowercase_word:` whose key is not on the sheet is refused as an unknown key, with a hint. Such a line is not taken as a continuation.
  - Exception: inside the multi-line `description`, a `word:` line is text, unless the word can only be a sheet key (`title`, `scene5`, `data1.x`, `claim…`, or a prototype path). Without this, a description copied back unchanged from the sheet could be refused.
  - A URL (`https://…`) never counts as a key.
- **Joining continuation lines.** They join with a space, with `, ` in `tags`, and with a line break in `description`.
- **Normalization-only edits.** An edit that differs only after normalization (whitespace, quote style, dashes) is answered "không đổi gì" and is not stored.
- **Extra refusals and checks.**
  - A key sent twice is refused.
  - A numeric data leaf must receive a number.
  - Edits are also checked against the Duration Bucket word bounds, as "length overflow".
- **Sheet split.** The sheet splits into as many parts as it needs, which is two for realistic scripts. A single line too long for a whole message is shown shortened, with a note.
- **Operator messages and wording.**
  - A message that is not a reply gets a short hint.
  - A reply to any message that is not the current Gate 1 message or Edit Sheet is refused as outdated. When exactly one script is in review, the refusal replies to its latest Gate 1 message.
  - Parser and verification errors are in English inside a Vietnamese frame, as in the ADR's own message.

**Tests:** `test/gate1-edit.test.ts` drives the scenarios through `runOnce()` and `handleUpdate()`:

- the Edit Sheet and its split;
- an accepted edit;
- every refusal kind: unknown key, prototype and constructor paths, raw JSON, added or removed scene, claim edit, duplicate key, non-number, unbacked number, title, headline, hook, label and bucket overflow, angle brackets, a Layer 2 policy finding, and no verifier;
- outdated sheet;
- foreign chat or user;
- the metrics, including the last approval after a return to review, which is simulated in the database until ticket 14 adds the Gate 2 button;
- the reject cooldown and blocking.

**Review:** two-axis review done. These fixes are in the review-fix commit:

- continuation lines with `word:` and URLs;
- tags continuation;
- keeping the sheet parts that were sent when a later part fails;
- the reusable cooldown computation;
- a DB-error guard on the Edit press;
- header room for 10 or more parts;
- duplicated types and parsing.

Not changed (judgement calls): Edit Sheet keys are still listed in several functions, and `script-edit.ts` still has raw SQL, as `scripting.ts` does.

**Remaining:** Gate 2 "Edit script" and Gate 2 Reject are ticket 14. Similarity warnings at Gate 1 are ticket 09.

