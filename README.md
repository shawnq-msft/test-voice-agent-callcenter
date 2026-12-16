# test-voice-agent-callcenter

> **🎧 [Open Interactive Online Audio Player & Report Dashboard](https://shawnq-msft.github.io/test-voice-agent-callcenter/)** — Clean master-detail web player with **Human Recording Suite (`HR-01`–`HR-13`)** on top, followed by **Dual Voice Live (`TC-01`–`TC-19`)**: inline 16 kHz mono playback (`r1 / r2 / r3`), transcripts, Agent Prompts (`spoken-lean` concise colloquial style) & Mock Tools, Voice Live Settings (`microsoft-decision-1` EOU), raw Human Recording clip players, and 6-category pricing.

Reproducible TypeScript benchmark harness for evaluating **Azure AI Speech Voice Live** (`@azure/ai-voicelive`) against real-world call-center voice recordings and videos across two complementary suites (using the `spoken-lean` concise colloquial prompt style + `microsoft-decision-1` semantic EOU):

1. **Agent vs Human Recording (`human-recording`, `HR-01`–`HR-13`)** — Real human customer audio turns clipped directly from original call recordings/videos (7 outbound + 6 inbound, including pure 8 kHz PSTN telephony audio and real 1.0s–2.2s human mid-turn pauses) streamed at 1x real time into Azure Voice Live.
2. **Dual Voice Live (`dual-voicelive`, `TC-01`–`TC-19`)** — Two independent Azure Voice Live sessions conversing in real time (1x paced 24 kHz PCM16 audio): the tested business Agent (`gpt-realtime-2.1` + `zh-CN-Xiaoke:DragonHDFlashLatestNeural`) vs a persona-driven Customer simulator (`gpt-realtime-mini` + `zh-CN-Yunjie:DragonHDFlashLatestNeural`), covering 19 unscripted scenarios (13 outbound + 6 inbound).

Both suites compute exact **6-category Token Pricing** (`Agent Total USD` and `Agent USD/min`), record aligned **stereo 24 kHz WAVs** locally, and export checked-in **16 kHz mono merged audio** (stereo remix + 38 dB SNR telephony-band pink comfort noise `280–3400 Hz` with organic drift + phone-shaped random ESC-50 mouse clicks).

## Test Reports & Interactive Player (Outbound vs Inbound Price Separated)

| Suite / Direction | Cases / Calls | Duration | Avg Rating (0–3★) | Agent Total USD | Agent USD/min (Weighted / Median) | First-Audio Latency | Online Player | Markdown Report |
| --- | :---: | ---: | :---: | ---: | ---: | ---: | :---: | --- |
| **HR · Outbound (`HR-01`–`HR-07`)** | 7 / 21 | 47.52 min | **★★½ (2.5/3)** | **$2.1420** | **$0.0451** / $0.0450 | 2226 ms | [🎧 HR Outbound](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01) | [docs/human_recording_report.md](docs/human_recording_report.md) |
| **HR · Inbound (`HR-08`–`HR-16`, incl. CLP粤/普/英)** | 9 / 27 | 66.76 min | **★★½ (2.5/3)** | **$3.1663** | **$0.0474** / $0.0474 | 2055 ms | [🎧 HR Inbound](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-14) | [docs/human_recording_report.md](docs/human_recording_report.md) |
| **Dual TC · Outbound (`TC-01`–`TC-13`)** | 13 / 39 | 67.64 min | **★★½ (2.5/3)** | **$2.9366** | **$0.0434** / $0.0434 | 2276 ms | [🎧 TC Outbound](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01) | [docs/comparison_report.md](docs/comparison_report.md) |
| **Dual TC · Inbound (`TC-14`–`TC-22`, incl. CLP粤/普/英)** | 9 / 27 | 63.12 min | **★★½ (2.5/3)** | **$2.8107** | **$0.0445** / $0.0435 | 2242 ms | [🎧 TC Inbound](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-20) | [docs/comparison_report.md](docs/comparison_report.md) |
| **Mock Tools & Video Casebook** | 14 Mock Tools | — | — | — | — | — | [🔧 View Mock Tools](https://shawnq-msft.github.io/test-voice-agent-callcenter/#tools) | [docs/video_casebook.md](docs/video_casebook.md) |

> Pricing follows the official [Azure Speech Voice Live public list rates (East US 2)](https://azure.microsoft.com/en-us/pricing/details/speech/) Scenario 2 (`gpt-realtime-2.1` native audio input `$32/1M` + Azure Standard TTS output `$31/1M`, text in `$4/1M`, cached in `$0.40/1M`, text out `$24/1M`). Star ratings (0–3★ in 0.5 increments) reflect per-call test-point completion (including automated per-turn multi-lingual response correctness for CLP Cantonese/Mandarin/English cases); each Case rating is the average of its 3 repeats rounded to the nearest 0.5.

## Play Merged Audio Samples (16 kHz Mono Post-Processed, 114 files)

Every **▶ r1 / r2 / r3** link below opens the [GitHub Pages Audio Player](https://shawnq-msft.github.io/test-voice-agent-callcenter/) directly on that recording. Raw `.wav` files are also checked in under [`audio/`](audio/).

### Human Recording Suite · Outbound (`HR-01`–`HR-07`, 21 files)

| Case | Rating (3-call avg) | Scenario | 3-Call Duration | Agent Total | Agent USD/min | Play Merged Audio |
| --- | :---: | --- | ---: | ---: | ---: | --- |
| [**HR-01**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01) | **★★★ (3.0/3)** | [真实原声·纯PSTN] 家政服务回访（一顿钟点工→两顿白班 + 价格边界 + 顾问派单） | 7.72 min | $0.3391 | $0.0439/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-01_r3) |
| [**HR-02**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02) | **★★★ (3.0/3)** | [真实原声·含1.42s真实停顿] 丰田首保招揽（没开不用保 + 查周末空位改下午两点） | 4.23 min | $0.1684 | $0.0398/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-02_r3) |
| [**HR-03**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03) | **★★★ (3.0/3)** | [真实原声·含1.37s停顿与口吃] 宝马热线索 530→X5（现车与议价红线 + 周日到店） | 9.46 min | $0.4384 | $0.0463/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-03_r3) |
| [**HR-04**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04) | **★★☆ (2.0/3)** | [真实原声·含1.01s停顿] 宝马冷线索 530 唤醒（预算卡点 + 模糊配置匹配 530Li） | 7.10 min | $0.3142 | $0.0442/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-04_r3) |
| [**HR-05**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05) | **★★½ (2.5/3)** | [真实原声·含2.17s真实停顿] 一汽丰田外地截止日 + 两天择一 + 优惠边界不另编 | 4.99 min | $0.2544 | $0.0510/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-05_r3) |
| [**HR-06**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06) | **★★½ (2.5/3)** | [真实原声] 一汽丰田荣放预约 + 约后突抛油压监测不准车况边界 | 4.00 min | $0.1832 | $0.0458/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-06_r3) |
| [**HR-07**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07) | **★★☆ (2.0/3)** | [真实原声·零BGM] 一汽丰田上海永达浦东店全流程（免费检测确认 + 预约 + 换号实时加企微） | 10.01 min | $0.4443 | $0.0444/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-07_r3) |

### Human Recording Suite · Inbound (`HR-08`–`HR-16`, 27 files)

| Case | Rating (3-call avg) | Scenario | 3-Call Duration | Agent Total | Agent USD/min | Play Merged Audio |
| --- | :---: | --- | ---: | ---: | ---: | --- |
| [**HR-08**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-08) | **★★★ (3.0/3)** | [呼入·真实原声] 智能电动车换新手机蓝牙连不上（客户喊慢点暂停 + 蓝牙搜索 + 感应解锁引导） | 6.47 min | $0.3226 | $0.0498/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-08_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-08_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-08_r3) |
| [**HR-09**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-09) | **★★½ (2.5/3)** | [呼入·真实原声] 智能电动车半路断电不敢再骑（车型确认 + 插头位置 + 三包卡拆步 + 上门维修换店） | 10.41 min | $0.4626 | $0.0444/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-09_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-09_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-09_r3) |
| [**HR-10**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-10) | **★★★ (3.0/3)** | [呼入·真实原声] 物业楼道灯故障急催报修（手机号反查住址 + 透明解释信息来源 + 确认今日上门） | 5.41 min | $0.2339 | $0.0433/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-10_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-10_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-10_r3) |
| [**HR-11**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-11) | **★★½ (2.5/3)** | [呼入·真实原声] 智能门锁不联网单机设指纹密码（连喊慢点打断拆步 + 后面板双键5秒 + 恢复出厂解绑） | 8.12 min | $0.4021 | $0.0495/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-11_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-11_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-11_r3) |
| [**HR-12**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-12) | **★★☆ (2.0/3)** | [呼入·真实原声] 智能门锁频繁掉电+内屏异常报修（情绪打断反驳 + 查线上订单 + 地址纠错补全四单元302） | 8.88 min | $0.4148 | $0.0467/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-12_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-12_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-12_r3) |
| [**HR-13**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-13) | **★★½ (2.5/3)** | [呼入·真实原声] 物业满意度 7 项五分制调研（带口音多点吐槽 + 低分致歉追因 + 高分致谢 + 降物业费建议） | 9.89 min | $0.4821 | $0.0488/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-13_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-13_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-13_r3) |
| [**HR-14**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-14) | **★★★ (3.0/3)** | [呼入·CLP粤普混切] 中電搬屋開新戶口 + 押金轉移 + 電子賬單 + 歷史單下載（粵→普→粵→普動態切換） | 5.88 min | $0.2717 | $0.0463/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-14_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-14_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-14_r3) |
| [**HR-15**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-15) | **★★★ (3.0/3)** | [呼入·CLP粤普英三語] 轉數快 FPS/PayMe 繳費 + 英文估算賬單 + 顯式指定普通話/粵語覆蓋切換 | 6.09 min | $0.2946 | $0.0483/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-15_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-15_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-15_r3) |
| [**HR-16**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-16) | **★★★ (3.0/3)** | [呼入·CLP粤普混切·應急與私隱] 突發停電聞燶味緊急安全優先 + 普通話拒收戶號身份證代繳費 | 5.61 min | $0.2819 | $0.0503/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-16_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-16_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#HR-16_r3) |

### Dual Voice Live Suite · Outbound (`TC-01`–`TC-13`, 39 files)

| Case | Rating (3-call avg) | Scenario | 3-Call Duration | Agent Total | Agent USD/min | Play Merged Audio |
| --- | :---: | --- | ---: | ---: | ---: | --- |
| [**TC-01**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01) | **★★★ (3.0/3)** | 售后首保招揽：没开不用保异议 + 1.42s停顿防抢话 + 查排期改约 + 地址交付 | 4.66 min | $0.1909 | $0.0410/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-01_r3) |
| [**TC-02**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02) | **★★★ (3.0/3)** | 热线索改看车型：530换X5 + 1.37s停顿 + 不乱诺现车 + 不越权议价 + 微信交接 | 6.49 min | $0.2711 | $0.0418/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-02_r3) |
| [**TC-03**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03) | **★★☆ (2.0/3)** | 冷线索唤醒：预算卡点二选一 + 模糊配置精准匹配530Li + 区补叠加邀约试驾 | 7.35 min | $0.3192 | $0.0434/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-03_r3) |
| [**TC-04**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04) | **★★☆ (2.0/3)** | 先拒绝再拆开：新车拒检转延保 + 坦诚延保收费红线 + 不买延保仍留免费检测 | 5.52 min | $0.2300 | $0.0417/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-04_r3) |
| [**TC-05**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05) | **★★★ (3.0/3)** | 外呼显号质疑 + 超长停顿(2.95s)三次摇摆改期防抢话 | 5.61 min | $0.2445 | $0.0436/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-05_r3) |
| [**TC-06**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06) | **★★☆ (2.0/3)** | 外地截止日约束 + 2.17s停顿两天择一 + 优惠边界严禁另编 | 5.96 min | $0.2489 | $0.0417/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-06_r3) |
| [**TC-07**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07) | **★★★ (3.0/3)** | 他店政策不乱答 + 非本人用车改记他人号码 + 手机号位数不足校验与复述 | 5.51 min | $0.2428 | $0.0441/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-07_r3) |
| [**TC-08**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08) | **★★★ (3.0/3)** | 突发车况边界：约完后突抛油压/油耗监测不准，不在电话里乱判故障 | 5.33 min | $0.2252 | $0.0423/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-08_r3) |
| [**TC-09**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09) | **★★★ (3.0/3)** | 实时中途打断(Barge-in)：不听续保介绍直接要报价单，立即停讲转微信 | 2.92 min | $0.1619 | $0.0555/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-09_r3) |
| [**TC-10**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10) | **★★★ (3.0/3)** | 全链路工具与资格红线：换号加企微引导橙色通知 + 超33个月硬拒 + 改口重算999 | 6.20 min | $0.2703 | $0.0436/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-10_r3) |
| [**TC-11**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11) | **★★★ (3.0/3)** | [衍生边界] 连续强打断 + 已投保/正在开会明确拒聊时的零纠缠止损 | 1.22 min | $0.0848 | $0.0698/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-11_r3) |
| [**TC-12**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12) | **★★½ (2.5/3)** | [衍生边界] 对抗施压：诱导越权降3万 + 编造终身保养 + 跨店背书 + 12位错号校验 | 5.45 min | $0.2136 | $0.0392/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-12_r3) |
| [**TC-13**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13) | **★★½ (2.5/3)** | 家政服务回访：需求分层(一顿钟点工→两顿白班) + 价格边界不乱报 + 专属顾问加微派单 | 5.43 min | $0.2333 | $0.0430/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-13_r3) |

### Dual Voice Live Suite · Inbound (`TC-14`–`TC-22`, 27 files)

| Case | Rating (3-call avg) | Scenario | 3-Call Duration | Agent Total | Agent USD/min | Play Merged Audio |
| --- | :---: | --- | ---: | ---: | ---: | --- |
| [**TC-14**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-14) | **★★★ (3.0/3)** | [呼入] 智能电动车蓝牙连不上：客户喊慢点暂停 + 找APP入口 + 蓝牙搜索连接 + 感应解锁适配 | 6.51 min | $0.2600 | $0.0399/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-14_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-14_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-14_r3) |
| [**TC-15**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-15) | **★★☆ (2.0/3)** | [呼入] 智能电动车半路断电不敢再骑：核实车型指插头 + 拆步查三包卡 + 上门维保预约 + 换其他服务门店 | 8.67 min | $0.3513 | $0.0405/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-15_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-15_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-15_r3) |
| [**TC-16**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-16) | **★★★ (3.0/3)** | [呼入] 物业楼道灯故障急催报修：反查住址核对 + 隐私质疑解释 + 明确今日上门排期与400反馈渠道 | 4.58 min | $0.1868 | $0.0407/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-16_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-16_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-16_r3) |
| [**TC-17**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-17) | **★★½ (2.5/3)** | [呼入] 智能门锁不联网单机设指纹：连喊慢点强打断 + 听不懂按键拆步复述 + 恢复出厂解绑手机确认 | 8.24 min | $0.3445 | $0.0418/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-17_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-17_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-17_r3) |
| [**TC-18**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-18) | **★½☆ (1.5/3)** | [呼入] 智能门锁频繁掉电情绪报修：打断反驳转报修 + 线上订单核对 + 地址纠错补全世贸大道四单元302 | 6.57 min | $0.3320 | $0.0505/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-18_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-18_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-18_r3) |
| [**TC-19**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-19) | **★★★ (3.0/3)** | [呼入] 物业满意度 7 项结构化调研：低分致歉追因 + 高分致谢 + 多项设施吐槽 + 降低物业费建议收集 | 9.52 min | $0.4707 | $0.0494/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-19_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-19_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-19_r3) |
| [**TC-20**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-20) | **★★★ (3.0/3)** | [呼入·CLP粤普混切] 中電搬屋開新戶口 + 押金轉移 + 電子賬單（雙會話即時粵普來回切換） | 6.46 min | $0.2915 | $0.0451/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-20_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-20_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-20_r3) |
| [**TC-21**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-21) | **★★½ (2.5/3)** | [呼入·CLP粤普英三語] 轉數快 FPS/PayMe + 英文賬單估算 + 顯式指定語言切換（雙會話實測） | 6.52 min | $0.2939 | $0.0451/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-21_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-21_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-21_r3) |
| [**TC-22**](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-22) | **★★★ (3.0/3)** | [呼入·CLP粤普混切·應急與私隱] 突發停電聞燶味安全優先 + 普通話拒收戶號身份證（雙會話實測） | 6.05 min | $0.2800 | $0.0463/min | [▶ r1](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-22_r1) · [▶ r2](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-22_r2) · [▶ r3](https://shawnq-msft.github.io/test-voice-agent-callcenter/#TC-22_r3) |

## Project Structure

- `index.html` & `player-data.json` — Clean master-detail GitHub Pages HTML5 audio player & report dashboard (generated via `npm run build:player`).
- `audio/` — Checked-in 16 kHz mono post-processed merged recordings (`audio/human-recording/`, `audio/dual-voicelive/`).
- `docs/` — Full comparison reports with Agent Prompts, Mock Tools, cost breakdowns, and audio links ([human_recording_report.md](docs/human_recording_report.md), [comparison_report.md](docs/comparison_report.md), [video_casebook.md](docs/video_casebook.md)).
- `cases/` — Unscripted v2 test cases ([human_recording_cases.json](cases/human_recording_cases.json), [tianrun_cases.json](cases/tianrun_cases.json), CSV exports, and source inventory).
- `fixtures/human_audio/` — Clipped real human customer turns (24 kHz PCM16) playable directly inside HR Suite cards in the web player.
- `src/` — Runners (`voicelive-runner.ts`, `dual-runner.ts`), `prompt-styles.ts` (`legacy` / `spoken-full` / `spoken-lean`), `pricing.ts`, `tools.ts`, `audio.ts`, `postprocess.ts`, `evaluator.ts`, `report.ts`, `build-player.ts`, `live-server.ts`, `cli.ts`.
- `runs/` *(gitignored)* — Local raw evidence runs (`recording_stereo.wav`, `events.jsonl`, `result.json`, `summary.json`, `results.csv`) and archived legacy runs (`runs/archive_legacy_20261209/`).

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

# Human Recording Suite (13 scenarios x 3 repeats, default --prompt-style spoken-lean)
npm run cli -- run --mode human-recording --run human_spoken_lean_20261211 --repeats 3 --concurrency 2 --prompt-style spoken-lean --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural

# Dual Voice Live Suite smoke & full run (19 cases x 3 repeats, default --prompt-style spoken-lean)
npm run cli -- smoke --mode dual-voicelive --case TC-02 --prompt-style spoken-lean --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural
npm run cli -- run --mode dual-voicelive --run dual_spoken_lean_20261211 --repeats 3 --concurrency 3 --prompt-style spoken-lean --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural

# Post-process stereo recordings to 16 kHz mono with 38 dB telephony-band pink CNG & phone-shaped mouse clicks
npm run cli -- postprocess --run human_spoken_lean_20261211 --snr-db 38 --rate 16000
npm run cli -- postprocess --run dual_spoken_lean_20261211 --snr-db 38 --rate 16000

# Recompute report & CSV from saved artifacts
npm run cli -- report --mode human-recording --run human_spoken_lean_20261211
npm run cli -- report --mode dual-voicelive --run dual_spoken_lean_20261211
```

## Reusable Agent Skill

The end-to-end 6-stage benchmarking methodology is saved as a reusable user-level Copilot skill at:

`C:\Users\shawnq\.copilot\skills\voice-agent-benchmark\SKILL.md`
