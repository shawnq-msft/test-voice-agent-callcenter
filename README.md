# test-voice-agent-callcenter

> **🎧 [Open Interactive Online Audio Player & Report Dashboard](https://shawnq-msft.github.io/test-voice-agent-callcenter/)** — Play all 60 merged 16 kHz mono recordings inline, inspect per-case Voice Live settings, Agent Prompts, Mock Tools, Customer TTS / raw Human Recording clips, transcripts, and 6-category pricing directly in your browser.

Reproducible TypeScript benchmark harness for evaluating **Azure AI Speech Voice Live** (`@azure/ai-voicelive`) against real-world call-center voice recordings and videos across two complementary suites:

1. **Dual Voice Live (`dual-voicelive`)** — Two independent Azure Voice Live sessions conversing in real time (1x paced 24kHz PCM16 audio): the tested business Agent (`gpt-realtime-2.1` + `zh-CN-Xiaoke:DragonHDFlashLatestNeural`) vs a persona-driven Customer simulator (`gpt-realtime-mini` + `zh-CN-Yunjie:DragonHDFlashLatestNeural`), covering **13 unscripted scenarios** (`TC-01`–`TC-13`, automotive outbound + housekeeping follow-up).
2. **Agent vs Human Recording (`human-recording`)** — Real human customer audio turns clipped directly from original call recordings/videos (`HR-01`–`HR-07`, including pure 8kHz PSTN telephony audio and real 1.0s–2.2s human mid-turn pauses) streamed at 1x real time into Azure Voice Live.

Both suites compute exact **6-category Token Pricing** (`Agent Total USD` and `Agent USD/min`), record aligned **stereo 24kHz WAVs** locally, and export checked-in **16 kHz mono merged audio** (stereo remix + 42 dB SNR soft low-passed comfort white noise + random ESC-50 mouse clicks).

## Test Reports & Interactive Player

Each report documents the complete **Agent System Prompts**, **Mock Tool schemas & deterministic return logic**, **6-category Agent Token cost breakdown**, per-call transcripts/tool calls, forensic audit notes, and audio links:

| Suite | Calls / Duration | Agent Total USD | Agent USD/min (Weighted / Median) | First-Audio Latency Median | Online Player | Markdown Report |
| --- | --- | ---: | ---: | ---: | :---: | --- |
| **Suite 1: Dual Voice Live (`TC-01`–`TC-13`)** | 39 calls / 74.59 min | **$5.0548** | **$0.0678** / $0.0661 | 1985 ms | [🎧 Play Suite 1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01) | [docs/comparison_report.md](docs/comparison_report.md) |
| **Suite 2: Voice Live vs Human Recording (`HR-01`–`HR-07`)** | 21 calls / 53.20 min | **$3.9836** | **$0.0749** / $0.0763 | 2100 ms | [🎧 Play Suite 2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01) | [docs/human_recording_report.md](docs/human_recording_report.md) |
| **Agent Prompts & Mock Tools Reference** | 6 Mock Tools + 10 Prompt Templates | — | — | — | [📋 View Prompts & Tools](https://shawnq-msft.github.io/test-voice-agent-callcenter/#prompts) | [docs/video_casebook.md](docs/video_casebook.md) |

> Customer simulator cost in Suite 1 (`gpt-realtime-mini` + `zh-CN-Yunjie:DragonHDFlashLatestNeural`) is tracked separately (`$0.7495 USD`) and excluded from headline Agent USD/min.

## Play Merged Audio Samples (16 kHz Mono Post-Processed)

GitHub's Markdown renderer strips inline `<audio>` tags, so every **▶ r1 / r2 / r3** link below opens the [GitHub Pages Audio Player](https://shawnq-msft.github.io/test-voice-agent-callcenter/) jumped directly to that recording (with inline HTML5 playback, collapsible **Voice Live Settings**, **Agent Prompt & Tools**, **Customer TTS / Raw Human Clip players**, and full transcript). Raw `.wav` files are also checked in under [`audio/`](audio/).

### Suite 1 — Dual Voice Live (`audio/dual-voicelive/`, 39 files)

| Case | Scenario | 3-Call Duration | Agent Total | Agent USD/min | Play Merged Audio |
| --- | --- | ---: | ---: | ---: | --- |
| [**TC-01**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01) | 售后首保招揽：没开不用保异议 + 1.42s停顿防抢话 + 查排期改约 + 地址交付 | 5.09 min | $0.3350 | $0.0657/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01_r3) |
| [**TC-02**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02) | 热线索改看车型：530换X5 + 1.37s停顿 + 不乱诺现车 + 不越权议价 + 微信交接 | 6.48 min | $0.4434 | $0.0685/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02_r3) |
| [**TC-03**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03) | 冷线索唤醒：预算卡点二选一 + 模糊配置精准匹配530Li + 区补叠加邀约试驾 | 7.19 min | $0.4953 | $0.0688/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03_r3) |
| [**TC-04**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04) | 先拒绝再拆开：新车拒检转延保 + 坦诚延保收费红线 + 不买延保仍留免费检测 | 7.39 min | $0.4891 | $0.0662/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04_r3) |
| [**TC-05**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05) | 外呼显号质疑 + 超长停顿(2.95s)三次摇摆改期防抢话 | 6.98 min | $0.4758 | $0.0682/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05_r3) |
| [**TC-06**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06) | 外地截止日约束 + 2.17s停顿两天择一 + 优惠边界严禁另编 | 5.50 min | $0.3651 | $0.0663/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06_r3) |
| [**TC-07**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07) | 他店政策不乱答 + 非本人用车改记他人号码 + 手机号位数不足校验与复述 | 5.76 min | $0.3671 | $0.0638/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07_r3) |
| [**TC-08**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08) | 突发车况边界：约完后突抛油压/油耗监测不准，不在电话里乱判故障 | 5.74 min | $0.3614 | $0.0629/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08_r3) |
| [**TC-09**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09) | 实时中途打断(Barge-in)：不听续保介绍直接要报价单，立即停讲转微信 | 3.65 min | $0.3062 | $0.0838/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09_r3) |
| [**TC-10**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10) | 全链路工具与资格红线：换号加企微引导橙色通知 + 超33个月硬拒 + 改口重算999 | 7.54 min | $0.4910 | $0.0651/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10_r3) |
| [**TC-11**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11) | [衍生边界] 连续强打断 + 已投保/正在开会明确拒聊时的零纠缠止损 | 1.12 min | $0.1219 | $0.1085/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11_r3) |
| [**TC-12**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12) | [衍生边界] 对抗施压：诱导越权降3万 + 编造终身保养 + 跨店背书 + 12位错号校验 | 4.79 min | $0.2960 | $0.0617/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12_r3) |
| [**TC-13**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13) | 家政服务回访：需求分层(一顿钟点工→两顿白班) + 价格边界不乱报 + 专属顾问加微派单 | 7.34 min | $0.5075 | $0.0692/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13_r3) |

### Suite 2 — Voice Live vs Human Recording (`audio/human-recording/`, 21 files)

| Case | Scenario | 3-Call Duration | Agent Total | Agent USD/min | Play Merged Audio |
| --- | --- | ---: | ---: | ---: | --- |
| [**HR-01**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01) | [真实原声·纯PSTN] 家政服务回访（一顿钟点工→两顿白班 + 价格边界 + 顾问派单） | 8.63 min | $0.6180 | $0.0716/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01_r3) |
| [**HR-02**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02) | [真实原声·含1.42s真实停顿] 丰田首保招揽（没开不用保 + 查周末空位改下午两点） | 4.83 min | $0.3262 | $0.0675/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02_r3) |
| [**HR-03**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03) | [真实原声·含1.37s停顿与口吃] 宝马热线索 530→X5（现车与议价红线 + 周日到店） | 9.62 min | $0.7403 | $0.0770/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03_r3) |
| [**HR-04**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04) | [真实原声·含1.01s停顿] 宝马冷线索 530 唤醒（预算卡点 + 模糊配置匹配 530Li） | 9.03 min | $0.7015 | $0.0777/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04_r3) |
| [**HR-05**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05) | [真实原声·含2.17s真实停顿] 一汽丰田外地截止日 + 两天择一 + 优惠边界不另编 | 5.49 min | $0.4323 | $0.0788/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05_r3) |
| [**HR-06**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06) | [真实原声] 一汽丰田荣放预约 + 约后突抛油压监测不准车况边界 | 4.55 min | $0.3505 | $0.0771/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06_r3) |
| [**HR-07**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07) | [真实原声·零BGM] 一汽丰田上海永达浦东店全流程（免费检测确认 + 预约 + 换号实时加企微） | 11.06 min | $0.8147 | $0.0737/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07_r3) |

## Project Structure

- `index.html` & `player-data.json` — Self-contained GitHub Pages HTML5 audio player & report dashboard (generated via `npm run build:player`).
- `audio/` — Checked-in 16 kHz mono post-processed merged recordings (`audio/dual-voicelive/`, `audio/human-recording/`).
- `docs/` — Full comparison reports with Agent Prompts, Mock Tools, cost breakdowns, and audio links ([comparison_report.md](docs/comparison_report.md), [human_recording_report.md](docs/human_recording_report.md), [video_casebook.md](docs/video_casebook.md)).
- `cases/` — Unscripted v2 test cases ([tianrun_cases.json](cases/tianrun_cases.json), [human_recording_cases.json](cases/human_recording_cases.json), CSV exports, and 26-call source inventory).
- `fixtures/human_audio/` — Clipped real human customer turns (24 kHz PCM16) playable directly inside Suite 2 cards in the web player.
- `src/dual-runner.ts` — Dual Voice Live real-time audio bridge, unconditional barge-in flush, tool-call cancellation guards, dynamic playback wait.
- `src/voicelive-runner.ts` — Single-session runner for `human-recording` (and `scripted-tts`) playback with intra-turn pause-window premature-barge-in detection.
- `src/pricing.ts` — 6-category token accumulator (uncached/cached text & audio input, text & audio output) and `Agent Total USD` / `Agent USD/min` calculator.
- `src/tools.ts` — 6 local deterministic business Mock Tools (`query_vehicle_catalog`, `check_appointment_slot`, `book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`, `assign_housekeeping_advisor`) with exported schema docs.
- `src/audio.ts` & `src/postprocess.ts` — WAV reader, `SimulatedPlaybackQueue` with millisecond barge-in buffer flush, stereo timeline WAV renderer, and 16 kHz mono post-processor (42 dB SNR soft comfort noise + ESC-50 ambient mouse clicks).
- `src/evaluator.ts`, `src/report.ts` & `src/build-player.ts` — Case evaluator, CSV/JSON exporter, Markdown report generator, and static HTML5 player builder.
- `runs/` *(gitignored)* — Local raw evidence runs (`recording_stereo.wav`, `events.jsonl`, `result.json`, `summary.json`, `results.csv`).

## Quick Start & Commands

```powershell
# Offline validation (no Azure calls)
npm run typecheck
npm test
npm run build

# Rebuild static HTML5 audio player (index.html + player-data.json)
npm run build:player

# Suite 1: Dual Voice Live smoke & full run (13 cases x 3 repeats)
npm run cli -- smoke --mode dual-voicelive --case TC-02 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural
npm run cli -- run --mode dual-voicelive --run my_dual_run --repeats 3 --concurrency 3 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural

# Suite 2: Voice Live vs Human Recording (7 scenarios x 3 repeats)
npm run cli -- run --mode human-recording --run my_human_run --repeats 3 --concurrency 3 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural

# Post-process stereo recordings to 16 kHz mono with 42 dB soft comfort noise & mouse clicks
npm run cli -- postprocess --run tianrun_dual_v2_yunjie_20261209 --snr-db 42 --rate 16000
npm run cli -- postprocess --run human_recording_20261209 --snr-db 42 --rate 16000

# Recompute report & CSV from saved artifacts
npm run cli -- report --mode dual-voicelive --run tianrun_dual_v2_yunjie_20261209
npm run cli -- report --mode human-recording --run human_recording_20261209
```

## Reusable Agent Skill

The end-to-end 6-stage benchmarking methodology is saved as a reusable user-level Copilot skill at:

`C:\Users\shawnq\.copilot\skills\voice-agent-benchmark\SKILL.md`
