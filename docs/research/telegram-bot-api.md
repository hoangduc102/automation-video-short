# Telegram Bot API Specifications & Limitations

> Research date: 2026-11-17  
> Primary source: Telegram Bot API Official Documentation (`core.telegram.org/bots/api`)  
> Context: `docs/plan-v3.md` §3 (Gate 2), §8 (`TELEGRAM_MAX_MB=45`, 540p proxy), §10.3 (callback data & long polling), §16 (Validation log)

---

## 1. Question 1: File Size Limits on Standard Cloud Bot API

The standard public Telegram Bot API server (`https://api.telegram.org`) enforces strict file size boundaries depending on the transfer direction (upload vs download) and method (direct multipart upload vs HTTP URL).

### 1.1 Uploading Files via `sendVideo` and `sendDocument`

* **Direct Upload (`multipart/form-data`):**
  * Maximum file size for videos and documents is **50 MB**.
  * Both `sendVideo` and `sendDocument` share this 50 MB ceiling when uploading directly from local disk.

#### Official Citations
> "Bots can currently send video files of up to 50 MB in size, this limit may be changed in the future."  
> — *Telegram Bot API — sendVideo*, `https://core.telegram.org/bots/api#sendvideo` (accessed 2026-11-17)

> "for other files, up to 50 MB" (under direct upload via multipart/form-data)  
> — *Telegram Bot API — Sending files*, `https://core.telegram.org/bots/api#sending-files` (accessed 2026-11-17)

* **Upload via HTTP URL (Telegram downloads file):**
  * If the file is provided as an external URL (e.g. `https://example.com/video.mp4`), the limit drops to **20 MB** (photos: 5 MB; other files: 20 MB).

#### Official Citation
> "for other files, up to 20 MB" (under posting an HTTP URL)  
> — *Telegram Bot API — Sending files*, `https://core.telegram.org/bots/api#sending-files` (accessed 2026-11-17)

* **Resending Existing Files (`file_id`):**
  * Files already present on Telegram servers and referenced by `file_id` have no 50 MB restriction (they can be resent up to Telegram's general 2 GB limit).

---

### 1.2 Downloading Files via `getFile`

* **Download Limit:**
  * Bots can only download files up to **20 MB** in size via the public API.
  * Attempting to call `getFile` on a file larger than 20 MB returns an error (`400 Bad Request: file is too big`).
* **Download URL Validity:**
  * Download links (`https://api.telegram.org/file/bot<token>/<file_path>`) are guaranteed to remain valid for **at least 1 hour**.

#### Official Citation
> "For the moment, bots can download files of up to 20MB in size."  
> — *Telegram Bot API — getFile*, `https://core.telegram.org/bots/api#getfile` (accessed 2026-11-17)

---

## 2. Question 2: Differences When Running a Local Bot API Server

Telegram provides the open-source **Local Bot API Server** (`telegram-bot-api` via TDLib). Running a local server on your own infrastructure changes the operating constraints completely:

| Capability / Limit | Standard Cloud Bot API (`api.telegram.org`) | Local Bot API Server |
|---|---|---|
| **Max file upload** | 50 MB | **2000 MB (2 GB)** |
| **Max file download** | 20 MB | **No size limit** (unlimited) |
| **Local disk upload** | Requires `multipart/form-data` | **Direct file path** (`file://...`) |
| **Webhook protocol** | HTTPS mandatory | **HTTP or HTTPS** |
| **Webhook port** | Restricted ports (443, 80, 88, 8443) | **Any port** |
| **Webhook IP** | Public routable IP | **Any local IP address** |

#### Official Citation
> "The Bot API server source code is available at telegram-bot-api. You can run your own Bot API server locally and send requests to your own server instead of https://api.telegram.org. The local server provides the following advantages:  
> - Download files without a size limit.  
> - Upload files up to 2000 MB.  
> - Upload files using their local path and the file URI scheme.  
> - Use an HTTP URL for the webhook.  
> - Use any local IP address for the webhook.  
> - Use any port for the webhook."  
> — *Telegram Bot API — Using a Local Bot API Server*, `https://core.telegram.org/bots/api#using-a-local-bot-api-server` (accessed 2026-11-17)

---

## 3. Question 3: Constraints on `sendVideo` and Document Conversion

### 3.1 Format Requirements

* **Supported Format:** Telegram clients natively support **MPEG4 (MP4)** videos.
* **When Telegram converts a video to a regular Document:**
  * If a video file is sent in a format other than MPEG4 (or an unsupported container/codec), Telegram clients do not display it as a playable video inline; instead, it is sent or rendered as a generic file attachment (**Document**).

#### Official Citation
> "Use this method to send video files, Telegram clients support MPEG4 videos (other formats may be sent as Document)."  
> — *Telegram Bot API — sendVideo*, `https://core.telegram.org/bots/api#sendvideo` (accessed 2026-11-17)

---

### 3.2 Resolution and Duration Constraints

* **Resolution (`width`, `height`):**
  * The API accepts optional integer parameters: `width` and `height`.
  * **Không tìm thấy trong tài liệu chính thức** bất kỳ ràng buộc trần cứng (hard limit) nào về độ phân giải tối đa (ví dụ 1080p, 4K). Bất kỳ độ phân giải nào nằm trong khả năng phát của client và dưới trần dung lượng 50 MB đều được chấp nhận.
* **Duration (`duration`):**
  * The API accepts an optional integer parameter: `duration` (in seconds).
  * **Không tìm thấy trong tài liệu chính thức** giới hạn thời lượng tối đa bằng số giây. Thời lượng tối đa trên thực tế bị khống chế gián tiếp bởi trần dung lượng 50 MB và bitrate mã hóa.
* **Streaming Parameter:**
  * `supports_streaming` (Boolean, optional): Set to `True` if the video is suitable for progressive streaming. For MP4 files, this requires placing the `moov` atom at the beginning of the file (FFmpeg flag: `-movflags +faststart`, exactly as defined in plan §8).

#### Official Citation
> "duration (Integer, Optional): Duration of sent video in seconds"  
> "width (Integer, Optional): Video width"  
> "height (Integer, Optional): Video height"  
> "supports_streaming (Boolean, Optional): Pass True if the uploaded video is suitable for streaming"  
> — *Telegram Bot API — sendVideo*, `https://core.telegram.org/bots/api#sendvideo` (accessed 2026-11-17)

---

## 4. Question 4: Maximum Length of `callback_data` in Inline Buttons

In an `InlineKeyboardButton`, the `callback_data` field has a strict size limit:

* **Maximum length:** **1 to 64 bytes**.
* **Crucial distinction:** The limit is strictly measured in **bytes**, not UTF-8 characters. Single ASCII characters take 1 byte each, but multi-byte UTF-8 characters (accents, emojis) consume 2 to 4 bytes each.

#### Official Citation
> "callback_data (String, Optional): Data to be sent in a callback query to the bot when the button is pressed, 1-64 bytes"  
> — *Telegram Bot API — InlineKeyboardButton*, `https://core.telegram.org/bots/api#inlinekeyboardbutton` (accessed 2026-11-17)

### Operational Impact on `plan-v3.md` (§10.3)

Plan §10.3 states: *"Callback data chứa `video_id` và một nonce, kiểm tra nonce trước khi xử lý."*

If designed naively, the payload will exceed 64 bytes:
- Standard UUID v4: 36 bytes (e.g. `123e4567-e89b-12d3-a456-426614174000`)
- Action prefix: 12 bytes (e.g. `approve_pub:`)
- Nonce: 16 bytes (e.g. `a1b2c3d4e5f6g7h8`)
- Total = 36 + 12 + 16 = 64 bytes (right on the edge; any extra character causes immediate rejection).

**Design rule for this project:**
1. Use compact integer IDs or short slugs (e.g. `vid_123` or base62 8-char IDs) instead of full 36-char UUIDs.
2. Use short action codes (e.g. `ap` for approve public, `as` for approve schedule, `rj` for reject).
3. Keep nonce to 8–12 alphanumeric bytes.
4. Total format: `a:vid:nonce` (e.g., `ap:v042:9f8e7d6c` = 16 bytes, well within the 64-byte cap).

---

## 5. Question 5: Constraints on Long Polling (`getUpdates`)

The `getUpdates` method retrieves incoming updates via long polling.

### 5.1 Mutual Exclusivity with Webhook

Long polling and webhooks are strictly mutually exclusive:

* You **cannot** call `getUpdates` while an active webhook is set.
* If a webhook is active, `getUpdates` fails with an HTTP **`409 Conflict`** error (`Conflict: can't use getUpdates method while webhook is active`).
* To use `getUpdates`, any pre-existing webhook must be cleared first by calling `deleteWebhook` (or `setWebhook?url=`).

#### Official Citation
> "There are two mutually exclusive ways of receiving updates for your bot — the getUpdates method on one hand and webhooks on the other. Incoming updates are stored on the server until the bot receives them either way, but they will not be kept for longer than 24 hours."  
> — *Telegram Bot API — Getting updates*, `https://core.telegram.org/bots/api#getting-updates` (accessed 2026-11-17)

---

### 5.2 The `offset` Parameter and Confirmation Boundary

* **Definition:** Identifier of the first update to be returned.
* **Confirmation rule:** An update is marked as **confirmed** on Telegram's server as soon as `getUpdates` is called with an `offset` **strictly higher** than that update's `update_id`.
* Confirmed updates are permanently dropped from the queue on Telegram's servers and will never be returned again.
* **Negative offset:** Passing a negative value (`-offset`) retrieves updates starting from `-offset` from the end of the queue; all preceding updates are forgotten.

#### Official Citation
> "Identifier of the first update to be returned. Must be greater by one than the highest among the identifiers of previously received updates. By default, updates starting with the earliest unconfirmed update are returned. An update is considered confirmed as soon as getUpdates is called with an offset higher than its update_id. The negative offset can be specified to retrieve updates starting from -offset update from the end of the updates queue. All previous updates will be forgotten."  
> — *Telegram Bot API — getUpdates*, `https://core.telegram.org/bots/api#getupdates` (accessed 2026-11-17)

---

### 5.3 The `timeout` Parameter

* **Definition:** Timeout in seconds for server-side long polling.
* **Default:** `0` (short polling; responds immediately with an empty array if no updates are waiting).
* **Guidance:** Must be a positive integer in production to avoid busy-waiting.
* **Maximum value:** **Không tìm thấy trong tài liệu chính thức** quy định trần số cụ thể cho `timeout` (tài liệu chỉ ghi `Integer, Optional`). Trong thực tế, hạ tầng Telegram duy trì kết nối tối đa khoảng 50 giây trước khi ngắt nếu không có dữ liệu mới. Giá trị sản xuất tiêu chuẩn thường dùng là 25–30 giây.

#### Official Citation
> "timeout (Integer, Optional): Timeout in seconds for long polling. Defaults to 0, i.e. usual short polling. Should be positive, short polling should be used for testing purposes only."  
> — *Telegram Bot API — getUpdates*, `https://core.telegram.org/bots/api#getupdates` (accessed 2026-11-17)

---

### 5.4 Concurrency Conflict (Multiple Polling Instances)

Telegram only allows **one single active polling connection per bot token**. If two processes run `getUpdates` concurrently with the same token, Telegram will terminate one or return:
`HTTP 409 Conflict: terminated by other getUpdates request; make sure that only one bot instance is running`

This confirms the design in `plan-v3.md` (§3, §4): only **one** instance of `approver` container runs long polling at any given time.

---

## Kết luận (Dùng để cập nhật mục 16 của plan)

### (1) Giới hạn dung lượng file trên Bot API chuẩn (cloud)
- **Gửi video/tài liệu (`sendVideo`, `sendDocument`):** Tối đa **50 MB** khi upload trực tiếp (`multipart/form-data`). Tối đa **20 MB** nếu truyền bằng HTTP URL.
- **Tải file xuống (`getFile`):** Tối đa **20 MB**. File vượt quá 20 MB không tải được qua Bot API cloud. Link tải có hiệu lực tối thiểu 1 giờ.
- **Xác nhận cho mục 16:** Giới hạn 50 MB của Telegram Bot API **vẫn còn đúng nguyên văn trong tài liệu chính thức**. Con số cấu hình `TELEGRAM_MAX_MB=45` trong plan §8 là hoàn toàn an toàn và nằm gọn trong biên an toàn dưới 50 MB.

### (2) Khác biệt nếu chạy Local Bot API Server
- **Upload:** Tăng từ 50 MB lên tối đa **2000 MB (2 GB)**. Cho phép truyền thẳng đường dẫn file local (`file://...`) không qua HTTP multipart.
- **Download:** Không còn giới hạn 20 MB (**unlimited size**).
- **Webhook:** Hỗ trợ HTTP (không cần SSL/HTTPS), mở cổng tùy ý và dùng IP nội bộ.
- **Đánh giá cho dự án:** Video Shorts 25–40 giây nén h.264 bitrate 4.5 Mbps chỉ nặng khoảng 15–30 MB, luôn dưới 45 MB nên **không cần thiết** phải tự host Local Bot API Server; Bot API cloud chuẩn là đủ.

### (3) Ràng buộc của `sendVideo` & Khi nào bị chuyển thành Document
- **Định dạng:** Telegram clients hỗ trợ chuẩn **MPEG4 (MP4)**. Nếu gửi định dạng khác (AVI, MKV, FLV,...) hoặc codec không hỗ trợ stream, Telegram có thể tự động chuyển thành tệp đính kèm dạng **Document**.
- **Độ phân giải & Thời lượng:** **Không tìm thấy trong tài liệu chính thức** giới hạn trần cứng cho độ phân giải (`width`, `height`) hay thời lượng (`duration`). Cả hai là tham số Integer tùy chọn. Ràng buộc thực tế duy nhất là tổng dung lượng file dưới 50 MB.
- **Streaming:** Đặt `supports_streaming=true` kết hợp cờ FFmpeg `-movflags +faststart` (đã có trong plan §8) để người duyệt xem ngay không cần đợi tải hết file.

### (4) Độ dài tối đa của `callback_data` trong inline button
- Độ dài tối đa là **1 đến 64 bytes** (tính theo **bytes**, không phải số ký tự).
- **Khuyến nghị kiến trúc cho §10.3:** Tránh dùng UUID v4 đầy đủ (36 bytes) ghép với nonce dài. Cần mã hóa định dạng gọn như `<action>:<short_id>:<nonce>` (ví dụ: `ap:102:a8f9`, chỉ tốn ~12 bytes) để đảm bảo không bao giờ vượt ngưỡng 64 bytes.

### (5) Ràng buộc khi dùng long polling bằng `getUpdates`
- **Xung đột Webhook:** `getUpdates` và Webhook loại trừ lẫn nhau (mutually exclusive). Nếu có webhook đang kích hoạt, `getUpdates` sẽ trả về lỗi **HTTP 409 Conflict**. Bắt buộc phải gọi `deleteWebhook` trước khi bắt đầu polling.
- **Xung đột đa tiến trình:** Không được chạy 2 tiến trình polling song song trên cùng một bot token (sẽ bị lỗi 409 Conflict). Approver container phải là tiến trình duy nhất chạy bot polling.
- **Offset:** Một update được xác nhận (confirmed) và xóa khỏi hàng đợi máy chủ ngay khi gọi `getUpdates` với `offset > update_id`. Cần xử lý xong hoặc lưu DB trước khi tăng offset để tránh mất sự kiện khi crash.
- **Timeout:** Tham số kiểu Integer, mặc định 0. Tài liệu khuyến nghị dùng số dương (không ghi trần số cụ thể trong tài liệu chính thức, thực tế server timeout ở ~50 giây; khuyến nghị đặt 25–30 giây).

