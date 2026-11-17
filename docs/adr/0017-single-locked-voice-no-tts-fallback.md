# 0017. Single Locked Azure Voice Across the Experiment; No TTS Fallback Built in Phase 1
(Một giọng Azure cố định trong suốt thí nghiệm; không xây TTS dự phòng ở Giai đoạn 1)

Status: accepted

## Context & Decision (Bối cảnh & Quyết định)

Plan §8 describes edge-tts and Piper as fallbacks behind `ALLOW_TTS_FALLBACK=false`. Switching voices mid-experiment would confound retention metrics across Experiment Videos (the same reasoning ADR-0006 applies to the disclosure flag), edge-tts is unofficial and may only return sentence-level timings that would require a word-timing interpolation algorithm for karaoke captions, and under ADR-0014 an Azure outage only parks the video in `FAILED_TTS` without losing the approved script (Đổi giọng giữa thí nghiệm gây nhiễu số liệu giữ chân như lý do của ADR-0006; edge-tts không chính thức và có thể chỉ trả mốc theo câu nên phải viết thuật toán nội suy; theo ADR-0014, Azure lỗi chỉ làm video vào `FAILED_TTS` mà không mất kịch bản đã duyệt).

We decide that all 30 Experiment Videos use one Azure neural voice locked in Phase 0, and Phase 1 implements only the Azure provider behind a `TtsProvider` interface; edge-tts and Piper are not built, and `tts_provider` is still recorded per video (Cả 30 Experiment Video dùng một giọng Azure khóa ở Giai đoạn 0; Giai đoạn 1 chỉ cài Azure sau interface `TtsProvider`, không xây edge-tts hay Piper, vẫn ghi `tts_provider` cho từng video).
