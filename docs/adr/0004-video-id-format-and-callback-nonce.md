# 0004. Video ID Format (Crockford Base32) and Callback Nonce as Sole Telegram Lookup Key
(Định dạng Video ID bằng Crockford Base32 và Callback Nonce làm khóa tra cứu duy nhất trên Telegram)

Status: accepted

## Context & Decision (Bối cảnh & Quyết định)

1. **`callback_data` chỉ chứa `<action>:<nonce>` (Tách `video_id` khỏi callback):**
   Telegram `InlineKeyboardButton.callback_data` is limited to 64 bytes UTF-8. Instead of packing both `video_id` and `nonce`, `callback_data` contains only `<action>:<nonce>` (e.g. `s1a:k3m9x0q7tb2d`) (`callback_data` chỉ chứa `<action>:<nonce>`, không đưa `video_id` vào). The `approver` looks up the video via a partial unique index `CREATE UNIQUE INDEX idx_videos_nonce ON videos(callback_nonce) WHERE callback_nonce IS NOT NULL` (`approver` tra video qua partial unique index trên `callback_nonce`). This decouples the `video_id` format from Telegram's byte budget entirely (Tách hoàn toàn định dạng `video_id` khỏi giới hạn byte của Telegram).

   **Nonce lifecycle:** a new cryptographic nonce is generated whenever a Gate 1 message is sent, an accepted edit replaces the script, a video returns to review (e.g. TTS duration overshoot), or a Gate 2 message is sent (Nonce mới được sinh mỗi khi gửi tin Cổng 1, bản Sửa được chấp nhận, video quay về review, hoặc gửi tin Cổng 2). A callback whose nonce is not found or whose nonce does not match the video's current state responds with `answerCallbackQuery("Nút đã hết hạn")` and does not transition state; CAS (`UPDATE … WHERE state = :from`) remains the second layer against double-presses (Nonce không tìm thấy hoặc không khớp state hiện tại thì trả "nút đã hết hạn" qua `answerCallbackQuery`, không đổi trạng thái; CAS vẫn là lớp chống bấm đôi). Chat ID and user ID are still validated on every callback (Vẫn kiểm tra chat id và user id).

   **Nonce format:** 12 characters, same Crockford base32 lowercase alphabet as `video_id`, generated with a cryptographic random source (`crypto.randomBytes` / `crypto.getRandomValues`), never `Math.random` (12 ký tự, bảng chữ Crockford base32 viết thường, sinh bằng bộ ngẫu nhiên mật mã).

2. **`video_id` format: 12-character Crockford base32 lowercase (Định dạng `video_id`: 12 ký tự Crockford base32 viết thường):**
   `video_id` is the `TEXT PRIMARY KEY` of the `videos` table, 12 characters from the Crockford base32 lowercase alphabet (`0123456789abcdefghjkmnpqrstvwxyz` — digits 0–9 plus a–z excluding i, l, o, u), generated with a cryptographic random source (`video_id` là `TEXT PRIMARY KEY` của bảng `videos`, 12 ký tự từ bảng chữ Crockford base32 viết thường, sinh bằng bộ ngẫu nhiên mật mã).

   **Rationale for Crockford base32 over NanoID's 64-char URL-safe alphabet (Lý do chọn Crockford base32 thay vì bảng 64 ký tự của NanoID):**
   - **(a) Case-insensitive filesystems:** `pending/{video_id}/` lives on the local Windows filesystem during Phase 1 (MVP local), which is case-insensitive; two IDs differing only in case would collide on the same directory (Hệ file Windows ở Giai đoạn 1 không phân biệt hoa thường, hai ID chỉ khác hoa thường sẽ trùng thư mục).
   - **(b) Shell safety:** A leading `-` or `_` can be misinterpreted as a command-line flag; Crockford base32 uses only digits and lowercase letters (Dấu `-` đứng đầu bị shell hiểu là tùy chọn; Crockford base32 chỉ dùng chữ số và chữ thường).

   **Collision handling:** 12 Crockford base32 characters yield 2⁶⁰ ≈ 1.15 × 10¹⁸ possibilities (~4 × 10⁻¹¹ collision probability at 10,000 videos), but the system does not rely on probability alone: `PRIMARY KEY` enforces uniqueness, and on `INSERT` collision the code retries generation up to 3 times before reporting an error (Xác suất đụng độ rất thấp nhưng không dựa vào đó: `PRIMARY KEY` đảm bảo duy nhất, `INSERT` trùng thì sinh lại tối đa 3 lần).

   **Input validation:** Any `video_id` arriving from external sources (parsed from the `ref:` line in YouTube descriptions, CLI arguments) must match `/^[0-9a-hjkmnp-tv-z]{12}$/` before being interpolated into file paths or queries (Mọi `video_id` từ bên ngoài phải khớp regex trước khi ghép vào đường dẫn hoặc truy vấn).

   **Rejected alternatives (Phương án bị loại):**
   - UUID v4 (36 bytes): too long for logs, file paths, and the `ref:` line in YouTube descriptions (Quá dài).
   - Sequential integer: leaks channel scale via the public `ref:{video_id}` line in video descriptions (Lộ quy mô kênh qua dòng `ref:` công khai trong mô tả YouTube).
   - NanoID with `A-Za-z0-9_-`: case-sensitivity and leading-hyphen issues described above (Vấn đề hoa thường và dấu gạch ngang mô tả ở trên).

