# 08: Gate 1 complete: Edit Sheet, edit verification, reject rules

**What to build:** The operator can edit a script from Telegram: pressing Edit sends an Edit Sheet, the operator replies with changed lines, the approver verifies the edit synchronously and either rejects it with per-line errors or applies it as a new version with fresh buttons. Reject follows the cooldown and blocking rule, and edit metrics are computed at the final approval (ADR-0010, ADR-0015).

**Blocked by:** 07 (Layer 2 verification with Gemini and Cross-Family Verification)

**Status:** ready-for-agent

**Covers:** Spec: `.scratch/phase-1-mvp-local/spec.md`, user stories 46-53, 62.

- [ ] Edit sends an HTML `<pre>` Edit Sheet with force-reply, split into two messages above 4096 characters; state is unchanged.
- [ ] Parser accepts only whitelisted keys and flattened `data{i}.*` leaf paths; rejects unknown keys, prototype paths, raw JSON, and scene count changes; supports continuation lines.
- [ ] Edits are all-or-nothing through Zod, Layer 1, Layer 2, and policy, with per-line errors; the unbacked-number message names the number.
- [ ] Accepted edits bump `script_version`, rotate the nonce, write `script_edits`, and resend Gate 1; replies to outdated sheets are refused.
- [ ] `script_original_json` is frozen at the first Gate 1 send; `edit_ratio`, `edit_words_ratio`, `edit_count`, `aux_edited_fields_count`, and First-Pass Approval are computed at the final approval.
- [ ] Reject sets cooldown and `reject_count++`; the second rejection at either gate blocks the Topic.
