# 0019. MVP Gate Re-Evaluation on a Rolling 10-Video Window
(Đánh giá lại cổng MVP trên cửa sổ trượt 10 video)

Status: accepted (extends ADR-0011 §4; part of the thresholds locked by `gates-locked-<date>`) (mở rộng ADR-0011 §4; thuộc nhóm ngưỡng được khóa bởi tag `gates-locked-<ngày>`)

## Context & Decision (Bối cảnh & Quyết định)

ADR-0011 defines the MVP gate criteria after 10 videos pass Gate 2 but not what happens on failure; because ADR-0012 makes MVP videos Experiment Videos, the experiment clock keeps running, and the re-evaluation rule must be fixed before seeing data (ADR-0011 định nghĩa tiêu chí cổng MVP nhưng không nói khi trượt thì sao; vì ADR-0012 coi video MVP là Experiment Video nên đồng hồ thí nghiệm vẫn chạy, và quy tắc đánh giá lại phải chốt trước khi thấy số liệu).

- **Keep publishing locally:** on failure the channel continues at 3–4 videos per week from the local machine while the failing criteria are fixed (Trượt thì vẫn đăng từ máy local theo nhịp 3–4 video/tuần trong lúc sửa).
- **Rolling window:** the gate is re-evaluated on the 10 most recent videos that passed Gate 2 each time another video passes Gate 2 (videos 1–10, then 2–11, 3–12, …) (Đánh giá lại trên 10 video gần nhất đã qua Cổng 2 mỗi khi có thêm một video qua Cổng 2).
- **VPS only after a passing window:** Phase 2 starts only once some window passes (Chỉ lên VPS khi có một cửa sổ đạt).
- **Stop-the-line exceptions:** a severe factual error (ADR-0018) or a technical failure rate `>= 10%` pauses publishing until fixed, with a minimum 7-day pause for severe errors (Lỗi nghiêm trọng theo ADR-0018 hoặc tỷ lệ lỗi kỹ thuật `>= 10%` thì dừng đăng cho tới khi sửa xong, lỗi nghiêm trọng dừng tối thiểu 7 ngày).
- **Early decision point:** if no window has passed by Experiment Video 20, the operator reassesses the whole direction before the 30-video gate (Tới Experiment Video 20 vẫn chưa có cửa sổ đạt thì đánh giá lại toàn bộ hướng đi trước mốc 30 video).
