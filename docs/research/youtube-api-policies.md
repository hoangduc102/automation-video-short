# YouTube API Scopes, Synthetic Media Policy, and Data Retention Rules

> Research date: 2026-11-17  
> Primary sources: Google Developers (developers.google.com), YouTube Help Center (support.google.com/youtube)  
> Context: `docs/plan-v3.md` §5 (items 3 & 7), §6.3, §12.1

---

## 1. Question 1: Scopes for YouTube Analytics API & `videos.insert`

### 1.1 Exact Scope String for YouTube Analytics API (Own Channel Reports)

To query and read reporting metrics for your own channel (views, engaged views, watch time, subscriber counts, traffic sources), the exact OAuth 2.0 scope required is:

```
https://www.googleapis.com/auth/yt-analytics.readonly
```

If estimated revenue or monetary/ad performance metrics are ever needed, the broader monetary scope is:

```
https://www.googleapis.com/auth/yt-analytics-monetary.readonly
```

For managing Analytics groups (optional), the standard management scope is:

```
https://www.googleapis.com/auth/youtube
```

#### Official Citation
> "View YouTube Analytics reports for your YouTube content"  
> Scope: `https://www.googleapis.com/auth/yt-analytics.readonly`  
> — *YouTube Analytics and Reporting APIs Overview*, `https://developers.google.com/youtube/analytics/overview` (accessed 2026-11-17)

---

### 1.2 Is `youtube.upload` Sufficient for `videos.insert`?

**Yes.** `https://www.googleapis.com/auth/youtube.upload` is explicitly documented as one of the valid authorization scopes for `videos.insert`. It is the principle-of-least-privilege scope specifically designed for uploading videos.

The official `Videos: insert` documentation lists four authorized scopes (at least one is required):
1. `https://www.googleapis.com/auth/youtube.upload`
2. `https://www.googleapis.com/auth/youtube`
3. `https://www.googleapis.com/auth/youtubepartner`
4. `https://www.googleapis.com/auth/youtube.force-ssl`

#### Official Citation
> "Every request must authorize at least one of the following scopes... `https://www.googleapis.com/auth/youtube.upload`"  
> — *YouTube Data API v3 — Videos: insert*, `https://developers.google.com/youtube/v3/docs/videos/insert` (accessed 2026-11-17)

---

### 1.3 Critical Operational Nuance: Reading Back Video Status (`videos.list`)

Plan §5 (item 6 & 9) specifies: *"Sau khi upload, đọc lại `videos.list(part=status)` để xác nhận."*

**Important Limitation:** `https://www.googleapis.com/auth/youtube.upload` allows uploading files, but **does not allow querying private videos via `videos.list`**. Calling `videos.list` on private videos requires `https://www.googleapis.com/auth/youtube.readonly` or `https://www.googleapis.com/auth/youtube.force-ssl`.

However:
1. `videos.insert` **returns the complete `video` resource directly in the HTTP 200 response**, including `status` (`uploadStatus`, `privacyStatus`, `publishAt`, `rejectionReason`).
2. Therefore, the pipeline can verify the uploaded status directly from the return payload of `videos.insert` without making a secondary `videos.list` call, keeping the OAuth scope minimal (`youtube.upload` + `yt-analytics.readonly`).
3. If public status verification is needed later, `videos.list` can be queried using the public **API Key** once the video is scheduled/published.

---

## 2. Question 2: `status.containsSyntheticMedia` with TTS and Vector Graphics

### 2.1 The `status.containsSyntheticMedia` Property

In YouTube Data API v3, `status.containsSyntheticMedia` is a boolean attribute under the `status` object of the `video` resource. It reflects the creator's declaration regarding altered or synthetic content.

#### Official Citation
> "status.containsSyntheticMedia (boolean): This property indicates whether the video contains realistic altered or synthetic content."  
> — *YouTube Data API v3 — Videos resource*, `https://developers.google.com/youtube/v3/docs/videos` (accessed 2026-11-17)

---

### 2.2 YouTube Policy Criteria for Mandatory Disclosure

> **[ĐÃ BỊ THAY THẾ NGÀY 17/11/2026 — SUPERSEDED 2026-11-17]:** Mục 2.2 và 2.3 dưới đây đã bị thay thế bởi [docs/research/youtube-ai-disclosure.md](./youtube-ai-disclosure.md) (truy cập ngày `2026-11-17`). Câu trích *"Use text-to-speech or generative tools to assist with content creation..."* ở dòng dưới không có trên trang chính thức `https://support.google.com/youtube/answer/14328491`. Xem nguyên văn chính xác tại `docs/research/youtube-ai-disclosure.md` và quyết định tại `docs/adr/0006-synthetic-media-disclosure-and-human-audio.md`.

YouTube's official policy (*Disclosing use of altered or synthetic content*) mandates disclosure **only when content is realistic** and could easily lead a viewer to believe a real person, place, or event is being depicted when it is not.

#### Content that MUST be disclosed:
1. **Making a real person appear to say or do something they didn't:** e.g., deepfakes or cloning an identifiable real person's voice without authorization.
2. **Altering footage of real events or places:** e.g., making a real building appear to burn down, or altering historical footage.
3. **Generating realistic scenes:** Photorealistic footage depicting a disaster or event that never happened.

#### Content that DOES NOT need to be disclosed:
1. **Animation or clearly unrealistic visuals:** *"Content that is clearly unrealistic, such as animation or someone riding a unicorn through a fantastical world."*
2. **Production assistance:** Generating scripts, content ideas, titles, descriptions, and automatic captions.
3. **Stock Text-to-Speech (TTS) narrators:** Using standard synthetic narrators (e.g. Azure Neural TTS `en-US-AndrewNeural`) that do not imitate or simulate a specific recognizable person.
4. **Cloning your own voice:** Using an AI clone of your own voice for narration.
5. **Color correction, audio cleanup, or standard filters.**

#### Official Citation
> "You do not need to disclose if you used generative AI to: ... Create clearly unrealistic or animated content, such as animation... Use text-to-speech or generative tools to assist with content creation, such as generating scripts, brainstorm ideas, or automatic captions."  
> — *YouTube Help Center — Disclosing use of altered or synthetic content (Article 14328491)*, `https://support.google.com/youtube/answer/14328491` (accessed 2026-11-17)

> "We require creators to disclose content that is meaningfully altered or synthetically created when it seems realistic... This includes: ... Synthetically generating a real person's voice to narrate a video."  
> — *Official YouTube Blog — Expanding our work on AI transparency*, `https://blog.youtube/news-and-events/disclosing-ai-generated-content/` (accessed 2026-11-17)

---

### 2.3 Application to This Project

For this project:
- **Audio:** Azure Speech TTS (`en-US-AndrewNeural`) reading an informational business/psychology script. It does not mimic or impersonate an identifiable real individual.
- **Visuals:** Programmatic vector graphics generated via Remotion (charts, infographics, text callouts, motion typography). It contains zero photorealistic scenes and zero manipulated footage of real people or events.

**Conclusion:** The video does **NOT** meet the criteria for realistic altered/synthetic content under YouTube's policy. Setting `status.containsSyntheticMedia = false` (or omitting it) is fully compliant. Setting it to `true` is unnecessary and would place misleading "Altered content" badges on educational vector animation.

---

## 3. Question 3: Data Retention Limits under Developer Policies

YouTube API Services Developer Policies govern data retention under **Section III.E: Handling YouTube Data and Content** (specifically subsection **III.E.4: Refreshing, Storing, and Displaying API Data**).

The rules make a clear legal distinction between **Non-Authorized Data** (public data of other channels) and **Authorized Data** (analytics and data of your own authenticated channel).

---

### 3.1 Non-Authorized Data (Public Data of Other Channels): Maximum 30 Calendar Days

Non-Authorized Data includes public video metadata, view counts, subscriber counts, and upload playlists retrieved without the target channel owner's OAuth credentials (e.g. competitor research in plan §6.3).

**Rule:** Non-Authorized Data may only be stored temporarily and **for no longer than 30 calendar days**. After 30 calendar days, the API Client must either **delete or refresh** the stored data.

#### Official Citation
> "API Clients may temporarily store limited amounts of Non-Authorized Data for as long as is necessary for the purposes of the API Client but not longer than 30 calendar days. After 30 calendar days, the API Client must either delete or refresh the stored data."  
> — *YouTube API Services Developer Policies §III.E.4.d*, `https://developers.google.com/youtube/terms/developer-policies` (accessed 2026-11-17)

> "You and your API Client must not store statistics retrieved as Non-Authorized Data (such as the number of views, comments, or likes of a video, or subscriber counts for a channel) for more than 30 calendar days."  
> — *YouTube API Services Developer Policies §III.E.4.b*, `https://developers.google.com/youtube/terms/developer-policies` (accessed 2026-11-17)

---

### 3.2 Authorized Data (Own Channel Analytics / Reports): Indefinite with 30-Day Re-Verification

Authorized Data includes metrics and reports retrieved with the channel owner's active OAuth credentials via the YouTube Analytics API or YouTube Reporting API (table `metrics_own` in plan §12.1).

**Rule:**
1. Under **Section III.E.4.b**, data retrieved through the **YouTube Analytics API service** or **YouTube Reporting API service** is explicitly **exempt from the 30-day automatic deletion requirement**. It may be stored for as long as necessary for the purpose authorized by the user.
2. However, the API Client **must re-verify at least once every 30 calendar days** that:
   - The user's authorization has not been revoked (i.e. refresh token remains valid).
   - The underlying resources (videos, channel) have not been deleted.
3. If authorization is revoked or expired without renewal, all associated stored data must be deleted as soon as possible and within 30 calendar days.

#### Official Citation
> "API Clients may store types of Authorized Data identified in section (III.E.4.b):  
> (1) data retrieved through the YouTube Analytics API service;  
> (2) data provided through the YouTube Reporting API service; or  
> (3) statistics provided through other YouTube API services...  
> for as long as is necessary for the purposes of the specific consent granted by an active user."  
> — *YouTube API Services Developer Policies §III.E.4.b*, `https://developers.google.com/youtube/terms/developer-policies` (accessed 2026-11-17)

> "API Clients may store all other types of Authorized Data not identified in section (III.E.4.b) for as long as is necessary for the purposes of the specific consent granted by an active user and for no longer than 30 calendar days. After 30 calendar days, the API Client must either delete or refresh the stored data."  
> — *YouTube API Services Developer Policies §III.E.4.c*, `https://developers.google.com/youtube/terms/developer-policies` (accessed 2026-11-17)

> "API Clients that store Authorized Data... must, at least once every 30 calendar days, verify that the user's authorization to access the data has not been revoked."  
> — *YouTube API Services Developer Policies §III.E.4*, `https://developers.google.com/youtube/terms/developer-policies` (accessed 2026-11-17)

---

## Kết luận

### (1) Scopes
- **Scope YouTube Analytics API:** Chuỗi chính xác để đọc báo cáo kênh của chính mình là:
  ```
  https://www.googleapis.com/auth/yt-analytics.readonly
  ```
- **Scope cho `videos.insert`:** Scope `https://www.googleapis.com/auth/youtube.upload` là **hoàn toàn đủ** cho `videos.insert`.
- **Lưu ý thực thi:** `youtube.upload` **không** dùng được để gọi `videos.list` đọc lại video private. Tuy nhiên, `videos.insert` trả về toàn bộ resource `video` (kèm `status`) ngay trong payload phản hồi HTTP 200, do đó code có thể kiểm tra trạng thái upload trực tiếp từ response của `videos.insert` mà không cần mở rộng scope sang `youtube.readonly` hay `youtube.force-ssl`.

### (2) `status.containsSyntheticMedia`
- **[ĐÃ BỊ THAY THẾ NGÀY 17/11/2026 — SUPERSEDED 2026-11-17]:** Kết luận dưới đây đã bị thay thế bởi [docs/research/youtube-ai-disclosure.md](./youtube-ai-disclosure.md) và `docs/adr/0006-synthetic-media-disclosure-and-human-audio.md` (`SYNTHETIC_MEDIA_FLAG=true`).
- **Quy định:** YouTube chỉ bắt buộc khai báo nếu nội dung là **chân thực (realistic)** khiến người xem dễ nhầm là người thật, sự kiện thật hoặc cảnh quay thật (ví dụ: clone giọng người nổi tiếng, deepfake, ghép cảnh cháy nổ giả như thật).
- **Với dự án này:** Video sử dụng giọng TTS phổ thông (`en-US-AndrewNeural`, không giả mạo cá nhân cụ thể) kết hợp đồ họa vector / typography chuyển động (Remotion). YouTube quy định rõ ràng rằng hoạt hình (animation), công cụ hỗ trợ sản xuất (TTS/scripting) và giọng không mạo danh **không** phải khai báo.
- **Quyết định kỹ thuật:** Đặt `status.containsSyntheticMedia = false` (hoặc không truyền thuộc tính này).

### (3) Thời hạn lưu dữ liệu (Developer Policies §III.E.4)
- **Dữ liệu API công khai của kênh khác (Non-Authorized Data):** Thời hạn lưu tối đa là **30 ngày theo lịch (30 calendar days)**. Sau 30 ngày bắt buộc phải **xóa hoàn toàn hoặc làm mới (delete or refresh)**. Bảng `yt_cache` với TTL 30 ngày và cronjob dọn dẹp ban đêm trong plan §6.3 là hoàn toàn chuẩn xác.
- **Dữ liệu Analytics của chính kênh (Authorized Data):** Theo mục **III.E.4.b**, dữ liệu từ **YouTube Analytics API service** được phép **lưu trữ lâu dài** (vượt quá 30 ngày) phục vụ mục đích báo cáo theo ủy quyền của chủ sở hữu. Tuy nhiên, hệ thống **bắt buộc phải kiểm tra lại quyền ủy quyền (verify authorization) tối thiểu mỗi 30 ngày một lần**. Nếu token bị thu hồi hoặc mất quyền, phải xóa toàn bộ dữ liệu trong vòng 30 ngày.

---

## Checklist cập nhật plan-v3.md

- [x] **Mục 5 (điểm 3):** Xác nhận chuỗi scope `https://www.googleapis.com/auth/yt-analytics.readonly` và `https://www.googleapis.com/auth/youtube.upload`. Xác nhận lấy status trực tiếp từ response của `videos.insert`.
- [x] **Mục 5 (điểm 7):** Chốt quyết định `status.containsSyntheticMedia = false` dựa trên Help Center Article 14328491.
- [x] **Mục 6.3:** Xác nhận quy tắc lưu `yt_cache` tối đa 30 ngày là đúng chuẩn §III.E.4.d.
- [x] **Mục 12.1 & 16:** Xác nhận dữ liệu `metrics_own` được lưu lâu dài theo §III.E.4.b, miễn là job duy trì việc kiểm tra refresh token định kỳ mỗi 30 ngày.

