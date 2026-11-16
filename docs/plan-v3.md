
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

**Thông số video đầu ra:** 1080x1920, 30 FPS, 25–40 giây (thử thêm nhóm 50 giây để so sánh), H.264 + AAC, âm lượng -14 LUFS, bitrate trần 4,5 Mbps, file dưới 45MB.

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

**Cổng 2 (duyệt video):** Telegram gửi video (hoặc bản proxy nếu file lớn), tiêu đề, mô tả, tags. Nút: Duyệt và đăng công khai, Duyệt và hẹn giờ, Loại.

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

**Nghiệm thu:** image build được trên arm64; chạy `run-once` hai lần song song thì lần thứ hai thoát ngay; approver tự khởi động lại sau khi `docker kill`.

## 5. Google Cloud và YouTube API

**Quyết định:**

1. Một project duy nhất. Bật YouTube Data API v3 và YouTube Analytics API.
2. API key (giới hạn chỉ cho YouTube Data API) dùng để đọc dữ liệu công khai. OAuth client loại Desktop app dùng cho upload và Analytics của kênh của bạn.
3. Scope: `youtube.upload` cho videos.insert; thêm `https://www.googleapis.com/auth/yt-analytics.readonly` cho báo cáo (xác nhận chuỗi scope trong tài liệu). Không dùng videos.update để khỏi cần scope rộng hơn: luồng là duyệt xong mới upload. \[CẦN KIỂM CHỨNG\]
4. OAuth consent screen: External, trạng thái In production (ở chế độ Testing refresh token hết hạn sau 7 ngày). Chấp nhận cảnh báo app chưa xác minh vì chỉ mình bạn dùng. Lấy refresh token một lần trên máy local rồi copy vào `./data/secrets`.
5. Quota mặc định: 10.000 đơn vị mỗi ngày cho endpoint thường; videos.insert và search.list có bucket riêng 100 lượt mỗi ngày. Kế hoạch này không dùng search.list. Mỗi lần gọi playlistItems.list hoặc videos.list tốn 1 đơn vị. Bộ đếm ghi vào bảng usage\_counters, reset theo America/Los\_Angeles.
6. Upload: luôn đặt `status.privacyStatus` tường minh (bỏ trống thì có thể mặc định là public); `selfDeclaredMadeForKids: false`; hẹn giờ bằng privacyStatus=private kèm `publishAt` (ISO 8601, UTC). Sau khi upload, đọc lại `videos.list(part=status)` để xác nhận.
7. `status.containsSyntheticMedia`: quy tắc của YouTube tập trung vào nội dung chân thực có thể khiến người xem hiểu nhầm. Giọng đọc TTS cộng đồ họa vector thường không thuộc loại này, nhưng quyết định phải dựa trên hướng dẫn hiện hành và được ghi lại. \[CẦN KIỂM CHỨNG\]
8. Xử lý invalid\_grant: dừng upload, chuyển video sang FAILED\_AUTH, báo Telegram kèm hướng dẫn lấy token mới. Không lặp lại lỗi âm thầm.
9. Kiểm chứng ở Giai đoạn 0: upload thử một video không quan trọng ở private, đọc lại phản hồi, rồi thử unlisted hoặc public để xác nhận hành vi thực tế (từ 02/11/2026 video từ project chưa xác minh không còn bị khóa private theo Revision History của YouTube). Theo dõi trang Revision History mỗi tháng vì quy tắc có thể đổi lại.
10. Tùy chọn ở Giai đoạn 3: `thumbnails.set` hiện hỗ trợ thumbnail tùy chỉnh cho Shorts.

**Nghiệm thu:** upload thử thành công và privacyStatus đọc lại khớp yêu cầu; mô phỏng thu hồi token sinh ra cảnh báo FAILED\_AUTH.

## 6. Module 1: Topic bank và dữ liệu nguồn

**Nguyên tắc:** chủ đề và nguồn là tài sản của bạn. Dữ liệu YouTube API của kênh khác chỉ là gợi ý tạm thời.

### 6.1 Topic bank (nguồn chính)

- File `topics/*.yaml` trong git, mục tiêu 150–200 chủ đề. Mỗi chủ đề gồm: tiêu đề làm việc, danh mục (định giá, thiên kiến nhận thức, tâm lý khan hiếm, case thương hiệu, chiến thuật marketing), góc phân tích gợi ý, 1–3 URL nguồn, trạng thái.
- Có thể dùng LLM để brainstorm, nhưng bạn chốt từng mục. Bắt đầu với 30 chủ đề cho MVP.
- Chọn chủ đề: ngẫu nhiên có trọng số theo danh mục, không để cùng danh mục xuất hiện ở hai video liên tiếp, bỏ chủ đề đã dùng hoặc bị chặn.

### 6.2 Gói nguồn (source pack)

- Với mỗi chủ đề, tải trước văn bản từ nguồn được phép: Wikipedia REST API (User-Agent chuẩn, ghi revision ID và URL), tài liệu doanh nghiệp công khai, tóm tắt nghiên cứu truy cập mở. Lưu snapshot vào bảng source\_snapshots gắn với video để kiểm chứng về sau.
- Wikipedia theo giấy phép CC BY-SA: ghi nguồn trong mô tả video, không chép nguyên văn dài.
- Ưu tiên nghiên cứu gốc và báo cáo chính thức hơn bài tổng hợp. Mỗi con số trong kịch bản cần ít nhất một nguồn như vậy hoặc một bài Wikipedia có dẫn nguồn.
- Reddit không dùng làm nguồn nội dung (điều khoản dữ liệu và rủi ro bị chặn IP). Bạn có thể đọc thủ công để lấy ý tưởng.

### 6.3 Nghiên cứu kênh khác (tùy chọn, tắt mặc định ở MVP)

Mục đích duy nhất: phát hiện chủ đề đang hiệu quả. Không sao chép cấu trúc hay lời của video gốc.

- Danh sách 8–12 kênh do bạn chọn tay trong file cấu hình.
- Với mỗi kênh: đổi ID `UC...` thành `UU...` để có playlist uploads; gọi playlistItems.list (1 đơn vị mỗi trang 50 video); lấy thời lượng và thống kê qua videos.list theo lô 50; lọc theo thời lượng để giữ video ngắn (API không phân biệt chắc chắn Shorts; thử biến thể `UUSH` ở Giai đoạn 0, đây là cách không chính thức). Video mới dùng RSS, không tốn quota.
- Kết quả là một báo cáo Telegram dễ đọc (top tiêu đề theo lượt xem 30 ngày gần đây). Bạn tự diễn đạt ý tưởng thành chủ đề bằng lời của mình rồi thêm vào topic bank.
- Quy tắc tuân thủ Developer Policies: (a) mọi dữ liệu YouTube API của kênh khác lưu trong bảng yt\_cache với `expires_at` không quá 30 ngày, job dọn mỗi đêm xóa bản ghi hết hạn; (b) không lưu điểm xếp hạng hay chỉ số phái sinh lâu dài, chỉ dùng phép toán cơ bản trên chính dữ liệu API khi hiển thị; (c) không trộn số liệu API với nguồn khác trong cùng một chỉ số; (d) không ước đoán tình trạng kiếm tiền của kênh; (e) không tải video hay âm thanh và không cào phụ đề (captions.download chỉ dành cho người có quyền chỉnh sửa video); (f) muốn phân tích phức tạp hơn thì xác nhận trước với YouTube API Services.
- Dữ liệu Analytics của chính kênh bạn là dữ liệu được ủy quyền, được phép lưu lâu hơn nhưng vẫn phải kiểm tra lại quyền truy cập định kỳ 30 ngày (xem mục 12). \[CẦN KIỂM CHỨNG thời hạn lưu cụ thể\]

**Nghiệm thu:** sau 31 ngày chạy thử, bảng yt\_cache không còn dòng nào quá 30 ngày; topic bank có ít nhất 30 chủ đề kèm source pack; báo cáo kênh khác chạy được mà không dùng search.list.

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

- `title` (tối đa 70 ký tự), `hook` (tối đa 14 từ, là câu đầu của lời đọc), `closing_question`, `description`, `tags` (tối đa 8), `angle_type`, `structure_id`.
- `scenes` (4–6 cảnh): `id`, `narration`, `headline` (tối đa 35 ký tự), `component`, `data` (nhãn biểu đồ tối đa 15 ký tự, nội dung thẻ so sánh tối đa 40 ký tự), `claim_ids`.
- `claims`: `id`, `type` (numeric hoặc qualitative), `text`, `value`, `unit`, `metric`, `period`, `source_id`, `source_quote`.
- Tổng lời đọc 60–100 từ cho video 25–40 giây (khoảng 2,4–2,8 từ mỗi giây ở tốc độ +8%). Đo lại bằng giọng thật ở Giai đoạn 1 rồi chỉnh.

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
- **Khi Azure lỗi:** thử lại có backoff trong tối đa 6 giờ. Mặc định không đổi sang giọng khác để giữ nhận diện kênh. Chỉ khi bật `ALLOW_TTS_FALLBACK=true` mới dùng edge-tts (API không chính thức, có thể hỏng bất cứ lúc nào; bản mới có thể chỉ trả mốc theo câu nên giữ thuật toán nội suy theo ký tự và dấu câu). Piper chạy offline là lớp cuối tùy chọn. Ghi `tts_provider` vào DB để bạn biết khi duyệt.
- **Thời gian:** từ Word Boundary tính mốc từng cảnh, chèn 250ms nghỉ cuối cảnh. Tổng thời lượng phải nằm trong khoảng mục tiêu (25–40 giây, hoặc nhóm A/B đang thử). Nếu không thì quay lại bước kịch bản với yêu cầu rút gọn hoặc mở rộng.
- **FFmpeg:** ghép lời đọc, nhạc nền Dark Ambient ở -24 dB với sidechain tự giảm khi có giọng đọc, SFX (whoosh, pop, cash register) ở mốc chuyển cảnh; loudnorm hai lượt về -14 LUFS, true peak -1,5 dBTP.
- **Mã hóa:** libx264, CRF 20 kèm `-maxrate 4500k -bufsize 9000k`, `-pix_fmt yuv420p`, 30 FPS, AAC 128k, `-movflags +faststart`. Nếu file vượt 45MB thì mã hóa lại với maxrate thấp hơn. Gửi Telegram file gốc nếu từ 45MB trở xuống, nếu không thì gửi bản proxy 540p. Upload YouTube luôn dùng bản gốc.
- **Giấy phép âm thanh:** nhạc nền và SFX chỉ lấy từ nguồn có giấy phép thương mại rõ ràng. Giữ `assets/LICENSES.md` ghi nguồn, giấy phép, ngày tải và bằng chứng để xử lý nếu bị Content ID claim.

**Nghiệm thu:** 3 video thử có độ lệch giữa phụ đề và giọng đọc dưới 150ms; loudness đo lại nằm trong ±1 LU quanh -14; file luôn dưới 45MB.

## 9. Module 4: Render đồ họa offline

- **Offline hoàn toàn:** font, icon (lucide-react, simple-icons), SFX và nhạc nạp từ gói nội bộ, không fetch mạng khi render. Safe Icon và Logo Resolver: tên icon không tồn tại thì dùng bộ icon mặc định, không để undefined làm sập React.
- **Lưới 3 vùng trên khung 1080x1920:** header 18% (icon chủ đề, tên thương hiệu, thanh tiến trình); Dynamic Stage 47% (một component mỗi cảnh, mọi chữ dùng Auto-Fit Text); caption và safe zone 35% (phụ đề karaoke 3–4 từ mỗi dòng, từ đang đọc phóng to 115% và đổi accentColor; đáy 20% và lề phải 12% là vùng chết, không đặt chữ hay số). Kiểm tra lại trên điện thoại thật vì giao diện Shorts che một phần khung. \[CẦN KIỂM CHỨNG vùng bị che\]
- **Thư viện component (tối thiểu 8):** BarChartComparison, AnimatedLineTrend, PriceDecoyCards, BigNumberCounter, FlowDiagramNodes, SplitVerdict, thêm MythVsFact và TimelineSteps (StatCallout, TradeoffMatrix nếu cần). Component được chọn theo nhu cầu giải thích của từng cảnh: LLM đề xuất, code kiểm tra theo quy tắc, không xoay vòng máy móc.
- **Chống giống khuôn:** tính `component_hash` của chuỗi component mỗi video và từ chối nếu trùng với 5 video gần nhất. Bốn kiểu nền tối (lưới dịch chuyển, hạt sáng, vòng sóng âm, film grain), bảng màu theo danh mục, nhịp cắt theo cấu trúc kịch bản. Các biện pháp này chỉ giảm rủi ro về hình thức; phần quyết định là Originality Brief ở mục 7.
- **Cấu hình render:** concurrency 1; Chromium tại `/usr/bin/chromium`; cờ `--no-sandbox --disable-gpu --disable-dev-shm-usage`; bundle Remotion một lần khi build image và dùng lại; timeout mỗi video đặt theo thời gian render quan sát tối đa cộng biên an toàn.
- **Đo thật ở Giai đoạn 0:** thời gian render, RAM đỉnh và nhiệt độ CPU cho video 40 giây trên VPS 2 OCPU. Mục tiêu ban đầu là dưới 12 phút mỗi video. \[CẦN ĐO\]
- **Kiểm thử:** chụp ảnh từng component với chuỗi ngắn, dài và rất dài; kiểm tra Auto-Fit; giữ một video mẫu cố định để so sánh sau mỗi lần nâng cấp phụ thuộc.

**Nghiệm thu:** render ổn định 5 video liên tiếp không lỗi bộ nhớ; không có chữ tràn vùng chết; không có hai video liên tiếp trùng `component_hash`.

## 10. Module 5: Vận hành, duyệt và đăng bài

### 10.1 State machine

```
CREATED → BRIEF_READY → SCRIPT_DRAFTED → SCRIPT_VERIFIED → SCRIPT_REVIEW
  → SCRIPT_APPROVED → TTS_DONE → RENDERING → RENDERED → VIDEO_REVIEW
  → APPROVED → UPLOADING → PUBLISHED

Nhánh kết thúc hoặc lỗi:
  SCRIPT_REJECTED · VIDEO_REJECTED · EXPIRED
  FAILED_LLM · FAILED_TTS · FAILED_RENDER · FAILED_AUTH · FAILED_UPLOAD
```

- Mọi chuyển trạng thái là một câu lệnh `UPDATE videos SET state = :to WHERE id = :id AND state = :from` (compare-and-swap). Nếu không có hàng nào bị ảnh hưởng thì bỏ qua, nên bấm nút hai lần hay xử lý lặp không gây tác dụng phụ. Mỗi lần chuyển được ghi vào `state_log`.
- Khi worker khởi động và nắm được flock, video đang ở RENDERING hoặc TTS dở dang do lần chạy trước bị chết sẽ được đưa về trạng thái trước đó (SCRIPT\_APPROVED hoặc TTS\_DONE), tối đa 2 lần thử lại rồi chuyển FAILED\_RENDER. Không có cơ chế cướp khóa dựa trên thời gian.
- File trong `pending/` chỉ bị xóa khi video ở trạng thái cuối: PUBLISHED, VIDEO\_REJECTED hoặc EXPIRED.

### 10.2 Khóa và chống chạy song song

- Lớp 1: `flock -n` ở cron (mục 4). Lớp 2: transaction `BEGIN IMMEDIATE` khi nhận việc từ SQLite. Không dùng file PID.
- Render có timeout riêng: quá hạn thì tiến trình tự kill Chromium, ghi FAILED\_RENDER rồi thoát, nên khóa được nhả.

### 10.3 Approver

- Long polling Telegram (grammY hoặc telegraf), không dùng webhook (không cần domain, HTTPS hay mở port).
- Chỉ chấp nhận update từ `TELEGRAM_CHAT_ID` (kiểm tra cả user id và chat id). Callback data chứa `video_id` và một nonce, kiểm tra nonce trước khi xử lý.
- Nút ghi rõ hành động: Duyệt kịch bản, Sửa, Loại; Duyệt và đăng công khai, Duyệt và hẹn giờ, Loại. Nút hẹn giờ hiện giờ New York sẽ đăng trong tin nhắn xác nhận.
- Hẹn giờ lấy từ danh sách khung giờ cấu hình (ban đầu 19:00–21:00 America/New\_York), đổi sang UTC cho `publishAt`. Ghi giờ đăng vào DB để phân tích theo giờ ở Giai đoạn 3. Không coi đây là giờ vàng cho tới khi có dữ liệu địa lý người xem.
- Hết hạn: video chờ duyệt quá `PENDING_TTL_HOURS` (mặc định 48) chuyển EXPIRED, xóa file và báo Telegram.

### 10.4 Upload idempotent

1. Khi nhận Duyệt: CAS APPROVED → UPLOADING, tăng `upload_attempts`.
2. Tạo resumable session bằng videos.insert và lưu `upload_session_uri` vào DB ngay khi có. Thử lại thì nối tiếp phiên cũ thay vì tạo video mới.
3. Sau một lần lỗi không rõ kết quả (đứt mạng sau khi đã gửi xong), trước khi tạo phiên mới hãy kiểm tra video gần đây của kênh mình qua playlist uploads (1 đơn vị quota) và đối chiếu mã tham chiếu `ref:{video_id}` ở dòng cuối mô tả, hoặc tiêu đề cộng thời gian. Nếu đã có thì chuyển thẳng PUBLISHED, không upload lại. Cách đối chiếu cụ thể chốt ở Giai đoạn 0.
4. Metadata: `snippet` (title, description kèm nguồn và ghi công Wikipedia, tags, categoryId) và `status` (privacyStatus tường minh, `publishAt` nếu hẹn giờ, `selfDeclaredMadeForKids: false`, `containsSyntheticMedia` theo quyết định ở mục 5).
5. Sau khi nhận phản hồi: đọc lại `videos.list(part=status,snippet)` để xác nhận privacyStatus thực tế; ghi `youtube_video_id`; CAS UPLOADING → PUBLISHED; đánh dấu chủ đề used; gửi link qua Telegram.
6. Lỗi: quotaExceeded thì chờ qua 00:00 giờ Pacific; invalid\_grant thì FAILED\_AUTH và cảnh báo (mục 5); lỗi mạng thì retry có backoff tối đa 5 lần rồi FAILED\_UPLOAD và báo.

### 10.5 Chế độ vận hành

- `WARMUP_MODE=true`: tối đa 1 video mỗi ngày trong 7–10 ngày đầu, vẫn duyệt tay cả hai cổng.
- Nhịp ổn định: 3–4 video mỗi tuần (`WEEKLY_TARGET`). Không tăng nhịp khi chưa qua cổng nghiệm thu MVP (mục 12).
- `AUTO_APPROVE=false` trong ít nhất 10 tuần. Nếu sau đó bật, chỉ bỏ cổng 2; cổng 1 vẫn giữ (hoặc ít nhất kiểm tra ngẫu nhiên 1 trong 3 kịch bản) và vẫn gửi báo cáo Telegram sau mỗi lần đăng.

### 10.6 Dọn dẹp và báo cáo

- Khối `finally`: xóa file .mp3, thư mục tạm trong /tmp và bản render trung gian. Dọn Docker theo lịch (`docker system prune`) vì ổ đĩa 50GB dễ đầy.
- Báo cáo sau mỗi lần chạy: video, trạng thái, thời gian từng bước, model LLM đã dùng, RAM và ổ đĩa trống, hoặc stack trace khi lỗi.
- Job đêm: xóa `yt_cache` hết hạn, sao lưu DB, kiểm tra heartbeat. Hằng tháng: `VACUUM`. Mỗi 30 ngày: gọi một request nhẹ vào kênh của bạn để xác nhận token còn hiệu lực và ghi kết quả.

**Nghiệm thu:** bấm Duyệt hai lần chỉ tạo một video; `kill -9` worker khi đang render thì lần chạy sau tự phục hồi mà không tạo hai Chromium; ngắt mạng giữa lúc upload rồi thử lại không sinh video trùng; callback từ chat khác bị bỏ qua.

## 11. Schema SQLite

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE topics (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT,
  angle_seed TEXT,
  source_pack TEXT,                  -- JSON: URL nguồn và id snapshot
  status TEXT NOT NULL DEFAULT 'ready'
    CHECK (status IN ('ready','in_use','used','blocked')),
  fail_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE videos (
  id TEXT PRIMARY KEY,
  topic_id INTEGER REFERENCES topics(id),
  state TEXT NOT NULL,
  state_updated_at TEXT NOT NULL,
  angle_type TEXT, structure_id TEXT, component_hash TEXT,
  target_seconds INTEGER,
  brief_json TEXT, script_json TEXT,
  edit_ratio REAL,
  llm_model TEXT, tokens_in INTEGER, tokens_out INTEGER,
  tts_provider TEXT, tts_chars INTEGER,
  render_seconds INTEGER, file_path TEXT, file_bytes INTEGER,
  tg_message_id INTEGER, review_expires_at TEXT,
  privacy_requested TEXT, publish_at TEXT,
  upload_session_uri TEXT, upload_attempts INTEGER NOT NULL DEFAULT 0,
  youtube_video_id TEXT, published_at TEXT,
  error TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_videos_state ON videos(state);

CREATE TABLE state_log (
  id INTEGER PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos(id),
  from_state TEXT, to_state TEXT NOT NULL,
  at TEXT NOT NULL, note TEXT
);

CREATE TABLE claims (
  id TEXT PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos(id),
  type TEXT NOT NULL, text TEXT NOT NULL,
  value REAL, unit TEXT, metric TEXT, period TEXT,
  source_url TEXT, source_quote TEXT NOT NULL,
  check1_ok INTEGER, check2_ok INTEGER, check2_note TEXT
);

CREATE TABLE source_snapshots (
  id INTEGER PRIMARY KEY,
  video_id TEXT REFERENCES videos(id),
  url TEXT NOT NULL, revision TEXT,
  text TEXT NOT NULL, fetched_at TEXT NOT NULL
);

-- Dữ liệu YouTube API của kênh khác: bắt buộc có hạn xóa <= 30 ngày
CREATE TABLE yt_cache (
  key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_yt_cache_exp ON yt_cache(expires_at);

CREATE TABLE usage_counters (
  period TEXT NOT NULL,              -- ngày (giờ Pacific) hoặc tháng
  name TEXT NOT NULL,                -- yt_quota, azure_chars, llm_tokens
  used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (period, name)
);

-- Số liệu của chính kênh bạn (Analytics API, dữ liệu được ủy quyền)
CREATE TABLE metrics_own (
  video_id TEXT NOT NULL REFERENCES videos(id),
  day TEXT NOT NULL,
  views INTEGER, engaged_views INTEGER,
  avg_view_duration REAL, avg_view_pct REAL,
  likes INTEGER, shares INTEGER, subs_gained INTEGER,
  PRIMARY KEY (video_id, day)
);

CREATE TABLE heartbeat (
  name TEXT PRIMARY KEY,
  last_seen TEXT NOT NULL
);
```

## 12. Đo lường và tiêu chí dừng

### 12.1 Chỉ số theo dõi

- **Từ Analytics API (kênh của bạn):** views, engagedViews, averageViewDuration, averageViewPercentage, likes, shares, subscribersGained. Từ 24/08/2026 `viewCount` công khai tính từ khung hình đầu tiên cho mọi định dạng (Shorts đã như vậy từ 2025), nên ưu tiên engagedViews và thời lượng xem hơn view thô.
- **Chỉ số quy trình:** tỷ lệ kịch bản duyệt ngay lần đầu, `edit_ratio`, số lần sinh lại, lỗi render và upload, thời gian render, chi phí mỗi video, cảnh báo chính sách hoặc Content ID.
- **Báo cáo Telegram hằng tuần:** bảng video theo tuần với các chỉ số trên, so sánh theo độ dài (25/35/50 giây), loại góc nhìn, khuôn cấu trúc và khung giờ đăng.
- **Quy tắc dữ liệu:** chỉ gọi Analytics cho kênh của bạn bằng OAuth; kiểm tra lại quyền truy cập mỗi 30 ngày; không dùng dữ liệu này để tính chỉ số về kênh khác. \[CẦN KIỂM CHỨNG thời hạn lưu\]

### 12.2 Cổng nghiệm thu MVP (sau 10 video)

Các ngưỡng dưới đây là điểm khởi đầu đề xuất. Bạn chốt và ghi lại trước khi đăng video đầu tiên:

- Ít nhất 60% kịch bản được duyệt ở lần đầu; `edit_ratio` trung bình dưới 30% số trường.
- Kiểm tra ngược toàn bộ 10 video không phát hiện số liệu sai lọt qua cổng 1.
- Tỷ lệ lỗi render hoặc upload dưới 10%; thời gian render trung vị dưới 12 phút; chi phí dưới 5 cent mỗi video.
- Xem được trên điện thoại thật, chữ không rơi vào vùng bị che.

### 12.3 Cổng tín hiệu khán giả (sau khoảng 30 video hoặc 8–10 tuần)

Các con số dưới đây chỉ là ví dụ để bạn thay bằng ngưỡng của riêng mình trước khi bắt đầu:

- Thời lượng xem trung bình theo phần trăm video đạt ngưỡng tối thiểu bạn đặt (ví dụ trung vị từ 60% trở lên).
- Xu hướng: engagedViews trung vị của 10 video gần nhất cao hơn 10 video đầu.
- Có ít nhất một nhóm (độ dài, góc nhìn hoặc khuôn cấu trúc) vượt rõ rệt các nhóm còn lại để có hướng tối ưu.

**Quy tắc quyết định:** nếu không đạt ít nhất hai trong ba điều kiện sau 30 video thì dừng đầu tư thêm vào tự động hóa, đổi hướng (chủ đề, định dạng, hook) hoặc kết thúc thí nghiệm. Thời gian của bạn mới là chi phí chính.

**Cổng chính sách:** bất kỳ cảnh báo chính sách, hạn chế quảng cáo hay Content ID claim nào cũng kích hoạt tạm dừng đăng 7 ngày để rà soát nguyên nhân trước khi tiếp tục.

## 13. Lộ trình triển khai

### Giai đoạn 0: Kiểm chứng nền tảng và chính sách (2–3 ngày)

1. **Google Cloud:** một project, bật hai API, OAuth Desktop, consent In production, lấy token. Upload thử video không quan trọng ở private, đọc lại status; thử unlisted hoặc public; mô phỏng invalid\_grant. Xác nhận chuỗi scope Analytics.
2. **Groq:** kiểm tra model có trong danh sách; chạy structured output nghiêm ngặt với gpt-oss-120b trên 3 kịch bản mẫu; thử fallback gpt-oss-20b; đo độ trễ, token và chi phí; chọn nhà cung cấp thứ hai.
3. **Benchmark render** trên Oracle A1 2 OCPU/12GB (hoặc máy ARM tương đương): video 40 giây, concurrency 1; ghi thời gian và RAM đỉnh.
4. **Oracle:** kiểm tra hạn mức thực tế trong console, nâng Pay As You Go, đặt cảnh báo ngân sách.
5. **Image Node 24** trên arm64 build được cùng Remotion, Chromium, better-sqlite3; CI thử Node 26.
6. **Giọng đọc:** nghe thử 2–3 giọng Azure, khóa một giọng; xác nhận gói F0.
7. **Chính sách dữ liệu:** viết một trang (lưu gì, bao lâu, xóa thế nào) và quyết định bật hay tắt nghiên cứu kênh khác; nếu bật thì thử biến thể UUSH.
8. **Ngưỡng nghiệm thu bằng số** (mục 12): chốt và ghi vào mục 16.
9. **Upload:** chốt cách đối chiếu chống upload trùng (mục 10.4) và quyết định về `containsSyntheticMedia`.

**Nghiệm thu:** mọi mục đạt, hoặc có quyết định thay thế được ghi lại ở mục 16.

### Giai đoạn 1: MVP trên máy local (1–2 tuần)

Thứ tự xây dựng:

1. Khung dự án, SQLite (mục 11), state machine, bộ lọc log che bí mật.
2. Approver Telegram: allowlist, nút bấm, lệnh Sửa; chạy được với dữ liệu giả.
3. Topic bank 30 chủ đề và source pack.
4. Biên kịch: brief, kịch bản, kiểm chứng hai lớp, bộ lọc chính sách.
5. TTS, Word Boundary, FFmpeg, mã hóa với trần bitrate.
6. Render 8 component và 4 kiểu nền, cơ chế chống giống khuôn.
7. Upload idempotent và đọc lại status.
8. Chạy đầu-cuối 10 video (trộn độ dài 25/35/50 giây), duyệt hai cổng, đăng theo nhịp 3–4 video mỗi tuần.

**Nghiệm thu:** đạt cổng MVP (mục 12.2).

### Giai đoạn 2: Đưa lên VPS (khoảng 1 tuần)

- Đóng gói arm64, compose hai service, cron với flock, sao lưu đêm, giám sát và heartbeat.
- `WARMUP_MODE` trong 7–10 ngày, duyệt tay cả hai cổng.
- Kiểm thử sự cố: `kill -9` khi render, ngắt mạng khi upload, hết RAM, token bị thu hồi, restart VPS.

**Nghiệm thu:** 10 ngày chạy liên tục không cần can thiệp ngoài việc duyệt; mọi kịch bản sự cố đều phục hồi đúng.

### Giai đoạn 3: Đo lường và tối ưu (từ tuần 4)

- Bật báo cáo Analytics hằng tuần; điều chỉnh hook, độ dài, khuôn cấu trúc và khung giờ theo dữ liệu.
- Tùy chọn: nghiên cứu kênh khác theo mục 6.3; thumbnail tùy chỉnh cho Shorts.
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
LLM_PROVIDER_2=
LLM_PROVIDER_2_KEY=

# TTS
AZURE_SPEECH_KEY=
AZURE_SPEECH_REGION=
AZURE_VOICE=en-US-AndrewNeural
TTS_RATE=+8%
ALLOW_TTS_FALLBACK=false

# Telegram
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
TELEGRAM_ALLOWED_USER_IDS=

# YouTube
YT_API_KEY=
YT_OAUTH_CLIENT_FILE=./data/secrets/client_secret.json
YT_TOKEN_FILE=./data/secrets/oauth_token.json

# Vận hành
WARMUP_MODE=true
AUTO_APPROVE=false
WEEKLY_TARGET=4
PENDING_TTL_HOURS=48
TARGET_SECONDS_MIN=25
TARGET_SECONDS_MAX=40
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

- [ ] Chuỗi scope Analytics hiện hành
- [ ] `containsSyntheticMedia`: quyết định và lý do
- [ ] Thời hạn lưu dữ liệu được ủy quyền theo Developer Policies hiện hành
- [ ] Biến thể `UUSH` cho Shorts có hoạt động ổn định không
- [ ] Hạn mức Oracle thực tế trong console và chi tiết Pay As You Go
- [ ] Gói Azure F0 và giới hạn hiện hành
- [ ] Giới hạn 50MB của Telegram Bot API còn đúng
- [ ] Giới hạn tốc độ tier free của Groq và nhà cung cấp thứ hai
- [ ] Vùng giao diện Shorts che khung hình trên điện thoại thật
- [ ] Thời gian render và RAM đỉnh thực tế
- [ ] Ngưỡng nghiệm thu bằng số đã chốt (12.2 và 12.3)

**Tài liệu gốc cần theo dõi định kỳ:** YouTube Data API Revision History; YouTube API Services Developer Policies và hướng dẫn tuân thủ; chính sách monetization (inauthentic content) của YouTube; Groq Deprecations; tài liệu Oracle Always Free Resources; lịch phát hành Node.js; điều khoản giấy phép Remotion.
