# 0014. Post-Gate-1 Technical Failures Are Parked, Not Terminal
(Lỗi kỹ thuật sau Cổng 1 là trạng thái tạm dừng, không phải trạng thái cuối)

Status: accepted (narrows the "terminal `FAILED_*`" wording in ADR-0009 §1–2 and the slot-return rule in ADR-0011 §2) (thu hẹp cách hiểu "`FAILED_*` là trạng thái cuối" ở ADR-0009 §1–2 và quy tắc trả suất ở ADR-0011 §2)

## Context & Decision (Bối cảnh & Quyết định)

ADR-0009 treats every `FAILED_*` as terminal (released from WIP so a replacement script is generated) and ADR-0011 returns the Duration Bucket slot on `FAILED_*`, while ADR-0005 offers a "Retry" button on `FAILED_UPLOAD` and §5.8 expects uploads to resume after `FAILED_AUTH` is fixed. Retrying after the slot and WIP were released would unbalance the Permuted Block and exceed `MAX_IN_FLIGHT`, and discarding a post-Gate-1 video wastes the operator's Gate 1 review for a machine-side fault (ADR-0009 coi mọi `FAILED_*` là cuối và ADR-0011 trả suất khi `FAILED_*`, trong khi ADR-0005 có nút Thử lại cho `FAILED_UPLOAD`; thử lại sau khi đã nhả suất và WIP sẽ làm lệch khối và vượt `MAX_IN_FLIGHT`, còn bỏ hẳn thì phí công duyệt Cổng 1 vì lỗi phía máy).

We split failures by whether Gate 1 has been passed (Tách lỗi theo việc đã qua Cổng 1 hay chưa):

- **Pre-Gate-1 (`FAILED_LLM`) stays terminal:** releases WIP, returns the bucket slot, increments `topics.fail_count` as today (Lỗi trước Cổng 1 vẫn là trạng thái cuối như hiện tại).
- **Post-Gate-1 (`FAILED_TTS`, `FAILED_RENDER`, `FAILED_AUTH`, `FAILED_UPLOAD`) are Parked Failures:** the approved `script_json` is kept; the video still counts as in-flight toward `MAX_IN_FLIGHT`, keeps its Permuted Block slot, and keeps its topic `in_use`; `publish_at` is cleared on entry as in ADR-0009 and reassigned on retry (Lỗi sau Cổng 1 là Parked Failure: giữ kịch bản đã duyệt, vẫn tính in-flight, giữ suất trong khối và giữ topic `in_use`; `publish_at` bị xóa khi vào trạng thái này như ADR-0009 và được cấp lại khi thử lại).
- **Operator actions on a Parked Failure (Thao tác của người vận hành):** **Retry** CASes back to the start of the failed stage (`FAILED_TTS → SCRIPT_APPROVED`, `FAILED_RENDER → TTS_DONE`, `FAILED_AUTH | FAILED_UPLOAD → APPROVED`) and resets that stage's attempt counter; for `FAILED_AUTH` the button first checks the token is valid. **Discard** CASes to the terminal state `ABANDONED` (Nút Thử lại đưa về đầu chặng bị lỗi và đặt lại bộ đếm thử của chặng đó; với `FAILED_AUTH` phải kiểm tra token hợp lệ trước. Nút Loại chuyển sang trạng thái cuối `ABANDONED`).
- **Timeout:** a Parked Failure untouched for `PENDING_TTL_HOURS` transitions to `EXPIRED` via the same sweep as ADR-0009 §4 (Không thao tác quá `PENDING_TTL_HOURS` thì chuyển `EXPIRED` qua cùng job quét của ADR-0009 §4).
- **Release rule:** only true terminal states (`ABANDONED`, `EXPIRED`, `SCRIPT_REJECTED`, `VIDEO_REJECTED`, `FAILED_LLM`, `PUBLISHED`) release WIP and, when unpublished, return the bucket slot; topics released from a Parked Failure return to `ready` **without** incrementing `fail_count` (Chỉ trạng thái cuối thật mới nhả WIP và trả suất; topic nhả từ Parked Failure về `ready` mà **không** tăng `fail_count`).
