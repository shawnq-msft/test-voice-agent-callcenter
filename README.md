# test-voice-agent-callcenter

Reproducible TypeScript benchmark harness for evaluating **Azure AI Speech Voice Live** (`@azure/ai-voicelive`) against real-world call-center voice recordings and videos across two complementary suites:

1. **Dual Voice Live (`dual-voicelive`)** — Two independent Azure Voice Live sessions conversing in real time (1x paced 24kHz PCM16 audio): the tested business Agent (`gpt-realtime-2.1` + `zh-CN-Xiaoke:DragonHDFlashLatestNeural`) vs a persona-driven Customer simulator (`gpt-realtime-mini` + `zh-CN-Yunjie:DragonHDFlashLatestNeural`), covering 13 unscripted scenarios (`TC-01`–`TC-13`, automotive outbound + housekeeping follow-up).
2. **Agent vs Human Recording (`human-recording`)** — Real human customer audio turns clipped directly from original call recordings/videos (`HR-01`–`HR-07`, including pure 8kHz PSTN telephony audio and real 1.0s–2.2s human mid-turn pauses) streamed at 1x real time into Azure Voice Live.

Both suites compute exact **6-category Token Pricing** (`Agent Total USD` and `Agent USD/min`), record aligned **stereo 24kHz WAVs** (`Left = Agent audible output`, `Right = Customer/Human input`), and capture full `events.jsonl` logs for overlap and barge-in forensics.

## Project Structure

- `src/dual-runner.ts` — Dual Voice Live real-time audio bridge, unconditional barge-in flush, tool-call cancellation guards, dynamic playback wait.
- `src/voicelive-runner.ts` — Single-session runner for `human-recording` (and `scripted-tts`) playback with intra-turn pause-window premature-barge-in detection.
- `src/pricing.ts` — 6-category token accumulator (uncached/cached text & audio input, text & audio output) and `Agent Total USD` / `Agent USD/min` calculator.
- `src/tools.ts` — 6 local deterministic business Mock Tools (`query_vehicle_catalog`, `check_appointment_slot`, `book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`, `assign_housekeeping_advisor`).
- `src/audio.ts` & `src/postprocess.ts` — WAV reader, `SimulatedPlaybackQueue` with millisecond barge-in buffer flush, stereo timeline WAV renderer, and 16kHz mono post-processor (18dB SNR white noise + ambient mouse clicks).
- `src/evaluator.ts` & `src/report.ts` — Case evaluator, summary statistics, CSV/JSON exporter, and Markdown report generator.
- `cases/` — Unscripted v2 test cases (`tianrun_cases.json`, `human_recording_cases.json`, CSV exports, and 26-call source inventory).
- `docs/` — Comparison reports (`comparison_report.md`, `human_recording_report.md`, `video_casebook.md`).
- `runs/` — Local evidence runs (`tianrun_dual_v2_yunjie_20261209`, `human_recording_20261209`) with per-call `recording_stereo.wav`, `events.jsonl`, `result.json`, `summary.json`, and `results.csv`.

## Quick Start & Commands

```powershell
# Offline validation (no Azure calls)
npm run typecheck
npm test
npm run build

# Suite 1: Dual Voice Live smoke & full run (13 cases x 3 repeats)
npm run cli -- smoke --mode dual-voicelive --case TC-02 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural
npm run cli -- run --mode dual-voicelive --run my_dual_run --repeats 3 --concurrency 3 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural

# Suite 2: Voice Live vs Human Recording (7 scenarios x 3 repeats)
npm run cli -- run --mode human-recording --run my_human_run --repeats 3 --concurrency 3 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural

# Post-process stereo recordings to 16kHz mono with 18dB white noise & mouse clicks
npm run cli -- postprocess --run tianrun_dual_v2_yunjie_20261209 --snr-db 18 --rate 16000
npm run cli -- postprocess --run human_recording_20261209 --snr-db 18 --rate 16000

# Recompute report & CSV from saved artifacts
npm run cli -- report --mode dual-voicelive --run tianrun_dual_v2_yunjie_20261209
npm run cli -- report --mode human-recording --run human_recording_20261209
```

## Reusable Agent Skill

The end-to-end 6-stage benchmarking methodology is saved as a reusable user-level Copilot skill at:

`C:\Users\shawnq\.copilot\skills\voice-agent-benchmark\SKILL.md`
