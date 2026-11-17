# 0015. Gate 2 "Edit Script" Return Path and Unified Topic Rejection Rule
(Đường quay về Cổng 1 từ Cổng 2 và quy tắc Loại topic thống nhất cho hai cổng)

Status: accepted (amends the metric timing in ADR-0010 §4 and extends ADR-0009 §1 reject cooldown to Gate 2) (sửa thời điểm tính chỉ số ở ADR-0010 §4 và mở rộng quy tắc cooldown của ADR-0009 §1 sang Cổng 2)

## Context & Decision (Bối cảnh & Quyết định)

Gate 2 only offered Approve or Reject, so a script flaw noticed only when watching the render (awkward narration, clipped headline, unclear chart label) forced discarding both the approved script and the render, and the topic fate of `VIDEO_REJECTED` was undefined (Cổng 2 chỉ có Duyệt hoặc Loại nên lỗi kịch bản chỉ thấy khi xem video buộc phải bỏ cả kịch bản lẫn bản render, và số phận topic khi `VIDEO_REJECTED` chưa được quy định).

1. **"Edit Script" button at Gate 2 (Nút "Sửa kịch bản" ở Cổng 2):** CAS `VIDEO_REVIEW → SCRIPT_REVIEW`; the video keeps its Permuted Block slot and topic, deletes the previous render under `pending/{video_id}/`, rotates `callback_nonce`, and resends the Gate 1 message with an Edit Sheet. Re-approval reruns TTS and render; re-approving with no edits doubles as "re-render" after a component fix (CAS về `SCRIPT_REVIEW`, giữ suất và topic, xóa bản render cũ, đổi nonce, gửi lại tin Cổng 1 kèm Edit Sheet; duyệt lại thì chạy lại TTS và render, duyệt lại không sửa gì thì dùng như "render lại").
2. **Metrics at the final Gate 1 approval (Chỉ số tính ở lần duyệt Cổng 1 cuối cùng):** `script_original_json` stays frozen per ADR-0010, while `edit_ratio`, `edit_words_ratio`, `edit_count`, and First-Pass Approval are (re)computed at the **last** `SCRIPT_REVIEW → SCRIPT_APPROVED` transition; a script returned from Gate 2 and edited is therefore no longer a First-Pass Approval, while one re-approved unchanged still is (Các chỉ số được tính lại ở lần duyệt Cổng 1 **cuối cùng**; kịch bản bị trả về từ Cổng 2 và có sửa thì không còn là First-Pass, còn duyệt lại không sửa thì vẫn là First-Pass).
3. **Unified reject rule (Quy tắc Loại thống nhất):** Reject at Gate 2 (`VIDEO_REJECTED`) follows the same rule as Gate 1 (`SCRIPT_REJECTED`): topic returns to `ready` with `cooldown_until` and `reject_count++`; the second rejection at either gate marks the topic `blocked` (Loại ở Cổng 2 dùng chung quy tắc với Cổng 1; lần Loại thứ hai ở bất kỳ cổng nào chuyển topic sang `blocked`).

This must be settled before `gates-locked-<date>` because `first_pass_rate` and `avg(edit_ratio)` are MVP gate criteria (§12.2) (Phải chốt trước tag `gates-locked-<ngày>` vì `first_pass_rate` và `avg(edit_ratio)` là tiêu chí cổng MVP).
