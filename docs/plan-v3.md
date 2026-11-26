
# Kế hoạch triển khai hệ thống YouTube Shorts tự động — Bản 3

Phiên bản 3 · 16/11/2026 · Thay thế Bản 2 · Đã cập nhật theo các kiểm chứng ngày 16/11/2026

## 0. Cách dùng tài liệu này

Đây là kế hoạch triển khai theo thứ tự làm việc. Mỗi mục có phần **Quyết định** (làm gì) và **Nghiệm thu** (xong khi nào). Mục gắn nhãn **\[CẦN KIỂM CHỨNG\]** là giả định chưa được xác nhận từ tài liệu chính thức. Các mục này phải được xác nhận ở Giai đoạn 0 và ghi kết quả vào mục 16.

Đây là một thí nghiệm chi phí thấp. Hệ thống tự động hóa việc sản xuất và đăng video, không tự động hóa chất lượng nội dung, lượt xem hay khả năng kiếm tiền.

## 1. Thay đổi so với Bản 2

- **Hạ tầng Oracle:** Always Free A1 hiện là 2 OCPU/12GB (Bản 2 giả định 4/24). Nâng tài khoản lên Pay As You Go để không bị thu hồi vì nhàn rỗi, giữ cấu hình trong 2/12 và đặt cảnh báo ngân sách. Render concurrency luôn là 1.
- **Node.js:** Node 20 đã hết hỗ trợ. Image chuyển sang Node 24, thử Node 26 trong CI trước khi cân nhắc nâng.
- **LLM:** model fallback Qwen 3.6 đã bị Groq gỡ. Đường chính là openai/gpt-oss-120b với structured output (JSON Schema nghiêm ngặt), fallback là openai/gpt-oss-20b và một nhà cung cấp thứ hai. Không dùng model Preview làm đường chính.
- **Module 1 rút gọn:** bỏ kho dữ liệu đối thủ vĩnh viễn. Chủ đề lấy từ topic bank do bạn tuyển chọn cộng Wikipedia. Dữ liệu YouTube API của kênh khác chỉ cache tối đa 30 ngày. Dùng playlist uploads (UU...) thay search.list. Không cào phụ đề, không tải video hay âm thanh của kênh khác.
- **Google Cloud:** một project duy nhất (hướng dẫn chính thức cấm dùng nhiều project cho cùng một dịch vụ để lách quota). Bộ đếm quota reset theo giờ Pacific (America/Los\_Angeles).
- **Nội dung:** mỗi video bắt buộc có Originality Brief (luận điểm riêng, cơ chế, giới hạn của hiệu ứng). Duyệt hai cổng: kịch bản trước, video sau. Nhịp đăng ổn định là 3–4 video mỗi tuần, ưu tiên chất lượng hơn số lượng.
- **Độ dài:** từ 35–55 giây xuống 25–40 giây, thử nghiệm A/B 25/35/50 giây trong MVP rồi chốt theo dữ liệu giữ chân.
- **Chống bịa số liệu:** thêm kiểm tra ngữ nghĩa bằng LLM bên cạnh kiểm tra chuỗi con. Mọi con số trong lời đọc hay chữ trên màn hình đều phải ánh xạ về một claim có nguồn.
- **Độ bền vận hành:** thay khóa PID bằng flock cấp máy chủ, thêm state machine với chuyển trạng thái dạng compare-and-swap, upload idempotent, xác thực Telegram chat ID, trần bitrate và kiểm tra dung lượng file trước khi gửi.
- **Đo lường:** thêm YouTube Analytics API (engaged views, thời lượng xem trung bình), bổ sung scope tương ứng, đặt tiêu chí dừng bằng con số trước khi đăng video đầu tiên.
- **Giữ nguyên:** khung 1080x1920 30 FPS, Remotion render offline, Azure TTS với một giọng nhất quán, duyệt qua Telegram, WARMUP\_MODE, AUTO\_APPROVE tắt mặc định.

## 2. Mục tiêu, nguyên tắc, ngoài phạm vi

**Mục tiêu:** trong 8–10 tuần, kiểm chứng xem một kênh Shorts ngách giải mã thương trường và tâm lý tiêu dùng (khán giả Mỹ, Anh, Canada, Úc, 22–44 tuổi) có giữ chân được người xem hay không, với chi phí tiền mặt gần bằng 0.

**Nguyên tắc thiết kế:**

1. Chất lượng kịch bản đi trước hạ tầng. Không xây thêm tự động hóa khi chưa có tín hiệu từ 10 video đầu.
2. Con người là cổng bắt buộc ở hai điểm: kịch bản và video hoàn chỉnh.
3. Fail closed: bất kỳ lỗi nào thì dừng, báo Telegram, không đăng.
4. Mọi bước có trạng thái lưu trong SQLite và chạy lại được mà không tạo trùng lặp.
5. Tuân thủ chính sách dữ liệu YouTube API ngay từ thiết kế, không vá sau.
6. Đo trước khi mở rộng.

**Ngoài phạm vi:** lời khuyên đầu tư hay tài chính cá nhân, nội dung đa ngôn ngữ, nhiều kênh, AUTO\_APPROVE trong 10 tuần đầu, phụ đề hay nội dung lấy từ kênh khác.

**Thông số video đầu ra:** 1080x1920, 30 FPS, thuộc một trong ba nhóm thời lượng `DURATION_BUCKETS=25,35,50` giây (cửa sổ thời lượng sau Elastic Duration Fitting: `22–28s`, `31–39s`, `45–55s`, xem ADR-0011), H.264 + AAC, âm lượng -14 LUFS, bitrate trần 4,5 Mbps, file dưới 45MB.

## 3. Kiến trúc tổng thể

Hệ thống gồm hai container dùng chung thư mục `./data` và một cơ sở dữ liệu SQLite ở chế độ WAL.

```
pipeline (chạy theo cron, làm một việc rồi thoát, có flock)
  chọn chủ đề → Originality Brief → kịch bản → kiểm chứng → [CỔNG 1: duyệt kịch bản]
  → TTS → render → encode → [CỔNG 2: duyệt video]

approver (chạy liên tục, long polling Telegram)
  nhận nút bấm → chuyển trạng thái → upload YouTube → báo kết quả

./data: system.db · pending/ · cache/ · logs/ · secrets/ (oauth_token.json, quyền 600)
```

Pipeline là worker điều khiển bằng trạng thái. Mỗi lần cron chạy (ví dụ mỗi 15 phút) nó làm tối đa một việc: (1) nếu có video ở trạng thái SCRIPT\_APPROVED thì render một video; (2) nếu không, và số video tạo trong tuần chưa đủ định mức, thì tạo một kịch bản mới và gửi lên cổng 1. Approver không bao giờ render, nó chỉ đổi trạng thái và upload.

**Cổng 1 (duyệt kịch bản):** Telegram gửi Originality Brief, hook, từng cảnh, bảng claim kèm trích dẫn và URL nguồn. Nút: Duyệt kịch bản, Sửa, Loại. Nút Sửa cho phép bạn trả lời tin nhắn bằng các dòng `hook: ...`, `title: ...`, `scene2: ...`. Hệ thống chạy lại Zod và kiểm tra số liệu sau mỗi lần sửa, đồng thời ghi tỷ lệ chỉnh sửa (edit\_ratio) vào DB làm chỉ số chất lượng.

**Cổng 2 (duyệt video):** Telegram gửi video (hoặc bản proxy nếu file lớn), tiêu đề, mô tả, tags và giá trị cờ `containsSyntheticMedia` (`SYNTHETIC_MEDIA_FLAG`). Nút: Duyệt và đăng công khai, Duyệt và hẹn giờ, Sửa kịch bản (đưa video về Cổng 1, xem ADR-0015), Loại.

**Giai đoạn 1 (MVP local):** chưa dùng Docker. Hai tiến trình Node chạy trực tiếp trên Windows, do Windows Task Scheduler điều khiển: task `run-once` chạy mỗi 15 phút với tùy chọn "Do not start a new instance" (lớp khóa ngoài; lớp chính là khóa cổng TCP của ADR-0008), và task `approver` khởi động khi đăng nhập với "Restart on failure" mỗi 1 phút. Có thêm `npm run dev:loop` để chạy tay khi debug. Máy ngủ ban đêm chỉ làm chậm pipeline, không làm hỏng; video hẹn giờ do YouTube tự đăng theo `publishAt`.

## 4. Hạ tầng và môi trường

**Quyết định:**

- **VPS:** Oracle Always Free A1, 2 OCPU/12GB, kiến trúc arm64. Nâng lên Pay As You Go, giữ tài nguyên trong hạn mức Always Free và đặt cảnh báo ngân sách mức thấp (ví dụ 1 USD). Oracle coi instance là nhàn rỗi nếu trong 7 ngày CPU (phân vị 95), mạng và (với A1) bộ nhớ đều dưới 20%. Không dùng tải giả để tránh bị thu hồi.
- **Image:** `node:24-bookworm-slim`. Cài bằng apt: chromium, ffmpeg, python3, python3-pip, sqlite3, fonts-liberation, fonts-noto-color-emoji. Build nhiều tầng để biên dịch native module (better-sqlite3) trên arm64. CI thử thêm Node 26.
- **docker-compose:** `shm_size: 2gb`; pipeline giới hạn bộ nhớ khoảng 9GB; approver giới hạn 256MB; cả hai `restart: unless-stopped`, chạy bằng user không phải root; approver có healthcheck.
- **Chạy theo lịch:** cron trên máy chủ gọi `flock -n ./data/pipeline.lock docker compose run --rm pipeline run-once`. Khóa tệp do hệ điều hành nhả khi tiến trình chết nên không có khóa cũ.
- **Điều kiện trước khi render:** RAM trống tối thiểu 3GB và ổ đĩa trống tối thiểu 5GB. Nếu không đạt thì bỏ lượt và báo Telegram.
- **Múi giờ:** TZ=UTC cho hệ thống; lịch đăng tính theo America/New\_York bằng thư viện IANA; bộ đếm quota YouTube reset theo America/Los\_Angeles.
- **Bí mật:** client\_secret, token Telegram, khóa Groq và Azure nằm trong `.env` (quyền 600, không đưa vào git hay vào image); `oauth_token.json` quyền 600; bộ lọc log che mọi token.
- **Sao lưu:** mỗi đêm dùng `sqlite3 .backup` cho system.db, cộng một bản nén có mã hóa của oauth\_token.json và .env, đẩy sang nơi ngoài VPS (máy cá nhân hoặc Object Storage). Dựng lại toàn bộ hệ thống được từ git, image và bản sao lưu.
- **Giám sát:** mỗi lần chạy gửi báo cáo ngắn (trạng thái, thời gian render, RAM, ổ đĩa). Approver ghi `last_seen` vào DB mỗi phút; pipeline cảnh báo nếu giá trị này cũ hơn 15 phút. Cập nhật image mỗi tháng để vá lỗi Chromium.

**Nghiệm thu:** image build được trên arm64; chạy `run-once` hai lần song song thì lần thứ hai thoát ngay; approver tự khởi động lại sau khi `docker kill` (ở Giai đoạn 1 trên Windows: sau khi `taskkill /F`).

## 5. Google Cloud và YouTube API

**Quyết định:**

1. Một project duy nhất. Bật YouTube Data API v3 và YouTube Analytics API.
2. API key (giới hạn chỉ cho YouTube Data API) dùng để đọc dữ liệu công khai. OAuth client loại Desktop app dùng cho upload và Analytics của kênh của bạn.
3. Scope: `https://www.googleapis.com/auth/youtube.upload` cho `videos.insert`, `https://www.googleapis.com/auth/youtube.readonly` để đọc lại `videos.list(part=status,snippet)` và `playlistItems.list` (kể cả khi video ở trạng thái `private` hoặc hẹn giờ), và `https://www.googleapis.com/auth/yt-analytics.readonly` cho báo cáo (xác nhận lại bằng trang tham chiếu từng method ở Giai đoạn 0; xem ADR-0007). Không dùng `videos.update` (luồng là duyệt xong mới upload), nhưng cần scope đọc (`youtube.readonly`) để đọc lại status và đối chiếu kênh. Lưu ý: việc thêm scope sau này buộc phải chạy lại wizard OAuth để cấp lại token.
4. OAuth consent screen: External, trạng thái In production (ở chế độ Testing refresh token hết hạn sau 7 ngày). Chấp nhận cảnh báo app chưa xác minh vì chỉ mình bạn dùng. Lấy refresh token một lần trên máy local (qua wizard OAuth yêu cầu đủ 3 scope `youtube.upload` + `youtube.readonly` + `yt-analytics.readonly`) rồi copy vào `./data/secrets`.
5. Quota mặc định: 10.000 đơn vị mỗi ngày cho endpoint thường; videos.insert và search.list có bucket riêng 100 lượt mỗi ngày. Kế hoạch này không dùng search.list. Mỗi lần gọi playlistItems.list hoặc videos.list tốn 1 đơn vị. Bộ đếm ghi vào bảng usage\_counters, reset theo America/Los\_Angeles.
6. Upload: luôn đặt `status.privacyStatus` tường minh (bỏ trống thì có thể mặc định là public); `selfDeclaredMadeForKids: false`; hẹn giờ bằng privacyStatus=private kèm `publishAt` (ISO 8601, UTC). Sau khi upload, dùng OAuth (scope `youtube.readonly`) đọc lại `videos.list(part=status)` để xác nhận.
7. `status.containsSyntheticMedia`: đặt `SYNTHETIC_MEDIA_FLAG=true` trong cấu hình cho mọi video và giữ cố định trong suốt thí nghiệm 30 video (xem ADR-0006 và mục 16). Upload luôn đặt tường minh `status.containsSyntheticMedia` theo biến này; Cổng 2 hiển thị giá trị flag.
8. Xử lý invalid\_grant: dừng upload, chuyển video sang FAILED\_AUTH, báo Telegram kèm hướng dẫn lấy token mới. Không lặp lại lỗi âm thầm.
9. Kiểm chứng ở Giai đoạn 0: mọi upload thử đi lên **Test Channel** (Brand Account riêng, cùng project, token riêng `oauth_token.test.json`; xem ADR-0013), không bao giờ lên Production Channel. Trước mọi `videos.insert`, code gọi `channels.list(mine=true)` và so với channel ID cấu hình; lệch thì dừng và báo Telegram. Upload thử một video không quan trọng ở private, đọc lại phản hồi, rồi thử unlisted hoặc public để xác nhận hành vi thực tế (từ 02/11/2026 video từ project chưa xác minh không còn bị khóa private theo Revision History của YouTube). Theo dõi trang Revision History mỗi tháng vì quy tắc có thể đổi lại.
10. Tùy chọn ở Giai đoạn 3: `thumbnails.set` hiện hỗ trợ thumbnail tùy chỉnh cho Shorts.

**Nghiệm thu:** upload thử thành công và privacyStatus đọc lại khớp yêu cầu; mô phỏng thu hồi token sinh ra cảnh báo FAILED\_AUTH.

## 6. Module 1: Topic bank và dữ liệu nguồn

**Nguyên tắc:** chủ đề và nguồn là tài sản của bạn. Dữ liệu YouTube API của kênh khác chỉ là gợi ý tạm thời.

### 6.1 Topic bank (nguồn chính)

- File `topics/*.yaml` trong git, mục tiêu 150–200 chủ đề. Mỗi chủ đề gồm: `slug` (khai báo tường minh, xem ADR-0002), tiêu đề làm việc, danh mục (định giá, thiên kiến nhận thức, tâm lý khan hiếm, case thương hiệu, chiến thuật marketing), góc phân tích gợi ý, 1–3 URL nguồn, trạng thái.
- Có thể dùng LLM để brainstorm, nhưng bạn chốt từng mục. Bắt đầu với 30 chủ đề cho MVP.
- Chọn chủ đề: ngẫu nhiên có trọng số theo danh mục, không để cùng danh mục xuất hiện ở hai video liên tiếp, bỏ chủ đề đã dùng hoặc bị chặn.

### 6.2 Gói nguồn (source pack)

- Với mỗi chủ đề, chuẩn bị trước văn bản từ nguồn được phép (xem ADR-0016):
  - **Wikipedia:** lấy tự động qua API chính thức của Wikipedia (User-Agent chuẩn, ghi revision ID và URL). Cụ thể là MediaWiki Action API (`action=query`, TextExtracts `explaintext` kèm `revisions`), vì các endpoint REST chỉ trả HTML hoặc tóm tắt trong khi Lớp 1 cần văn bản thuần của cả bài (người vận hành chốt ngày 19/11/2026, xem ADR-0016). Bài ngắn hơn 1.500 ký tự bị coi là quá ngắn.
  - **Nguồn ngoài Wikipedia** (tài liệu doanh nghiệp công khai, nghiên cứu truy cập mở): bạn dán tay đoạn văn cần cho claim vào `topics/sources/<slug>/<n>.md`, kèm URL gốc, ngày truy cập và vị trí trang/mục (Source Excerpt). Chỉ giữ đoạn cần thiết, không chép cả tài liệu. Bộ trích xuất HTML/PDF tự động hoãn tới Giai đoạn 3.
- **Thời điểm chụp snapshot:** lệnh `topics sync` (YAML → SQLite, idempotent theo `slug`) chụp snapshot cho mọi nguồn chưa có snapshot. Muốn chụp lại thì chạy `topics refresh <slug>`. URL hỏng, bài bị đổi tên hay bài quá ngắn được báo lỗi rõ cho từng nguồn, và topic đó không thành Ready Topic cho tới khi mọi nguồn đã có snapshot. Khi tạo video, hệ thống gắn snapshot hiện hành của từng nguồn đang khai báo (kết quả lần chụp gần nhất, kể cả khi trùng một snapshot cũ do revert) vào `video_snapshots` (ADR-0002). Topic bị gỡ khỏi YAML không bao giờ bị xóa, chỉ không được chọn nữa (người vận hành chốt ngày 19/11/2026).
- Wikipedia theo giấy phép CC BY-SA: ghi nguồn trong mô tả video, không chép nguyên văn dài.
- Ưu tiên nghiên cứu gốc và báo cáo chính thức hơn bài tổng hợp. Mỗi con số trong kịch bản cần ít nhất một nguồn như vậy hoặc một bài Wikipedia có dẫn nguồn.
- Reddit không dùng làm nguồn nội dung (điều khoản dữ liệu và rủi ro bị chặn IP). Bạn có thể đọc thủ công để lấy ý tưởng.

### 6.3 Nghiên cứu kênh khác (tùy chọn, tắt trong Giai đoạn 0 và 1)

Tắt trong Giai đoạn 0 và Giai đoạn 1 (`COMPETITOR_RESEARCH=false`). Không tạo bảng `yt_cache` cho tới khi bật tính năng: không lưu dữ liệu thì không có nghĩa vụ xóa sau 30 ngày. Phần dưới đây là thiết kế cho Giai đoạn 3.

Mục đích duy nhất: phát hiện chủ đề đang hiệu quả. Không sao chép cấu trúc hay lời của video gốc.

- Danh sách 8–12 kênh do bạn chọn tay trong file cấu hình.
- Với mỗi kênh: đổi ID `UC...` thành `UU...` để có playlist uploads; gọi playlistItems.list (1 đơn vị mỗi trang 50 video); lấy thời lượng và thống kê qua videos.list theo lô 50; lọc theo thời lượng để giữ video ngắn (API không phân biệt chắc chắn Shorts; thử biến thể `UUSH` ở Giai đoạn 0, đây là cách không chính thức). Video mới dùng RSS, không tốn quota.
- Kết quả là một báo cáo Telegram dễ đọc (top tiêu đề theo lượt xem 30 ngày gần đây). Bạn tự diễn đạt ý tưởng thành chủ đề bằng lời của mình rồi thêm vào topic bank.
- Quy tắc tuân thủ Developer Policies: (a) mọi dữ liệu YouTube API của kênh khác lưu trong bảng yt\_cache với `expires_at` không quá 30 ngày, job dọn mỗi đêm xóa bản ghi hết hạn; (b) không lưu điểm xếp hạng hay chỉ số phái sinh lâu dài, chỉ dùng phép toán cơ bản trên chính dữ liệu API khi hiển thị; (c) không trộn số liệu API với nguồn khác trong cùng một chỉ số; (d) không ước đoán tình trạng kiếm tiền của kênh; (e) không tải video hay âm thanh và không cào phụ đề (captions.download chỉ dành cho người có quyền chỉnh sửa video); (f) muốn phân tích phức tạp hơn thì xác nhận trước với YouTube API Services.
- Dữ liệu Analytics của chính kênh bạn là dữ liệu được ủy quyền, được phép lưu lâu hơn nhưng vẫn phải kiểm tra lại quyền truy cập định kỳ 30 ngày (xem mục 12). \[CẦN KIỂM CHỨNG thời hạn lưu cụ thể\]

**Nghiệm thu Giai đoạn 1:** topic bank có ít nhất 30 chủ đề ở trạng thái `ready`, mọi nguồn đều có snapshot.

**Nghiệm thu khi bật nghiên cứu kênh khác (Giai đoạn 3):** sau 31 ngày chạy thử, bảng yt\_cache không còn dòng nào quá 30 ngày; báo cáo kênh khác chạy được mà không dùng search.list.

## 7. Module 2: Biên kịch và kiểm chứng

### 7.1 Quy trình cho mỗi video

1. Chọn chủ đề và nạp source pack (mục 6).
2. **Originality Brief** (gọi LLM lần 1, trả JSON): luận điểm một câu (không chỉ tóm tắt), cơ chế giải thích vì sao hiện tượng xảy ra, điều kiện khiến hiệu ứng ngừng hoạt động, một phản ví dụ hoặc ngoại lệ, và loại góc nhìn.
3. **Kịch bản** (gọi LLM lần 2, trả JSON theo schema) theo một khuôn cấu trúc xoay vòng.
4. Kiểm chứng lớp 1 (code), rồi lớp 2 (LLM).
5. Bộ lọc chính sách.
6. Gửi lên cổng 1.

**Loại góc nhìn** (không lặp ở hai video liên tiếp): phản trực giác, so sánh hai thương hiệu, hậu quả thực tế, giới hạn của hiệu ứng, bẫy phổ biến.

**Khuôn cấu trúc** (tối thiểu 5, lưu `structure_id`, không dùng cùng khuôn hai video liên tiếp): Quan niệm sai → Cơ chế → Giới hạn; Case → Quy luật → Ngoại lệ; Câu hỏi → Thử nghiệm tư duy → Kết luận; Trước và Sau; Ba dấu hiệu.

**Ví dụ định hướng:** thay vì làm video Vì sao Brand X dùng giá 9,99, hãy làm video Vì sao người mua cảm nhận 9,99 khác 10, và khi nào hiệu ứng này mất tác dụng. Video thứ hai có chỗ cho cơ chế, điều kiện áp dụng và giới hạn.

### 7.2 Cấu hình LLM

- `GROQ_MODEL=openai/gpt-oss-120b`, `GROQ_FALLBACK_MODEL=openai/gpt-oss-20b`, cộng `LLM_PROVIDER_2` (nhà cung cấp khác) qua một interface chung `LLMClient.generateJSON(schema, prompt)`. Ghi model thực dùng vào `videos.llm_model`.
- Khi khởi động: lấy danh sách model của Groq, kiểm tra hai model tồn tại, gọi thử một request nhỏ theo schema. Thiếu model chính thì chuyển sang fallback và báo Telegram. Cả hai thất bại thì dừng lượt, không tạo video.
- Dùng structured output với JSON Schema nghiêm ngặt cho gpt-oss, đồng thời vẫn chạy Zod phía code (Zod chỉ chứng minh hình dạng dữ liệu, không chứng minh sự thật). Nếu model dự phòng không hỗ trợ schema nghiêm ngặt thì dùng `json_object` kèm Zod và retry.
- Retry: lỗi tạm thời (429, 5xx) thì backoff tối đa 3 lần. Lỗi schema hoặc kiểm chứng thì gửi lại lỗi cụ thể cho model, tối đa 3 lần. Vẫn lỗi thì hủy lượt, tăng `topics.fail_count` và báo Telegram. Chủ đề lỗi 3 lần chuyển sang `blocked`.
- Không dùng model Preview làm đường chính vì chúng có thể bị gỡ sau vài tháng.
- Chi phí: vài nghìn token mỗi video, ước tính dưới 1 cent theo giá hiện hành. Ghi token thực tế vào DB và kiểm tra giới hạn tốc độ của tier free. \[CẦN KIỂM CHỨNG\]

### 7.3 Schema kịch bản (rút gọn)

- `schema_version` (khóa phiên bản schema, int, xem ADR-0010).
- `title` (tối đa 70 ký tự), `hook` (tối đa 14 từ, là câu mở đầu; `scenes[0].narration` không lặp lại hook; xem ADR-0010), `closing_question`, `description`, `tags` (tối đa 8), `angle_type`, `structure_id`, `target_seconds` (gán từ hoán vị khối `{25,35,50}`, xem ADR-0011).
- `scenes` (số cảnh phụ thuộc nhóm thời lượng): `id`, `narration`, `headline` (tối đa 35 ký tự), `component`, `data` (nhãn biểu đồ tối đa 15 ký tự, nội dung thẻ so sánh tối đa 40 ký tự), `claim_ids`.
- `claims`: `id`, `type` (numeric hoặc qualitative), `text`, `value`, `unit`, `metric`, `period`, `snapshot_id` (tham chiếu `source_snapshots(id)`, xem ADR-0002), `source_quote`.
- **Tổng số từ lời đọc (`hook` + các cảnh):** suy ra bằng công thức từ `WPM_BASE` (mặc định 2.6 từ/giây ở +8%) và `PAUSE_MS` (mặc định 250ms/cảnh), không hardcode; các cửa sổ không chồng nhau (xem ADR-0011):
  - Nhóm 25s: 4 cảnh, 55–68 từ (cửa sổ thời lượng chấp nhận: 22–28 giây).
  - Nhóm 35s: 4–5 cảnh, 80–96 từ (cửa sổ thời lượng chấp nhận: 31–39 giây).
  - Nhóm 50s: 5–6 cảnh, 115–135 từ (cửa sổ thời lượng chấp nhận: 45–55 giây). Dung lượng file nhóm 55s ở bitrate trần 4.5 Mbps chỉ ~32MB, dưới `TELEGRAM_MAX_MB=45`.
  Đo `WPM_BASE` thật bằng giọng đã chọn ở Giai đoạn 0a mục 4 trên đoạn mẫu 100 từ ở +8% để cập nhật cấu hình. Phân tích A/B theo `target_seconds` được gán (intention-to-treat); video lệch cửa sổ sau Elastic Duration Fitting sẽ hủy lượt theo ADR-0001, tuyệt đối không đổi sang nhóm khác.

### 7.4 Kiểm chứng lớp 1 (code)

- `source_quote` phải là chuỗi con của văn bản source pack sau khi chuẩn hóa khoảng trắng, dấu nháy và Unicode.
- Với claim numeric: con số xuất hiện trong `source_quote`, ký hiệu tiền tệ và đơn vị khớp, chấp nhận các biến thể định dạng (1,000 / 1000 / 1 thousand).
- Mọi con số trong lời đọc, headline và `data` của cảnh phải ánh xạ về một claim. Số không có claim thì bị loại và yêu cầu sinh lại.
- Kịch bản không có số liệu nguồn thì dùng quy luật định tính, không dùng số cụ thể.

### 7.5 Kiểm chứng lớp 2 (LLM, ngữ nghĩa)

- Với từng claim, hỏi một LLM (ưu tiên model khác với model sinh kịch bản): trích dẫn có hỗ trợ đúng mệnh đề này về chủ thể, chỉ số (chi cho marketing khác với doanh thu), kỳ và đơn vị không. Trả JSON `{supported, mismatch: none | metric | period | unit | subject, note}`.
- Claim định tính về ý đồ (ví dụ một thương hiệu cố tình thao túng tâm lý người mua) chỉ được giữ khi nguồn nói rõ. Nếu không thì viết lại thành nhận định có điều kiện hoặc bỏ.
- Claim bị đánh dấu không được hỗ trợ thì sinh lại. Còn lỗi sau 3 lần thì hủy lượt.
- Lớp 2 giảm tải cho bạn chứ không thay thế bạn: cổng 1 vẫn là lớp bảo vệ cuối, bạn đọc bảng claim cùng trích dẫn.

### 7.6 Bộ lọc chính sách và rủi ro nội dung

- Không đưa lời khuyên đầu tư, tài chính cá nhân, y tế hay pháp lý; không dùng ngôn ngữ đảm bảo kết quả. Kiểm tra bằng regex và LLM trước cổng 1.
- Chỉ nêu tên thương hiệu khi nguồn hỗ trợ trực tiếp claim. Không quy kết hành vi sai trái cho công ty khi thiếu nguồn.
- Tiêu đề và hook kích thích tò mò nhưng nội dung video phải đáp ứng thật lời hứa đó, không gây hiểu lầm.
- Cổng 1 hiển thị `angle_type`, `structure_id` và cảnh báo nếu kịch bản giống hai video trước.

**Nghiệm thu:** trên 10 kịch bản thử, kiểm tra thủ công không phát hiện số liệu sai mà cả hai lớp kiểm chứng đều bỏ lọt; lệnh sửa qua Telegram chạy lại được kiểm chứng.

## 8. Module 3: Giọng đọc, thời gian và âm thanh

- **Giọng chính:** Azure Speech SDK, gói Free F0 (500.000 ký tự neural mỗi tháng). Một giọng duy nhất cho toàn kênh (ứng viên en-US-AndrewNeural; nghe thử 2–3 giọng ở Giai đoạn 0 rồi khóa), tốc độ +8%. Thu mảng Word Boundary để dựng phụ đề karaoke. Ghi số ký tự đã dùng vào `usage_counters`, cảnh báo khi vượt 80%. Mỗi video dùng khoảng 500–700 ký tự nên hạn mức không phải vấn đề thực tế. \[CẦN KIỂM CHỨNG gói F0 vẫn khả dụng\]
- **Khi Azure lỗi:** lỗi tạm thời thì thử lại có backoff trong lượt, rồi ở các lượt sau, trong tối đa 6 giờ kể từ lần lỗi đầu (lượt thử lại không cộng `tts_attempts`); lỗi xác thực hoặc yêu cầu sai thì không thử lại; vẫn lỗi thì video vào `FAILED_TTS` (Parked Failure, giữ kịch bản đã duyệt, có nút Thử lại; xem ADR-0014). Không đổi sang giọng khác: cả 30 Experiment Video dùng một Channel Voice khóa ở Giai đoạn 0 (ADR-0017). Giai đoạn 1 chỉ cài Azure sau interface `TtsProvider`; không xây edge-tts hay Piper. Vẫn ghi `tts_provider` vào DB.
- **Thời gian:** từ Word Boundary tính mốc từng cảnh, chèn khoảng nghỉ cuối cảnh (`PAUSE_MS`, mặc định 250ms). Tổng thời lượng phải nằm trong cửa sổ chấp nhận của nhóm thời lượng được gán (`22–28s` cho nhóm 25s, `31–39s` cho nhóm 35s, `45–55s` cho nhóm 50s, xem ADR-0011). Khi có độ lệch, áp dụng Elastic Duration Fitting (ADR-0001): ưu tiên chỉnh khoảng nghỉ cuối cảnh trước (150–400ms), rồi mới chỉnh `TTS_RATE` trong dải hẹp `TTS_RATE ± 4` điểm (+4%…+12% quanh +8%), tổng hợp lại tối đa 2 lần; lưu `tts_rate_pct` và `pause_total_ms` vào DB (phần bổ sung của ADR-0001). Nếu vẫn lệch cửa sổ sau co giãn: không tự viết lại kịch bản, không đổi sang nhóm khác; báo Telegram kèm thời lượng thực và nút đưa video về `SCRIPT_REVIEW` để sửa lại (ADR-0001).
- **FFmpeg:** ghép lời đọc, nhạc nền Dark Ambient ở -24 dB với sidechain tự giảm khi có giọng đọc, SFX (whoosh, pop, cash register) ở mốc chuyển cảnh; loudnorm hai lượt về -14 LUFS, true peak -1,5 dBTP.
- **Mã hóa:** libx264, CRF 20 kèm `-maxrate 4500k -bufsize 9000k`, `-pix_fmt yuv420p`, 30 FPS, AAC 128k, `-movflags +faststart`. Dung lượng file nhóm 55s chỉ ~32MB, luôn nằm gọn dưới `TELEGRAM_MAX_MB=45`. Nếu file vượt 45MB thì mã hóa lại với maxrate thấp hơn. Gửi Telegram file gốc nếu từ 45MB trở xuống, nếu không thì gửi bản proxy 540p. Upload YouTube luôn dùng bản gốc.
- **Giấy phép âm thanh:** chỉ dùng nhạc nền và SFX do người tạo (không dùng nhạc/SFX do AI tạo), lấy từ nguồn có giấy phép thương mại rõ ràng. Giữ `assets/LICENSES.md` ghi nguồn, giấy phép, ngày tải, cột `ai_generated` (`yes/no`) và bằng chứng để xử lý nếu bị Content ID claim. Nếu sau này đổi `SYNTHETIC_MEDIA_FLAG` sang `false`, mọi video dùng nhạc hoặc SFX có `ai_generated=yes` vẫn bắt buộc đặt `status.containsSyntheticMedia=true`.

**Nghiệm thu:** 3 video thử có độ lệch giữa phụ đề và giọng đọc dưới 150ms; loudness đo lại nằm trong ±1 LU quanh -14; file luôn dưới 45MB.

## 9. Module 4: Render đồ họa offline

- **Offline hoàn toàn:** font, icon (lucide-react, simple-icons), SFX và nhạc nạp từ gói nội bộ, không fetch mạng khi render. Safe Icon và Logo Resolver: tên icon không tồn tại thì dùng bộ icon mặc định, không để undefined làm sập React.
- **Lưới 3 vùng trên khung 1080x1920:** header 18% (icon chủ đề, tên thương hiệu, thanh tiến trình); Dynamic Stage 47% (một component mỗi cảnh, mọi chữ dùng Auto-Fit Text); caption và safe zone 35% (phụ đề karaoke 3–4 từ mỗi dòng, từ đang đọc phóng to 115% và đổi accentColor; đáy 20% và lề phải 12% là vùng chết, không đặt chữ hay số). Kiểm tra lại trên điện thoại thật vì giao diện Shorts che một phần khung. \[CẦN KIỂM CHỨNG vùng bị che\]
- **Thư viện component (tối thiểu 8):** BarChartComparison, AnimatedLineTrend, PriceDecoyCards, BigNumberCounter, FlowDiagramNodes, SplitVerdict, thêm MythVsFact và TimelineSteps (StatCallout, TradeoffMatrix nếu cần). Component được chọn theo nhu cầu giải thích của từng cảnh: LLM đề xuất, code kiểm tra theo quy tắc, không xoay vòng máy móc.
- **Chống giống khuôn:** tính `component_hash` của chuỗi component mỗi video và từ chối nếu trùng với 5 video gần nhất. Bốn kiểu nền tối (lưới dịch chuyển, hạt sáng, vòng sóng âm, film grain), bảng màu theo danh mục, nhịp cắt theo cấu trúc kịch bản. Các biện pháp này chỉ giảm rủi ro về hình thức; phần quyết định là Originality Brief ở mục 7.
- **Cấu hình render:** concurrency 1; Chromium tại `/usr/bin/chromium`; cờ `--no-sandbox --disable-gpu --disable-dev-shm-usage`; bundle Remotion một lần khi build image và dùng lại; timeout mỗi video đặt theo thời gian render quan sát tối đa cộng biên an toàn.
- **Đo thật ở điều kiện tiên quyết P2 (mục 13):** thời gian render, RAM đỉnh và nhiệt độ CPU cho video 55 giây trên Oracle A1 2 OCPU. Mục tiêu ban đầu là dưới 12 phút mỗi video. \[CẦN ĐO\]
- **Kiểm thử:** chụp ảnh từng component với chuỗi ngắn, dài và rất dài; kiểm tra Auto-Fit; giữ một video mẫu cố định để so sánh sau mỗi lần nâng cấp phụ thuộc.

**Nghiệm thu:** render ổn định 5 video liên tiếp không lỗi bộ nhớ; không có chữ tràn vùng chết; không có hai video liên tiếp trùng `component_hash`.

## 10. Module 5: Vận hành, duyệt và đăng bài

### 10.1 State machine

```
CREATED → BRIEF_READY → SCRIPT_DRAFTED → SCRIPT_VERIFIED → SCRIPT_REVIEW
  → SCRIPT_APPROVED → TTS_RUNNING → TTS_DONE → RENDERING → RENDERED → VIDEO_REVIEW
  → APPROVED → UPLOADING → PUBLISHED

Quay lại Cổng 1:
  TTS_DONE → SCRIPT_REVIEW          (lệch cửa sổ thời lượng, ADR-0001)
  VIDEO_REVIEW → SCRIPT_REVIEW      (nút Sửa kịch bản ở Cổng 2, ADR-0015)

Parked Failure (sau Cổng 1, chờ Thử lại hoặc Loại; ADR-0014):
  FAILED_TTS → SCRIPT_APPROVED · FAILED_RENDER → TTS_DONE
  FAILED_AUTH | FAILED_UPLOAD → APPROVED
  Mọi Parked Failure → ABANDONED (Loại) hoặc → EXPIRED (quá PENDING_TTL_HOURS)

Terminal State:
  PUBLISHED · SCRIPT_REJECTED · VIDEO_REJECTED · EXPIRED · ABANDONED · FAILED_LLM
```

- Chỉ Terminal State mới nhả suất in-flight; video chưa đăng thì trả suất nhóm thời lượng về permuted block (ADR-0011, ADR-0014). Parked Failure vẫn tính in-flight, giữ suất và giữ topic `in_use`.
- Số phận topic: `PUBLISHED` → `used`; `SCRIPT_REJECTED` và `VIDEO_REJECTED` → `ready` kèm cooldown, `reject_count++`, Loại lần hai ở bất kỳ cổng nào → `blocked` (ADR-0009, ADR-0015); `EXPIRED` và `ABANDONED` → `ready`, không tăng `fail_count`; `FAILED_LLM` → `ready`, `fail_count++`, lỗi 3 lần → `blocked` (mục 7.2).

- Mọi chuyển trạng thái là một câu lệnh `UPDATE videos SET state = :to WHERE id = :id AND state = :from` (compare-and-swap). Nếu không có hàng nào bị ảnh hưởng thì bỏ qua, nên bấm nút hai lần hay xử lý lặp không gây tác dụng phụ. Mỗi lần chuyển được ghi vào `state_log`.
- Khi worker khởi động và nắm được Run Lock, video đang ở `TTS_RUNNING` hoặc `RENDERING` do lần chạy trước bị chết sẽ được đưa về trạng thái trước đó (`SCRIPT_APPROVED` hoặc `TTS_DONE`), tối đa 2 lần thử mỗi chặng rồi chuyển `FAILED_TTS` hoặc `FAILED_RENDER` (ADR-0001). Không có cơ chế cướp khóa dựa trên thời gian.
- File trong `pending/{video_id}/` chỉ bị xóa khi video vào Terminal State, hoặc khi bản render cũ bị bỏ do nút Sửa kịch bản ở Cổng 2.

### 10.2 Khóa và chống chạy song song

- Lớp 1: `flock -n` ở cron (mục 4). Lớp 2: transaction `BEGIN IMMEDIATE` khi nhận việc từ SQLite. Không dùng file PID.
- Render có timeout riêng: quá hạn thì tiến trình tự kill Chromium, ghi FAILED\_RENDER rồi thoát, nên khóa được nhả.

### 10.3 Approver

- Long polling Telegram (grammY hoặc telegraf), không dùng webhook (không cần domain, HTTPS hay mở port).
- Chỉ chấp nhận update từ `TELEGRAM_CHAT_ID` (kiểm tra cả user id và chat id). Callback data chứa `video_id` và một nonce, kiểm tra nonce trước khi xử lý.
- Nút ghi rõ hành động: Duyệt kịch bản, Sửa, Loại; Duyệt và đăng công khai, Duyệt và hẹn giờ, Sửa kịch bản, Loại; với Parked Failure: Thử lại, Loại. Nút hẹn giờ hiện giờ New York sẽ đăng trong tin nhắn xác nhận.
- Hẹn giờ lấy từ danh sách khung giờ cấu hình (ban đầu 19:00–21:00 America/New\_York), đổi sang UTC cho `publishAt`. Ghi giờ đăng vào DB để phân tích theo giờ ở Giai đoạn 3. Không coi đây là giờ vàng cho tới khi có dữ liệu địa lý người xem.
- Hết hạn: video chờ duyệt quá `PENDING_TTL_HOURS` (mặc định 48) chuyển EXPIRED, xóa file và báo Telegram.

### 10.4 Upload idempotent

1. Khi nhận Duyệt: CAS APPROVED → UPLOADING, tăng `upload_attempts`.
2. Tạo resumable session bằng videos.insert và lưu `upload_session_uri` vào DB ngay khi có. Thử lại thì nối tiếp phiên cũ thay vì tạo video mới.
3. Sau một lần lỗi không rõ kết quả (đứt mạng sau khi đã gửi xong): trước tiên truy vấn trạng thái phiên resumable bằng `PUT` rỗng tới `upload_session_uri` (`Content-Range: bytes */<dung lượng>`). Chỉ khi phiên trả `404` hoặc mất URI mới kiểm tra các video gần đây của kênh mình qua playlist uploads (`playlistItems.list` với `maxResults=20` rồi `videos.list(part=snippet)` bằng OAuth có scope `youtube.readonly`) và đối chiếu dòng `ref:{video_id}` bằng regex trong mô tả (xem ADR-0005).
4. Metadata: `snippet` (title, description kèm nguồn, ghi công Wikipedia và dòng cuối `ref:{video_id}`, tags, `categoryId` = `27` (Education, người vận hành chốt ngày 18/11/2026)) và `status` (privacyStatus tường minh, `publishAt` nếu hẹn giờ, `selfDeclaredMadeForKids: false`, `containsSyntheticMedia` đặt tường minh theo `SYNTHETIC_MEDIA_FLAG` ở mục 5).
5. Sau khi nhận phản hồi: dùng OAuth (scope `youtube.readonly`) đọc lại `videos.list(part=status,snippet)` để xác nhận privacyStatus thực tế; ghi `youtube_video_id`; CAS UPLOADING → PUBLISHED; đánh dấu chủ đề used; gửi link qua Telegram.
6. Lỗi: quotaExceeded thì chờ qua 00:00 giờ Pacific; invalid\_grant thì FAILED\_AUTH và cảnh báo (mục 5); lỗi mạng thì retry có backoff tối đa 5 lần rồi FAILED\_UPLOAD và báo.

### 10.5 Chế độ vận hành

- `WARMUP_MODE=true`: Warmup Period của **kênh**, tức 7–10 ngày đầu đăng công khai tính từ Experiment Video 1 ở Giai đoạn 1. Trong thời gian này `MAX_IN_FLIGHT` thu hẹp còn 1 (ADR-0009), vẫn duyệt tay cả hai cổng. Không bật lại khi chuyển lên VPS (ADR-0012).
- Nhịp ổn định: 3–4 video mỗi tuần (`WEEKLY_TARGET`). Không tăng nhịp khi chưa qua cổng nghiệm thu MVP (mục 12).
- `AUTO_APPROVE=false` trong ít nhất 10 tuần. Nếu sau đó bật, chỉ bỏ cổng 2; cổng 1 vẫn giữ (hoặc ít nhất kiểm tra ngẫu nhiên 1 trong 3 kịch bản) và vẫn gửi báo cáo Telegram sau mỗi lần đăng.

### 10.6 Dọn dẹp và báo cáo

- Khối `finally`: xóa file .mp3, thư mục tạm trong /tmp và bản render trung gian. Dọn Docker theo lịch (`docker system prune`) vì ổ đĩa 50GB dễ đầy.
- Báo cáo sau mỗi lần chạy: video, trạng thái, thời gian từng bước, model LLM đã dùng, RAM và ổ đĩa trống, hoặc stack trace khi lỗi.
- Job đêm: sao lưu DB, kiểm tra heartbeat, quét thư mục `pending/` mồ côi (và xóa `yt_cache` hết hạn khi đã bật nghiên cứu kênh khác). Hằng tháng: `VACUUM`. Mỗi 30 ngày: gọi một request nhẹ vào kênh của bạn để xác nhận token còn hiệu lực và ghi kết quả.

**Nghiệm thu:** bấm Duyệt hai lần chỉ tạo một video; `kill -9` worker khi đang render thì lần chạy sau tự phục hồi mà không tạo hai Chromium; ngắt mạng giữa lúc upload rồi thử lại không sinh video trùng; callback từ chat khác bị bỏ qua.

## 11. Schema SQLite

Schema dưới đây tổng hợp từ ADR-0001, 0002, 0004, 0009, 0010, 0011, 0014, 0015 và 0018; khi có khác biệt thì ADR là nguồn sự thật. Mọi timestamp là chuỗi ISO 8601 UTC. `videos.state` cố ý không có `CHECK` (ADR-0002): bảng chuyển trạng thái được kiểm soát bằng code có test.

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

-- Thông tin biên tập lấy từ topics/*.yaml (đồng bộ idempotent theo slug);
-- SQLite chỉ sở hữu trạng thái vận hành (ADR-0002, ADR-0009)
CREATE TABLE topics (
  id INTEGER PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  category TEXT,
  angle_seed TEXT,
  status TEXT NOT NULL DEFAULT 'ready'
    CHECK (status IN ('ready','in_use','used','blocked')),
  fail_count INTEGER NOT NULL DEFAULT 0,
  orphan_count INTEGER NOT NULL DEFAULT 0,
  reject_count INTEGER NOT NULL DEFAULT 0,
  cooldown_until TEXT,
  created_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE videos (
  id TEXT PRIMARY KEY,                     -- 12 ký tự Crockford base32 (ADR-0004)
  topic_id INTEGER REFERENCES topics(id),
  state TEXT NOT NULL,
  state_updated_at TEXT NOT NULL,
  block_no INTEGER NOT NULL,               -- permuted block (ADR-0011)
  target_seconds INTEGER NOT NULL,         -- 25 | 35 | 50
  angle_type TEXT, structure_id TEXT, component_hash TEXT,
  brief_json TEXT,
  script_json TEXT,
  script_original_json TEXT,               -- bản đầu tiên gửi Cổng 1, không ghi đè (ADR-0010)
  script_version INTEGER NOT NULL DEFAULT 1,
  edit_sheet_message_ids_json TEXT,
  edit_count INTEGER NOT NULL DEFAULT 0,
  edit_ratio REAL, edit_words_ratio REAL,  -- tính ở lần duyệt Cổng 1 cuối cùng (ADR-0015)
  aux_edited_fields_count INTEGER,
  llm_model TEXT, verifier_llm_model TEXT,
  tts_provider TEXT, tts_chars INTEGER,
  tts_attempts INTEGER NOT NULL DEFAULT 0,
  render_attempts INTEGER NOT NULL DEFAULT 0,
  tts_rate_pct REAL, pause_total_ms INTEGER, duration_ms INTEGER,
  render_seconds INTEGER, file_bytes INTEGER,  -- đường dẫn suy từ DATA_DIR + id (ADR-0008)
  tg_message_id INTEGER,
  callback_nonce TEXT,                     -- khóa tra cứu duy nhất từ Telegram (ADR-0004)
  review_expires_at TEXT, reminder_sent_at TEXT,
  privacy_requested TEXT, publish_at TEXT,
  upload_session_uri TEXT,
  upload_attempts INTEGER NOT NULL DEFAULT 0,
  youtube_video_id TEXT, published_at TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_videos_state ON videos(state);
CREATE UNIQUE INDEX idx_videos_nonce ON videos(callback_nonce)
  WHERE callback_nonce IS NOT NULL;
CREATE UNIQUE INDEX idx_videos_publish_at ON videos(publish_at)
  WHERE publish_at IS NOT NULL;
CREATE UNIQUE INDEX idx_videos_youtube_id ON videos(youtube_video_id)
  WHERE youtube_video_id IS NOT NULL;

CREATE TABLE state_log (
  id INTEGER PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos(id),
  from_state TEXT, to_state TEXT NOT NULL,
  at TEXT NOT NULL, note TEXT
);

-- Snapshot bất biến, chỉ thêm mới, thuộc về topic (ADR-0002, ADR-0016)
CREATE TABLE source_snapshots (
  id INTEGER PRIMARY KEY,
  topic_id INTEGER NOT NULL REFERENCES topics(id),
  kind TEXT NOT NULL CHECK (kind IN ('wikipedia','excerpt')),
  url TEXT NOT NULL,                       -- URL gốc (kể cả với trích đoạn thủ công)
  revision TEXT,                           -- revision ID của Wikipedia
  locator TEXT,                            -- trang/mục của Source Excerpt
  accessed_on TEXT,                        -- ngày truy cập ghi trong file trích đoạn
  text TEXT NOT NULL,
  content_hash TEXT NOT NULL,              -- SHA-256 của text, revision, locator, accessed_on
  fetched_at TEXT NOT NULL,
  UNIQUE (topic_id, url, content_hash)
);

-- Nguồn topic khai báo trong YAML; YAML sở hữu, topics sync ghi lại mỗi lần (ADR-0002, ticket 04).
-- Ready Topic: có ít nhất 1 nguồn và nguồn nào cũng có snapshot hiện hành. Video mới gắn
-- snapshot hiện hành của từng nguồn đang khai báo.
CREATE TABLE topic_sources (
  topic_id INTEGER NOT NULL REFERENCES topics(id),
  position INTEGER NOT NULL,               -- thứ tự trong YAML, cũng là <n> của file trích đoạn
  kind TEXT NOT NULL CHECK (kind IN ('wikipedia','excerpt')),
  url TEXT NOT NULL,
  snapshot_id INTEGER REFERENCES source_snapshots(id),  -- snapshot hiện hành: kết quả lần chụp gần nhất
  PRIMARY KEY (topic_id, position),
  UNIQUE (topic_id, url)
);

-- Source Pack của từng video
CREATE TABLE video_snapshots (
  video_id TEXT NOT NULL REFERENCES videos(id),
  snapshot_id INTEGER NOT NULL REFERENCES source_snapshots(id),
  PRIMARY KEY (video_id, snapshot_id)
);

-- Xóa và ghi lại toàn bộ trong cùng transaction mỗi khi script_json đổi (ADR-0002)
CREATE TABLE claims (
  video_id TEXT NOT NULL REFERENCES videos(id),
  id TEXT NOT NULL,
  type TEXT NOT NULL, text TEXT NOT NULL,
  value REAL, unit TEXT, metric TEXT, period TEXT,
  snapshot_id INTEGER NOT NULL REFERENCES source_snapshots(id),
  source_quote TEXT NOT NULL,
  check1_ok INTEGER, check2_ok INTEGER, check2_note TEXT,
  PRIMARY KEY (video_id, id)
);

-- Mọi lệnh gọi LLM, kể cả retry và fallback (ADR-0002, ADR-0003)
CREATE TABLE llm_calls (
  id INTEGER PRIMARY KEY,
  video_id TEXT REFERENCES videos(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('brief','script','verify','policy')),
  provider TEXT NOT NULL, model TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  tokens_in INTEGER, tokens_out INTEGER, latency_ms INTEGER,
  ok INTEGER NOT NULL, error TEXT,
  at TEXT NOT NULL
);

-- Lịch sử mỗi bản sửa được chấp nhận ở Cổng 1 (ADR-0010)
CREATE TABLE script_edits (
  id INTEGER PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos(id),
  version INTEGER NOT NULL,
  at TEXT NOT NULL,
  changed_fields_json TEXT NOT NULL,
  before_json TEXT NOT NULL, after_json TEXT NOT NULL
);

CREATE TABLE usage_counters (
  period TEXT NOT NULL,              -- ngày (giờ Pacific) hoặc tháng
  name TEXT NOT NULL,                -- yt_quota, azure_chars, llm_tokens
  used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (period, name)
);

-- Số liệu cộng dồn của chính kênh bạn theo độ tuổi (Analytics API, ADR-0011);
-- job backfill xây ở Giai đoạn 3
CREATE TABLE video_metric_snapshots (
  video_id TEXT NOT NULL REFERENCES videos(id),
  age_days INTEGER NOT NULL,
  views INTEGER, engaged_views INTEGER,
  avg_view_duration REAL, avg_view_pct REAL,
  likes INTEGER, shares INTEGER, subs_gained INTEGER,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (video_id, age_days)
);

-- Lỗi số liệu tìm thấy trong video đã đăng (ADR-0018)
CREATE TABLE corrections (
  id INTEGER PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos(id),
  claim_id TEXT,
  found_at TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('minor','severe')),
  action TEXT NOT NULL CHECK (action IN ('corrected_in_place','withdrawn')),
  note TEXT
);

CREATE TABLE heartbeat (
  name TEXT PRIMARY KEY,
  last_seen TEXT NOT NULL
);
```

Bảng `yt_cache` (dữ liệu YouTube API của kênh khác, `expires_at` không quá 30 ngày) chỉ được tạo khi bật nghiên cứu kênh khác ở Giai đoạn 3 (mục 6.3).

## 12. Đo lường và tiêu chí dừng

### 12.1 Chỉ số theo dõi

- **Từ Analytics API (kênh của bạn):** views, engagedViews, averageViewDuration, averageViewPercentage, likes, shares, subscribersGained. Từ 24/08/2026 `viewCount` công khai tính từ khung hình đầu tiên cho mọi định dạng (Shorts đã như vậy từ 2025), nên ưu tiên engagedViews và thời lượng xem hơn view thô.
- **Độ tuổi số liệu (`METRIC_MATURITY_DAYS=7`):** video chỉ vào phân tích cổng nghiệm thu khi đã đủ ít nhất 7 ngày tuổi kể từ lúc đăng. Bảng `video_metric_snapshots` lưu số liệu cộng dồn qua truy vấn Analytics theo khoảng ngày `[publish_date, publish_date + age_days]`, tuyệt đối không tính trung bình cộng phần trăm theo ngày (xem ADR-0011). Xác nhận cách truy vấn bằng lần upload thử ở Giai đoạn 0.
- **Chỉ số quy trình:** tỷ lệ kịch bản duyệt ngay lần đầu (`first_pass_rate`), `edit_ratio`, `edit_words_ratio`, số lần sinh lại trước Cổng 1, lỗi render và upload, thời gian render, chi phí API mỗi video (từ `llm_calls`), cảnh báo chính sách hoặc Content ID.
- **Báo cáo Telegram hằng tuần:** bảng video theo tuần với các chỉ số trên, so sánh theo nhóm thời lượng (`DURATION_BUCKETS=25,35,50` giây), loại góc nhìn, khuôn cấu trúc và khung giờ đăng.
- **Quy tắc dữ liệu:** chỉ gọi Analytics cho kênh của bạn bằng OAuth (scope `yt-analytics.readonly`); kiểm tra lại quyền truy cập mỗi 30 ngày (§III.E.4); không dùng dữ liệu này để tính chỉ số về kênh khác.

### 12.2 Cổng nghiệm thu MVP (cửa sổ trượt 10 video gần nhất đã qua Cổng 2)

Đã chốt chính thức tại ADR-0011 (và commit `8e10771`), bổ sung bởi ADR-0015, ADR-0018 và ADR-0019. Lần đánh giá đầu tiên xét video 1–10; nếu trượt thì đánh giá lại mỗi khi có thêm một video qua Cổng 2 (2–11, 3–12, …):

- `first_pass_rate >= 60%` (mẫu số tính cả `SCRIPT_REJECTED` và `EXPIRED` theo ADR-0010; tính ở lần duyệt Cổng 1 cuối cùng theo ADR-0015) và `avg(edit_ratio) < 30%`.
- Số liệu sai lọt qua Cổng 1 khi kiểm tra ngược toàn bộ 10 video: **0**. Mọi lỗi tìm thấy được ghi vào `corrections` và tính vào tiêu chí này, kể cả khi đã đính chính (ADR-0018).
- Tỷ lệ lỗi kỹ thuật (`FAILED_TTS`, `FAILED_RENDER`, `FAILED_UPLOAD`) `< 10%`, tính theo số video từng vào một trong các trạng thái này, kể cả khi sau đó Thử lại thành công (ADR-0014).
- Chi phí API trung bình `< 0,05 USD` mỗi video (tính từ `llm_calls`).
- **0** video có chữ rơi vào vùng bị che trên điện thoại thật.
- Thời gian render: cổng MVP local chỉ ghi số đo Windows để tham khảo. Điều kiện thời gian render trung vị `< 12 phút` áp dụng cho benchmark Oracle A1 ở điều kiện tiên quyết P2 trước Experiment Video 1 (đo với video 55 giây, không phải 40 giây) và cổng Giai đoạn 2.

**Khi trượt** (ADR-0019): tiếp tục đăng từ máy local theo nhịp 3–4 video mỗi tuần trong lúc sửa các tiêu chí trượt; chỉ lên VPS khi có một cửa sổ đạt. Có lỗi số liệu nghiêm trọng (ADR-0018) hoặc tỷ lệ lỗi kỹ thuật `>= 10%` thì dừng đăng cho tới khi sửa xong (lỗi nghiêm trọng dừng tối thiểu 7 ngày). Tới Experiment Video 20 mà vẫn chưa có cửa sổ nào đạt thì đánh giá lại toàn bộ hướng đi.

**Đính chính video đã đăng** (ADR-0018): mặc định ghim bình luận đính chính và thêm dòng đính chính vào mô tả trong YouTube Studio, video vẫn công khai. Lỗi làm thay đổi kết luận hoặc quy kết sai cho một thương hiệu thì chuyển video sang private; video đó thành Withdrawn Video, bị loại khỏi T1/T2/T3 và được bù bằng video kế tiếp. Cả hai việc đều làm tay vì hệ thống không có scope ghi (ADR-0007).

### 12.3 Cổng tín hiệu khán giả (sau 30 video, đánh giá khi video thứ 30 đạt `age_days = 7`)

Đã chốt chính thức tại ADR-0011 (và commit `8e10771`). Chỉ tính 30 Experiment Video, không gồm Withdrawn Video (ADR-0018). Hệ thống đạt **ít nhất 2 trên 3 tiêu chí** dưới đây để tiếp tục:

- **T1:** Trung vị `avg_view_pct` của toàn bộ 30 video đủ tuổi `>= 60%` (số liệu theo từng nhóm thời lượng được báo cáo riêng để tham chiếu).
- **T2:** Trung vị `engaged_views` của 10 video đủ tuổi muộn nhất cao hơn trung vị của 10 video đủ tuổi sớm nhất **ít nhất 20%**.
- **T3:** Chỉ xét riêng 3 nhóm thời lượng (`10` video mỗi nhóm): có nhóm dẫn đầu về trung vị `avg_view_pct` cao hơn các nhóm còn lại **ít nhất 10 điểm phần trăm**. (So sánh theo `angle_type` và `structure_id` chỉ mang tính thăm dò trong báo cáo tuần, không tính vào điều kiện cổng).

> [!NOTE]
> Mẫu 30 video (10 video/nhóm) trong môi trường Shorts có phương sai tự nhiên lớn; cổng này là heuristic thực dụng để quyết định phân bổ thời gian tiếp theo, không phải bằng chứng thống kê có lực kiểm định tuyệt đối.

**Quy tắc khóa ngưỡng:** Đánh git tag `gates-locked-<ngày>` trước khi upload Experiment Video 1 (video công khai đầu tiên trên Production Channel, ADR-0012). Không đổi ngưỡng sau khi nhìn số liệu của khoảng đánh giá tương ứng. Mức nền sau 10 video chỉ dùng để thiết kế thí nghiệm kế tiếp. Nếu cần đổi phải ghi ADR mới nêu rõ ngày và lý do.

**Quy tắc quyết định:** nếu không đạt ít nhất hai trong ba điều kiện sau 30 video thì dừng đầu tư thêm vào tự động hóa, đổi hướng (chủ đề, định dạng, hook) hoặc kết thúc thí nghiệm. Thời gian của bạn mới là chi phí chính.

**Cổng chính sách:** bất kỳ cảnh báo chính sách, hạn chế quảng cáo, Content ID claim hay lỗi số liệu nghiêm trọng (ADR-0018) nào cũng kích hoạt tạm dừng đăng 7 ngày để rà soát nguyên nhân trước khi tiếp tục.

## 13. Lộ trình triển khai

### Giai đoạn 0a: Kiểm chứng nền tảng và chính sách, không cần code dự án (2–3 ngày, chặn Giai đoạn 1)

1. **Google Cloud:** một project, bật hai API, OAuth Desktop, consent In production. Tạo Test Channel (ADR-0013). Lấy token cho Production Channel và Test Channel, mỗi token đủ 3 scope (`youtube.upload`, `youtube.readonly`, `yt-analytics.readonly`; xác nhận lại trên trang tham chiếu từng method). Bằng tay hoặc script nhỏ, upload thử lên **Test Channel**: private trước, đọc lại status; rồi thử unlisted hoặc public; mô phỏng invalid\_grant. Ghi nguyên văn câu hỏi về nội dung tổng hợp trong YouTube Studio (kèm ngày) vào mục 16. Chạy một `reports.query` theo khoảng ngày trên video thử để xác nhận scope và hình dạng dữ liệu trả về (ADR-0011).
2. **Groq và Gemini:** kiểm tra model có trong danh sách; chạy structured output nghiêm ngặt với gpt-oss-120b trên 3 kịch bản mẫu; thử gpt-oss-20b và `gemini-3.5-flash-lite` (nhà cung cấp thứ hai đã chốt ở ADR-0003); đo độ trễ, token và chi phí.
3. **Oracle:** kiểm tra hạn mức thực tế trong console, nâng Pay As You Go, đặt cảnh báo ngân sách, tạo instance A1 2 OCPU/12GB để dùng cho smoke test và benchmark.
4. **Giọng đọc:** nghe thử 2–3 giọng Azure, khóa Channel Voice (ADR-0017); xác nhận gói F0; đo WPM thật bằng đoạn mẫu 100 từ ở +8% để cập nhật cấu hình `WPM_BASE` (ADR-0011).
5. **Chính sách dữ liệu:** viết một trang (lưu gì, bao lâu, xóa thế nào), ghi rõ hệ thống không lưu dữ liệu YouTube API của kênh khác vì nghiên cứu kênh khác tắt trong Giai đoạn 0 và 1 (mục 6.3). Kiểm tra biến thể UUSH hoãn tới Giai đoạn 3.
6. **Khóa ngưỡng nghiệm thu bằng số** (mục 12.2 và 12.3) theo ADR-0011, ADR-0015, ADR-0018 và ADR-0019, và chuẩn bị đánh git tag `gates-locked-<ngày>` trước khi upload Experiment Video 1.

**Nghiệm thu Giai đoạn 0a:** mọi mục đạt, hoặc có quyết định thay thế được ghi lại ở mục 16.

### Điều kiện tiên quyết trước Experiment Video 1 (cần code, làm xen trong Giai đoạn 1)

Các mục này trước đây thuộc Giai đoạn 0 nhưng cần code của Giai đoạn 1, nên được làm ngay sau bước xây dựng tương ứng. Kênh chỉ bắt đầu đăng khi cả bốn mục đạt.

- **P1 – Smoke test arm64** (sau bước 1): image `node:24-bookworm-slim` trên arm64 build được cùng Remotion, Chromium, better-sqlite3; `run-once` với dữ liệu giả render 1 cảnh, build trực tiếp trên Oracle A1 nếu cần (ADR-0008); CI thử Node 26.
- **P2 – Benchmark render trên Oracle A1** (sau bước 6): video 55 giây (nhóm thời lượng dài nhất), concurrency 1; ghi thời gian (tiêu chí trung vị < 12 phút) và RAM đỉnh. Chỉ số đo trên A1 mới có giá trị chính thức (ADR-0008). Nếu trượt thì xem lại kế hoạch VPS trước khi kênh bắt đầu đăng.
- **P3 – Kiểm thử upload trên Test Channel** (sau bước 7): 4 tình huống gián đoạn resumable upload; đo độ trễ xuất hiện của video private/hẹn giờ trong playlist uploads để đặt `UPLOAD_RECONCILE_WAIT_MIN` (ADR-0005); kiểm tra chốt channel ID chặn được upload sai kênh (ADR-0013).
- **P4 – Khóa ngưỡng:** đánh git tag `gates-locked-<ngày>`.

### Giai đoạn 1: MVP trên máy local (1–2 tuần xây dựng + khoảng 3 tuần đăng 10 video)

Chạy trực tiếp trên Windows bằng Windows Task Scheduler (mục 3). Thứ tự xây dựng:

1. Khung dự án, SQLite (mục 11), state machine (gồm Parked Failure và `ABANDONED`, ADR-0014), bộ lọc log che bí mật. → làm **P1**.
2. Approver Telegram: allowlist, nút bấm (gồm Sửa kịch bản ở Cổng 2, Thử lại/Loại cho Parked Failure), lệnh Sửa; chạy được với dữ liệu giả.
3. Topic bank 30 chủ đề, lệnh `topics sync` chụp snapshot Wikipedia, Source Excerpt cho nguồn ngoài Wikipedia (ADR-0016).
4. Biên kịch: brief, kịch bản, kiểm chứng hai lớp, bộ lọc chính sách.
5. TTS Azure với Channel Voice (ADR-0017), Word Boundary, FFmpeg, mã hóa với trần bitrate.
6. Render 8 component và 4 kiểu nền, cơ chế chống giống khuôn. → làm **P2**.
7. Upload idempotent, đọc lại status, chốt channel ID. → làm **P3**, rồi **P4**.
8. Bật `WARMUP_MODE` và đăng Experiment Video 1–10 lên Production Channel (độ dài 25/35/50 giây theo permuted block), duyệt hai cổng, nhịp 3–4 video mỗi tuần.

**Không xây ở Giai đoạn 1:** edge-tts và Piper (ADR-0017); nghiên cứu kênh khác và bảng `yt_cache` (mục 6.3); job Analytics (chỉ cần ghi chính xác `published_at`; `video_metric_snapshots` được backfill ở Giai đoạn 3 vì Analytics API truy vấn được khoảng ngày trong quá khứ).

**Nghiệm thu:** có một cửa sổ 10 video đạt cổng MVP (mục 12.2, ADR-0019).

### Giai đoạn 2: Đưa lên VPS (khoảng 1 tuần)

Chỉ bắt đầu khi đã có một cửa sổ đạt cổng MVP. Production Channel tiếp tục đăng theo nhịp hiện tại trong lúc chuyển.

- Đóng gói arm64, compose hai service, cron với flock, sao lưu đêm, giám sát và heartbeat.
- Không bật lại `WARMUP_MODE`: warmup thuộc về kênh và đã diễn ra ở Giai đoạn 1 (ADR-0012). Vẫn duyệt tay cả hai cổng.
- Kiểm thử sự cố: `kill -9` khi render, ngắt mạng khi upload, hết RAM, token bị thu hồi, restart VPS.

**Nghiệm thu:** 10 ngày chạy liên tục không cần can thiệp ngoài việc duyệt; mọi kịch bản sự cố đều phục hồi đúng.

### Giai đoạn 3: Đo lường và tối ưu (từ tuần 4)

- Xây job Analytics: backfill `video_metric_snapshots` cho mọi Experiment Video đã đủ 7 ngày, sau đó chạy định kỳ.
- Bật báo cáo Analytics hằng tuần; điều chỉnh hook, độ dài, khuôn cấu trúc và khung giờ theo dữ liệu.
- Tùy chọn: nghiên cứu kênh khác theo mục 6.3 (kèm kiểm tra UUSH); bộ trích xuất nguồn HTML/PDF tự động (ADR-0016); thumbnail tùy chỉnh cho Shorts.
- Chỉ cân nhắc `AUTO_APPROVE` (bỏ cổng 2) khi đã qua cổng tín hiệu khán giả (12.3) và không có cảnh báo chính sách.
- Kết thúc giai đoạn bằng một quyết định rõ ràng: tiếp tục, đổi hướng hoặc dừng theo quy tắc ở mục 12.3.

## 14. Rủi ro và biện pháp kiểm soát

- **Không được kiếm tiền vì nội dung dựa trên template** (chính sách inauthentic content, đánh giá ở cấp kênh): Originality Brief, cổng 1 có chỉnh sửa, nhịp 3–4 video mỗi tuần, đa dạng khuôn thật sự, theo dõi cảnh báo. Các biện pháp này chỉ giảm rủi ro, không loại bỏ.
- **Vi phạm chính sách dữ liệu YouTube API:** TTL tối đa 30 ngày, không scraping, không lưu chỉ số phái sinh lâu dài, có trang chính sách dữ liệu, một project duy nhất.
- **Số liệu hoặc nhận định sai:** hai lớp kiểm chứng, cổng 1, ưu tiên nguồn gốc, không quy kết khi thiếu nguồn.
- **Groq đổi hoặc gỡ model:** kiểm tra khi khởi động, fallback nhiều tầng, interface trừu tượng, tránh model Preview.
- **Oracle đổi hạn mức hoặc thu hồi instance:** Pay As You Go, cảnh báo ngân sách, sao lưu ngoài VPS, dựng lại được từ git.
- **Render chậm hoặc hết RAM:** concurrency 1, kiểm tra điều kiện trước khi render, timeout, benchmark thật.
- **Upload trùng hoặc đăng nhầm quyền riêng tư:** state machine, CAS, upload idempotent, nút ghi rõ hành động, đọc lại status.
- **Token bị thu hồi hoặc lộ:** cảnh báo invalid\_grant, quyền 600, không đưa vào git, image hay log.
- **Âm thanh dính Content ID:** chỉ dùng nguồn có giấy phép, giữ `assets/LICENSES.md`.
- **Quy tắc YouTube API đổi:** xem Revision History hằng tháng, chạy lại bài kiểm tra upload mỗi quý.
- **Thời gian của bạn:** giới hạn nhịp đăng, tiêu chí dừng bằng số.

## 15. Biến môi trường

```
# LLM
GROQ_API_KEY=
GROQ_MODEL=openai/gpt-oss-120b
GROQ_FALLBACK_MODEL=openai/gpt-oss-20b
LLM_PROVIDER_2=gemini
LLM_PROVIDER_2_MODEL=gemini-3.5-flash-lite
LLM_PROVIDER_2_KEY=

# TTS
AZURE_SPEECH_KEY=
AZURE_SPEECH_REGION=
AZURE_VOICE=en-US-AndrewNeural
TTS_RATE=+8%

# Telegram
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
TELEGRAM_ALLOWED_USER_IDS=

# YouTube
YT_API_KEY=
YT_OAUTH_CLIENT_FILE=./data/secrets/client_secret.json
YT_TOKEN_FILE=./data/secrets/oauth_token.json
YT_TEST_TOKEN_FILE=./data/secrets/oauth_token.test.json
# Kênh đích của token đang nạp; lệch thì dừng upload (ADR-0013)
YT_EXPECTED_CHANNEL_ID=
# Kênh thử của YT_TEST_TOKEN_FILE; phải khác YT_EXPECTED_CHANNEL_ID (ADR-0013)
YT_TEST_EXPECTED_CHANNEL_ID=
# Đo ở điều kiện tiên quyết P3 (ADR-0005)
UPLOAD_RECONCILE_WAIT_MIN=
SYNTHETIC_MEDIA_FLAG=true

# Vận hành
RUN_LOCK_PORT=58432
WARMUP_MODE=true
AUTO_APPROVE=false
MAX_IN_FLIGHT=2
WEEKLY_TARGET=4
PENDING_TTL_HOURS=48
# Số ngày topic nghỉ sau khi bị Loại ở Cổng 1 hoặc Cổng 2; Loại lần hai thì blocked (ADR-0009, ADR-0015)
REJECT_COOLDOWN_DAYS=14
DURATION_BUCKETS=25,35,50
# Trọng số chọn topic theo danh mục (mục 6.1); danh mục không ghi có trọng số 1, trọng số 0 thì không bao giờ được chọn
TOPIC_CATEGORY_WEIGHTS=pricing:1,cognitive-bias:1,scarcity:1,brand-case:1,marketing-tactic:1
# Số video gần nhất đã qua Cổng 1 đưa vào ngữ cảnh chống lặp (ADR-0009)
ANTI_REPETITION_N=3
WPM_BASE=2.6
PAUSE_MS=250
METRIC_MATURITY_DAYS=7
PUBLISH_MAX_PER_DAY=1
PUBLISH_MIN_LEAD_MIN=60
VIDEO_MAXRATE_KBPS=4500
TELEGRAM_MAX_MB=45
MIN_FREE_RAM_MB=3000
MIN_FREE_DISK_GB=5

# Thời gian
TZ=UTC
PUBLISH_TIMEZONE=America/New_York
QUOTA_TIMEZONE=America/Los_Angeles
PUBLISH_SLOTS=19:00,20:00,21:00

# Nghiên cứu kênh khác (tắt mặc định)
COMPETITOR_RESEARCH=false
YT_CACHE_TTL_DAYS=30
```

## 16. Nhật ký kiểm chứng (điền ở Giai đoạn 0)

Ghi kết quả và ngày kiểm tra cho từng mục:

- [x] Chuỗi scope OAuth hiện hành (kiểm tra ngày `2026-11-17`):
  - `https://www.googleapis.com/auth/yt-analytics.readonly` — `"View YouTube Analytics reports for your YouTube content"` (`https://developers.google.com/youtube/analytics/overview`, truy cập `2026-11-17`).
  - `https://www.googleapis.com/auth/youtube.upload` — `"Every request must authorize at least one of the following scopes... https://www.googleapis.com/auth/youtube.upload"` (`https://developers.google.com/youtube/v3/docs/videos/insert`, truy cập `2026-11-17`).
  - `https://www.googleapis.com/auth/youtube.readonly` — bổ sung để đọc lại `videos.list` và `playlistItems.list` với video `private`/hẹn giờ (xem ADR-0007; xác nhận lại trên trang tham chiếu từng method ở Giai đoạn 0).
- [x] `containsSyntheticMedia`: quyết định và lý do (kiểm tra ngày `2026-11-17`, xem ADR-0006 và `docs/research/youtube-ai-disclosure.md`):
  - Quyết định: đặt `SYNTHETIC_MEDIA_FLAG=true` cho mọi video, cố định trong suốt thí nghiệm 30 video; Cổng 2 hiển thị giá trị flag; chỉ dùng nhạc/SFX do người tạo (`ai_generated=no` trong `assets/LICENSES.md`).
  - Nguồn 1 (`https://developers.google.com/youtube/v3/docs/videos#status.containsSyntheticMedia`, truy cập `2026-11-17`): `"In a videos.insert or videos.update request, this property allows the channel owner to disclose that a video contains realistic Altered or Synthetic (A/S) content."`
  - Nguồn 2 (`https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop`, truy cập `2026-11-17`):
    - Danh sách bắt buộc: `"Creators must disclose GenAI content that: Makes a real person appear to say or do something they didn’t do. Alters footage of a real event or place. Generates a realistic scene that didn’t actually occur. Creates music that’s the main focus of the video."` Cụm `"text-to-speech"` không tìm thấy trên trang; chọn `true` để loại trừ mơ hồ (phương án `false` cũng bảo vệ được theo `"Creators don’t need to disclose non-realistic content that’s made with AI, or edits to realistic content that are minor."`).
    - Không giảm phân phối/kiếm tiền: `"Note: Disclosing AI content alone won’t limit a video’s audience or impact its eligibility to earn money."`
    - Tự động gắn nhãn & rủi ro không khai báo: `"YouTube may automatically apply an AI label on the video player or in the expanded description for: ... Content that our internal systems detect is Al generated or altered"` và `"Creators who consistently choose not to disclose this information may be subject to manual application of a label, or penalties from YouTube, including removal of content or suspension from the YouTube Partner Program."`
    - Nơi hiển thị nhãn: `"For AI-generated music or content that is photorealistic, a label in the video player may also appear."` và `"Labels may appear in the expanded description for non-music AI-generated audio or AI content that is non-photorealistic or animated."`
  - Cần bổ sung khi chạy thực nghiệm Giai đoạn 0: ghi lại nguyên văn câu hỏi về nội dung tổng hợp trong YouTube Studio kèm ngày.
- [x] Thời hạn lưu dữ liệu được ủy quyền theo Developer Policies hiện hành (kiểm tra ngày `2026-11-17`, `https://developers.google.com/youtube/terms/developer-policies` §III.E.4):
  - Dữ liệu kênh khác (Non-Authorized Data, §III.E.4.d): `"API Clients may temporarily store limited amounts of Non-Authorized Data for as long as is necessary for the purposes of the API Client but not longer than 30 calendar days. After 30 calendar days, the API Client must either delete or refresh the stored data."`
  - Dữ liệu Analytics của chính kênh (Authorized Data, §III.E.4.b & §III.E.4): `"API Clients may store types of Authorized Data identified in section (III.E.4.b): (1) data retrieved through the YouTube Analytics API service... for as long as is necessary for the purposes of the specific consent granted by an active user."` và `"API Clients that store Authorized Data... must, at least once every 30 calendar days, verify that the user's authorization to access the data has not been revoked."`
- [ ] Biến thể `UUSH` cho Shorts có hoạt động ổn định không: hoãn tới Giai đoạn 3 (nghiên cứu kênh khác tắt trong Giai đoạn 0 và 1)
- [ ] Hạn mức Oracle thực tế trong console và chi tiết Pay As You Go
- [x] Gói Azure F0 và giới hạn hiện hành (kiểm tra ngày `2026-11-17`, xem `docs/research/azure-speech-f0.md`):
  - F0 còn khả dụng: 500.000 ký tự neural/tháng, 1 concurrent request; hết quota trả HTTP 429, không tự động trừ tiền.
  - `en-US-AndrewNeural` hoạt động bình thường, hỗ trợ sự kiện `WordBoundary` với `AudioOffset` tính bằng ticks (1 tick = 100ns; $\text{ms} = \text{ticks} / 10.000$); SSML prosody `<prosody rate="+8%">`.
  - Được phép sử dụng thương mại trên YouTube có bật kiếm tiền; khuyến nghị ghi công nhận diện giọng AI trong mô tả video.
- [x] Giới hạn 50MB của Telegram Bot API còn đúng (kiểm tra ngày `2026-11-17`, xem `docs/research/telegram-bot-api.md`):
  - `sendVideo` trực tiếp (`multipart/form-data`) tối đa 50MB (mức cấu hình `TELEGRAM_MAX_MB=45` là an toàn; video 55s ở 4.5 Mbps chỉ ~32MB). Gửi qua HTTP URL tối đa 20MB; tải qua `getFile` tối đa 20MB.
  - `InlineKeyboardButton.callback_data` giới hạn 1–64 bytes UTF-8 (ADR-0004 dùng `<action>:<nonce>` ~18 bytes). Long polling bằng `getUpdates` loại trừ với Webhook (HTTP 409) và chỉ cho phép 1 instance bot kết nối.
- [x] Giới hạn tốc độ tier free của Groq và nhà cung cấp thứ hai (kiểm tra ngày `2026-11-17`):
  - Groq (`openai/gpt-oss-120b` và `20b`, xem `docs/research/groq-limits.md`): 30 RPM, 1.000 RPD, 8.000 TPM (nút thắt cổ chai chính, cần kiểm tra header `x-ratelimit-remaining-tokens`), 200.000 TPD. Cả hai model đều là Production, hỗ trợ strict JSON Schema (`strict: true`) qua constrained decoding, không có lịch deprecation.
  - Gemini API (`gemini-3.5-flash-lite`, xem `docs/research/gemini-provider2.md` và ADR-0003): GA, hỗ trợ strict schema qua `responseJsonSchema` + constrained decoding; rate limits được quản lý động theo project tại `aistudio.google.com/rate-limit`.
- [ ] Vùng giao diện Shorts che khung hình trên điện thoại thật
- [x] Smoke test arm64 trên Oracle A1 (điều kiện tiên quyết P1, mục 13; lệnh `deploy/smoke-arm64.sh`, xem `deploy/README.md`): ghi ngày, phiên bản Node và dòng `smoke: ok` hoặc lỗi
  - Chạy trên `VM.Standard.A2.Flex` (2 OCPU/12GB, Ubuntu 24.04.5, `aarch64`, Docker 29.10.0), ngày `2026-11-18`. Quyết định của operator ngày `2026-11-18`: lần chạy trên A2 (cũng là arm64) được tính là đạt P1; P2 (benchmark render) vẫn bắt buộc đo trên A1 (ADR-0008):
    - Node 24: `smoke: ok {"platform":"linux-arm64","node":"v24.22.3",...,"durationMs":23834,"renderSeconds":63}`
    - Node 26: `smoke: ok {"platform":"linux-arm64","node":"v26.13.1",...,"durationMs":23834,"renderSeconds":63}`
- [ ] Thời gian render và RAM đỉnh thực tế (đo ở điều kiện tiên quyết P2, mục 13)
- [x] Ngưỡng nghiệm thu bằng số đã chốt (12.2 và 12.3) (chốt ngày `2026-11-17`, commit `8e10771`, xem ADR-0011):
  - Cổng MVP (§12.2, sau 10 video qua Cổng 2): `first_pass_rate >= 60%` (mẫu số tính cả `SCRIPT_REJECTED` và `EXPIRED`), `avg(edit_ratio) < 30%`, số liệu sai lọt Cổng 1 khi audit: 0, tỷ lệ lỗi kỹ thuật < 10%, chi phí API trung bình < $0.05/video, 0 video bị che chữ; render A1 trung vị < 12 phút (đo video 55s ở Giai đoạn 0).
  - Cổng tín hiệu khán giả (§12.3, sau 30 video đạt `age_days = 7`, đạt >= 2/3): T1 (trung vị `avg_view_pct` >= 60%), T2 (trung vị `engaged_views` 10 video cuối > 10 video đầu >= 20%), T3 (chỉ xét 3 nhóm thời lượng: nhóm dẫn đầu hơn các nhóm còn lại >= 10 điểm % `avg_view_pct`).
  - Đánh git tag `gates-locked-<ngày>` trước khi upload Experiment Video 1 (ADR-0012); không đổi ngưỡng sau khi xem số liệu của khoảng đánh giá.

**Tài liệu gốc cần theo dõi định kỳ:** YouTube Data API Revision History; YouTube API Services Developer Policies và hướng dẫn tuân thủ; chính sách monetization (inauthentic content) của YouTube; Groq Deprecations; tài liệu Oracle Always Free Resources; lịch phát hành Node.js; điều khoản giấy phép Remotion.
