# Quote Audit Across `docs/research/*.md`

> **Audit date:** 2026-11-17  
> **Rule checked (`AGENTS.md`):** *"Trích dẫn trong docs/research phải sao chép nguyên văn từ trang; không tìm thấy thì ghi ‘không tìm thấy’, không diễn đạt lại thành câu trích."*  
> **Note:** No existing files in `docs/research/` were modified. All `✘` items are listed with their exact discrepancies for review.

---

## Summary

| Priority / File | Total quotes checked | ✔ (Exact verbatim match) | ✘ (Not verbatim / Not found / 404) |
|---|---:|---:|---:|
| 1. `gemini-provider2.md` | 5 | 1 | 4 |
| 2. `telegram-bot-api.md` | 11 | 7 | 4 |
| 3. `azure-speech-f0.md` | 8 | 0 | 8 |
| 4. `groq-limits.md` | 5 | 0 | 5 |
| 5. `youtube-api-policies.md` | 11 | 1 | 10 |
| 6. `youtube-ai-disclosure.md` | 7 (multi-item blocks) | 7 | 0 |
| **Total** | **47** | **16** | **31** |

---

## Audit Table

### 1. `gemini-provider2.md`

| File (Line) | Quote | URL | Result |
|---|---|---|---|
| `gemini-provider2.md` (L24–25) | `"Effective December 1, 2026, all remaining API requests to gemini-2.5-flash automatically route to Gemini 3.5 Flash-Lite (gemini-3.5-flash-lite)"` | `ai.google.dev` *(checked `https://ai.google.dev/gemini-api/docs/models` → `https://aistudio.google.com/docs/models`)* | **✘** |
| `gemini-provider2.md` (L48–49) | `"Free tier quotas are subject to dynamic capacity management."` | `https://ai.google.dev/pricing` *(→ `https://aistudio.google.com/docs/pricing`)* | **✘** |
| `gemini-provider2.md` (L85–86) | `"Constrained decoding ensures the token-by-token generation path matches your layout."` | `https://ai.google.dev/gemini-api/docs/structured-output` *(→ `https://aistudio.google.com/docs/structured-output`)* | **✘** |
| `gemini-provider2.md` (L240–243) | `"Google uses [your] data to provide, improve, and develop Google products and services and machine learning technologies, including Google's enterprise features."` | `https://ai.google.dev/gemini-api/terms` *(→ `https://aistudio.google.com/docs/terms`)* | **✘** |
| `gemini-provider2.md` (L251–252) | `"Do not submit sensitive, confidential, or personal information to the Unpaid Services."` | `https://ai.google.dev/gemini-api/terms` *(→ `https://aistudio.google.com/docs/terms`)* | **✔** |

---

### 2. `telegram-bot-api.md`

| File (Line) | Quote | URL | Result |
|---|---|---|---|
| `telegram-bot-api.md` (L20–21) | `"Bots can currently send video files of up to 50 MB in size, this limit may be changed in the future."` | `https://core.telegram.org/bots/api#sendvideo` | **✔** |
| `telegram-bot-api.md` (L23–24) | `"for other files, up to 50 MB"` | `https://core.telegram.org/bots/api#sending-files` | **✘** |
| `telegram-bot-api.md` (L30–31) | `"for other files, up to 20 MB"` | `https://core.telegram.org/bots/api#sending-files` | **✘** |
| `telegram-bot-api.md` (L47–48) | `"For the moment, bots can download files of up to 20MB in size."` | `https://core.telegram.org/bots/api#getfile` | **✔** |
| `telegram-bot-api.md` (L66–73) | `"The Bot API server source code is available at telegram-bot-api. You can run your own Bot API server locally and send requests to your own server instead of https://api.telegram.org. The local server provides the following advantages: ..."` | `https://core.telegram.org/bots/api#using-a-local-bot-api-server` | **✘** *(6 sub-bullets match **✔**; intro sentences modified)* |
| `telegram-bot-api.md` (L86–87) | `"Use this method to send video files, Telegram clients support MPEG4 videos (other formats may be sent as Document)."` | `https://core.telegram.org/bots/api#sendvideo` | **✔** |
| `telegram-bot-api.md` (L103–107) | `"Duration of sent video in seconds"` / `"Video width"` / `"Video height"` / `"Pass True if the uploaded video is suitable for streaming"` | `https://core.telegram.org/bots/api#sendvideo` | **✔** *(field descriptions match verbatim; prefix labels formatted from table)* |
| `telegram-bot-api.md` (L119–120) | `"Data to be sent in a callback query to the bot when the button is pressed, 1-64 bytes"` | `https://core.telegram.org/bots/api#inlinekeyboardbutton` | **✔** *(field description matches verbatim)* |
| `telegram-bot-api.md` (L153–154) | `"There are two mutually exclusive ways of receiving updates for your bot — the getUpdates method on one hand and webhooks on the other. Incoming updates are stored on the server until the bot receives them either way, but they will not be kept for longer than 24 hours."` | `https://core.telegram.org/bots/api#getting-updates` | **✘** |
| `telegram-bot-api.md` (L166–167) | `"Identifier of the first update to be returned. Must be greater by one than the highest among the identifiers of previously received updates. By default, updates starting with the earliest unconfirmed update are returned. An update is considered confirmed as soon as getUpdates is called with an offset higher than its update_id. The negative offset can be specified to retrieve updates starting from -offset update from the end of the updates queue. All previous updates will be forgotten."` | `https://core.telegram.org/bots/api#getupdates` | **✔** |
| `telegram-bot-api.md` (L179–180) | `"Timeout in seconds for long polling. Defaults to 0, i.e. usual short polling. Should be positive, short polling should be used for testing purposes only."` | `https://core.telegram.org/bots/api#getupdates` | **✔** *(field description matches verbatim)* |

---

### 3. `azure-speech-f0.md`

| File (Line) | Quote | URL | Result |
|---|---|---|---|
| `azure-speech-f0.md` (L23–24) | `"Free: 0.5 million characters free per month for Neural Text-to-Speech"` | `https://azure.microsoft.com/pricing/details/cognitive-services/speech-services/` *(→ `/en-us/pricing/details/speech/`)* | **✘** |
| `azure-speech-f0.md` (L35–36) | `"Quotas and limits for Free (F0) Azure Speech resources cannot be adjusted. If you need higher limits, please upgrade to Standard (S0) tier."` | `https://learn.microsoft.com/azure/ai-services/speech-service/speech-services-quotas-and-limits` | **✘** |
| `azure-speech-f0.md` (L51–52) | `"Once you exceed the free monthly allowance on the Free tier, requests will be throttled and return HTTP 429 errors. You will not be billed automatically unless you upgrade your resource to the Standard (S0) pricing tier."` | `https://learn.microsoft.com/azure/ai-services/speech-service/speech-services-quotas-and-limits` | **✘** |
| `azure-speech-f0.md` (L67–68) | `"Locale: en-US \| Voice name: en-US-AndrewNeural \| Gender: Male \| Voice type: Neural"` | `https://learn.microsoft.com/azure/ai-services/speech-service/language-support?tabs=tts` | **✘** |
| `azure-speech-f0.md` (L96–97) | `"AudioOffset: The audio offset of the current word in ticks (100 nanoseconds). To convert ticks to milliseconds, divide by 10,000."` | `https://learn.microsoft.com/dotnet/api/microsoft.cognitiveservices.speech.speechsynthesiswordboundaryeventargs.audiooffset` | **✘** |
| `azure-speech-f0.md` (L128–129) | `"rate: Indicates the speaking rate for the text... The rate attribute accepts values specified as a relative change (e.g., '+20%' or '-10%'), an absolute value, or predefined values like 'slow', 'medium', 'fast'."` | `https://learn.microsoft.com/azure/ai-services/speech-service/speech-synthesis-markup-voice#adjust-prosody` | **✘** |
| `azure-speech-f0.md` (L144–145) | `"Customers may use audio outputs generated by Azure AI Speech prebuilt neural voices for commercial purposes, provided they comply with the Microsoft Customer Agreement and the Code of Conduct for Azure AI Services."` | `https://learn.microsoft.com/legal/cognitive-services/speech-service/transparency-note` | **✘** *(HTTP 404)* |
| `azure-speech-f0.md` (L159–160) | `"Designers and developers should disclose the synthetic nature of the voice to users to build trust and set clear expectations... adapt the disclosure to the context of use."` | `https://learn.microsoft.com/azure/ai-services/speech-service/disclosure-voice-talent` | **✘** *(HTTP 404)* |

---

### 4. `groq-limits.md`

| File (Line) | Quote | URL | Result |
|---|---|---|---|
| `groq-limits.md` (L25–27) | `"openai/gpt-oss-20b: Requests Per Minute (RPM): 30 \| Requests Per Day (RPD): 1,000 \| Tokens Per Minute (TPM): 8,000 \| Tokens Per Day (TPD): 200,000"` and `"openai/gpt-oss-120b: ..."` | `https://console.groq.com/docs/rate-limits` | **✘** |
| `groq-limits.md` (L52–54) | `"openai/gpt-oss-120b: Production Model \| Context Window: 131,072 \| Max Output: 65,536"` and `"openai/gpt-oss-20b: ..."` | `https://console.groq.com/docs/models` | **✘** |
| `groq-limits.md` (L113–114) | `"Strict Mode (strict: true): Enforces strict adherence to the schema using constrained decoding... guaranteed 100% schema adherence. Supported on openai/gpt-oss-120b and openai/gpt-oss-20b."` | `https://console.groq.com/docs/structured-outputs` | **✘** |
| `groq-limits.md` (L180–181) | `"GET /openai/v1/models: Lists the currently available models, and provides basic information about each one such as the owner and availability."` | `https://console.groq.com/docs/api-reference#models` | **✘** |
| `groq-limits.md` (L202–209) | `"Rate limit headers: - x-ratelimit-limit-requests: The maximum number of requests allowed per day. ..."` *(6 header descriptions)* | `https://console.groq.com/docs/rate-limits` | **✘** |

---

### 5. `youtube-api-policies.md`

| File (Line) | Quote | URL | Result |
|---|---|---|---|
| `youtube-api-policies.md` (L32–34) | `"View YouTube Analytics reports for your YouTube content"` | `https://developers.google.com/youtube/analytics/overview` *(→ `https://developers.google.com/youtube/reporting`)* | **✘** |
| `youtube-api-policies.md` (L49–50) | `"Every request must authorize at least one of the following scopes... https://www.googleapis.com/auth/youtube.upload"` | `https://developers.google.com/youtube/v3/docs/videos/insert` | **✘** |
| `youtube-api-policies.md` (L74–75) | `"status.containsSyntheticMedia (boolean): This property indicates whether the video contains realistic altered or synthetic content."` | `https://developers.google.com/youtube/v3/docs/videos` | **✘** |
| `youtube-api-policies.md` (L89) | `"Content that is clearly unrealistic, such as animation or someone riding a unicorn through a fantastical world."` | *(implicit `https://support.google.com/youtube/answer/14328491`)* | **✘** |
| `youtube-api-policies.md` (L96–97) | `"You do not need to disclose if you used generative AI to: ... Create clearly unrealistic or animated content, such as animation... Use text-to-speech or generative tools to assist with content creation, such as generating scripts, brainstorm ideas, or automatic captions."` | `https://support.google.com/youtube/answer/14328491` | **✘** |
| `youtube-api-policies.md` (L99–100) | `"We require creators to disclose content that is meaningfully altered or synthetically created when it seems realistic... This includes: ... Synthetically generating a real person's voice to narrate a video."` | `https://blog.youtube/news-and-events/disclosing-ai-generated-content/` | **✘** |
| `youtube-api-policies.md` (L129–130) | `"API Clients may temporarily store limited amounts of Non-Authorized Data for as long as is necessary for the purposes of the API Client but not longer than 30 calendar days. After 30 calendar days, the API Client must either delete or refresh the stored data."` | `https://developers.google.com/youtube/terms/developer-policies` | **✘** |
| `youtube-api-policies.md` (L132–133) | `"You and your API Client must not store statistics retrieved as Non-Authorized Data (such as the number of views, comments, or likes of a video, or subscriber counts for a channel) for more than 30 calendar days."` | `https://developers.google.com/youtube/terms/developer-policies` | **✘** |
| `youtube-api-policies.md` (L149–154) | `"API Clients may store types of Authorized Data identified in section (III.E.4.b): (1) data retrieved through the YouTube Analytics API service; (2) data provided through the YouTube Reporting API service; or (3) statistics provided through other YouTube API services... for as long as is necessary for the purposes of the specific consent granted by an active user."` | `https://developers.google.com/youtube/terms/developer-policies` | **✘** |
| `youtube-api-policies.md` (L156–157) | `"API Clients may store all other types of Authorized Data not identified in section (III.E.4.b) for as long as is necessary for the purposes of the specific consent granted by an active user and for no longer than 30 calendar days. After 30 calendar days, the API Client must either delete or refresh the stored data."` | `https://developers.google.com/youtube/terms/developer-policies` | **✔** |
| `youtube-api-policies.md` (L159–160) | `"API Clients that store Authorized Data... must, at least once every 30 calendar days, verify that the user's authorization to access the data has not been revoked."` | `https://developers.google.com/youtube/terms/developer-policies` | **✘** |

---

### 6. `youtube-ai-disclosure.md`

| File (Line) | Quote | URL | Result |
|---|---|---|---|
| `youtube-ai-disclosure.md` (L31–38) | Blockquote `"Creators must disclose GenAI content that:"` + 4 bullets + closing sentence | `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop` | **✔** |
| `youtube-ai-disclosure.md` (L44–65) | Blockquote `"Examples of content creators don’t have to disclose"` (`Not realistic` & `Minor` lists) | `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop` | **✔** |
| `youtube-ai-disclosure.md` (L71–84) | Blockquote `"Examples of content creators need to disclose"` (8 bullets) | `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop` | **✔** |
| `youtube-ai-disclosure.md` (L101–115) | Blockquotes `"Labels for AI content"` & `"Note: Disclosing AI content alone won’t limit a video’s audience or impact its eligibility to earn money."` | `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop` | **✔** |
| `youtube-ai-disclosure.md` (L119–131) | Blockquote `"Automatic detection of AI content"` (including literal `"Al generated or altered"`) | `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop` | **✔** |
| `youtube-ai-disclosure.md` (L137–141) | Blockquote `"Risks of not disclosing"` | `https://support.google.com/youtube/answer/14328491?hl=en&co=GENIE.Platform%3DDesktop` | **✔** |
| `youtube-ai-disclosure.md` (L153–159) | Blockquote `status.containsSyntheticMedia` description + 3 bullets | `https://developers.google.com/youtube/v3/docs/videos#status.containsSyntheticMedia` | **✔** |

---

## Details of All `✘` Items (For Your Decision)

### A. `gemini-provider2.md` (4 items)

1. **L24–25 (`ai.google.dev`):**
   - **Cited:** `"Effective December 1, 2026, all remaining API requests to gemini-2.5-flash automatically route to Gemini 3.5 Flash-Lite (gemini-3.5-flash-lite)"`
   - **Why ✘:** Citation has only root domain `ai.google.dev`, and text is slightly paraphrased. Actual text on `https://aistudio.google.com/docs/models` is: `"Effective December 1, 2026, all API requests to gemini-2.5-flash will automatically route to gemini-3.5-flash-lite."`
2. **L48–49 (`https://ai.google.dev/pricing`):**
   - **Cited:** `"Free tier quotas are subject to dynamic capacity management."`
   - **Why ✘:** String does not appear on `https://aistudio.google.com/docs/pricing`. (Page only states `"Rate limits are subject to change."` in the Search Grounding section; free tier RPM/TPM/RPD rate limit details live on `/docs/rate-limits`.)
3. **L85–86 (`https://ai.google.dev/gemini-api/docs/structured-output`):**
   - **Cited:** `"Constrained decoding ensures the token-by-token generation path matches your layout."`
   - **Why ✘:** Paraphrased summary sentence; does not appear on `https://aistudio.google.com/docs/structured-output`. (Page mentions `"constrained decoding"` in notes about unsupported schema constraints such as `minLength`/`maxLength`/`uniqueItems`.)
4. **L240–243 (`https://ai.google.dev/gemini-api/terms`):**
   - **Cited:** `"Google uses [your] data to provide, improve, and develop Google products and services and machine learning technologies, including Google's enterprise features."`
   - **Why ✘:** Replaced middle clause with `[your]` and truncated ending. Actual text on `https://aistudio.google.com/docs/terms` is: `"When you use Unpaid Services, including, for example, Google AI Studio and the unpaid quota on Gemini API, Google uses the content you submit to the Services and any generated responses to provide, improve, and develop Google products and services and machine learning technologies, including Google's enterprise features, products, and services, consistent with our Privacy Policy."`

---

### B. `telegram-bot-api.md` (4 items)

1. **L23–24 (`https://core.telegram.org/bots/api#sending-files`):**
   - **Cited:** `"for other files, up to 50 MB"`
   - **Why ✘:** Page reads: `"10 MB max size for photos, 50 MB for other files."`
2. **L30–31 (`https://core.telegram.org/bots/api#sending-files`):**
   - **Cited:** `"for other files, up to 20 MB"`
   - **Why ✘:** Page reads: `"5 MB max size for photos and 20 MB max for other types of content."`
3. **L66–73 (`https://core.telegram.org/bots/api#using-a-local-bot-api-server`):**
   - **Cited:** `"The Bot API server source code is available at telegram-bot-api. You can run your own Bot API server locally and send requests to your own server instead of https://api.telegram.org. The local server provides the following advantages: ..."`
   - **Why ✘:** The 6 bullet points match verbatim, and the first sentence matches, but the second/third sentences are paraphrased. Page actually reads: `"You can run it locally and send the requests to your own server instead of https://api.telegram.org. If you switch to a local Bot API server, your bot will be able to:"`
4. **L153–154 (`https://core.telegram.org/bots/api#getting-updates`):**
   - **Cited:** `"There are two mutually exclusive ways of receiving updates for your bot — the getUpdates method on one hand and webhooks on the other. Incoming updates are stored on the server until the bot receives them either way, but they will not be kept for longer than 24 hours."`
   - **Why ✘:** Two small mismatches vs actual text: em-dash `—` instead of hyphen `-`, and `"kept for longer than 24 hours"` instead of `"kept longer than 24 hours"`. Actual text: `"There are two mutually exclusive ways of receiving updates for your bot - the getUpdates method on one hand and webhooks on the other. Incoming updates are stored on the server until the bot receives them either way, but they will not be kept longer than 24 hours."`

---

### C. `azure-speech-f0.md` (8 items)

1. **L23–24 (`https://azure.microsoft.com/pricing/details/cognitive-services/speech-services/`):**
   - **Cited:** `"Free: 0.5 million characters free per month for Neural Text-to-Speech"`
   - **Why ✘:** Synthesized from separate table cells. Actual table cells on `https://azure.microsoft.com/en-us/pricing/details/speech/` read: `Text to Speech (per character billing)` | `Neural` | `0.5 million characters free per month`.
2. **L35–36 (`https://learn.microsoft.com/azure/ai-services/speech-service/speech-services-quotas-and-limits`):**
   - **Cited:** `"Quotas and limits for Free (F0) Azure Speech resources cannot be adjusted. If you need higher limits, please upgrade to Standard (S0) tier."`
   - **Why ✘:** Actual text on page is `"The quotas and limits for Free (F0) Azure Speech resources aren't adjustable."` — the second sentence does not appear on the page.
3. **L51–52 (`https://learn.microsoft.com/azure/ai-services/speech-service/speech-services-quotas-and-limits`):**
   - **Cited:** `"Once you exceed the free monthly allowance on the Free tier, requests will be throttled and return HTTP 429 errors. You will not be billed automatically unless you upgrade your resource to the Standard (S0) pricing tier."`
   - **Why ✘:** This paragraph does not appear on the page.
4. **L67–68 (`https://learn.microsoft.com/azure/ai-services/speech-service/language-support?tabs=tts`):**
   - **Cited:** `"Locale: en-US | Voice name: en-US-AndrewNeural | Gender: Male | Voice type: Neural"`
   - **Why ✘:** Formatted summary of a table row, not a verbatim string on the page. Page table row shows: `en-US` | `English (United States)` | `Standard` | `en-US-AndrewNeural (Male)`.
5. **L96–97 (`https://learn.microsoft.com/dotnet/api/microsoft.cognitiveservices.speech.speechsynthesiswordboundaryeventargs.audiooffset`):**
   - **Cited:** `"AudioOffset: The audio offset of the current word in ticks (100 nanoseconds). To convert ticks to milliseconds, divide by 10,000."`
   - **Why ✘:** Actual text on page is: `"Specifies current word's offset in output audio, in ticks (100ns)."` — the conversion sentence does not appear on this page.
6. **L128–129 (`https://learn.microsoft.com/azure/ai-services/speech-service/speech-synthesis-markup-voice#adjust-prosody`):**
   - **Cited:** `"rate: Indicates the speaking rate for the text... The rate attribute accepts values specified as a relative change (e.g., '+20%' or '-10%'), an absolute value, or predefined values like 'slow', 'medium', 'fast'."`
   - **Why ✘:** Paraphrased. Actual text reads `"Indicates the speaking rate of the text."` and lists examples `rate="50%"` / `rate="-50%"` and constant values `x-slow`, `slow`, `medium`, `fast`, `x-fast`.
7. **L144–145 (`https://learn.microsoft.com/legal/cognitive-services/speech-service/transparency-note`):**
   - **Cited:** `"Customers may use audio outputs generated by Azure AI Speech prebuilt neural voices for commercial purposes, provided they comply with the Microsoft Customer Agreement and the Code of Conduct for Azure AI Services."`
   - **Why ✘:** Cited URL returns **HTTP 404 Not Found**.
8. **L159–160 (`https://learn.microsoft.com/azure/ai-services/speech-service/disclosure-voice-talent`):**
   - **Cited:** `"Designers and developers should disclose the synthetic nature of the voice to users to build trust and set clear expectations... adapt the disclosure to the context of use."`
   - **Why ✘:** Cited URL returns **HTTP 404 Not Found**.

---

### D. `groq-limits.md` (5 items)

1. **L25–27 (`https://console.groq.com/docs/rate-limits`):**
   - **Cited:** `"openai/gpt-oss-20b: Requests Per Minute (RPM): 30 | Requests Per Day (RPD): 1,000 | Tokens Per Minute (TPM): 8,000 | Tokens Per Day (TPD): 200,000"` and `"openai/gpt-oss-120b: ..."`
   - **Why ✘:** Synthesized summary of HTML table rows. Actual table cells read: `openai/gpt-oss-120b` | `30` | `1K` | `8K` | `200K` and `openai/gpt-oss-20b` | `30` | `1K` | `8K` | `200K`.
2. **L52–54 (`https://console.groq.com/docs/models`):**
   - **Cited:** `"openai/gpt-oss-120b: Production Model | Context Window: 131,072 | Max Output: 65,536"` and `"openai/gpt-oss-20b: ..."`
   - **Why ✘:** Synthesized summary of HTML table rows under `Production Models`. Actual table cells read: `GPT OSS 120B` / `openai/gpt-oss-120b` / `500` / `$0.15 input $0.60 output` / `250K TPM 1K RPM` / `131,072` / `65,536` (and `GPT OSS 20B` / `openai/gpt-oss-20b` / `1000` / `$0.075 input $0.30 output` / `250K TPM 1K RPM` / `131,072` / `65,536`).
3. **L113–114 (`https://console.groq.com/docs/structured-outputs`):**
   - **Cited:** `"Strict Mode (strict: true): Enforces strict adherence to the schema using constrained decoding... guaranteed 100% schema adherence. Supported on openai/gpt-oss-120b and openai/gpt-oss-20b."`
   - **Why ✘:** Paraphrased summary combining text and table. Actual text reads: `"With strict: true, the model uses constrained decoding to guarantee that the output will always match your schema exactly."` and under `Models with Strict Mode (strict: true)`: `"The following models support strict: true, which uses constrained decoding to guarantee schema-compliant output:"` listing `openai/gpt-oss-20b` and `openai/gpt-oss-120b`.
4. **L180–181 (`https://console.groq.com/docs/api-reference#models`):**
   - **Cited:** `"GET /openai/v1/models: Lists the currently available models, and provides basic information about each one such as the owner and availability."`
   - **Why ✘:** Page reads: `GET https://api.groq.com/openai/v1/models` and `"List all available models."` (the quoted OpenAI-style description is not on this page).
5. **L202–209 (`https://console.groq.com/docs/rate-limits`):**
   - **Cited:** `"Rate limit headers: - x-ratelimit-limit-requests: The maximum number of requests allowed per day. ..."`
   - **Why ✘:** Paraphrased descriptions. The actual `Notes` column on the page states: `Always refers to Requests Per Day (RPD)` (for `x-ratelimit-limit-requests`, `x-ratelimit-remaining-requests`, `x-ratelimit-reset-requests`) and `Always refers to Tokens Per Minute (TPM)` (for `x-ratelimit-limit-tokens`, `x-ratelimit-remaining-tokens`, `x-ratelimit-reset-tokens`).

---

### E. `youtube-api-policies.md` (10 items)

1. **L32–34 (`https://developers.google.com/youtube/analytics/overview`):**
   - **Cited:** `"View YouTube Analytics reports for your YouTube content"`
   - **Why ✘:** Cited URL redirects to `https://developers.google.com/youtube/reporting`, which does not contain this string or `yt-analytics.readonly`.
2. **L49–50 (`https://developers.google.com/youtube/v3/docs/videos/insert`):**
   - **Cited:** `"Every request must authorize at least one of the following scopes... https://www.googleapis.com/auth/youtube.upload"`
   - **Why ✘:** Actual text on `https://developers.google.com/youtube/data/reference/rest/v3/videos/insert` is: `"This request requires authorization with at least one of the following scopes (read more about authentication and authorization)."`
3. **L74–75 (`https://developers.google.com/youtube/v3/docs/videos`):**
   - **Cited:** `"status.containsSyntheticMedia (boolean): This property indicates whether the video contains realistic altered or synthetic content."`
   - **Why ✘:** Paraphrased. Actual text reads: `"In a videos.insert or videos.update request, this property allows the channel owner to disclose that a video contains realistic Altered or Synthetic (A/S) content."`
4. **L89 (`https://support.google.com/youtube/answer/14328491`):**
   - **Cited:** `"Content that is clearly unrealistic, such as animation or someone riding a unicorn through a fantastical world."`
   - **Why ✘:** Paraphrased synthesis of two separate parts of the page (`"Creators don’t need to disclose non-realistic content that’s made with AI..."` and bullet `Someone riding a unicorn through a fantastical world`).
5. **L96–97 (`https://support.google.com/youtube/answer/14328491`):**
   - **Cited:** `"You do not need to disclose if you used generative AI to: ... Create clearly unrealistic or animated content, such as animation... Use text-to-speech or generative tools to assist with content creation, such as generating scripts, brainstorm ideas, or automatic captions."`
   - **Why ✘:** Completely non-verbatim; `"text-to-speech"` does not appear anywhere on `answer/14328491`. (See `docs/research/youtube-ai-disclosure.md` for verbatim text.)
6. **L99–100 (`https://blog.youtube/news-and-events/disclosing-ai-generated-content/`):**
   - **Cited:** `"We require creators to disclose content that is meaningfully altered or synthetically created when it seems realistic... This includes: ... Synthetically generating a real person's voice to narrate a video."`
   - **Why ✘:** Not found verbatim on that blog post URL (actual blog post states: `"requiring creators to disclose to viewers when realistic content – content a viewer could easily mistake for a real person, place, scene, or event – is made with altered or synthetic media, including generative AI."`).
7. **L129–130 (`https://developers.google.com/youtube/terms/developer-policies`):**
   - **Cited:** `"API Clients may temporarily store limited amounts of Non-Authorized Data for as long as is necessary for the purposes of the API Client but not longer than 30 calendar days. After 30 calendar days, the API Client must either delete or refresh the stored data."`
   - **Why ✘:** Omitted words between sentences without ellipsis. Actual text reads: `"API Clients may temporarily store limited amounts of Non-Authorized Data for as long as is necessary for the purposes of the API Client but not longer than 30 calendar days. As in section (III.E.4.c) immediately above, this means that after 30 calendar days, the API Client must either delete or refresh the stored data."`
8. **L132–133 (`https://developers.google.com/youtube/terms/developer-policies`):**
   - **Cited:** `"You and your API Client must not store statistics retrieved as Non-Authorized Data (such as the number of views, comments, or likes of a video, or subscriber counts for a channel) for more than 30 calendar days."`
   - **Why ✘:** Paraphrased. Actual text reads: `"To be clear, an API Client must not store statistics retrieved as Non-Authorized Data for more than 30 days. For example, an API Client must not store the subscriber count for a YouTube channel for more than 30 days without authorization from the channel owner."`
9. **L149–154 (`https://developers.google.com/youtube/terms/developer-policies`):**
   - **Cited:** `"API Clients may store types of Authorized Data identified in section (III.E.4.b): (1) data retrieved through the YouTube Analytics API service; (2) data provided through the YouTube Reporting API service; or (3) statistics provided through other YouTube API services... for as long as is necessary for the purposes of the specific consent granted by an active user."`
   - **Why ✘:** Paraphrased/reordered. Actual text reads: `"API Clients may store the following types of Authorized Data for as long as is necessary provided that the data is used for purposes consistent with the specific consent granted by an active user according to the applicable laws: data retrieved through the YouTube Analytics API service, data provided through the YouTube Reporting API service, or statistics provided through other YouTube API services, such as the number of views for a video, the number of channels for a subscriber, or the number of videos in a playlist."`
10. **L159–160 (`https://developers.google.com/youtube/terms/developer-policies`):**
    - **Cited:** `"API Clients that store Authorized Data... must, at least once every 30 calendar days, verify that the user's authorization to access the data has not been revoked."`
    - **Why ✘:** Paraphrased. Actual text reads: `"Note that even though an API Client may store this data for more than 30 days, the Client must still ensure every 30 days that it is still authorized by the user to access that data. For example, an API Client may store view counts for a video for more than 30 days, but it must still verify every 30 days that its authorization to access the video uploader's data has not been revoked."`
