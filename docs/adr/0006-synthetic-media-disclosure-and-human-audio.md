# 0006. Synthetic Media Disclosure (`SYNTHETIC_MEDIA_FLAG=true`) and Human-Created Audio Assets
(Khai báo nội dung tổng hợp `SYNTHETIC_MEDIA_FLAG=true` và chỉ dùng âm thanh do người tạo)

Status: accepted

## Context & Decision (Bối cảnh & Quyết định)

1. **`SYNTHETIC_MEDIA_FLAG=true` Fixed Across the 30-Video Experiment (`SYNTHETIC_MEDIA_FLAG=true` cố định trong suốt thí nghiệm 30 video):**
   Every upload explicitly sets `status.containsSyntheticMedia` from the configuration variable `SYNTHETIC_MEDIA_FLAG=true`, and Gate 2 displays this flag value in the Telegram review message (Mọi lần upload luôn đặt tường minh `status.containsSyntheticMedia` theo biến cấu hình `SYNTHETIC_MEDIA_FLAG=true`, và Cổng 2 hiển thị giá trị flag này trong tin nhắn duyệt). The value is kept constant across the 30-video experiment so disclosure labels do not become a confounding variable in retention metrics (Giữ cố định giá trị trong suốt thí nghiệm 30 video để không làm nhiễu số liệu đo lường).

2. **Evidence-Based Rationale (Lý do dựa trên nguồn chính thức):**
   - **(a) Policy ambiguity on stock TTS narrators (Sự mơ hồ của quy tắc hiện hành với giọng TTS có sẵn):**
     In the YouTube Data API v3 reference (`https://developers.google.com/youtube/v3/docs/videos#status.containsSyntheticMedia`, accessed `2026-11-17`), `status.containsSyntheticMedia` is defined as:
     > *"In a `videos.insert` or `videos.update` request, this property allows the channel owner to disclose that a video contains realistic **Altered or Synthetic** (**A/S**) content."*
     On the YouTube Help Center page `Disclosing use of GenAI content - Computer - YouTube Help` (`https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop`, accessed `2026-11-17`), the mandatory disclosure list states:
     > *"Creators must disclose GenAI content that: Makes a real person appear to say or do something they didn’t do. Alters footage of a real event or place. Generates a realistic scene that didn’t actually occur. Creates music that’s the main focus of the video."*
     The exact term `"text-to-speech"` does not appear anywhere on the Help Center page (`"không tìm thấy"`), while the label placement section notes `"Labels may appear in the expanded description for non-music AI-generated audio or AI content that is non-photorealistic or animated."` Because stock neural TTS is not explicitly listed in either the required list or the exempt list, we choose `true` to eliminate ambiguity—not because stock TTS is explicitly mandated (Danh sách bắt buộc hiện hành không nêu rõ giọng TTS có sẵn trong khi phần vị trí nhãn có nhắc tới âm thanh AI không phải nhạc; chọn khai báo `true` để loại trừ vùng xám chứ không ghi rằng TTS bắt buộc phải khai).
   - **(b) No penalty to distribution or monetization (Không giới hạn phân phối hay quyền kiếm tiền):**
     > *"Note: Disclosing AI content alone won’t limit a video’s audience or impact its eligibility to earn money."* — `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop` (accessed `2026-11-17`).
   - **(c) Automatic labeling and non-disclosure enforcement (Tự động gắn nhãn và chế tài khi không khai báo nhất quán):**
     > *"YouTube may automatically apply an AI label on the video player or in the expanded description for: Content made using YouTube's GenAI tools; Content that contains C2PA metadata; Content that our internal systems detect is Al generated or altered"*
     > *"Creators who consistently choose not to disclose this information may be subject to manual application of a label, or penalties from YouTube, including removal of content or suspension from the YouTube Partner Program."* — `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop` (accessed `2026-11-17`).
   - **(d) Label placement trade-off (Đánh đổi về vị trí hiển thị nhãn):**
     > *"For AI-generated music or content that is photorealistic, a label in the video player may also appear."*
     > *"Labels may appear in the expanded description for non-music AI-generated audio or AI content that is non-photorealistic or animated."* — `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop` (accessed `2026-11-17`).
     We accept the cost that viewers see an AI disclosure label on every video (Chấp nhận chi phí là người xem thấy nhãn khai báo ở mọi video).

3. **Human-Created Music/SFX and `assets/LICENSES.md` (Nhạc/SFX do người tạo và `assets/LICENSES.md`):**
   Because `"AI generated music"` and `"Creates music that’s the main focus of the video"` appear in YouTube's required disclosure examples, the project uses only human-created music and SFX (Chỉ dùng nhạc và SFX do con người tạo). `assets/LICENSES.md` includes an `ai_generated` (`yes/no`) column; if `SYNTHETIC_MEDIA_FLAG` is ever changed to `false` in the future, any video using an asset with `ai_generated: yes` must still set `status.containsSyntheticMedia = true` (`assets/LICENSES.md` thêm cột `ai_generated`; nếu sau này đổi flag mặc định sang `false`, mọi video dùng nhạc/SFX có `ai_generated: yes` vẫn buộc phải đặt `true`).

4. **Defensibility of `false` and Re-evaluation Conditions (Khả năng bảo vệ của phương án `false` và điều kiện xem lại):**
   Setting `status.containsSyntheticMedia = false` is also defensible under the current policy text (`"Creators don’t need to disclose non-realistic content that’s made with AI, or edits to realistic content that are minor"` and `"Production assistance, like using generative AI tools to create or improve a video outline, script, thumbnail, title, or infographic"`) (Phương án `false` cũng bảo vệ được theo văn bản hiện hành vì đồ họa vector phi thực tế và hỗ trợ sản xuất không nằm trong nhóm giả mạo cảnh thật). This decision will only be revisited after the 30-video experiment if (a) updated policy text explicitly clarifies that stock TTS on non-realistic graphics does not require disclosure, or (b) YouTube applies a label override or policy warning—which immediately triggers the 7-day policy pause in §12.3 (Chỉ xem lại khi văn bản chính sách làm rõ không cần khai báo hoặc khi YouTube tự gắn nhãn/cảnh báo làm kích hoạt cổng dừng 7 ngày ở mục 12.3). During the Phase 0 test upload, the exact wording of the YouTube Studio synthetic media prompt and date will also be recorded in §16 (Ở lần upload thử Giai đoạn 0, ghi lại nguyên văn câu hỏi trong YouTube Studio kèm ngày vào mục 16).

