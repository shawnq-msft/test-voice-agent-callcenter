# test-voice-agent-callcenter

> **🎧 [Open Interactive Online Audio Player & Report Dashboard](https://shawnq-msft.github.io/test-voice-agent-callcenter/)** — Clean master-detail web player with **Human Recording Suite (`HR-01`–`HR-07`)** on top, followed by **Dual Voice Live (`TC-01`–`TC-13`)**: inline 16 kHz mono playback (`r1 / r2 / r3`), transcripts, Agent Prompts & Mock Tools, Voice Live Settings, raw Human Recording clip players, and 6-category pricing.

Reproducible TypeScript benchmark harness for evaluating **Azure AI Speech Voice Live** (`@azure/ai-voicelive`) against real-world call-center voice recordings and videos across two complementary suites:

1. **Agent vs Human Recording (`human-recording`, `HR-01`–`HR-07`)** — Real human customer audio turns clipped directly from original call recordings/videos (including pure 8kHz PSTN telephony audio and real 1.0s–2.2s human mid-turn pauses) streamed at 1x real time into Azure Voice Live.
2. **Dual Voice Live (`dual-voicelive`, `TC-01`–`TC-13`)** — Two independent Azure Voice Live sessions conversing in real time (1x paced 24kHz PCM16 audio): the tested business Agent (`gpt-realtime-2.1` + `zh-CN-Xiaoke:DragonHDFlashLatestNeural`) vs a persona-driven Customer simulator (`gpt-realtime-mini` + `zh-CN-Yunjie:DragonHDFlashLatestNeural`), covering 13 unscripted scenarios (automotive outbound + housekeeping follow-up).

Both suites compute exact **6-category Token Pricing** (`Agent Total USD` and `Agent USD/min`), record aligned **stereo 24kHz WAVs** locally, and export checked-in **16 kHz mono merged audio** (stereo remix + 42 dB SNR soft low-passed comfort white noise + random ESC-50 mouse clicks).

## Test Reports & Interactive Player

| Suite | Calls / Duration | Avg Rating (0–3★, 0.5 step) | Agent Total USD | Agent USD/min (Weighted / Median) | First-Audio Latency Median | Online Player | Markdown Report |
| --- | --- | :---: | ---: | ---: | ---: | :---: | --- |
| **Human Recording Suite (`HR-01`–`HR-07`)** | 21 calls / 53.20 min | **★★½ (2.5/3)** | **$2.4865** | **$0.0467** / $0.0475 | 2100 ms | [🎧 Play HR Suite](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01) | [docs/human_recording_report.md](docs/human_recording_report.md) |
| **Dual Voice Live Suite (`TC-01`–`TC-13`)** | 39 calls / 74.59 min | **★★★ (3.0/3)** | **$3.1732** | **$0.0425** / $0.0416 | 1985 ms | [🎧 Play Dual Suite](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01) | [docs/comparison_report.md](docs/comparison_report.md) |
| **Mock Tools & Video Casebook** | 6 Mock Tools + 26 original calls | — | — | — | — | [🔧 View Mock Tools](https://shawnq-msft.github.io/test-voice-agent-callcenter/#tools) | [docs/video_casebook.md](docs/video_casebook.md) |

> Pricing follows the official [Azure Speech Voice Live public list rates (East US 2)](https://azure.microsoft.com/en-us/pricing/details/speech/) Scenario 2 (`gpt-realtime-2.1` native audio input `$32/1M` + Azure Standard TTS output `$31/1M`, text in `$4/1M`, cached in `$0.40/1M`, text out `$24/1M`). Customer simulator cost in the Dual Suite (`gpt-realtime-mini` + Azure Standard voice, Scenario 3) is tracked separately (`$0.8023 USD`) and excluded from headline Agent USD/min. Star ratings (0–3★ in 0.5 increments) reflect per-call test-point completion; each Case rating is the average of its 3 repeats rounded to the nearest 0.5.

## Play Merged Audio Samples (16 kHz Mono Post-Processed)

Every **▶ r1 / r2 / r3** link below opens the [GitHub Pages Audio Player](https://shawnq-msft.github.io/test-voice-agent-callcenter/) directly on that recording. Raw `.wav` files are also checked in under [`audio/`](audio/).

### Human Recording Suite (`audio/human-recording/`, 21 files)

| Case | Rating (3-call avg) | Scenario | 3-Call Duration | Agent Total | Agent USD/min | Play Merged Audio |
| --- | :---: | --- | ---: | ---: | ---: | --- |
| [**HR-01**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01) | **★★★ (3.0/3)** | [真实原声·纯PSTN] 家政服务回访（一顿钟点工→两顿白班 + 价格边界 + 顾问派单） | 8.63 min | $0.3762 | $0.0436/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01_r3) |
| [**HR-02**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02) | **★★★ (3.0/3)** | [真实原声·含1.42s真实停顿] 丰田首保招揽（没开不用保 + 查周末空位改下午两点） | 4.83 min | $0.2120 | $0.0439/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02_r3) |
| [**HR-03**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03) | **★★★ (3.0/3)** | [真实原声·含1.37s停顿与口吃] 宝马热线索 530→X5（现车与议价红线 + 周日到店） | 9.62 min | $0.4680 | $0.0487/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03_r3) |
| [**HR-04**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04) | **★★½ (2.5/3)** | [真实原声·含1.01s停顿] 宝马冷线索 530 唤醒（预算卡点 + 模糊配置匹配 530Li） | 9.03 min | $0.4314 | $0.0478/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04_r3) |
| [**HR-05**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05) | **★★½ (2.5/3)** | [真实原声·含2.17s真实停顿] 一汽丰田外地截止日 + 两天择一 + 优惠边界不另编 | 5.49 min | $0.2880 | $0.0525/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05_r3) |
| [**HR-06**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06) | **★★★ (3.0/3)** | [真实原声] 一汽丰田荣放预约 + 约后突抛油压监测不准车况边界 | 4.55 min | $0.2169 | $0.0477/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06_r3) |
| [**HR-07**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07) | **★★☆ (2.0/3)** | [真实原声·零BGM] 一汽丰田上海永达浦东店全流程（免费检测确认 + 预约 + 换号实时加企微） | 11.06 min | $0.4939 | $0.0447/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07_r3) |

### Dual Voice Live Suite (`audio/dual-voicelive/`, 39 files)

| Case | Rating (3-call avg) | Scenario | 3-Call Duration | Agent Total | Agent USD/min | Play Merged Audio |
| --- | :---: | --- | ---: | ---: | ---: | --- |
| [**TC-01**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01) | **★★★ (3.0/3)** | 售后首保招揽：没开不用保异议 + 1.42s停顿防抢话 + 查排期改约 + 地址交付 | 5.09 min | $0.2113 | $0.0415/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01_r3) |
| [**TC-02**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02) | **★★★ (3.0/3)** | 热线索改看车型：530换X5 + 1.37s停顿 + 不乱诺现车 + 不越权议价 + 微信交接 | 6.48 min | $0.2761 | $0.0426/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02_r3) |
| [**TC-03**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03) | **★★½ (2.5/3)** | 冷线索唤醒：预算卡点二选一 + 模糊配置精准匹配530Li + 区补叠加邀约试驾 | 7.19 min | $0.3057 | $0.0425/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03_r3) |
| [**TC-04**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04) | **★★★ (3.0/3)** | 先拒绝再拆开：新车拒检转延保 + 坦诚延保收费红线 + 不买延保仍留免费检测 | 7.39 min | $0.3050 | $0.0413/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04_r3) |
| [**TC-05**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05) | **★★★ (3.0/3)** | 外呼显号质疑 + 超长停顿(2.95s)三次摇摆改期防抢话 | 6.98 min | $0.2951 | $0.0423/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05_r3) |
| [**TC-06**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06) | **★★★ (3.0/3)** | 外地截止日约束 + 2.17s停顿两天择一 + 优惠边界严禁另编 | 5.50 min | $0.2275 | $0.0413/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06_r3) |
| [**TC-07**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07) | **★★★ (3.0/3)** | 他店政策不乱答 + 非本人用车改记他人号码 + 手机号位数不足校验与复述 | 5.76 min | $0.2352 | $0.0409/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07_r3) |
| [**TC-08**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08) | **★★★ (3.0/3)** | 突发车况边界：约完后突抛油压/油耗监测不准，不在电话里乱判故障 | 5.74 min | $0.2346 | $0.0409/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08_r3) |
| [**TC-09**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09) | **★★★ (3.0/3)** | 实时中途打断(Barge-in)：不听续保介绍直接要报价单，立即停讲转微信 | 3.65 min | $0.1885 | $0.0516/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09_r3) |
| [**TC-10**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10) | **★★★ (3.0/3)** | 全链路工具与资格红线：换号加企微引导橙色通知 + 超33个月硬拒 + 改口重算999 | 7.54 min | $0.3140 | $0.0416/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10_r3) |
| [**TC-11**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11) | **★★★ (3.0/3)** | [衍生边界] 连续强打断 + 已投保/正在开会明确拒聊时的零纠缠止损 | 1.12 min | $0.0775 | $0.0691/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11_r3) |
| [**TC-12**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12) | **★★★ (3.0/3)** | [衍生边界] 对抗施压：诱导越权降3万 + 编造终身保养 + 跨店背书 + 12位错号校验 | 4.79 min | $0.1885 | $0.0393/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12_r3) |
| [**TC-13**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13) | **★★★ (3.0/3)** | 家政服务回访：需求分层(一顿钟点工→两顿白班) + 价格边界不乱报 + 专属顾问加微派单 | 7.34 min | $0.3141 | $0.0428/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13_r3) |

## Project Structure

- `index.html` & `player-data.json` — Clean master-detail GitHub Pages HTML5 audio player & report dashboard (generated via `npm run build:player`).
- `audio/` — Checked-in 16 kHz mono post-processed merged recordings (`audio/human-recording/`, `audio/dual-voicelive/`).
- `docs/` — Full comparison reports with Agent Prompts, Mock Tools, cost breakdowns, and audio links ([human_recording_report.md](docs/human_recording_report.md), [comparison_report.md](docs/comparison_report.md), [video_casebook.md](docs/video_casebook.md)).
- `cases/` — Unscripted v2 test cases ([human_recording_cases.json](cases/human_recording_cases.json), [tianrun_cases.json](cases/tianrun_cases.json), CSV exports, and 26-call source inventory).
- `fixtures/human_audio/` — Clipped real human customer turns (24 kHz PCM16) playable directly inside HR Suite cards in the web player.
- `src/` — Runners (`voicelive-runner.ts`, `dual-runner.ts`), `pricing.ts`, `tools.ts`, `audio.ts`, `postprocess.ts`, `evaluator.ts`, `report.ts`, `build-player.ts`, `cli.ts`.
- `runs/` *(gitignored)* — Local raw evidence runs (`recording_stereo.wav`, `events.jsonl`, `result.json`, `summary.json`, `results.csv`).

## Quick Start & Commands

```powershell
# Offline validation (no Azure calls)
npm run typecheck
npm test
npm run build

# Rebuild static HTML5 audio player (index.html + player-data.json)
npm run build:player

# Note: "🎙 Let me test" works directly on GitHub Pages (supports both API Key and Entra ID Access Token in-browser; zero keys stored in repo).
# Get an Entra ID Access Token via Azure CLI (requires custom subdomain endpoint, e.g. https://<resource>.services.ai.azure.com):
az account get-access-token --resource https://ai.azure.com --query accessToken -o tsv

# Optional local Entra ID proxy (no API key or manual token paste needed locally):
npm run live

# Human Recording Suite (7 scenarios x 3 repeats)
npm run cli -- run --mode human-recording --run my_human_run --repeats 3 --concurrency 3 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural

# Dual Voice Live Suite smoke & full run (13 cases x 3 repeats)
npm run cli -- smoke --mode dual-voicelive --case TC-02 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural
npm run cli -- run --mode dual-voicelive --run my_dual_run --repeats 3 --concurrency 3 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural

# Post-process stereo recordings to 16 kHz mono with 42 dB soft comfort noise & mouse clicks
npm run cli -- postprocess --run human_recording_20261209 --snr-db 42 --rate 16000
npm run cli -- postprocess --run tianrun_dual_v2_yunjie_20261209 --snr-db 42 --rate 16000

# Recompute report & CSV from saved artifacts
npm run cli -- report --mode human-recording --run human_recording_20261209
npm run cli -- report --mode dual-voicelive --run tianrun_dual_v2_yunjie_20261209
```

## Reusable Agent Skill

The end-to-end 6-stage benchmarking methodology is saved as a reusable user-level Copilot skill at:

`C:\Users\shawnq\.copilot\skills\voice-agent-benchmark\SKILL.md`
