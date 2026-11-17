# 0007. YouTube OAuth Scope Set (`youtube.upload`, `youtube.readonly`, `yt-analytics.readonly`)
(Tập quyền OAuth YouTube: `youtube.upload`, `youtube.readonly`, `yt-analytics.readonly`)

Status: accepted

## Context & Decision (Bối cảnh & Quyết định)

1. **Three-Scope Minimal Set (Tập 3 scope tối thiểu cần thiết):**
   The single Google Cloud project requests three OAuth 2.0 scopes when generating the channel owner's refresh token (Project Google Cloud duy nhất yêu cầu 3 scope OAuth 2.0 khi lấy refresh token của chủ kênh):
   - `https://www.googleapis.com/auth/youtube.upload` — for `videos.insert` resumable uploads (dùng cho `videos.insert`).
   - `https://www.googleapis.com/auth/youtube.readonly` — for reading back `videos.list(part=status,snippet)` and querying `playlistItems.list` on the channel's uploads playlist when videos are `private` or scheduled (`publishAt`) (dùng để đọc lại `videos.list(part=status,snippet)` và `playlistItems.list` trên playlist uploads kể cả khi video đang ở trạng thái `private` hoặc hẹn giờ).
   - `https://www.googleapis.com/auth/yt-analytics.readonly` — for querying own-channel reports via the YouTube Analytics API (dùng để đọc báo cáo kênh của mình qua YouTube Analytics API).

2. **Why `youtube.upload` Alone Is Insufficient (Vì sao chỉ `youtube.upload` là không đủ):**
   While `youtube.upload` authorizes `videos.insert` (`https://developers.google.com/youtube/v3/docs/videos/insert`, accessed `2026-11-17`), it does not authorize `videos.list` or `playlistItems.list` on non-public videos. Without `youtube.readonly`, post-upload status verification (§5.6, §10.4) and Step 2 channel reconciliation in ADR-0005 (`playlistItems.list` + `videos.list` for private/scheduled uploads) would fail (`youtube.upload` không có quyền gọi `videos.list` hay `playlistItems.list` cho video `private`/hẹn giờ; thiếu `youtube.readonly` sẽ làm hỏng bước đọc lại status sau upload và bước đối chiếu kênh ở ADR-0005). We still avoid `videos.update` (uploading only after human approval at Gate 2), so full write scopes (`youtube` or `youtube.force-ssl`) are not needed (Hệ thống vẫn không dùng `videos.update` vì duyệt xong ở Cổng 2 mới upload, nhưng cần thêm `youtube.readonly` để đọc lại status).

3. **Re-Consent Constraint and Phase 0 Verification (Ràng buộc cấp lại token và kiểm chứng ở Giai đoạn 0):**
   Adding or changing OAuth scopes later invalidates the scope coverage of the existing token and requires re-running the local OAuth consent wizard to issue a new `oauth_token.json` (Việc thêm scope sau này buộc phải chạy lại wizard OAuth để cấp lại token mới). Each method's exact required scope (`videos.insert`, `videos.list`, `playlistItems.list`, and YouTube Analytics `reports.query`) must be verified against its official reference page and tested with a throwaway private upload during Phase 0 (Chuỗi scope của từng method sẽ được xác nhận lại trên trang tham chiếu chính thức và kiểm thử bằng video private ở Giai đoạn 0).

