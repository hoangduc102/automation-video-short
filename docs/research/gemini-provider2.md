# Gemini API — LLM_PROVIDER_2 Evaluation

> Research date: 2026-11-17  
> Primary source: Google AI for Developers (ai.google.dev)  
> Context: docs/plan-v3.md §7.2, §7.5, §15 — evaluating Gemini as `LLM_PROVIDER_2`

---

## Model Identification

The plan references `LLM_PROVIDER_2` as "nhà cung cấp thứ hai" (second provider) for
the `LLMClient.generateJSON(schema, prompt)` interface. The two target models are:

| Model identifier | Generation | Status |
|---|---|---|
| `gemini-3.8-flash` | 3.8 | **GA**, free tier available |
| `gemini-3.5-flash-lite` | 3.5 | **GA**, free tier available |

### Relationship to older models

- `gemini-2.5-flash` is **deprecated** — scheduled for full transition on **December 1, 2026**. After that date, all API requests to `gemini-2.5-flash` auto-route to `gemini-3.5-flash-lite`.
- `gemini-2.5-flash-lite` is in legacy/end-of-support status; Google recommends migrating to `gemini-3.5-flash-lite` or `gemini-3.8-flash`.

> "Effective December 1, 2026, all remaining API requests to `gemini-2.5-flash` automatically route to Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`)"  
> — Google AI model deprecation documentation (ai.google.dev), accessed 2026-11-17

**Recommendation for this project:** Use `gemini-3.5-flash-lite` as the primary
LLM_PROVIDER_2 model (cheapest, highest RPD on free tier), with `gemini-3.8-flash` as
fallback when higher quality is needed.

---

## Q1: Model Availability and Free Tier Rate Limits

### GA Status

Both `gemini-3.8-flash` and `gemini-3.5-flash-lite` are **Generally Available (GA)**
and offered on the free tier (called "Unpaid Services" in Google's terms).

> Source: ai.google.dev/gemini-api/docs/models — model listing page, accessed 2026-11-17

### Free Tier Rate Limits

Google **does not publish fixed global rate limit numbers** in public docs. Limits are
**dynamic, per-project**, and must be checked at the
[Google AI Studio Rate Limit Dashboard](https://aistudio.google.com/rate-limit).

> "Free tier quotas are subject to dynamic capacity management."  
> — ai.google.dev/pricing, accessed 2026-11-17

Rate limits are enforced across three dimensions:

| Dimension | Description | Reset |
|---|---|---|
| **RPM** | Requests per minute | Rolling 60-second window |
| **TPM** | Tokens per minute (input) | Rolling 60-second window |
| **RPD** | Requests per day | Midnight Pacific Time |

Exceeding any limit returns `429 RESOURCE_EXHAUSTED`.

> **⚠ Exact free-tier RPM/TPM/RPD numbers are not published in official docs.**
> The docs state limits are dynamic and project-specific. Check
> `aistudio.google.com/rate-limit` after creating your API key.

### Paid Tier Pricing (for reference)

| Model | Input (per 1M tokens) | Output (per 1M tokens) | Notes |
|---|---|---|---|
| `gemini-3.8-flash` | $0.75 | $3.75 | Introductory price through 2026-12-31; doubles to $1.50/$7.50 from 2027-01-01 |
| `gemini-3.5-flash-lite` | ~$0.30 | ~$2.50 | Ultra-low-cost tier |

> Source: ai.google.dev/pricing, accessed 2026-11-17

---

## Q2: Structured Output with Strict JSON Schema

### Supported — Yes, with Constrained Decoding

The Gemini API supports structured output with **strict JSON Schema enforcement** via
**constrained decoding** (called "controlled generation" in the docs). The schema is
compiled into a token state machine that actively masks invalid tokens at each decoding
step.

> "Constrained decoding ensures the token-by-token generation path matches your layout."  
> — ai.google.dev/gemini-api/docs/structured-output, accessed 2026-11-17

### Configuration

Two parameters must be set in `GenerateContentConfig`:

1. **`response_mime_type`**: `"application/json"`
2. **Schema** — one of:
   - **`response_schema`**: Accepts OpenAPI 3.0 schemas, Pydantic models (Python), or Zod objects (JS/TS)
   - **`response_json_schema`**: Accepts standard **JSON Schema** (supports `anyOf`, `$ref`, `allOf`, etc.)

### Code Example — TypeScript with Zod (relevant to this project)

```typescript
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

const client = new GoogleGenAI({ apiKey: process.env.LLM_PROVIDER_2_KEY });

const scriptSchema = z.object({
  title: z.string(),
  hook: z.string(),
  scenes: z.array(z.object({
    narration: z.string(),
    headline: z.string(),
    component: z.string(),
  })),
  claims: z.array(z.object({
    id: z.string(),
    type: z.enum(["numeric", "qualitative"]),
    text: z.string(),
    source_quote: z.string(),
  })),
});

const response = await client.models.generateContent({
  model: "gemini-3.5-flash-lite",
  contents: prompt,
  config: {
    responseMimeType: "application/json",
    responseJsonSchema: zodToJsonSchema(scriptSchema),
  },
});

const parsed = scriptSchema.parse(JSON.parse(response.text!));
```

### Supported JSON Schema Features

| Feature | Enforced at decoding? | Notes |
|---|---|---|
| Core types (`object`, `array`, `string`, `integer`, `number`, `boolean`, `null`) | ✅ Yes | |
| `required` properties | ✅ Yes | |
| `enum` | ✅ Yes | |
| `anyOf` (unions) | ✅ Yes | |
| `$ref` / `$defs` (recursive schemas) | ✅ Yes | |
| `additionalProperties` | ✅ Yes | |
| `minimum` / `maximum` (numeric) | ✅ Yes | |
| `items`, `prefixItems` (arrays) | ✅ Yes | |
| `minItems` / `maxItems` | ✅ Yes | |
| `minLength` / `maxLength` / `pattern` (strings) | ❌ Ignored | Must validate in app code |
| `minProperties` / `maxProperties` | ❌ Ignored | Must validate in app code |
| `uniqueItems` | ❌ Ignored | Must validate in app code |

### Schema Compliance Guarantee

**Structural compliance IS guaranteed** — the model cannot emit a token that violates
the schema structure. However:

- String validation constraints (`minLength`, `maxLength`, `pattern`) are **NOT**
  enforced at decode time — validate in application code (Zod handles this).
- Semantic correctness is NOT guaranteed (JSON matches schema, but content accuracy
  depends on the model).
- Excessively deep/complex schemas may trigger `400 INVALID_ARGUMENT`.

> Source: ai.google.dev/gemini-api/docs/structured-output, accessed 2026-11-17

### Impact on plan §7.2

The plan says: "Nếu model dự phòng không hỗ trợ schema nghiêm ngặt thì dùng
`json_object` kèm Zod và retry." — This fallback is **not needed** for Gemini: both
`gemini-3.8-flash` and `gemini-3.5-flash-lite` support strict schema via
`response_json_schema`. The `LLMClient.generateJSON(schema, prompt)` interface can pass
the Zod schema directly using `zod-to-json-schema`.

---

## Q3: Listing Models via API

### REST Endpoint

```
GET https://generativelanguage.googleapis.com/v1beta/models?key={API_KEY}
```

> Source: ai.google.dev/api/models#method:-models.list, accessed 2026-11-17

Optional query parameters:
- `pageSize` — Max models per page (default 50, max 1000)
- `pageToken` — Pagination token

### cURL Example

```bash
curl "https://generativelanguage.googleapis.com/v1beta/models?key=$GEMINI_API_KEY"
```

### JavaScript/TypeScript SDK Example

```typescript
import { GoogleGenAI } from "@google/genai";

const client = new GoogleGenAI({ apiKey: process.env.LLM_PROVIDER_2_KEY });

for await (const model of client.models.list()) {
  console.log(`Model: ${model.name}`);
  console.log(`  Display Name: ${model.displayName}`);
  console.log(`  Input Token Limit: ${model.inputTokenLimit}`);
  console.log(`  Supported Methods: ${model.supportedGenerationMethods}`);
}
```

### Response Structure (REST)

```json
{
  "models": [
    {
      "name": "models/gemini-3.5-flash-lite",
      "baseModelId": "gemini-3.5-flash-lite",
      "displayName": "Gemini 3.5 Flash-Lite",
      "inputTokenLimit": 1048576,
      "outputTokenLimit": 65536,
      "supportedGenerationMethods": ["generateContent", "countTokens"]
    }
  ],
  "nextPageToken": "..."
}
```

### Use for startup health check (plan §7.2)

Call `GET /v1beta/models` at startup. If the response includes
`models/gemini-3.5-flash-lite` (or whichever model is configured as `LLM_PROVIDER_2`),
the API key is valid and the model is available. This aligns with plan §7.2: "Khi khởi
động: lấy danh sách model… kiểm tra hai model tồn tại."

---

## Q4: Data Usage Terms

### Free Tier (Unpaid Services)

> "Google uses [your] data to provide, improve, and develop Google products and
> services and machine learning technologies, including Google's enterprise features."  
> — Gemini API Additional Terms of Service (ai.google.dev/gemini-api/terms),
> accessed 2026-11-17

Key points:
- Prompts, uploaded files, system instructions, cached content, and generated responses
  **are used** to train and improve Google products.
- Human reviewers **may read, annotate, and process** inputs and outputs.
- Google strips identifying information (account, API key, project ID) before human
  review.
- Explicit warning: **"Do not submit sensitive, confidential, or personal information
  to the Unpaid Services."**

### Paid Tier (with Cloud Billing linked)

- Prompts and responses are **NOT** used to train or improve Google models.
- Data is handled under enterprise-grade privacy commitments (Data Processing Addendum).
- Transient logging only for abuse detection and safety compliance.

### Regional Exception

> In the **EEA, Switzerland, and UK**, the strict paid-tier data privacy terms apply to
> **all services, including the free tier**. Free-tier data is NOT used to train models
> in these regions.

> Source: Gemini API Additional Terms of Service (ai.google.dev/gemini-api/terms),
> accessed 2026-11-17

### Impact on This Project

This project generates video scripts (creative content, not sensitive PII). The free
tier data usage is **acceptable for development and testing**. No `.env` or secret
content is sent to the LLM. If content confidentiality becomes a concern, link a Cloud
Billing account to switch to paid-tier privacy terms.

---

## Q5: Free Tier Availability in Vietnam

### Yes — Vietnam is Supported

> Vietnam is included in the official list of supported countries and territories where
> both Google AI Studio and the Gemini API (including its free tier) are available.  
> — ai.google.dev/gemini-api/docs/available-regions, accessed 2026-11-17

Developers in Vietnam can:
- Sign up for Google AI Studio
- Generate API keys
- Access free-tier models (Flash variants)

### Potential Issues

If encountering `400 USER_LOCATION_NOT_SUPPORTED` or `403 Permission Denied` from
Vietnam, common causes are:
- VPN/proxy routing traffic through unsupported regions
- VPS/cloud with IP geolocated outside supported regions
- Google's automated security filters flagging network traffic

**Note:** The Oracle Always Free A1 instance (plan §4) may have an IP geolocated outside
Vietnam. If running the pipeline from Oracle Cloud, verify the instance's IP is not
blocked. Use a direct Vietnamese ISP connection for initial API key creation.

---

## Kết luận

### Q1: Tình trạng model và rate limit miễn phí

- **`gemini-3.8-flash`** và **`gemini-3.5-flash-lite`** đều đã **GA** và có **free tier**.
- Rate limit miễn phí **không được công bố cố định** trong tài liệu chính thức — Google quản lý động theo project. Cần kiểm tra tại `aistudio.google.com/rate-limit` sau khi tạo API key.
- Với nhu cầu dự án (3–4 video/tuần, mỗi video ~2–3 lần gọi LLM), free tier nhiều khả năng đủ nhưng cần xác nhận RPD thực tế.

### Q2: Structured output với JSON Schema

- **Có hỗ trợ đầy đủ.** Dùng `responseMimeType: "application/json"` + `responseJsonSchema` (truyền output của `zod-to-json-schema`).
- API **đảm bảo** output tuân thủ cấu trúc schema nhờ **constrained decoding** (token state machine).
- Hỗ trợ: `object`, `array`, `string`, `integer`, `number`, `boolean`, `null`, `anyOf`, `$ref`, `enum`, `required`, `additionalProperties`, `minimum`/`maximum`, `minItems`/`maxItems`.
- **Không enforce ở decode time:** `minLength`, `maxLength`, `pattern`, `uniqueItems` → validate bằng Zod ở application code.
- **Không cần fallback `json_object`** cho Gemini — cả hai model đều hỗ trợ schema nghiêm ngặt.

### Q3: List models qua API

- `GET https://generativelanguage.googleapis.com/v1beta/models?key={API_KEY}`
- JS/TS SDK: `client.models.list()`
- Dùng được cho health check khi khởi động theo yêu cầu §7.2.

### Q4: Điều khoản sử dụng dữ liệu

- **Free tier:** Google **CÓ** dùng prompt/response để cải thiện sản phẩm. Human reviewer có thể đọc nội dung.
- **Paid tier:** Google **KHÔNG** dùng dữ liệu để train model.
- **Ngoại lệ:** Ở EEA/Thụy Sĩ/UK, free tier cũng được bảo vệ như paid tier.
- Với dự án này (tạo script video, không gửi dữ liệu nhạy cảm), free tier **chấp nhận được**.

### Q5: Khả dụng tại Việt Nam

- **Có.** Việt Nam nằm trong danh sách quốc gia được hỗ trợ cả Google AI Studio và Gemini API (kể cả free tier).
- Lưu ý: Oracle Cloud instance có thể có IP ngoài Việt Nam — cần kiểm tra xem có bị block không.

---

## Checklist cập nhật plan-v3.md

- [ ] Điền `LLM_PROVIDER_2=gemini` vào §15
- [ ] Chọn model mặc định: `gemini-3.5-flash-lite` (tiết kiệm, RPD cao hơn) hoặc `gemini-3.8-flash` (chất lượng cao hơn)
- [ ] Cập nhật §7.2: Gemini hỗ trợ schema nghiêm ngặt → không cần fallback `json_object`
- [ ] Cập nhật §16: đánh dấu "Giới hạn tốc độ tier free của nhà cung cấp thứ hai" = động, kiểm tra tại dashboard
- [ ] Thêm `zod-to-json-schema` vào dependencies
- [ ] Kiểm tra IP Oracle Cloud instance có bị Gemini API block không

