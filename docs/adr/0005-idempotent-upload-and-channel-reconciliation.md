# 0005. Idempotent Upload via Resumable Session Status Query and Channel Reconciliation
(Upload idempotent qua truy vấn trạng thái phiên Resumable và đối chiếu kênh)

Status: accepted

## Context & Decision (Bối cảnh & Quyết định)

Upload is performed by the `approver` service. The primary risk is duplicate videos on YouTube when the process dies mid-upload and the outcome is ambiguous (Upload do `approver` thực hiện; rủi ro chính là video trùng trên YouTube khi tiến trình chết giữa chừng và kết quả không rõ).

### Step 1 — Resume via session status query (Nối tiếp qua truy vấn trạng thái session — cơ chế chống trùng chính)

When a video is in `UPLOADING` at startup (approver restart) or after an ambiguous network error (Khi video ở `UPLOADING` lúc khởi động hoặc sau lỗi mạng không rõ kết quả):

1. Send an empty `PUT` to `upload_session_uri` with header `Content-Range: bytes */<file_size>` (Gửi PUT rỗng tới `upload_session_uri` với `Content-Range: bytes */<dung lượng>`).
2. Interpret the response (Xử lý phản hồi):
   - **`308 Resume Incomplete`** with `Range` header: resume from the next byte after the range (Có `Range`: resume từ byte tiếp theo). Without `Range` header: no bytes received yet, upload from byte 0 (Không có `Range`: chưa nhận byte nào, upload từ đầu).
   - **`200 OK` or `201 Created`** with video resource in body: upload already completed; extract `youtube_video_id`, CAS `UPLOADING → PUBLISHED`, no further reconciliation needed (Upload đã hoàn tất: lấy `youtube_video_id`, CAS `UPLOADING → PUBLISHED`, không cần đối chiếu thêm).
   - **`404 Not Found`**: session expired; proceed to Step 2 (Session hết hạn, sang bước 2).
   - **`500/502/503/504`**: exponential backoff respecting `Retry-After`, max 5 retries, then proceed to Step 2 (Backoff lũy tiến tôn trọng `Retry-After`, tối đa 5 lần, rồi sang bước 2).

**Invariant:** `upload_session_uri` is persisted to DB **before** the first byte is sent; the URI is added to the log secret filter (`upload_session_uri` ghi vào DB trước khi gửi byte đầu tiên; URI được thêm vào bộ lọc log che bí mật).

**Note on session lifetime:** YouTube documentation states sessions have a finite lifetime and recommends resuming promptly; no specific duration is documented or assumed here (Tài liệu YouTube chỉ nói thời hạn hữu hạn và nên resume sớm; không giả định con số cụ thể nào).

### Step 2 — Channel reconciliation (Đối chiếu kênh — chỉ khi session 404 hoặc mất URI)

1. Using the channel owner's OAuth token with `https://www.googleapis.com/auth/youtube.readonly` (see ADR-0007; `youtube.upload` alone cannot read private or scheduled videos), call `playlistItems.list` on the channel's uploads playlist (`UU...`, `maxResults=20`) then `videos.list(part=snippet)` on the returned IDs (Dùng OAuth của chủ kênh có scope `youtube.readonly` theo ADR-0007 vì riêng `youtube.upload` không đọc được video private/hẹn giờ; gọi `playlistItems.list` trên playlist uploads với `maxResults=20`, rồi `videos.list(part=snippet)` trên các ID trả về).
2. Search each video's `description` for `ref:{video_id}` by regex, matching anywhere in the description (Tìm `ref:{video_id}` bằng regex ở bất cứ đâu trong mô tả).
3. If found: record `youtube_video_id`, CAS `UPLOADING → PUBLISHED` (Nếu tìm thấy: ghi `youtube_video_id`, chuyển `PUBLISHED`).
4. If not found: wait `UPLOAD_RECONCILE_WAIT_MIN` minutes (value determined by measuring playlist propagation delay during Phase 0) and retry, up to 3 attempts total (Nếu không thấy: chờ `UPLOAD_RECONCILE_WAIT_MIN` phút rồi thử lại, tối đa 3 lần).
5. Still not found after all retries: CAS `UPLOADING → FAILED_UPLOAD`, alert Telegram with `video_id`, request the operator to check YouTube Studio manually (Vẫn không thấy: chuyển `FAILED_UPLOAD`, báo Telegram kèm `video_id`, yêu cầu kiểm tra Studio thủ công). **The system does not automatically create a new upload session;** only an explicit operator "Retry" button triggers a new session (Hệ thống không tự tạo session mới; chỉ khi bấm nút "Thử lại" mới tạo session mới).

**Title + timestamp matching is explicitly rejected** as a reconciliation method — too fragile when orphaned runs or retries produce videos with identical titles (Không dùng tiêu đề + thời gian để đối chiếu — quá dễ nhầm).

### The `ref:{video_id}` line (Dòng `ref:{video_id}`)

- A standalone line at the end of the YouTube description, plain ASCII: `ref:{video_id}` with no special characters (Dòng riêng ở cuối mô tả, ASCII thuần: `ref:{video_id}`, không dùng ký tự đặc biệt).
- When constructing the description, the body is truncated to fit within YouTube's API character limit **before** appending the `ref:` line, ensuring the `ref:` line is never truncated (Dựng mô tả bằng cách cắt phần thân cho vừa giới hạn API rồi nối dòng ref sau cùng, không bao giờ cắt mất dòng ref). Description length is validated by test (Kiểm tra độ dài bằng test).
- The `ref:` line serves only the window between upload initiation and DB confirmation; after `PUBLISHED`, the system uses `youtube_video_id` from DB. Editing the description later in YouTube Studio has no operational impact (Dòng `ref:` chỉ phục vụ cửa sổ từ lúc upload đến lúc ghi DB; sau `PUBLISHED` dùng `youtube_video_id`; sửa mô tả trong Studio sau đó không ảnh hưởng).

### Approver startup recovery (Phục hồi khi approver khởi động)

When `approver` starts and finds videos in `UPLOADING` (from a previous crash), it runs Step 1 above for each (Khi `approver` khởi động và thấy video ở `UPLOADING` do lần chạy trước chết, chạy bước 1 cho từng video). CAS `APPROVED → UPLOADING` prevents two concurrent uploads for the same video (CAS `APPROVED → UPLOADING` ngăn hai upload song song cho cùng một video).

### Phase 0 verification items (Các mục kiểm tra ở Giai đoạn 0)

To be tested with a throwaway private video and results recorded in §16 (Kiểm tra bằng video thử không quan trọng, ghi kết quả vào mục 16):

1. Whether the Node.js YouTube client library exposes the resumable `upload_session_uri` and supports status queries; if not, implement via raw `fetch` (Thư viện Node có lộ session URI và hỗ trợ truy vấn trạng thái không; nếu không thì cài bằng `fetch`).
2. Four interrupt scenarios: (a) crash after obtaining URI, before first byte — status query returns `308` with no `Range`; (b) crash mid-transfer — resume from `Range`; (c) crash after last byte sent, before reading response — status query returns completed video; (d) invalid/non-existent URI — expected error code (Bốn tình huống gián đoạn: trước byte đầu, giữa chừng, sau byte cuối trước phản hồi, URI sai).
3. Whether private and scheduled (`publishAt`) videos appear in the uploads playlist when queried with the channel owner's OAuth, and measured propagation delay (Video private và hẹn giờ có xuất hiện trong uploads playlist khi gọi bằng OAuth của chủ kênh không, và độ trễ đo được).

