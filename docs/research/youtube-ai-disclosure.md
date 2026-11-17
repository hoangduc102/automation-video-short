# YouTube GenAI Disclosure Policy & `status.containsSyntheticMedia` (Verbatim Reference)

> **Context:** `docs/plan-v3.md` §5 (item 7), §13 (Phase 0, item 9)  
> **Access date:** 2026-11-17

---

## Primary Sources Inspected

1. **YouTube Help Center (Computer version — primary reference)**
   - **Page title:** `Disclosing use of GenAI content - Computer - YouTube Help`
   - **Platform version:** `Computer`
   - **URL:** `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop`
   - **Access date:** `2026-11-17`
   - *(Cross-checked against `Android phone & tablet` version at `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DAndroid`, title `Disclosing use of GenAI content - Android phone & tablet - YouTube Help`: all policy text, lists, labels, automatic detection, and risks sections are identical; only the UI instruction step differs: `"tap Yes"` on Android vs `"select Yes"` on Computer.)*

2. **YouTube Data API v3 Reference**
   - **Page title:** `Videos  |  YouTube Data API  |  Google for Developers`
   - **Platform version:** N/A (API reference documentation)
   - **URL:** `https://developers.google.com/youtube/v3/docs/videos#status.containsSyntheticMedia`
   - **Access date:** `2026-11-17`

---

## (1) Verbatim Lists: Required Disclosure & Examples

**Source:** `Disclosing use of GenAI content - Computer - YouTube Help` (Platform: `Computer`), `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop`, accessed `2026-11-17`.

### 1.1 `"Creators must disclose GenAI content that"`

> Creators must disclose GenAI content that:
>
> - Makes a real person appear to say or do something they didn’t do.
> - Alters footage of a real event or place.
> - Generates a realistic scene that didn’t actually occur.
> - Creates music that’s the main focus of the video.
>
> This could include content that is fully or partially altered or created using AI tools.

---

### 1.2 `"Examples of content creators don’t have to disclose"`

> Creators don’t need to disclose non-realistic content that’s made with AI, or edits to realistic content that are minor. Minor edits are ones that are primarily aesthetic, and don't alter the content in a way that could mislead the viewer about what actually happened.
>
> Examples of content, edits, or video assistance that creators don’t need to disclose:
>
> - **Not realistic**
>   - Someone riding a unicorn through a fantastical world
>   - Green screen used to depict someone floating in space
>   - Using an AI-generated or altered animation of a missile in a fully animated video
> - **Minor**
>   - Applying beauty filters
>   - Color adjustment or lighting filters
>   - Special effects filters, like adding background blur or vintage effects
>   - Production assistance, like using generative AI tools to create or improve a video outline, script, thumbnail, title, or infographic
>   - Caption creation
>   - Video sharpening, upscaling or repair and voice or audio repair
>   - Idea generation
>   - Cloning one’s own voice to create voice overs or dubs
>   - Gameplay footage from video games
>   - AI generating or extending a backdrop to simulate a moving car
>   - Using effects to enhance previously recorded audio
>
> Keep in mind, the above list is not exhaustive.

---

### 1.3 `"Examples of content creators need to disclose"`

> To help keep viewers informed about the content they're viewing, we require creators to disclose content that is generated or meaningfully altered with AI when it appears realistic.
>
> Examples of content, edits, or video assistance that creators need to disclose:
>
> - AI generated music
> - AI generated extra footage of a real place, like a video of a surfer in Maui for a promotional travel video
> - AI generated realistic videos of a match between two real professional tennis players
> - Making it appear as if someone gave advice that they did not actually give
> - Showing a realistic depiction of a tornado or other weather events moving toward a real city that didn’t actually happen
> - Making it appear as if hospital workers turned away sick or wounded patients
> - Depicting a public figure stealing something they did not steal, or admitting to stealing something when they did not make that admission
> - Making it look like a real person has been arrested or imprisoned
>
> Keep in mind, the above list is not exhaustive.

---

## (2) Presence of `"text-to-speech"` on the Page

* **Result:** **No — `"không tìm thấy"`** (the exact phrase `"text-to-speech"`, `"text to speech"`, or `"tts"` does **not** appear anywhere on `https://support.google.com/youtube/answer/14328491`, in either the `Computer` or `Android phone & tablet` version, checked against raw HTML on `2026-11-17`).
* *(For reference, the only verbatim phrases on the page mentioning voice or non-music audio are: `"Video sharpening, upscaling or repair and voice or audio repair"`, `"Cloning one’s own voice to create voice overs or dubs"`, `"Using effects to enhance previously recorded audio"`, and `"Labels may appear in the expanded description for non-music AI-generated audio or AI content that is non-photorealistic or animated."`)*

---

## (3) Verbatim Sentences: Label Placement, Distribution/Monetization Impact, Automatic Labeling, and `"Risks of not disclosing"`

**Source:** `Disclosing use of GenAI content - Computer - YouTube Help` (Platform: `Computer`), `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop`, accessed `2026-11-17`.

### 3.1 Label Placement (`Labels for AI content`)

> **Labels for AI content**
>
> If creators select “Yes” to indicate that their content is realistic and generated by AI or meaningfully altered with AI, we’ll add a label to their video.
>
> **Label on the video player for music or photorealistic AI content**
>
> For AI-generated music or content that is photorealistic, a label in the video player may also appear.
>
> **Label in the expanded description field**
>
> Labels may appear in the expanded description for non-music AI-generated audio or AI content that is non-photorealistic or animated.

### 3.2 Impact on Distribution or Monetization

> **Note:** Disclosing AI content alone won’t limit a video’s audience or impact its eligibility to earn money.

### 3.3 Automatic Labeling (`Automatic detection of AI content`)

> **Automatic detection of AI content**
>
> YouTube may automatically apply an AI label on the video player or in the expanded description for:
>
> - Content made using YouTube's GenAI tools
> - Content that contains C2PA metadata
> - Content that our internal systems detect is Al generated or altered
>
> You will receive a notification in YouTube Studio if an AI label has been automatically applied on or below the video player.
>
> If our systems make an error, creators will have the ability to change AI disclosure in most cases by selecting **No** in the AI disclosure survey under “Attributes” in YouTube Studio. The notification in YouTube Studio will remain until the creator updates their disclosure survey.
>
> However, content made with YouTube’s AI tools, content containing C2PA metadata, or content labeled after manual review can not be adjusted.

*(Note: `"Al generated or altered"` appears with `"Al"` [capital A, lowercase l] verbatim in the official HTML as of `2026-11-17`.)*

### 3.4 `"Risks of not disclosing"`

> **Risks of not disclosing**
>
> Creators who consistently choose not to disclose this information may be subject to manual application of a label, or penalties from YouTube, including removal of content or suspension from the YouTube Partner Program.
>
> Remember, we apply our Community Guidelines to all content on YouTube, including content that is AI generated or altered using AI.

---

## (4) Verbatim Description of `status.containsSyntheticMedia` (YouTube Data API v3)

**Source:** `Videos  |  YouTube Data API  |  Google for Developers`, `https://developers.google.com/youtube/v3/docs/videos#status.containsSyntheticMedia`, accessed `2026-11-17`.

* **Property:** `status.containsSyntheticMedia`
* **Type:** `boolean`
* **Verbatim description:**

> In a `videos.insert` or `videos.update` request, this property allows the channel owner to disclose that a video contains realistic **Altered or Synthetic** (**A/S**) content. Learn more about YouTube policies related to A/S content.
>
> Examples of A/S content include videos that:
>
> - Make a real person appear to say or do something they didn't actually say or do
> - Alter footage of a real event or place
> - Generate a realistic-looking scene that did not actually occur

*(The link `"YouTube policies related to A/S content"` points to `https://blog.youtube/inside-youtube/our-approach-to-responsible-ai-innovation/`.)*

---

## Kết luận

1. **Các danh sách quy tắc & ví dụ:**
   - Tiêu chuẩn cốt lõi trên cả trang Help Center (`Disclosing use of GenAI content - Computer - YouTube Help`) và tài liệu Data API (`status.containsSyntheticMedia`) là nội dung **"seems realistic"** / **"realistic"** thuộc 4 nhóm: làm cho người thật có vẻ nói/làm điều họ không làm; chỉnh sửa cảnh quay sự kiện/địa điểm thật; tạo cảnh chân thực chưa từng xảy ra; tạo nhạc làm trọng tâm video.
   - Các yếu tố đồ họa thông tin, kịch bản, phụ đề, hoạt hình hoàn toàn phi thực tế nằm trong danh sách ví dụ **không cần khai báo** (`"Production assistance, like using generative AI tools to create or improve a video outline, script, thumbnail, title, or infographic"`, `"Caption creation"`, v.v.).
2. **Cụm `"text-to-speech"`:** **Không** (không tìm thấy trong trang hiện hành ngày 2026-11-17).
3. **Nhãn, phân phối/kiếm tiền, tự động gắn nhãn và rủi ro:**
   - Nhãn xuất hiện ở video player đối với nhạc AI hoặc nội dung photorealistic, và ở phần mô tả mở rộng đối với âm thanh AI không phải nhạc hoặc nội dung không photorealistic/hoạt hình (`"non-music AI-generated audio or AI content that is non-photorealistic or animated"`).
   - Riêng việc khai báo không giới hạn đối tượng xem hay ảnh hưởng điều kiện kiếm tiền (`"Disclosing AI content alone won’t limit a video’s audience or impact its eligibility to earn money."`).
   - YouTube có thể tự động gắn nhãn nếu phát hiện công cụ GenAI của YouTube, metadata C2PA, hoặc hệ thống nội bộ phát hiện nội dung AI; trường hợp gắn nhầm có thể sửa lại thành `No` trừ khi gắn từ công cụ YouTube, C2PA hoặc sau đánh giá thủ công.
   - Rủi ro khi cố tình không khai báo liên tục: bị gắn nhãn thủ công, xóa nội dung, hoặc đình chỉ khỏi YouTube Partner Program.
4. **Trường `status.containsSyntheticMedia`:** Là trường `boolean` dùng trong `videos.insert` / `videos.update` để chủ kênh khai báo video có chứa nội dung Altered or Synthetic (A/S) chân thực (`"contains realistic Altered or Synthetic (A/S) content"`), kèm 3 ví dụ nguyên văn nêu trên.

