# 0016. Wikipedia via REST API, Non-Wikipedia Sources via Operator-Curated Excerpts
(Wikipedia lấy qua REST API, nguồn ngoài Wikipedia lấy bằng trích đoạn do người vận hành tuyển)

Status: accepted

## Context & Decision (Bối cảnh & Quyết định)

Layer 1 requires every `source_quote` to be a substring of a Source Snapshot, so snapshot text quality directly decides whether claims pass. Only Wikipedia offers clean text with a revision ID; company documents and open-access research are often PDFs, boilerplate-heavy or JS-rendered HTML, or bot-blocked, and a generic extractor would produce noisy snapshots (Lớp 1 yêu cầu `source_quote` là chuỗi con của snapshot nên chất lượng văn bản quyết định claim đạt hay trượt; chỉ Wikipedia có văn bản sạch kèm revision ID, còn nguồn khác thường là PDF, HTML nhiều rác hoặc chặn bot).

For Phase 1, Wikipedia sources are fetched automatically through the Wikipedia REST API (with revision ID), while every non-Wikipedia source is an operator-curated excerpt file in git (e.g. `topics/sources/<slug>/<n>.md`) carrying the original URL, access date, and page/section locator; its file content becomes the Source Snapshot text, still immutable with a `content_hash` per ADR-0002 (Ở Giai đoạn 1, nguồn Wikipedia lấy tự động qua REST API kèm revision ID; mọi nguồn ngoài Wikipedia là file trích đoạn do người vận hành dán vào git, ghi URL gốc, ngày truy cập và vị trí trang/mục; nội dung file trở thành văn bản snapshot, vẫn bất biến và có `content_hash` theo ADR-0002). Excerpts are kept to the passages needed for claims, not full documents (Trích đoạn chỉ giữ đoạn cần cho claim, không chép cả tài liệu).

**Clarification (19/11/2026, operator decision):** "Wikipedia REST API" means Wikipedia's official API, concretely the MediaWiki Action API (`action=query` with TextExtracts `explaintext` plus `revisions`): the REST endpoints return only HTML or a summary, while Layer 1 needs clean full-article plain text. The adapter follows redirects and returns the canonical title, so `topics sync` reports a renamed article as a broken source; an article shorter than 1,500 characters is reported as too short (Làm rõ ngày 19/11/2026, người vận hành chốt: "Wikipedia REST API" nghĩa là API chính thức của Wikipedia, cụ thể là MediaWiki Action API với TextExtracts `explaintext` kèm `revisions`, vì endpoint REST chỉ trả HTML hoặc tóm tắt còn Lớp 1 cần văn bản thuần của cả bài; adapter đi theo redirect và trả tiêu đề chuẩn để `topics sync` báo bài bị đổi tên là nguồn hỏng; bài ngắn hơn 1.500 ký tự bị báo là quá ngắn).

## Considered Options (Các phương án đã xem xét)

- **Generic automatic extractor (Readability for HTML, pdf-parse for PDF):** deferred to Phase 3; extraction noise and bot blocking make Layer 1 substring checks unreliable (Bộ trích xuất tự động: hoãn sang Giai đoạn 3 vì nhiễu và bị chặn làm kiểm tra chuỗi con kém tin cậy).
- **Wikipedia only for the MVP:** rejected because §6.2 prefers primary research and official reports over summaries (Chỉ dùng Wikipedia: bị loại vì §6.2 ưu tiên nguồn gốc hơn bài tổng hợp).
