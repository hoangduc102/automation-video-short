# 0012. Phase 1 MVP Videos Are Experiment Videos 1–10 and Warmup Applies to the Channel
(10 video MVP ở Giai đoạn 1 là video 1–10 của thí nghiệm và Warmup áp dụng cho kênh)

Status: accepted

## Context & Decision (Bối cảnh & Quyết định)

The plan published the 10 Phase 1 MVP videos publicly from the local Windows machine but left unclear whether they belong to the 30-video experiment, which made the scope of ADR-0006 (flag fixed "across the 30-video experiment"), ADR-0011 (`gates-locked-<date>` before the first public video, T2 comparing earliest vs latest 10 videos), and `WARMUP_MODE` (§10.5, §13 Phase 2) ambiguous (Plan đăng công khai 10 video MVP từ máy Windows nhưng không nói rõ chúng có thuộc thí nghiệm 30 video không, khiến phạm vi của ADR-0006, ADR-0011 và `WARMUP_MODE` bị mơ hồ).

We decide that the first public upload of Phase 1 is Experiment Video 1, and the 10 MVP videos are Experiment Videos 1–10, published publicly on the real channel (Video công khai đầu tiên ở Giai đoạn 1 là Experiment Video 1; 10 video MVP là video 1–10 của thí nghiệm, đăng công khai trên kênh thật). Consequences (Hệ quả):

- Everything ADR-0006 and ADR-0011 lock "for the experiment" (`SYNTHETIC_MEDIA_FLAG`, `DURATION_BUCKETS`, Permuted Block allocation, gate thresholds and the `gates-locked-<date>` tag) must be frozen before Experiment Video 1 is uploaded (Mọi tham số mà ADR-0006 và ADR-0011 khóa cho thí nghiệm phải chốt trước khi upload Experiment Video 1).
- Failing the MVP gate (§12.2) does not restart the count; content and prompt changes are allowed afterwards because T2 is designed to measure improvement, but locked parameters stay locked (Trượt cổng MVP không đếm lại từ đầu; được sửa nội dung và prompt vì T2 đo mức cải thiện, nhưng các tham số đã khóa vẫn giữ nguyên).
- `WARMUP_MODE` is a channel warmup: it is on for the first 7–10 days of public publishing in Phase 1 and is not re-enabled when moving to the VPS in Phase 2 (`WARMUP_MODE` là warmup của kênh: bật trong 7–10 ngày đầu đăng công khai ở Giai đoạn 1, không bật lại khi chuyển lên VPS ở Giai đoạn 2).
- Phase 1 duration is re-estimated as 1–2 weeks of building plus about 3 weeks to publish 10 videos at 3–4 per week (Thời lượng Giai đoạn 1 ước lại thành 1–2 tuần xây dựng cộng khoảng 3 tuần đăng 10 video).

## Considered Options (Các phương án đã xem xét)

- **MVP videos as a separate dry run (private/unlisted, or public but excluded from analysis):** statistically cleaner, but private/unlisted Shorts get almost no feed distribution so retention cannot be measured, and about 3 weeks of audience data would be discarded. Rejected because the operator's time is the main cost of the experiment (Chạy thử riêng sạch hơn về thống kê nhưng video private/unlisted gần như không được phân phối nên không đo được giữ chân, và bỏ phí khoảng 3 tuần dữ liệu; bị loại vì thời gian của người vận hành là chi phí chính).
