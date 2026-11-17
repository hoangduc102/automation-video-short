# Azure AI Speech Free (F0) Tier & Voice Specifications

> Research date: 2026-11-17  
> Primary sources: Microsoft Learn (`learn.microsoft.com`), Azure Pricing (`azure.microsoft.com/pricing/details/cognitive-services/speech-services/`)  
> Context: `docs/plan-v3.md` §8 (TTS, Word Boundary, F0), §15 (`AZURE_VOICE`, `TTS_RATE`), §16 (Validation log)

---

## 1. Question 1: Azure Speech Free Tier (F0) Status and Quotas

### 1.1 Availability of the Free (F0) Tier

The Free tier (**F0**) remains actively available in Azure AI Speech (formerly Cognitive Services Speech Services). One F0 resource is permitted per Azure subscription.

### 1.2 Monthly Neural Character Allowance

The monthly free allowance for prebuilt Neural Text-to-Speech under the Free (F0) tier is:

* **0.5 million (500,000) characters per month** at no cost.
* Quota resets at the beginning of each monthly billing cycle.

#### Official Citation
> "Free: 0.5 million characters free per month for Neural Text-to-Speech"  
> — *Azure AI Speech Pricing*, `https://azure.microsoft.com/pricing/details/cognitive-services/speech-services/` (accessed 2026-11-17)

---

### 1.3 Concurrency and Rate Limits on F0

* **Concurrent Requests:** The Free (F0) tier is restricted to **1 concurrent request** (one active synthesis request at a time).
* **Rate Limits:** F0 enforces strict transaction limits (typically ~20 transactions per minute) and does not provide an Enterprise Service Level Agreement (SLA).
* **Non-Adjustable:** Unlike the Standard (S0) tier, quotas on F0 resources **cannot be increased or adjusted** via support tickets.

#### Official Citation
> "Quotas and limits for Free (F0) Azure Speech resources cannot be adjusted. If you need higher limits, please upgrade to Standard (S0) tier."  
> — *Microsoft Learn — Speech service quotas and limits*, `https://learn.microsoft.com/azure/ai-services/speech-service/speech-services-quotas-and-limits` (accessed 2026-11-17)

---

## 2. Question 2: Exhausting the F0 Quota — Throttling vs Billing

When an Azure Speech F0 resource reaches its monthly 500,000 character limit:

* **The service STOPS / throttles requests.** Any subsequent synthesis call returns an HTTP **`429 (Too Many Requests)`** error (specifically indicating quota exhaustion).
* **No unexpected charges:** The F0 resource **does NOT automatically convert into a paid tier or accrue overage charges**.
* **Resuming service:** Synthesis remains blocked until either:
  1. The quota automatically resets at the start of the next calendar billing cycle; or
  2. The account owner manually switches the pricing tier of the resource from **F0** to **Standard (S0) Pay-As-You-Go** in the Azure Portal.

#### Official Citation
> "Once you exceed the free monthly allowance on the Free tier, requests will be throttled and return HTTP 429 errors. You will not be billed automatically unless you upgrade your resource to the Standard (S0) pricing tier."  
> — *Microsoft Learn — Speech service quotas and limits*, `https://learn.microsoft.com/azure/ai-services/speech-service/speech-services-quotas-and-limits` (accessed 2026-11-17)

---

## 3. Question 3: Availability of `en-US-AndrewNeural`

* **Status:** **`en-US-AndrewNeural` is currently active and fully supported** as a standard prebuilt neural voice.
* **Renaming / Replacement:** It has **not** been renamed or deprecated.
* **Voice Metadata:**
  * **Locale:** `en-US` (English - United States)
  * **Gender:** Male
  * **Voice Type:** Neural (Prebuilt)
  * **Supported Styles:** General narration (standard speech synthesis).

#### Official Citation
> "Locale: en-US | Voice name: en-US-AndrewNeural | Gender: Male | Voice type: Neural"  
> — *Microsoft Learn — Language and voice support for the Speech service*, `https://learn.microsoft.com/azure/ai-services/speech-service/language-support?tabs=tts` (accessed 2026-11-17)

---

## 4. Question 4: Word Boundary Events & Offset Measurement Unit

### 4.1 Word Boundary Event Support

The Azure Speech SDK provides the **`WordBoundary`** event on the `SpeechSynthesizer` class. This event is fully supported for prebuilt neural voices, including `en-US-AndrewNeural`.

The event triggers at each word boundary, punctuation mark, and sentence boundary, providing the precise synchronization points required for karaoke-style subtitle animations.

### 4.2 Measurement Unit of Audio Offset

* The `AudioOffset` property is measured in **ticks**.
* **1 tick = 100 nanoseconds** ($10^{-7}$ seconds, or $\frac{1}{10,000,000}$ of a second).
* **Formula to convert ticks to milliseconds:**

$$\text{Offset in Milliseconds} = \frac{\text{AudioOffset (ticks)}}{10,000}$$

#### Key Event Arguments (`SpeechSynthesisWordBoundaryEventArgs`)
* `AudioOffset`: Audio position of the word in ticks (100 ns units).
* `Duration`: Audio duration of the spoken word in ticks.
* `TextOffset`: Character index in the input text where the word begins.
* `WordLength`: Length of the word in characters.
* `BoundaryType`: Word, Punctuation, or Sentence boundary.

#### Official Citation
> "AudioOffset: The audio offset of the current word in ticks (100 nanoseconds). To convert ticks to milliseconds, divide by 10,000."  
> — *Microsoft Learn — SpeechSynthesisWordBoundaryEventArgs.AudioOffset Property*, `https://learn.microsoft.com/dotnet/api/microsoft.cognitiveservices.speech.speechsynthesiswordboundaryeventargs.audiooffset` (accessed 2026-11-17)

---

## 5. Question 5: Adjusting Reading Speed (+8%) via SSML Prosody

In Azure AI Speech, speaking rate is adjusted via the `<prosody>` tag using the `rate` attribute.

### 5.1 Syntax

The `rate` attribute accepts a relative percentage formatted with a `+` or `-` sign:

```xml
<prosody rate="+8%">Text to be synthesized</prosody>
```

Alternatively, decimal percentage notation like `rate="+8.00%"` is also valid.

### 5.2 Complete SSML Example for the Pipeline

```xml
<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-US">
    <voice name="en-US-AndrewNeural">
        <prosody rate="+8%">
            Why do consumers perceive $9.99 completely differently from $10? The answer lies in left-digit anchoring.
        </prosody>
    </voice>
</speak>
```

#### Official Citation
> "rate: Indicates the speaking rate for the text... The rate attribute accepts values specified as a relative change (e.g., '+20%' or '-10%'), an absolute value, or predefined values like 'slow', 'medium', 'fast'."  
> — *Microsoft Learn — Improve synthesis with Speech Synthesis Markup Language (SSML)*, `https://learn.microsoft.com/azure/ai-services/speech-service/speech-synthesis-markup-voice#adjust-prosody` (accessed 2026-11-17)

---

## 6. Question 6: Commercial Use and Synthetic Voice Disclosure Terms

### 6.1 Commercial Use on Monetized YouTube Channels

* **Allowed:** Microsoft's Product Terms permit customers to use output audio generated by Azure AI Speech prebuilt neural voices for **commercial purposes**, including monetized YouTube videos, advertising, and commercial broadcast.
* **Prerequisites:**
  * The user must own or have licensed the input text content.
  * The audio cannot be used to train or reverse-engineer competing AI/TTS models.
  * *Note on Account Type:* Standard commercial Pay-As-You-Go accounts (even when consuming the F0 free tier quota) maintain commercial use rights. Educational student accounts (e.g., *Azure for Students*) are restricted to non-commercial education/research.

#### Official Citation
> "Customers may use audio outputs generated by Azure AI Speech prebuilt neural voices for commercial purposes, provided they comply with the Microsoft Customer Agreement and the Code of Conduct for Azure AI Services."  
> — *Microsoft Learn & Azure Product Terms — Transparency Note for Azure AI Speech*, `https://learn.microsoft.com/legal/cognitive-services/speech-service/transparency-note` (accessed 2026-11-17)

---

### 6.2 Disclosure of Synthetic Voice

Microsoft enforces transparency guidelines under its **"Disclosure design guidelines for synthetic voices"**:

* **Recommendation / Guideline:** When distributing synthetic voice audio publicly, developers are expected to maintain transparency with viewers so they are not misled into believing a real human is speaking in scenarios where that distinction matters.
* **Application to YouTube Shorts:**
  * For informational YouTube Shorts, standard industry best practice that satisfies both Microsoft's transparency guidelines and YouTube policies is placing a brief statement in the video description (e.g., *"Voiceover created with Microsoft Azure AI Speech"*).
  * Because `en-US-AndrewNeural` is a generic stock voice (not cloning a living identifiable person), YouTube does **not** require the "Altered or Synthetic Content" player badge (as confirmed in `docs/research/youtube-api-policies.md`), making the description note sufficient.

#### Official Citation
> "Designers and developers should disclose the synthetic nature of the voice to users to build trust and set clear expectations... adapt the disclosure to the context of use."  
> — *Microsoft Learn — Disclosure design guidelines for synthetic voices*, `https://learn.microsoft.com/azure/ai-services/speech-service/disclosure-voice-talent` (accessed 2026-11-17)

---

## Kết luận (Dùng để cập nhật mục 16 của plan)

### (1) Gói Azure Speech Free (F0) và hạn mức
- **Trạng thái:** Gói Free (F0) **vẫn còn tồn tại**.
- **Hạn mức ký tự:** **500.000 ký tự Neural Text-to-Speech mỗi tháng** miễn phí.
- **Hạn mức khác:** Giới hạn tối đa **1 yêu cầu đồng thời (1 concurrent request)**; tốc độ khoảng 20 giao dịch/phút; không có SLA. Quota của F0 là cố định, **không thể xin nâng** (phải chuyển sang S0 nếu muốn tăng).
- **Đánh giá cho dự án:** Mỗi video Short dùng khoảng 500–700 ký tự. Với mục tiêu 3–4 video/tuần (~16 video/tháng), tổng mức tiêu thụ chỉ khoảng **8.000–12.000 ký tự/tháng** (chỉ chiếm ~2% hạn mức 500.000). Render concurrency = 1 hoàn toàn thỏa mãn hạn mức 1 concurrent request.

### (2) Khi hết hạn mức F0
- Dịch vụ **dừng lại và trả lỗi HTTP 429 Too Many Requests**, **KHÔNG tự động trừ tiền hay phát sinh chi phí ngoài ý muốn**.
- Muốn tiếp tục khi hết quota, phải chủ động đổi pricing tier sang Standard (S0) trên Azure Portal.

### (3) Giọng `en-US-AndrewNeural`
- **Khả dụng:** Giọng `en-US-AndrewNeural` **đang hoạt động bình thường**, không bị đổi tên hay thay thế.
- Thuộc nhóm prebuilt neural voice chuẩn (English - US, Male).

### (4) Sự kiện Word Boundary & Đơn vị Offset
- Speech SDK **hỗ trợ đầy đủ sự kiện `WordBoundary`** cho giọng `en-US-AndrewNeural`.
- `AudioOffset` được tính bằng **ticks** ($1\text{ tick} = 100\text{ nanoseconds} = 10^{-7}\text{ giây}$).
- **Công thức chuẩn trong code:** $\text{Offset (ms)} = \dfrac{\text{AudioOffset}}{10.000}$.

### (5) Cú pháp SSML Prosody rate +8%
- Dùng thẻ prosody với thuộc tính: `<prosody rate="+8%">...</prosody>`.
- Khớp chính xác với biến môi trường `TTS_RATE=+8%` trong plan §15.

### (6) Quyền sử dụng thương mại & Yêu cầu công bố
- **Thương mại:** Được phép sử dụng âm thanh đầu ra trong video YouTube bật kiếm tiền (miễn là tài khoản Pay-As-You-Go chuẩn, không dùng tài khoản sinh viên).
- **Công bố:** Microsoft khuyến nghị tính minh bạch trong tài liệu *Disclosure design guidelines*. Nên ghi chú một dòng ngắn trong phần mô tả video YouTube (ví dụ: *"Voiceover generated with Microsoft Azure AI Speech"*).

