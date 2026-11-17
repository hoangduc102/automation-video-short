# 0018. Manual Corrections for Factual Errors in Published Videos and Withdrawal Accounting
(Đính chính thủ công lỗi số liệu trong video đã đăng và cách tính video bị rút)

Status: accepted

## Context & Decision (Bối cảnh & Quyết định)

The MVP gate (§12.2) requires zero factual errors slipping past Gate 1 on manual audit, but the plan defined no response to an error found in a public video, and ADR-0007 deliberately grants no write scope (`videos.update`) so the system cannot edit or withdraw published videos (Cổng MVP yêu cầu 0 lỗi số liệu khi rà ngược nhưng plan chưa quy định xử lý khi tìm thấy lỗi trong video công khai, và ADR-0007 cố ý không cấp scope ghi nên hệ thống không tự sửa hay rút video được).

1. **Default: correct in place, manually (Mặc định: đính chính tại chỗ, làm tay):** the operator pins a correction comment and adds a correction line to the description in YouTube Studio; the video stays public and remains an Experiment Video (Người vận hành ghim bình luận đính chính và thêm dòng đính chính vào mô tả trong YouTube Studio; video vẫn công khai và vẫn là Experiment Video).
2. **Severe errors: withdraw, manually (Lỗi nghiêm trọng: rút video, làm tay):** an error that materially changes the video's conclusion or wrongly attributes conduct to a named brand leads the operator to set the video private in Studio; it becomes a Withdrawn Video, is excluded from T1/T2/T3, and the next published video replaces it in the count of 30 (Lỗi làm thay đổi kết luận của video hoặc quy kết sai cho một thương hiệu thì người vận hành chuyển video sang private; video bị loại khỏi T1/T2/T3 và video kế tiếp bù vào cho đủ 30).
3. **Recording and gate impact (Ghi nhận và ảnh hưởng tới cổng):** every error found is recorded in `corrections(video_id, claim_id, found_at, severity, action, note)` and counts against the MVP gate's zero-error criterion regardless of action; any severe error also triggers the 7-day publishing pause of the §12.3 policy gate (Mọi lỗi được ghi vào `corrections` và tính vào tiêu chí 0 lỗi của cổng MVP bất kể cách xử lý; lỗi nghiêm trọng còn kích hoạt tạm dừng đăng 7 ngày như cổng chính sách §12.3).

## Considered Options (Các phương án đã xem xét)

- **Automated corrections via `videos.update`:** rejected because it requires a full write scope (`youtube` or `youtube.force-ssl`), contradicting the minimal scope set of ADR-0007 (Sửa tự động qua `videos.update`: bị loại vì cần scope ghi đầy đủ, mâu thuẫn ADR-0007).
