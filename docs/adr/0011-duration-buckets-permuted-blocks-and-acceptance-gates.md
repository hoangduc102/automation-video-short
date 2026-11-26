# 0011. Formula-Derived Duration Buckets, Permuted Block Allocation, Matured Metrics, and Acceptance Gate Thresholds
(Nhóm thời lượng tính theo công thức, Phân bổ khối hoán vị, Số liệu đủ tuổi và Ngưỡng cổng nghiệm thu)

Status: accepted

## Context & Decision (Bối cảnh & Quyết định)

1. **Formula-Derived Duration Buckets (`DURATION_BUCKETS=25,35,50`) (Nhóm thời lượng suy từ công thức):**
   - Replace fixed `TARGET_SECONDS_MIN/MAX` with `DURATION_BUCKETS=25,35,50`. Word-count bounds and post-TTS duration acceptance windows for each bucket are computed by formula from configurable `WPM_BASE` and `PAUSE_MS` rather than hardcoded constants (Dùng `DURATION_BUCKETS=25,35,50` thay cho `TARGET_SECONDS_MIN/MAX`; cửa sổ số từ và thời lượng suy ra bằng công thức theo `WPM_BASE` và `PAUSE_MS`, không hardcode).
   - Initial baseline values (non-overlapping windows):
     - **`25s` bucket:** `4` scenes, `55–68` words, accepted duration window `22–28s`.
     - **`35s` bucket:** `4–5` scenes, `80–96` words, accepted duration window `31–39s`.
     - **`50s` bucket:** `5–6` scenes, `115–135` words, accepted duration window `45–55s` (at 4.5 Mbps ceiling, a 55s video is ~32 MB, safely under `TELEGRAM_MAX_MB=45`).
     (Giá trị khởi đầu có các cửa sổ không chồng nhau: `25s` gồm 4 cảnh, 55–68 từ, 22–28s; `35s` gồm 4–5 cảnh, 80–96 từ, 31–39s; `50s` gồm 5–6 cảnh, 115–135 từ, 45–55s, dung lượng ~32MB ở 55s nằm dưới `TELEGRAM_MAX_MB=45`).
   - During Phase 0 (§13.0 item 6), real speech rate (`WPM_BASE`) is measured on a 100-word sample at `+8%` using the locked Azure voice and updated in configuration (Đo `WPM_BASE` thật ở Giai đoạn 0 mục 6 bằng đoạn mẫu 100 từ ở `+8%` và cập nhật cấu hình).
   - **Intention-to-treat rule:** A/B analysis groups videos strictly by their assigned `target_seconds`, never by actual rendered duration. If a video still falls outside its assigned bucket's window after Elastic Duration Fitting, it is not published and is returned to `SCRIPT_REVIEW` per ADR-0001—never reassigned to another bucket (Phân tích A/B tính theo `target_seconds` được gán, không theo thời lượng thực; nếu sau Elastic Duration Fitting vẫn lệch cửa sổ thì xử lý theo ADR-0001, tuyệt đối không đổi sang nhóm khác).

   **Addendum (26/11/2026, operator decision, ticket 10):** Only the word-count bounds are scaled by formula from `WPM_BASE` and `PAUSE_MS` (operator decision 19/11/2026: the baseline table holds at `WPM_BASE=2.6`, `PAUSE_MS=250`). The post-TTS duration windows are constants of each bucket, `22–28s`, `31–39s` and `45–55s`, because they bound the real spoken length that the measured rate only predicts. Elastic Duration Fitting and the return to `SCRIPT_REVIEW` (ADR-0001 addendum) judge the narration against these fixed windows.

   (Bổ sung ngày 26/11/2026, người vận hành chốt, ticket 10: Chỉ giới hạn số từ được tính theo công thức từ `WPM_BASE` và `PAUSE_MS` (quyết định ngày 19/11/2026: bảng baseline đúng ở `WPM_BASE=2.6`, `PAUSE_MS=250`). Cửa sổ thời lượng sau TTS là hằng số của từng nhóm, `22–28s`, `31–39s` và `45–55s`, vì chúng giới hạn thời lượng đọc thật mà tốc độ đo được chỉ dự đoán. Elastic Duration Fitting và việc trả về `SCRIPT_REVIEW` (phần bổ sung của ADR-0001) so lời đọc với các cửa sổ cố định này.)

2. **Permuted Block Allocation (`block_no`) (Phân bổ theo khối hoán vị 3 phần tử):**
   - Every block of 3 videos draws a cryptographically random permutation of `{25, 35, 50}`, assigned inside the same `BEGIN IMMEDIATE` transaction that creates the video (ADR-0009), and records `block_no INTEGER NOT NULL` on `videos` (Mỗi khối 3 video lấy một hoán vị ngẫu nhiên mật mã của `{25, 35, 50}` trong cùng transaction tạo video và ghi `block_no` vào `videos`).
   - If a video terminates before publication (`SCRIPT_REJECTED`, `VIDEO_REJECTED`, `EXPIRED`, `FAILED_*`), its bucket slot is returned to the current block; a new block `block_no + 1` starts only after all 3 bucket slots in the current block are occupied by active or published videos (Suất của video bị loại/hết hạn/lỗi trước khi đăng được trả về khối hiện tại; chỉ mở khối mới khi khối hiện tại đã dùng hết 3 suất).

   **Addendum (20/11/2026, operator decisions, ticket 09):**
   - **Which videos return a slot:** "Terminates before publication" means the unpublished Terminal States `SCRIPT_REJECTED`, `VIDEO_REJECTED`, `EXPIRED`, `ABANDONED` and `FAILED_LLM`. Since ADR-0014, `FAILED_TTS`, `FAILED_RENDER`, `FAILED_AUTH` and `FAILED_UPLOAD` are Parked Failures, which keep their slot (story 18).
   - **Where a returned slot goes:** it goes back to its own block. The next video fills the lowest `block_no` that has a free slot, so a slot returned to an older block is used before a later block takes more.
   - **How the permutation is drawn:** each new video takes a uniformly random free slot of that block, with the same cryptographic randomness. Drawing the free slots one at a time gives a uniformly random permutation of each block, so no permutation is stored.

   (Bổ sung ngày 20/11/2026, người vận hành chốt, ticket 09: "Dừng trước khi đăng" là các Terminal State chưa đăng `SCRIPT_REJECTED`, `VIDEO_REJECTED`, `EXPIRED`, `ABANDONED` và `FAILED_LLM`. Từ ADR-0014, `FAILED_TTS`, `FAILED_RENDER`, `FAILED_AUTH` và `FAILED_UPLOAD` là Parked Failure và giữ suất (story 18). Suất được trả về chính khối của nó. Video kế tiếp lấp khối có `block_no` nhỏ nhất còn suất trống, nên suất trả về khối cũ được dùng trước khi khối sau nhận thêm video. Mỗi video mới lấy ngẫu nhiên đều một suất trống của khối đó, cũng bằng nguồn ngẫu nhiên mật mã. Bốc lần lượt từng suất như vậy cho ra một hoán vị ngẫu nhiên đều của mỗi khối, nên không cần lưu hoán vị.)

3. **Matured Metrics (`METRIC_MATURITY_DAYS=7`) and `video_metric_snapshots` (Số liệu đủ tuổi và bảng `video_metric_snapshots`):**
   - A published video enters gate evaluation only after `METRIC_MATURITY_DAYS=7` full days since publication (Video chỉ được đưa vào đánh giá cổng khi đã đủ 7 ngày tuổi kể từ lúc đăng).
   - Cumulative window metrics are stored in `video_metric_snapshots(video_id, age_days, views, engaged_views, avg_view_duration, avg_view_pct, likes, shares, subs_gained, fetched_at, PRIMARY KEY (video_id, age_days))`, populated by querying the YouTube Analytics API over the cumulative date range `[publish_date, publish_date + age_days]`—never by averaging daily percentages (Lưu bảng `video_metric_snapshots` bằng truy vấn Analytics theo khoảng ngày cộng dồn từ lúc đăng đến `age_days`, không lấy trung bình cộng phần trăm theo ngày; xác nhận cách truy vấn bằng lần upload thử ở Giai đoạn 0).

4. **MVP Gate (§12.2, after 10 videos pass Gate 2) (Cổng nghiệm thu MVP sau 10 video qua Cổng 2):**
   - `first_pass_rate >= 60%` (denominator per ADR-0010) and `avg(edit_ratio) < 30%`.
   - Uncaught factual/numeric errors across all 10 videos upon manual audit: `0`.
   - Technical failure rate (`FAILED_TTS`, `FAILED_RENDER`, `FAILED_UPLOAD`) `< 10%`.
   - Mean LLM API cost `< $0.05` per video (summed from `llm_calls`).
   - `0` videos with text overflowing into the Shorts UI dead zones on a physical phone.
   - Render time: the Phase 1 local MVP gate records Windows render times for reference only; the `< 12 minutes` median requirement applies to the Phase 0 Oracle A1 benchmark (tested with a **55s** video, not 40s) and the Phase 2 VPS gate (Cổng MVP local chỉ ghi thời gian render trên Windows để tham khảo; điều kiện trung vị `< 12 phút` áp dụng cho benchmark trên Oracle A1 ở Giai đoạn 0 với video 55 giây và cổng Giai đoạn 2).

5. **Audience Signal Gate (§12.3, evaluated when the 30th video reaches `age_days = 7`, pass >= 2 of 3) (Cổng tín hiệu khán giả khi video thứ 30 đủ 7 ngày tuổi, đạt tối thiểu 2/3):**
   - **T1:** Median `avg_view_pct` across all 30 matured videos `>= 60%` (per-bucket medians are reported for context) (Trung vị `avg_view_pct` của 30 video đủ tuổi `>= 60%`).
   - **T2:** Median `engaged_views` of the 10 latest-matured videos exceeds the median of the 10 earliest-matured videos by `>= 20%` (Trung vị `engaged_views` của 10 video đủ tuổi muộn nhất cao hơn 10 video đủ tuổi sớm nhất ít nhất `20%`).
   - **T3:** Evaluating only Duration Buckets (`10` videos per bucket): the leading bucket's median `avg_view_pct` exceeds each of the other buckets by `>= 10` percentage points. Comparisons across `angle_type` and `structure_id` are exploratory and reported in weekly digests but excluded from the gate criterion (Chỉ xét nhóm thời lượng với 10 video mỗi nhóm: nhóm dẫn đầu có trung vị `avg_view_pct` cao hơn các nhóm còn lại ít nhất 10 điểm phần trăm; so sánh theo `angle_type` và `structure_id` chỉ mang tính thăm dò).
   - **Statistical caveat:** With 30 videos (`10` per bucket) and high organic Shorts feed variance, this gate is a pragmatic capital/time-allocation heuristic, not a statistically powered proof (Mẫu nhỏ và nhiễu lớn nên cổng này là heuristic quyết định đầu tư thời gian, không phải bằng chứng thống kê).

6. **Pre-Commitment Lock (`gates-locked-<date>`) (Khóa ngưỡng trước khi đăng video đầu tiên):**
   - Once approved by the operator, these thresholds are locked by tagging the repository `gates-locked-<YYYY-MM-DD>` before the first public video is uploaded (Đánh git tag `gates-locked-<ngày>` trước khi đăng video công khai đầu tiên). Thresholds must not be altered after viewing data from the corresponding evaluation window; any future change requires a new dated ADR explaining the reason, and the 10-video baseline may only inform subsequent experiment design (Không sửa ngưỡng sau khi đã nhìn số liệu của kỳ đánh giá; nếu đổi phải ghi ADR mới có ngày và lý do).

