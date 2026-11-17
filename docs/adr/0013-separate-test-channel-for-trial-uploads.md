# 0013. Separate Test Channel for All Trial Uploads with a Channel ID Guard
(Kênh thử riêng cho mọi lần upload thử, kèm chốt kiểm tra Channel ID)

Status: accepted

## Context & Decision (Bối cảnh & Quyết định)

Phase 0 and the Phase 1 upload tests (four resumable interruption scenarios and uploads-playlist propagation delay, ADR-0005) require many throwaway uploads, including at least one non-private upload. Under ADR-0012 the first public upload on the real channel is Experiment Video 1, so trial uploads there would either collide with that definition or pollute the uploads playlist that Channel Reconciliation scans (Giai đoạn 0 và kiểm thử upload ở Giai đoạn 1 cần nhiều lần upload thử, có cả upload không private; theo ADR-0012, video công khai đầu tiên trên kênh thật là Experiment Video 1, nên upload thử trên kênh thật sẽ đụng định nghĩa này hoặc làm bẩn playlist uploads mà bước đối chiếu kênh quét).

We decide that every trial upload goes to a dedicated Test Channel (a Brand Account under the same Google account), authorized through the **same single** Google Cloud project with its own OAuth token file (e.g. `oauth_token.test.json`); the Production Channel receives only Experiment Videos (Mọi upload thử đi lên một Test Channel riêng, là Brand Account dưới cùng tài khoản Google, dùng **chung một** project Google Cloud với file token OAuth riêng; Production Channel chỉ nhận Experiment Video). Before any `videos.insert`, the uploader resolves the channel of the loaded token (`channels.list(mine=true)`) and compares it with the configured expected channel ID; on mismatch it fails closed and alerts Telegram (Trước mọi `videos.insert`, uploader lấy channel của token đang nạp và so với channel ID cấu hình; lệch thì dừng theo fail closed và báo Telegram). Every real upload, including to the Test Channel, still requires the operator's explicit permission per `AGENTS.md` (Mọi upload thật, kể cả lên Test Channel, vẫn cần người vận hành cho phép theo `AGENTS.md`).

## Considered Options (Các phương án đã xem xét)

- **Real channel with private/unlisted-only trials deleted afterwards:** fewer moving parts, but one misconfiguration publishes a test video publicly as Experiment Video 1, and reconciliation tests run against a playlist mixed with throwaway uploads. Rejected (Dùng kênh thật, chỉ upload private/unlisted rồi xóa: ít thành phần hơn nhưng một lỗi cấu hình là video thử thành public, và bước đối chiếu chạy trên playlist lẫn video rác; bị loại).
- **A second Google Cloud project for the Test Channel:** rejected because the YouTube API guidance forbids using multiple projects for the same service (Project Google Cloud thứ hai: bị loại vì hướng dẫn YouTube API cấm dùng nhiều project cho cùng một dịch vụ).
