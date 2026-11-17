# YouTube Shorts Automation

Nguồn sự thật: docs/plan-v3.md.

- Trả lời tôi bằng tiếng Việt; code, tên biến, commit, docs viết bằng tiếng Anh adr viết bằng tiếng anh nhưng có kèm mở ngoặc bản dịch tiếng việt.
- Không đọc, ghi hay commit .env và data/secrets/.
- Không upload lên YouTube thật khi chưa được tôi cho phép.
- Mỗi lần chỉ làm một ticket; hỏi trước khi đổi quyết định trong plan.
- Trích dẫn trong docs/research phải sao chép nguyên văn từ trang; không tìm thấy thì ghi ‘không tìm thấy’, không diễn đạt lại thành câu trích.

## Agent skills

### Issue tracker

Issues and specs live as local markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical triage roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
