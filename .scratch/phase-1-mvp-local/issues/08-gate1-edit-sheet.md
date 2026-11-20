# 08: Gate 1 complete: Edit Sheet, edit verification, reject rules

**What to build:** The operator can edit a script from Telegram: pressing Edit sends an Edit Sheet, the operator replies with changed lines, the approver verifies the edit synchronously and either rejects it with per-line errors or applies it as a new version with fresh buttons. Reject follows the cooldown and blocking rule, and edit metrics are computed at the final approval (ADR-0010, ADR-0015).

**Blocked by:** 07 (Layer 2 verification with Gemini and Cross-Family Verification)

**Status:** resolved

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 46-53, 62.

- [x] Edit sends an HTML `<pre>` Edit Sheet with force-reply, split into two messages above 4096 characters; state is unchanged.
- [x] Parser accepts only whitelisted keys and flattened `data{i}.*` leaf paths; rejects unknown keys, prototype paths, raw JSON, and scene count changes; supports continuation lines.
- [x] Edits are all-or-nothing through Zod, Layer 1, Layer 2, and policy, with per-line errors; the unbacked-number message names the number.
- [x] Accepted edits bump `script_version`, rotate the nonce, write `script_edits`, and resend Gate 1; replies to outdated sheets are refused.
- [x] `script_original_json` is frozen at the first Gate 1 send; `edit_ratio`, `edit_words_ratio`, `edit_count`, `aux_edited_fields_count`, and First-Pass Approval are computed at the final approval.
- [x] Reject sets cooldown and `reject_count++`; the second rejection at either gate blocks the Topic.

## Comments

### 2026-11-20: implemented

**Commits:** a356d9b (feature), c48cb97 (review fixes).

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

### 2026-11-20: acceptance and close

**Range:** `ca741f9..HEAD`, where `ca741f9` (`chore(tickets): close 07 layer2-gemini`) is the commit before the first "(ticket 08)" commit. Commits in the range:

- a356d9b feat(gate1): the feature (ticket 08).
- c48cb97 fix(gate1): review fixes (ticket 08).
- 67e0668 chore(topics): the MVP Topic bank. It is not part of ticket 08; it was committed afterwards at the operator's request.

**Evidence per checkbox.** All tests are in `test/gate1-edit.test.ts` unless another file is named.

1. **Edit Sheet with `<pre>` and force-reply, split above 4096 characters, state unchanged.** Met.
   - "Gate 1 Edit Sheet › sends the current script as an HTML <pre> Edit Sheet with force-reply, leaving the state unchanged". It asserts the exact sheet lines and `force_reply`, and that state, nonce, `tg_message_id` and `script_json` do not change.
   - "Gate 1 Edit Sheet › splits an Edit Sheet longer than 4096 characters into two messages, both valid reply targets".
   - "Gate 1 edits › keeps the sheet messages that were sent when a later part fails".
   - `test/walking-skeleton.test.ts` › "puts only <action>:<nonce> in the buttons…": the buttons are Duyệt kịch bản, Sửa, Loại.
2. **Whitelisted keys and `data{i}.*` leaves; unknown keys, prototype paths, raw JSON and scene count changes refused; continuation lines.** Met.
   - "Gate 1 edits › refuses an edit with %s and leaves the script unchanged", 11 cases: unknown key, `__proto__` path, `constructor.prototype` path, raw JSON, raw JSON in a data leaf, added scene, removed scene, edited claim, duplicate key, text for a numeric leaf, first line without a key.
   - Continuation lines:
     - "applies a verified edit as a new version…" (`scene2` over two lines);
     - "takes back a multi-line description copied unchanged from the sheet, even with "word:" and URL lines";
     - "joins a tags continuation line as more tags".
3. **All-or-nothing through Zod, Layer 1, Layer 2 and policy, with per-line errors; the unbacked-number message names the number.** Met.
   - "refuses an edit with %s before Layer 2, naming the line", 7 cases: unbacked number ("Number 42 has no matching claim; remove the number or Reject the script"), title over 70, headline over 35, hook over 14 words, label over 15, bucket word count, angle brackets.
   - "refuses an edit the Layer 2 policy screen flags, and keeps the script".
   - "refuses the edit and keeps the script when no verifier can check it".
   - Each refusal asserts that `script_json`, version, nonce and `tg_message_id` are unchanged and that no `script_edits` row exists.
4. **Accepted edits bump `script_version`, rotate the nonce, write `script_edits` and resend Gate 1; replies to outdated sheets are refused.** Met.
   - "applies a verified edit as a new version and resends Gate 1 with fresh buttons". It checks version 2, a new nonce, the `script_edits` row with changed fields and before/after values, `verify` + `policy` calls, the old buttons removed, the new Gate 1 message carrying the new nonce, and the old Approve answering "Nút đã hết hạn".
   - "refuses a reply to an Edit Sheet of an older version, pointing at the latest Gate 1 message".
   - "accepts a reply to the current Gate 1 message itself".
   - "ignores replies from another chat or another user".
5. **`script_original_json` frozen at the first Gate 1 send; metrics computed at the final approval.** Met.
   - `test/walking-skeleton.test.ts` › "admits the fixture Topic, stores brief, script and claims, and waits at SCRIPT_REVIEW": `script_original_json` equals the first script.
   - "Gate 1 edit metrics", four tests:
     - "records a First-Pass Approval with no edits as zero edits";
     - "computes edit_ratio over the 3 + 2 × scenes core fields and words against the original" (2/11 and 2/93);
     - "ignores normalization-only differences and counts an edit undone later as an edit, not a change";
     - "recomputes the metrics at the last approval: a script %s", 2 cases: a return to review with and without an edit. The original stays frozen.
6. **Reject sets the cooldown and `reject_count++`; the second rejection at either gate blocks the Topic.** Met. "Gate 1 reject", four tests:
   - "returns the Topic to ready with a 14-day cooldown and one more rejection, and admits it only after the cooldown";
   - "blocks the Topic on its second rejection";
   - "blocks the Topic on a Gate 1 rejection that follows a Gate 2 rejection";
   - "takes the cooldown from REJECT_COOLDOWN_DAYS".

**Manual check by the operator (2026-11-20, dev bot, throwaway `DATA_DIR=./data-test08`).**

- Pressing Sửa sent the Edit Sheet.
- A reply changing `title` was accepted. Layer 2 ran on `gemini-3.5-flash-lite`, the video moved to version 2 with a `script_edits` row, and a new Gate 1 message was sent.
- Duyệt then recorded `edit_count` 1, `edit_ratio` 0.0909 and `edit_words_ratio` 0.097.
- The folder was deleted afterwards. No TTS, render or upload ran.

**Rerun on 2026-11-20**

- `npx tsc --noEmit`: exit 0.
- `npx vitest run`: 10 files passed, 3 skipped. 235 tests passed, 0 failed, 14 skipped. The skipped tests are the opt-in contract suites: Groq 5, Gemini 6, Wikipedia 3. `test/gate1-edit.test.ts` alone has 38 tests, all passing.

**Code review (`/code-review` high on `ca741f9..HEAD`).** None of these is fixed; each waits for the operator's decision.

- Correctness:
  1. A refusal reply can exceed 4096 characters (20 errors × up to 300 characters). Telegram then rejects it and the operator gets no answer. `src/approver/script-edit.ts` `refuse`.
  2. A reformatted number in a data leaf (`16.0` or `016` for 16) counts as a change. The edit is recorded even though the script is identical, which costs the First-Pass Approval. `sameValue`.
  3. A shortened sheet line, copied back unchanged, would store the "(quá dài…)" note into `description`. `src/gates/edit-sheet.ts` `shorten`.
  4. Approval does not clear `edit_sheet_message_ids_json`. After a return to review at the same version (duration overshoot, or ticket 14), sheets sent before the approval are accepted again.
  5. `refuseOutdated` treats a reply to any bot message as an outdated edit. Its reply to the latest Gate 1 message fails silently if that message was deleted.
  6. `addReplyTargets` runs in a `finally` and can mask the send error.
- Efficiency:
  7. Layer 2 backoff inside `handleUpdate` (up to 60 s per retry) blocks the update loop, so other button presses can expire.
- Reuse:
  8. `say` and `removeButtons` duplicate `ApproverCore#notify` and `#removeButtons`, and tag normalization is written twice.
- Simplification:
  9. Edit Sheet keys are encoded in about 8 places; one key table would serve them all.

**Drift against the documentation.** Nothing was edited; these are proposals.

- **ADR-0010 §2, continuation against unknown keys.** The ADR states both rules. The reading the code takes is under "Decisions made during implementation" above. Proposal: an amendment note in ADR-0010 recording that reading.
- **ADR-0010 §3, "split across two messages".** The code splits into as many parts as needed and tracks all of them. Proposal: reword to "two or more".
- **ADR-0010 §2, "Input is Unicode NFC and whitespace normalized".** The spec ("normalization … for comparison and verification only; the operator's text is stored as typed") is followed: the stored text is not NFC-normalized. Proposal: align the ADR wording with the spec.
- **ADR-0009 §1, configurable cooldown.** The setting has no name in plan §15. Proposal: add `REJECT_COOLDOWN_DAYS` (default 14) to plan §15.
- **`script_edits.before_json` / `after_json`.** Neither the ADR nor plan §11 says what they hold. The code stores only the changed fields, keyed by Edit Sheet key. Proposal: one line in ADR-0010 §3.
- **Bucket word bounds checked on edits.** ADR-0001 §1 checks word count before review; checking it on edits is not written anywhere. Proposal: mention it in ADR-0010 §2 as part of "length overflow".
- **No LLM health check in `approver`.** It verifies edits on a fresh `ModelPool` of all configured models, while ADR-0003 describes the health check only for the pipeline. Proposal: one line in ADR-0003.
- **Topic categories** (from the Topic bank commit, outside this ticket). `topics/mvp.yaml` uses `pricing`, `cognitive-bias`, `scarcity`, `brand-case` and `marketing-tactic` for the five categories of plan §6.1. Ticket 09 weights by them. Proposal: a GLOSSARY entry "Topic category" listing these values.
- **Source Pack size** (found while drafting the Topic bank). The whole snapshot text goes into the brief and script prompts, and Groq's free tier allows 8,000 tokens per minute. Nothing documents a size limit. Proposal: a note in plan §6.2, or an ADR on Source Pack size.

**Safety**

- `ca741f9..HEAD` touches no `.env` (only `.env.example`), no `data/` and no secrets path.
- No key-shaped string was added.
- No YouTube, upload or publish file was touched.
- The only YouTube uploads in `data/system.db` (`DRYede9d335`, `ZdGaqS7CUnY`) date from 2026-11-18, before this ticket. No `UPLOADING` or `PUBLISHED` transition has happened since 2026-11-20.

**Remaining work**

- Gate 2 "Edit script" and Gate 2 Reject: ticket 14. It reuses `releaseTopicAfterRejection` and the Edit Sheet.
- Similarity warnings at Gate 1: ticket 09.
- The code-review findings above, if the operator wants them fixed.

**Operator steps**

1. Confirm the implementation decisions listed above: `REJECT_COOLDOWN_DAYS`, the continuation reading, normalization-only edits, and the extra checks.
2. Decide which code-review findings to fix, and whether to amend ADR-0010, ADR-0003, plan §15, plan §6.2 and the GLOSSARY as proposed.
3. Optionally set `REJECT_COOLDOWN_DAYS` in `.env` (the default is 14). It is not read by the agent.

### 2026-11-20: code-review findings 1–3 fixed

The operator chose to fix findings 1–3. Findings 4–9 stay open.

1. **Refusal length.** A refusal now lists only the errors that fit in 4096 characters, together with the header and footer. The rest is counted as "… và N lỗi khác". Test: "keeps a refusal with many long errors within one 4096-character message".
2. **Same value written differently.** Change detection now applies each edit and reads it back as the sheet shows it. `16.0` for the number 16, or tags spaced differently, therefore count as no change: no version bump, no `script_edits` row, and First-Pass Approval is kept. Test: "treats %s as no change" (a number written differently; tags with other comma spacing).
3. **Shortened sheet lines.** A value that still carries the "(quá dài để hiển thị hết; …)" note is refused per line ("the Edit Sheet shortened this value; send the full new value without the note"), so the note is never stored. Test: "refuses a line copied back as the sheet shortened it, instead of storing the note".

Rerun: `npx tsc --noEmit` exit 0; `npx vitest run` 239 passed, 0 failed, 14 skipped (opt-in contract suites).

