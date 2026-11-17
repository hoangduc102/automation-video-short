# 0003. Gemini as Second LLM Provider, Cross-Family Verification, and Batched Verify/Policy Calls
(Gemini làm nhà cung cấp LLM thứ hai, Kiểm chứng chéo theo họ model và Gộp lệnh gọi Verify/Policy)

Status: accepted

## Context & Decision (Bối cảnh & Quyết định)

1. **Gemini API as `LLM_PROVIDER_2` (Gemini API làm nhà cung cấp LLM thứ hai):**
   `LLM_PROVIDER_2` is Gemini API with `LLM_PROVIDER_2_MODEL=gemini-3.5-flash-lite` (GA, free tier, lowest cost, highest RPD) and `gemini-3.8-flash` available as a higher-quality alternative (`LLM_PROVIDER_2` là Gemini API với model mặc định `gemini-3.5-flash-lite` — GA, free tier, chi phí thấp nhất, RPD cao nhất — và `gemini-3.8-flash` làm lựa chọn chất lượng cao hơn). `gemini-2.5-flash` is deprecated and auto-routes to `gemini-3.5-flash-lite` from 2026-12-01 per Google's deprecation schedule (`gemini-2.5-flash` đã deprecated, tự chuyển sang `gemini-3.5-flash-lite` từ 01/12/2026). Both models support strict JSON Schema via `responseJsonSchema` with constrained decoding, so the `json_object` + Zod fallback path in §7.2 is not needed for Gemini (Cả hai model đều hỗ trợ JSON Schema nghiêm ngặt qua `responseJsonSchema` với constrained decoding nên không cần fallback `json_object` cho Gemini). At startup the pipeline lists models via `GET /v1beta/models` and fires a test request against the configured model, mirroring the Groq health check (Khi khởi động, pipeline liệt kê model qua API và gọi thử một request theo schema, giống cách kiểm tra Groq).

   **Free tier data usage:** Google uses prompts and responses from unpaid services to improve products; human reviewers may read content (Google dùng prompt/response từ dịch vụ miễn phí để cải thiện sản phẩm; reviewer có thể đọc nội dung). This is acceptable because prompts contain only public source text and generated scripts; the project convention is to **never send secrets or personal data in prompts** (Chấp nhận được vì prompt chỉ chứa văn bản nguồn công khai và kịch bản; quy ước dự án: không bao giờ đưa bí mật hay dữ liệu cá nhân vào prompt).

2. **Cross-Family Verification (Kiểm chứng chéo theo họ model):**
   Each model carries a `family` attribute (`gpt-oss` for Groq models, `gemini` for Google models) (Mỗi model mang thuộc tính `family`). The verifier (`verify` and `policy` purposes) selects from a priority list in config and **must differ in family** from the model that generated the script (Verifier chọn theo thứ tự ưu tiên trong cấu hình và phải khác `family` so với model đã sinh kịch bản):
   - Script by `gpt-oss-120b` (family `gpt-oss`) → verify/policy by `gemini-3.5-flash-lite` (family `gemini`) first.
   - If no cross-family model is available: fall back to a same-family but **different model** and display a warning "verifier không độc lập" at Gate 1 (Nếu không có model khác family: dùng model cùng family nhưng khác model và hiện cảnh báo ở Cổng 1).
   - Never use the exact same model that generated the script (Không bao giờ dùng đúng model đã sinh kịch bản).
   - If no verifier is available at all: `FAILED_LLM` (fail closed), do not send to Gate 1 (Không có verifier nào hoạt động: `FAILED_LLM`, không gửi lên Cổng 1).
   - Independence is determined from `llm_calls` records; no extra column needed (Tính độc lập dựa trên bảng `llm_calls`, không thêm cột).

3. **Exactly Two Batched Verification Calls (Đúng 2 lệnh gọi cho mỗi lần kiểm chứng):**
   After Layer 1 code checks and regex policy checks pass 100%, Layer 2 runs exactly two LLM calls (Sau khi Lớp 1 bằng code và regex chính sách đạt 100%, Lớp 2 chạy đúng 2 lệnh gọi LLM):
   - **`verify`** (1 call): all claims with `source_quote` and surrounding context from the snapshot; returns `{claim_id, supported, mismatch, note}[]`. The code validates that the returned `claim_id` set exactly matches the sent set (no missing, no duplicates, no unknown); a mismatch counts as a failed attempt (max 3 retries) (`verify` nhận toàn bộ claim kèm `source_quote` và đoạn văn bản quanh trích dẫn; trả mảng kết quả; code kiểm tra tập `claim_id` trả về phải khớp đúng tập đã gửi, sai thì tính một lần thử lại, tối đa 3 lần).
   - **`policy`** (1 call): title, hook, full narration, description, tags; checks for financial/medical/legal advice, unsubstantiated attributions, and misleading hooks (`policy` nhận title, hook, lời đọc, description và tags; kiểm tra lời khuyên tài chính/y tế/pháp lý, quy kết thiếu nguồn và hook gây hiểu lầm).
   Each call is recorded in `llm_calls` with `purpose = 'verify'` or `'policy'` (Mỗi lệnh gọi ghi vào `llm_calls`).

   **Rationale for batching:** reduces latency when the operator presses Edit at Gate 1 and keeps prompts focused (one for factual accuracy, one for policy compliance). RPM is not the driver—volume is only a few videos per week (Lý do gộp: giảm độ trễ khi bấm Sửa ở Cổng 1 và giữ prompt tập trung; RPM không phải lý do vì khối lượng chỉ vài video mỗi tuần).

4. **Script Generation Fallback Order (Thứ tự dự phòng khi sinh kịch bản):**
   Brief and script generation: `GROQ_MODEL` (`gpt-oss-120b`) → `LLM_PROVIDER_2_MODEL` (`gemini-3.5-flash-lite`) → `GROQ_FALLBACK_MODEL` (`gpt-oss-20b`). Gate 1 always displays the actual model that produced the approved script (Sinh brief và script: `GROQ_MODEL` → `LLM_PROVIDER_2_MODEL` → `GROQ_FALLBACK_MODEL`; Cổng 1 luôn hiển thị model thực sinh ra kịch bản được duyệt).

## Considered Options (Các phương án đã xem xét)

- **`gemini-2.5-flash`**: Deprecated, auto-routes to `gemini-3.5-flash-lite` from 2026-12-01. Access restricted for new projects per Google Deprecations page (22/10/2026). Rejected (Bị loại vì deprecated).
- **Same-family-only verification** (e.g. `gpt-oss-120b` writes, `gpt-oss-20b` checks): Models may share reasoning biases. Acceptable only as last-resort fallback with explicit warning (Chỉ chấp nhận khi không còn lựa chọn khác, kèm cảnh báo).
- **Per-claim individual LLM calls**: Would produce 5–8 calls per script, increasing latency during Gate 1 edits. Rejected in favor of single batched `verify` call (Bị loại vì tăng độ trễ khi sửa ở Cổng 1).

## Sources (Nguồn)

- [docs/research/gemini-provider2.md](../research/gemini-provider2.md) — research conducted 2026-11-17

