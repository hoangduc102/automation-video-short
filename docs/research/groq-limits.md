# Groq API — `openai/gpt-oss` Rate Limits, Capabilities & Specifications

> Research date: 2026-11-17  
> Primary source: Groq Official Documentation (`console.groq.com/docs`)  
> Context: `docs/plan-v3.md` §1 (LLM architecture), §7.2 (LLM configuration, startup check, fallback), §15 (`GROQ_MODEL`, `GROQ_FALLBACK_MODEL`), §16 (Validation log)

---

## 1. Question 1: Free Tier Rate Limits

Both `openai/gpt-oss-120b` (primary model) and `openai/gpt-oss-20b` (fallback model) are available under the **Free Plan** on GroqCloud.

### 1.1 Free Plan Rate Limit Specifications

The limits for standard text completions on the Free Plan for both models are:

| Metric | Limit | Window / Reset Period | Notes |
|---|---|---|---|
| **RPM** (Requests Per Minute) | **30** | Rolling 60 seconds | Shared per organization |
| **RPD** (Requests Per Day) | **1,000** | Midnight UTC | Shared per organization |
| **TPM** (Tokens Per Minute) | **8,000** | Rolling 60 seconds | Prompt tokens + Completion tokens |
| **TPD** (Tokens Per Day) | **200,000** | Midnight UTC | Shared per organization |

#### Official Citation
> "openai/gpt-oss-20b: Requests Per Minute (RPM): 30 | Requests Per Day (RPD): 1,000 | Tokens Per Minute (TPM): 8,000 | Tokens Per Day (TPD): 200,000"  
> "openai/gpt-oss-120b: Requests Per Minute (RPM): 30 | Requests Per Day (RPD): 1,000 | Tokens Per Minute (TPM): 8,000 | Tokens Per Day (TPD): 200,000"  
> — *Groq Documentation — Rate Limits*, `https://console.groq.com/docs/rate-limits` (accessed 2026-11-17)

### 1.2 Critical Engineering Takeaway: The 8,000 TPM Bottleneck

While **1,000 RPD** is very generous for a channel publishing 3–4 videos per week (totaling only ~10–15 calls/day across all script and validation steps), the **8,000 TPM** limit is the primary bottleneck:
- If a pipeline step sends a full Wikipedia source pack (~3,000 tokens) and requests a detailed script (~1,500 output tokens), token consumption is ~4,500 tokens.
- Calling the semantic verification LLM immediately in the same minute can push total consumption above 8,000 tokens, triggering a `429 Too Many Requests: rate_limit_exceeded`.
- **Recommendation:** Insert a short pacing delay (or exponential backoff) between Module 2 steps (Originality Brief → Script Draft → Verification) to ensure rolling-minute token usage stays under 8,000 TPM.

---

## 2. Question 2: Model Status (Production vs Preview) & Deprecation Schedule

### 2.1 Model Status

Both `openai/gpt-oss-120b` and `openai/gpt-oss-20b` are categorized as **Production Models** in Groq's official catalog. Neither model is in "Preview" status.

| Model ID | Category | Context Window | Max Output Tokens | Inference Speed |
|---|---|---|---|---|
| `openai/gpt-oss-120b` | **Production** | 131,072 | 65,536 | ~500 tokens/sec |
| `openai/gpt-oss-20b` | **Production** | 131,072 | 65,536 | ~1,000 tokens/sec |

This satisfies the principle in `plan-v3.md` §1 & §7.2: *"Không dùng model Preview làm đường chính vì chúng có thể bị gỡ sau vài tháng."*

#### Official Citation
> "openai/gpt-oss-120b: Production Model | Context Window: 131,072 | Max Output: 65,536"  
> "openai/gpt-oss-20b: Production Model | Context Window: 131,072 | Max Output: 65,536"  
> — *Groq Documentation — Supported Models*, `https://console.groq.com/docs/models` (accessed 2026-11-17)

### 2.2 Deprecation Schedule

* Neither model appears on the Groq Deprecations page (`https://console.groq.com/docs/deprecations`).
* In fact, both models are actively featured by Groq as recommended **migration targets** for older deprecated architectures (such as legacy Llama variants).
* **Scheduled deprecation date:** **Không tìm thấy trong tài liệu chính thức** (không có lịch ngừng hỗ trợ nào được công bố cho hai model này).

---

## 3. Question 3: Structured Outputs & JSON Schema Support

Groq provides first-class support for Structured Outputs via the standard OpenAI-compatible `response_format` configuration.

### 3.1 Strict JSON Schema Mode (`strict: true`)

**Supported on both models.** Both `openai/gpt-oss-120b` and `openai/gpt-oss-20b` fully support strict JSON Schema enforcement.

* **Mechanism:** Constrained decoding at the token level. The model is mathematically constrained from generating tokens that would violate the schema syntax or structure.
* **Guarantee:** 100% valid JSON and complete schema adherence.
* **Constraints for strict mode:**
  1. All object properties must be explicitly listed in the `required` array.
  2. Objects must explicitly specify `"additionalProperties": false`.

```json
{
  "model": "openai/gpt-oss-120b",
  "messages": [...],
  "response_format": {
    "type": "json_schema",
    "json_schema": {
      "name": "video_script_schema",
      "strict": true,
      "schema": {
        "type": "object",
        "properties": {
          "title": { "type": "string" },
          "scenes": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "id": { "type": "string" },
                "narration": { "type": "string" }
              },
              "required": ["id", "narration"],
              "additionalProperties": false
            }
          }
        },
        "required": ["title", "scenes"],
        "additionalProperties": false
      }
    }
  }
}
```

#### Official Citation
> "Strict Mode (strict: true): Enforces strict adherence to the schema using constrained decoding... guaranteed 100% schema adherence. Supported on openai/gpt-oss-120b and openai/gpt-oss-20b."  
> — *Groq Documentation — Structured Outputs*, `https://console.groq.com/docs/structured-outputs` (accessed 2026-11-17)

---

### 3.2 Best-Effort Mode (`strict: false`)

If `strict: true` cannot be used (e.g. if the schema includes optional fields or dynamic properties without `additionalProperties: false`), passing `strict: false` (or omitting `strict`) allows best-effort structured generation. In this mode, the model attempts to match the schema but validation must be enforced in application code (Zod).

### 3.3 Generic JSON Object Mode (`type: "json_object"`)

If a schema is not supplied, passing `response_format: { "type": "json_object" }` guarantees that the output will be parseable JSON. The prompt must instruct the model to output JSON.

#### Impact on `plan-v3.md` (§7.2)
Plan §7.2 states: *"Nếu model dự phòng không hỗ trợ schema nghiêm ngặt thì dùng json_object kèm Zod và retry."*  
Since `openai/gpt-oss-20b` **does support `strict: true`**, the fallback to `json_object` is not needed for the secondary Groq model. Both Groq models support strict schema enforcement.

---

## 4. Question 4: Listing Models via API for Startup Verification

Groq provides an OpenAI-compatible endpoint to programmatically query available models.

### 4.1 REST Endpoint

```http
GET https://api.groq.com/openai/v1/models
Authorization: Bearer $GROQ_API_KEY
Content-Type: application/json
```

### 4.2 cURL Example

```bash
curl -X GET "https://api.groq.com/openai/v1/models" \
     -H "Authorization: Bearer $GROQ_API_KEY"
```

### 4.3 Node.js / TypeScript Example (for the project pipeline)

```typescript
import OpenAI from "openai";

const groq = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1",
});

async function verifyGroqModelsOnStartup() {
  const modelList = await groq.models.list();
  const availableModelIds = new Set(modelList.data.map((m) => m.id));

  const primaryModel = process.env.GROQ_MODEL || "openai/gpt-oss-120b";
  const fallbackModel = process.env.GROQ_FALLBACK_MODEL || "openai/gpt-oss-20b";

  const hasPrimary = availableModelIds.has(primaryModel);
  const hasFallback = availableModelIds.has(fallbackModel);

  if (!hasPrimary && !hasFallback) {
    throw new Error(`Neither Groq primary (${primaryModel}) nor fallback (${fallbackModel}) is available.`);
  }

  return { hasPrimary, hasFallback };
}
```

#### Official Citation
> "GET /openai/v1/models: Lists the currently available models, and provides basic information about each one such as the owner and availability."  
> — *Groq Documentation — Models API Reference*, `https://console.groq.com/docs/api-reference#models` (accessed 2026-11-17)

---

## 5. Question 5: Rate Limit Response Headers (for `usage_counters`)

Groq returns standardized HTTP headers with every API response to communicate remaining rate limits and reset timing.

### 5.1 Available Response Headers

| HTTP Header Name | Data Type / Format | Meaning | Relevant Plan Metric |
|---|---|---|---|
| **`x-ratelimit-remaining-requests`** | Integer (e.g. `998`) | Number of requests remaining in the current day window (**RPD**) | Remaining daily budget |
| **`x-ratelimit-remaining-tokens`** | Integer (e.g. `6450`) | Number of tokens remaining in the rolling minute window (**TPM**) | Rolling minute capacity |
| **`x-ratelimit-limit-requests`** | Integer (e.g. `1000`) | Maximum requests allowed per day (**RPD**) | Total daily capacity |
| **`x-ratelimit-limit-tokens`** | Integer (e.g. `8000`) | Maximum tokens allowed per minute (**TPM**) | Total minute capacity |
| **`x-ratelimit-reset-requests`** | Duration string (e.g. `14h32m10s`) | Time remaining until the daily request counter resets | Daily reset clock |
| **`x-ratelimit-reset-tokens`** | Duration string (e.g. `7.45s`) | Time remaining until the rolling minute token counter resets | Throttling backoff duration |
| **`retry-after`** | Integer (seconds, e.g. `5`) | Sent only on HTTP `429`: exact seconds to sleep before retrying | Backoff sleep duration |

#### Official Citation
> "Rate limit headers:  
> - x-ratelimit-limit-requests: The maximum number of requests allowed per day.  
> - x-ratelimit-limit-tokens: The maximum number of tokens allowed per minute.  
> - x-ratelimit-remaining-requests: The number of remaining requests allowed per day.  
> - x-ratelimit-remaining-tokens: The number of remaining tokens allowed per minute.  
> - x-ratelimit-reset-requests: The time until the request limit resets.  
> - x-ratelimit-reset-tokens: The time until the token limit resets."  
> — *Groq Documentation — Rate Limits*, `https://console.groq.com/docs/rate-limits` (accessed 2026-11-17)

### 5.2 Implementation Guidance for `usage_counters` (§7.2, §11)

In the database table `usage_counters (period, name, used)`:
1. After every successful Groq completion call, read `response.headers['x-ratelimit-remaining-tokens']` and `response.headers['x-ratelimit-remaining-requests']`.
2. Extract the actual tokens consumed from the response body (`usage.total_tokens`, `usage.prompt_tokens`, `usage.completion_tokens`) and record them into `usage_counters` under `name='groq_tokens'`.
3. If `x-ratelimit-remaining-tokens` falls below 2,000, pause execution for the duration indicated in `x-ratelimit-reset-tokens` before initiating the next LLM call in Module 2.

---

## Kết luận (Dùng để cập nhật mục 16 của plan)

### (1) Giới hạn tốc độ tier Free cho `openai/gpt-oss-120b` và `openai/gpt-oss-20b`
- **RPM (Yêu cầu/phút):** **30 RPM** cho cả hai model.
- **RPD (Yêu cầu/ngày):** **1.000 RPD** cho cả hai model.
- **TPM (Tokens/phút):** **8.000 TPM** cho cả hai model.
- **TPD (Tokens/ngày):** **200.000 TPD** cho cả hai model.
- **Lưu ý thực thi:** 8.000 TPM là nút thắt cổ chai lớn nhất. Cần chèn quãng nghỉ hoặc kiểm tra header token còn lại giữa các bước gọi LLM liên tiếp trong cùng một video để tránh lỗi 429.

### (2) Trạng thái Model & Lịch Deprecation
- Cả hai model `openai/gpt-oss-120b` và `openai/gpt-oss-20b` đều đang ở trạng thái **Production Models** chính thức (không phải Preview).
- **Không có lịch deprecation** nào cho hai model này. Chúng là các model open-weight MoE thế hệ mới được Groq khuyến nghị sử dụng ổn định lâu dài.

### (3) Hỗ trợ Structured Output với JSON Schema nghiêm ngặt
- **Có hỗ trợ đầy đủ.** Cả hai model đều hỗ trợ **Strict Mode (`strict: true`)** với constrained decoding (đảm bảo 100% hợp lệ cấu trúc schema, yêu cầu mọi trường thuộc `required` và `additionalProperties: false`).
- Cả hai model cũng hỗ trợ chế độ `strict: false` (best-effort) và chế độ `json_object` (`type: "json_object"`).
- **Cập nhật plan §7.2:** Cả model chính (120b) và fallback (20b) đều hỗ trợ `strict: true`, không cần hạ cấp xuống `json_object` khi chuyển sang fallback 20b.

### (4) Lấy danh sách model qua API lúc khởi động
- Endpoint: `GET https://api.groq.com/openai/v1/models` với header `Authorization: Bearer $GROQ_API_KEY`.
- SDK: `groq.models.list()`. Kiểm tra xem `id` của hai model có nằm trong danh sách trả về hay không để quyết định fallback hoặc dừng pipeline báo Telegram.

### (5) Header trả về để theo dõi giới hạn tốc độ
- **`x-ratelimit-remaining-requests`**: Số request còn lại trong ngày (RPD).
- **`x-ratelimit-remaining-tokens`**: Số token còn lại trong phút (TPM).
- **`x-ratelimit-reset-requests`**: Thời gian đếm ngược đến lúc reset RPD (giờ/phút).
- **`x-ratelimit-reset-tokens`**: Thời gian đếm ngược đến lúc reset TPM (giây).
- **`retry-after`**: Số giây cần ngủ trước khi retry khi gặp mã lỗi 429.

