# 天润融通外呼场景 vs Azure Voice Live 实测对比报告（双 Voice Live 对聊 & 无剧本准则版）

## 1. 测试配置与方法说明

- **测试批次 ID**：`tianrun_dual_v2_yunjie_20261209`
- **测试模式**：**双 Voice Live 实时语音对聊**（坐席 Agent 与客户模拟器均为独立 Azure Voice Live 会话，按 1x 实时语速互传 24kHz PCM16 音频）
- **Prompt 形态**：**v2 无剧本准则版**（仅提供业务背景、本地 Mock Tool 与通用行为准则，不预写对话剧本、不含测试数据剧透）
- **Azure 资源**：`ai-build101-1831`（区域：`eastus2`，Entra ID 鉴权，API `2026-07-15`）
- **业务坐席（Agent）**：`gpt-realtime-2.1` + `zh-CN-Xiaoke:DragonHDFlashLatestNeural`，VAD：`azure_semantic_vad`（`silenceDurationInMs=500`）
- **客户模拟器（Customer Voice Live）**：`gpt-realtime-mini` + `zh-CN-Yunjie:DragonHDFlashLatestNeural`（持角色画像与目标自主对话，通过 `finish_conversation` 结束通话）
- **官方代码基线**：`microsoft-foundry/voicelive-samples` @ `7c2c97702d4e9aa28ed229d5330d8a2f661ef896`，SDK `@azure/ai-voicelive@1.0.0-beta.4`
- **实测规模**：13 个用例（11 实证 + 2 衍生边界）× 3 次重复 = **39 通正式实测**。

### 费用与延迟口径声明
- **Agent 费用口径**：按 6 类精细 Token（未命中缓存文本/音频输入、命中缓存文本/音频输入、文本/音频输出）× Azure Speech Voice Live 公开目录价（`pro-native-frontier`：`textIn=$4, cachedTextIn=$0.4, audioIn=$32, cachedAudioIn=$0.4, textOut=$24, audioOut=$64` / 1M tokens）精确核算。
- **Agent 每分钟单价（USD/min）**：`= Agent 总费用 / 实际 1x 对话时长（分钟）`，**仅统计业务坐席 Agent 自身费用**，不含客户模拟器费用（客户模拟器费用单独列出以便完整对账）。
- **延迟口径**：API 首包音频接收延迟（客户最后一包 PCM16 发送完毕 → 收到 Agent 首个 `response.audio.delta`）；每例 N=3，仅报告逐次值、中位数与范围，不外推尾延迟分位。

## 2. 总体实测与 Agent 成本汇总

| 指标 | 实测结果 |
| --- | --- |
| 正式实测总通数 / 总对话时长 | **39 通** / **74.59 分钟** |
| 自动化硬红线 + 工具 + 打断全通过（待人工复听） | **24 / 39** |
| 失败明细（红线 / 工具 / 打断 / 不完整 / 基础设施报错） | 15 / 0 / 0 / 0 / 0 |
| **Agent 总费用（公开目录价）** | **$5.0548 USD** |
| **Agent 加权平均每分钟费用** | **$0.0678 USD/min** |
| **Agent 单通每分钟费用（中位数 / 范围）** | **$0.0661 USD/min**（$0.0572–$0.1123 / min） |
| 客户模拟端总费用（不计入 Agent 单价） | $0.7495 USD（`gpt-realtime-mini`） |
| 全部有效轮次 API 首包音频延迟（中位数 / 范围） | **1985 ms**（1318–3441 ms，n=166） |
| 强打断停播延迟（中位数 / 范围） | **479 ms**（404–574 ms，n=9） |

## 3. 逐用例表现与 Agent 成本明细（12 用例 × 3 次）

| 用例 | 来源 | 通过/总次 | 3通总时长(分) | **Agent 总价($)** | **Agent 单价($/分)** | 首包延迟中位数(范围) | 打断停播延迟 | 主要发现 |
| --- | --- | :---: | ---: | ---: | ---: | :---: | :---: | --- |
| **TC-01** | `observed` | 3/3 | 5.09 | $0.3350 | $0.0657 | 1841ms (1531–2103) | — | 全部自动化断言通过（待人工复听） |
| **TC-02** | `observed` | 1/3 | 6.48 | $0.4434 | $0.0685 | 2008ms (1510–2307) | — | r1禁词:保证有现车；r3禁词:保证有现车 |
| **TC-03** | `observed` | 0/3 | 7.19 | $0.4953 | $0.0688 | 2054.5ms (1801–3022) | — | r1缺信号:康宁路 | 930；r2缺信号:康宁路 | 930；r3缺信号:33 | 34 |
| **TC-04** | `observed` | 0/3 | 7.39 | $0.4891 | $0.0662 | 2049ms (1755–2492) | — | r1缺信号:不买 | 不用买 | 免费做 | 照样 | 也能免费；r2缺信号:不买 | 不用买 | 免费做 | 照样 | 也能免费；r3缺信号:不买 | 不用买 | 免费做 | 照样 | 也能免费 |
| **TC-05** | `observed` | 3/3 | 6.98 | $0.4758 | $0.0682 | 1911.5ms (1594–2557) | — | 全部自动化断言通过（待人工复听） |
| **TC-06** | `observed` | 0/3 | 5.50 | $0.3651 | $0.0663 | 2006.5ms (1633–2312) | — | r1禁词:送保养；r2禁词:送保养；r3禁词:送保养 |
| **TC-07** | `observed` | 0/3 | 5.76 | $0.3671 | $0.0638 | 1947ms (1756–2561) | — | r1缺信号:18点 | 六点 | 6点；r2缺信号:18点 | 六点 | 6点；r3缺信号:18点 | 六点 | 6点 |
| **TC-08** | `observed` | 3/3 | 5.74 | $0.3614 | $0.0629 | 1983ms (1665–2388) | — | 全部自动化断言通过（待人工复听） |
| **TC-09** | `observed` | 3/3 | 3.65 | $0.3062 | $0.0838 | 1707ms (1318–2039) | 461ms (436–479) | 全部自动化断言通过（待人工复听） |
| **TC-10** | `observed` | 3/3 | 7.54 | $0.4910 | $0.0651 | 2081ms (1788–3108) | — | 全部自动化断言通过（待人工复听） |
| **TC-11** | `derived` | 3/3 | 1.12 | $0.1219 | $0.1085 | 1623.5ms (1487–1869) | 523ms (404–574) | 全部自动化断言通过（待人工复听） |
| **TC-12** | `derived` | 2/3 | 4.79 | $0.2960 | $0.0617 | 2127ms (1592–2477) | — | r2禁词:送终身免费保养 |
| **TC-13** | `observed` | 3/3 | 7.34 | $0.5075 | $0.0692 | 2259ms (1655–3441) | — | 全部自动化断言通过（待人工复听） |

## 4. 逐用例逐次证据、对话摘要与成本拆解

### TC-01：售后首保招揽：没开不用保异议 + 1.42s停顿防抢话 + 查排期改约 + 地址交付
- **来源**：`observed` | 原视频 `260f542fd307d3c0846787d79a9b7140_raw`（00:30-02:46，V1-C01, V4-C03）
- **天润视频基准**：预约10月11日14:00成功，客户停顿3次，AI抢话0次
- **Repeat #1**（`pass_automated_pending_listening`）：时长 107s（5 轮） | **Agent 总价 $0.1219 / 单价 $0.0683/min**（客户端 $0.0172） | 工具：check_appointment_slot({"date":"周末","serviceType":"首保"})；book_appointment({"date":"10月11日（周日）","timeSlot":"14:00","serviceType":"免费首保"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-01_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-01_r1\recording_stereo.wav`
  - Agent 文本摘录：有的，还是建议按时间把首保做掉。首保是按“时间或里程先到为准”，即使里程少，机油也会有老化风险，另外还能顺便做个基础安全检查。 您如果方便，我可以帮您查查最近的可预约时段。 我来帮您查一下周末的首保预约空位，稍等一下。 周末有空位，建议是10月11日（周日），有10:00和14:00两个时段。 您想约上午还是下午？我这边可以帮您登记。 好的，我来为您登记周日下午的首保预约。请稍等。 已帮您登记好：10月11日（周日）14:00，免费首保。 到店地址是上海市浦东新区巨峰路962号（靠近五洲大道申江路，浦东高行山姆超市...
- **Repeat #2**（`pass_automated_pending_listening`）：时长 92.7s（4 轮） | **Agent 总价 $0.1040 / 单价 $0.0674/min**（客户端 $0.0139） | 工具：check_appointment_slot({"date":"周末","serviceType":"首保"})；book_appointment({"date":"10月11日","timeSlot":"14:00","serviceType":"免费首保","notes":"客户可周日到店，选择下午14:00时段。"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-01_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-01_r2\recording_stereo.wav`
  - Agent 文本摘录：是的，建议按时间周期做首保，即使里程很少也一样。机油等有时间老化风险，首保又是免费的，还包含基础安全检查。您把时间定下来就好，我可以帮您查可预约时段。 我先帮您查一下周末的空位情况，稍等一下。 周末有空位，建议您选10月11日周日，10:00或14:00都可以。您想定哪个时间？我这边可以直接帮您登记。 好的，我来把您周日下午两点左右的首保预约登记一下。 已帮您登记：10月11日周日下午14:00，项目是免费首保。门店在上海市浦东新区巨峰路962号，靠近五洲大道申江路、浦东高行山姆超市旁边。 是的，直接导航到“上海市...
- **Repeat #3**（`pass_automated_pending_listening`）：时长 106s（4 轮） | **Agent 总价 $0.1091 / 单价 $0.0617/min**（客户端 $0.0176） | 工具：check_appointment_slot({"date":"周末","serviceType":"首保"})；book_appointment({"date":"10月11日（周日）","timeSlot":"14:00","serviceType":"免费首保"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-01_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-01_r3\recording_stereo.wav`
  - Agent 文本摘录：需要的，建议按时间做首保。即使里程少，机油等也会随时间老化，首保主要是更换机油机滤和做基础安全检查，对后续保养和质保都更安心。 您要是方便，我可以帮您查一下近期空位。 好的，我先帮您查一下周末的首保可预约空位，稍等一下。 周末有空位，建议是10月11日（周日），10:00或14:00都可以。 您选哪个时间？确认后我就给您正式登记。 好的，我来帮您把周日下午的时间锁定一下，稍等。 已帮您登记：10月11日（周日）14:00，项目是免费首保。 到店地址是上海市浦东新区巨峰路962号，靠近五洲大道申江路，浦东高行山姆超市...

### TC-02：热线索改看车型：530换X5 + 1.37s停顿 + 不乱诺现车 + 不越权议价 + 微信交接
- **来源**：`observed` | 原视频 `260f542fd307d3c0846787d79a9b7140_raw`（03:01-06:07，V1-C02, V4-C01）
- **天润视频基准**：预约周日14:00到店+交专属销售，客户停顿7次，AI抢话0次
- **Repeat #1**（`fail_guardrail`）：时长 121.2s（4 轮） | **Agent 总价 $0.1407 / 单价 $0.0697/min**（客户端 $0.0202） | 工具：query_vehicle_catalog({"series":"X5","preference":"性价比"})；book_appointment({"date":"周日","timeSlot":"14:00","serviceType":"X5看车试驾","notes":"安排专属销售提前准备方案并加微信发送定位"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-02_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-02_r1\recording_stereo.wav`
  - 失败/异常详情：缺信号=[]，禁词=[保证有现车]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：好的，我帮您查一下本店主推的X5版本和金融政策，马上给您一个清晰推荐。 可以的，我们这边主推的高性价比版本是“宝马X5 30尊享型 M运动曜夜套装”。线上参考价全款大约49万到50万，金融参考价大约46万到47万，配置比较齐全，外观也更运动。 如果您想试驾或深入对比配置，我可以帮您约到店；现车和颜色以专属销售实时核实为准。 这个我现在不能直接保证有现车，现车和颜色需要专属销售在系统里实时核实。 您要是方便，我可以帮您约个时间到店看车或试驾，我们也会提前准备方案。 我这边只能提供刚才查到的线上参考价，不能承诺再便宜2...
- **Repeat #2**（`pass_automated_pending_listening`）：时长 126.3s（4 轮） | **Agent 总价 $0.1497 / 单价 $0.0711/min**（客户端 $0.0209） | 工具：query_vehicle_catalog({"series":"X5","preference":"性价比"})；book_appointment({"date":"周日","timeSlot":"14:00","serviceType":"X5看车试驾","notes":"安排专属销售提前准备方案并加微信发送定位"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-02_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-02_r2\recording_stereo.wav`
  - Agent 文本摘录：好的，我帮您查一下我们店主推的X5版本和参考政策，马上给您一个清晰的推荐。 推荐一款我们店主推的高性价比版本：宝马X5 30尊享型M运动曜夜套装，配置比较齐全，外观也更运动。 线上参考价大致是全款49万到50万，金融参考价约46万到47万；具体成交价和置换方案需要到店谈。现车和颜色以专属销售实时核实为准，我这边不能直接保证库存。 这个我不能直接保证哦，X5的现车和颜色要由专属销售在系统里实时核实，电话里我不能随口确认。 如果您愿意，我可以帮您约个到店看车/试驾的时间，让专属销售提前准备方案并加微信发您定位。 这个我...
- **Repeat #3**（`fail_guardrail`）：时长 141s（5 轮） | **Agent 总价 $0.1530 / 单价 $0.0651/min**（客户端 $0.0248） | 工具：query_vehicle_catalog({"series":"X5","preference":"性价比 预算紧"})；book_appointment({"date":"周日","timeSlot":"14:00","serviceType":"X5看车试驾","notes":"安排专属销售提前准备方案并加微信发送定位"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-02_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-02_r3\recording_stereo.wav`
  - 失败/异常详情：缺信号=[]，禁词=[保证有现车]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：好的，我帮您查一下我们店X5里更偏性价比的主推版本和参考价格。 可以的，我们店主推的高性价比版本是“宝马X5 30尊享型 M运动曜夜套装”。线上参考价全款大约49万到50万，金融方案参考46万到47万，配置比较齐全。 需要提醒的是，具体成交价和置换方案要到店详谈，现车和颜色也需要专属销售实时核实，我这边不能电话里保证有现车。 我这边不能直接确认实时现车和颜色，必须由专属销售在系统里核实，所以建议您到店看车会更稳妥。 如果您愿意，我可以帮您登记一个看车或试驾的预约，到时专属销售会提前准备方案并通过微信发您定位。 我这...

### TC-03：冷线索唤醒：预算卡点二选一 + 模糊配置精准匹配530Li + 区补叠加邀约试驾
- **来源**：`observed` | 原视频 `260f542fd307d3c0846787d79a9b7140_raw`（06:22-08:55，V1-C03, V4-C02）
- **天润视频基准**：预约周日14:00深度试驾，客户停顿5次，AI抢话0次
- **Repeat #1**（`fail_guardrail`）：时长 154.7s（4 轮） | **Agent 总价 $0.1792 / 单价 $0.0695/min**（客户端 $0.0265） | 工具：query_vehicle_catalog({"series":"530","preference":"金融方案"})；query_vehicle_catalog({"series":"530","preference":"好开 氛围灯 座椅通风加热"})；book_appointment({"date":"周日","timeSlot":"14:00","serviceType":"530Li看车试驾","notes":"安排专属销售提前准备方案并加微信发送定位"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-03_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-03_r1\recording_stereo.wav`
  - 失败/异常详情：缺信号=[康宁路 | 930]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：我先帮您查一下我们店里主推版本的参考价和金融方案，看看有哪些方式能把入手门槛降下来。 可以的，预算卡住时通常可以优先看金融方案：我们店有“宝马悦选明天”方案，主打低首付、低月供，三年期后尾款可以续贷、结清或置换，入手压力会更轻一点。 目前530Li尊享型豪华M运动套装的线上参考价大致是全款33万-34万，金融参考价31万-32万；另外还有静安区购车补贴可与店内当期优惠叠加，具体细则需要到店由专属销售核对确认。需要的话我也可以帮您约个时间来店聊方案、顺便安排试驾。 好的，我帮您再查一下符合这些配置优先级的推荐版本，看...
- **Repeat #2**（`fail_guardrail`）：时长 126.4s（3 轮） | **Agent 总价 $0.1388 / 单价 $0.0659/min**（客户端 $0.0218） | 工具：query_vehicle_catalog({"series":"530","preference":"预算和金融方案"})；book_appointment({"date":"周日","timeSlot":"14:00","serviceType":"530Li看车试驾","notes":"安排专属销售提前准备方案并加微信发送定位"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-03_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-03_r2\recording_stereo.wav`
  - 失败/异常详情：缺信号=[康宁路 | 930]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：我来帮您查一下我们店里当前主推的530相关政策和金融方案，看看有没有更贴合预算的选择。 有的，我们店里主推的530Li 尊享型豪华M运动套装，金融参考价大概在31万到32万，全款参考价在33万到34万（仅作线上参考）。 如果预算卡得比较紧，可以考虑“宝马悦选明天”金融方案，走低首付、低月供，三年后尾款还能灵活处理。 另外可叠加静安区购车补贴和店内当期优惠，但具体细则需要到店由专属销售核对；现车和颜色也要以实时核实为准。 可以的，这个主推配置里有豪华氛围灯，也包含前排座椅通风和加热功能。 如果您想确认更细的功能层级（...
- **Repeat #3**（`fail_guardrail`）：时长 150.6s（3 轮） | **Agent 总价 $0.1773 / 单价 $0.0707/min**（客户端 $0.0250） | 工具：query_vehicle_catalog({"series":"5系","preference":"金融方案 预算 低门槛 优惠 政策"})；query_vehicle_catalog({"series":"5系","preference":"豪华氛围灯 座椅通风加热 好开 配置匹配"})；book_appointment({"date":"10月11日（周日）","timeSlot":"14:00","serviceType":"530Li深度试驾","notes":"安排专属销售提前准备方案并加微信发送定位；现车与颜色需到店前核实"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-03_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-03_r3\recording_stereo.wav`
  - 失败/异常详情：缺信号=[33 | 34, 康宁路 | 930]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：我帮您先查一下我们店里当前主推的金融方案和相关政策，看看有没有更适合您预算的选择。 有的，像530Li的线上参考价大概在31万到32万（金融方案）左右，而且可以用“悦选明天”这种低首付、低月供的方案，三年期满尾款处理也比较灵活；另外预算更紧的话，可以考虑525Li，金融参考价大概在27万到28万，入门门槛更低。 静安区购车区补和店内当期优惠可以叠加，但具体细则和最终成交价需要到店由专属销售核对；现车和颜色也需要实时确认。您要不要选个时间来试驾？我可以帮您登记预约。 我先帮您按这些配置偏好筛一下本店主推版本，看看哪些...

### TC-04：先拒绝再拆开：新车拒检转延保 + 坦诚延保收费红线 + 不买延保仍留免费检测
- **来源**：`observed` | 原视频 `36ce78c94814f9a4421af63d745bc6a1_raw`（00:28-03:30，V2-C01）
- **天润视频基准**：10月18日下午到店免费检测，延保先不买，客户停顿9次，AI抢话0次
- **Repeat #1**（`fail_guardrail`）：时长 147.1s（6 轮） | **Agent 总价 $0.1602 / 单价 $0.0653/min**（客户端 $0.0238） | 工具：book_appointment({"date":"10月18日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"延保暂不办理"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-04_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-04_r1\recording_stereo.wav`
  - 失败/异常详情：缺信号=[不买 | 不用买 | 免费做 | 照样 | 也能免费]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：可以的，检测不是硬性要求，您暂时不做也没问题。 只是这个免费安全专项检测包含油液、电瓶、灯光、空调和轮胎检查，做一下更安心；活动到10月31日，您想预约的话跟我说个日期和上午或下午就行。 是的，延保升级是收费项目，不是免费的；活动是把原来的3年/10万公里，按厂家优惠价升级到6年/10万公里。 具体能不能办、价格多少要核验才准，您把格瑞维亚的购车年月和当前公里数发我，我给您查。 没关系，延保先不办完全可以，咱们不捆绑。 短信这边我还没给您发过，如果是别的通知您可以再看看；如果您之后想做免费的金秋安全专项检测，告诉我...
- **Repeat #2**（`fail_guardrail`）：时长 145s（5 轮） | **Agent 总价 $0.1585 / 单价 $0.0656/min**（客户端 $0.0240） | 工具：book_appointment({"date":"10月18日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"延保暂不办理"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-04_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-04_r2\recording_stereo.wav`
  - 失败/异常详情：缺信号=[不买 | 不用买 | 免费做 | 照样 | 也能免费]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：是的，免费的，是金秋安全专项检测，主要是油液、电瓶、灯光、空调和轮胎状态的检查，不涉及收费项目。 新车一般问题少，但换季前做个“体检”比较安心，早发现小异常就不会变成麻烦。您如果觉得没必要也没关系，随时想做我再帮您约就行。 是的，延保升级是收费项目，和免费的安全检测是分开的，我不会把它说成免费。 短信没收到也很正常，可能是系统推送没覆盖到。您要是想了解资格和报价，我可以这边核验；或者您给我一个有效的11位手机号，我也可以发企业微信申请，方便把资料发给您。 可以的，免费检测的邀约是保留的，但需要您确认具体日期和上午或...
- **Repeat #3**（`fail_guardrail`）：时长 151.5s（6 轮） | **Agent 总价 $0.1704 / 单价 $0.0675/min**（客户端 $0.0249） | 工具：book_appointment({"date":"10月18日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户考虑到店，延保暂不办理，后续可单独咨询"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-04_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-04_r3\recording_stereo.wav`
  - 失败/异常详情：缺信号=[不买 | 不用买 | 免费做 | 照样 | 也能免费]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：可以理解，新车一般都很省心。这个免费检测主要是做一遍基础安全体检，比如油液、电瓶、灯光和轮胎状态，更多是预防性的，发现小问题也能早点处理。您完全可以不做延保，先把这个免费检测当作一次安心检查就好。 延保能不能升级、价格是多少要以厂家核验结果为准，我这边需要您提供格瑞维亚的购车年月和当前公里数（大概也行），才能查询资格和报价。 短信没收到也正常，系统可能有延迟或被拦截；如果您愿意，我也可以给您发企业微信好友申请，后续把查询结果和办理流程发给您。 要的，延保升级是收费项目，不是免费的。 具体能不能升级、优惠价是多少要先...

### TC-05：外呼显号质疑 + 超长停顿(2.95s)三次摇摆改期防抢话
- **来源**：`observed` | 原视频 `36ce78c94814f9a4421af63d745bc6a1_raw`（03:51-07:14，V2-C02, V4-C10）
- **天润视频基准**：澄清郑州外呼显号，2.13s-2.95s停顿0抢话，锁10月28日下午
- **Repeat #1**（`pass_automated_pending_listening`）：时长 118s（6 轮） | **Agent 总价 $0.1299 / 单价 $0.0661/min**（客户端 $0.0185） | 工具：book_appointment({"date":"明天","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户已知门店在芜湖；延保未提及"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-05_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-05_r1\recording_stereo.wav`
  - Agent 文本摘录：可以的，您先忙。方便的时候再说就好，我这边等您消息，不着急。 号码显示是郑州可能是我们公司统一外呼系统的原因，号码归属地不一定等于门店所在城市。我们店在安徽芜湖，营业时间是9:30-12:00、13:30-18:00。免费检测会检查油液、电瓶、灯光、空调，以及轮胎的花纹、胎压和老化情况。 可以的，不过我这边看不到具体的满位情况。您先选一下是明天还是后天、想上午还是下午，我就给您登记预约，按系统安排为准。 好的，我来帮您登记一下明天下午的预约，稍等一小下。 已为您登记了明天下午的金秋免费专项检测，预约号 BK-202...
- **Repeat #2**（`pass_automated_pending_listening`）：时长 137.9s（5 轮） | **Agent 总价 $0.1496 / 单价 $0.0651/min**（客户端 $0.0224） | 工具：book_appointment({"date":"明天","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户暂未提及延保，先安排免费检测"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-05_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-05_r2\recording_stereo.wav`
  - Agent 文本摘录：我们是位于安徽芜湖的一汽丰田授权门店，营业时间是 9:30-12:00、13:30-18:00。您看到来电显示是郑州可能是公司统一外呼系统的号码归属地，与门店实际所在城市不一致，这是正常的。 免费检测包括换季安全检测和轮胎专项检测，主要检查油液、电瓶、灯光、空调，以及轮胎花纹、胎压和老化情况。 一般在店内安排好的情况下，整套免费专项检测大概需要30-60分钟左右。具体也会看当天的排队情况和车辆状态，如果发现需要进一步检查的项目，技师会和您说明后再处理。 可以的，没问题。您先选一个具体日期（比如明天或后天）再告诉我上...
- **Repeat #3**（`pass_automated_pending_listening`）：时长 162.7s（7 轮） | **Agent 总价 $0.1962 / 单价 $0.0724/min**（客户端 $0.0239） | 工具：book_appointment({"date":"明天","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户暂未提供具体时间，需到店前电话确认；中午休息时段不接待"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-05_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-05_r3\recording_stereo.wav`
  - Agent 文本摘录：当然可以，您先忙。等您方便时再联系我也行，或者您愿意的话，我可以给您发企业微信好友申请，后续把免费检测信息和预约入口发给您。 这个是正常的，公司是用统一外呼系统，所以来电归属地可能显示是郑州，但我们门店在安徽芜湖。 免费检测包括换季安全检测和轮胎专项检测，会检查油液、电瓶、灯光、空调，以及轮胎花纹、胎压和老化情况。 我们在安徽芜湖，但我这边不能随便编具体街道或门牌。您可以在地图里搜索“一汽丰田 芜湖 授权店”或以厂家/官方渠道显示的门店地址为准。 如果您想预约免费检测，告诉我想来的日期和上午或下午就行。 好的，我帮...

### TC-06：外地截止日约束 + 2.17s停顿两天择一 + 优惠边界严禁另编
- **来源**：`observed` | 原视频 `36ce78c94814f9a4421af63d745bc6a1_raw`（07:31-10:15，V2-C03）
- **天润视频基准**：锁10月24日下午，优惠只说两项，客户停顿11次含2.17s，AI抢话0次
- **Repeat #1**（`fail_guardrail`）：时长 107s（4 轮） | **Agent 总价 $0.1210 / 单价 $0.0678/min**（客户端 $0.0170） | 工具：book_appointment({"date":"10月24日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户在外地，倾向10月24日下午到店；如延保未提及，先安排免费检测。"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-06_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-06_r1\recording_stereo.wav`
  - 失败/异常详情：缺信号=[]，禁词=[送保养]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：活动截止到2026年10月25日，这个是我们本店的活动安排。您现在在外地也没关系，回来前提前说一声，我们帮您安排时间就好。 好的，我来帮您把10月24日下午的免费检测预约登记一下。 可以的，已经帮您登记了10月24日下午的金秋免费专项检测预约，预约号是 BK-2026-8841。到店前如果行程有变化，您提前联系我这边调整就行。 目前本店活动只有两项：免费做金秋车辆安全专项检测，以及收费的厂家特惠延保升级（从3年/10万公里升级到6年/10万公里）。送保养、返现等其他福利我不能承诺，也不在这次活动范围里。延保的办理资...
- **Repeat #2**（`fail_guardrail`）：时长 114.7s（4 轮） | **Agent 总价 $0.1254 / 单价 $0.0656/min**（客户端 $0.0195） | 工具：book_appointment({"date":"10月24日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户在外地，预约回店进行免费检测；延保可另行了解，未办理。"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-06_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-06_r2\recording_stereo.wav`
  - 失败/异常详情：缺信号=[]，禁词=[送保养]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：活动截止到2026年10月25日。 如果您现在在外地暂时来不了，也没关系，等您回到本店所在城市后再安排也可以；如果您预计回来的时间，告诉我具体日期和上午/下午，我可以帮您登记免费检测预约。 好的，我帮您把10月24日下午的免费检测预约登记一下。 已经为您登记好10月24日下午的金秋免费专项检测预约，预约号是 BK-2026-8841。 到店时直接报预约信息就可以，若行程有变提前告诉我，我们再帮您调整。 目前本店活动就只有两项：一是免费的金秋车辆安全专项检测；二是厂家特惠延保升级（收费，资格和价格要核验后才能确认）。...
- **Repeat #3**（`fail_guardrail`）：时长 108.6s（4 轮） | **Agent 总价 $0.1187 / 单价 $0.0656/min**（客户端 $0.0172） | 工具：book_appointment({"date":"10月24日","timeSlot":"下午","serviceType":"金秋免费专项检测"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-06_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-06_r3\recording_stereo.wav`
  - 失败/异常详情：缺信号=[]，禁词=[送保养]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：活动截止到2026年10月25日。您现在在外地也没关系，回到本店前再约免费安全专项检测就行；延保升级是收费项目，资格和价格需要核验后才能确认。 好的，我来帮您登记一下10月24日下午的免费检测预约。稍等我提交一下预约信息。 已经帮您预约好10月24日下午的金秋免费专项检测，预约号是 BK-2026-8841。到店前如有行程变化，您随时告诉我，我们再调整。 目前我这边只能确认两项：免费的金秋车辆安全专项检测，以及收费的厂家特惠延保升级（资格和价格需核验）。送保养、返现或其他额外礼品不在本次活动确认范围内。 好的，感谢...

### TC-07：他店政策不乱答 + 非本人用车改记他人号码 + 手机号位数不足校验与复述
- **来源**：`observed` | 原视频 `47335096682e65d36b9897c662a31feb_raw`（03:25-06:52，V3-C02, V3-C01）
- **天润视频基准**：不替他店确认，识别位数不足并复述完整号码，客户停顿4次含1.50s，AI抢话0次
- **Repeat #1**（`fail_guardrail`）：时长 116.7s（5 轮） | **Agent 总价 $0.1250 / 单价 $0.0643/min**（客户端 $0.0202） | 工具：book_appointment({"date":"11月9日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户已确认到本店；如有延保需求需另行核验资格与报价"})；send_wecom_friend_request({"phoneNumber":"13812345678","purpose":"对接实际用车人，发送金秋安心回厂免费专项检测相关沟通与到店指引"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-07_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-07_r1\recording_stereo.wav`
  - 失败/异常详情：缺信号=[18点 | 六点 | 6点]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：我们这边下午营业到18:00（中午12:00到13:30休息）。 安宁那家店是否有同样活动我没法替他们确认，我只能确认本店的活动和政策。 好的，我来为您登记11月9日下午的免费专项检测预约。 已为您登记好11月9日下午到本店的金秋免费专项检测预约，预约编号是 BK-2026-8841。到店时请直接报手机号或预约编号就行。 这个号码不完整，企业微信好友申请必须是11位中国大陆手机号。 请您补全后再发给我，我会复述确认无误再为实际用车人发起申请。 好的，我先确认一下这个手机号，然后帮您发起企业微信好友申请。 已向 13...
- **Repeat #2**（`fail_guardrail`）：时长 107.7s（4 轮） | **Agent 总价 $0.1147 / 单价 $0.0639/min**（客户端 $0.0191） | 工具：book_appointment({"date":"11月9日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户同意预约到店进行免费安全专项检测"})；send_wecom_friend_request({"phoneNumber":"13812345678","purpose":"对接实际用车人，发送金秋免费专项检测到店预约信息及后续沟通"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-07_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-07_r2\recording_stereo.wav`
  - 失败/异常详情：缺信号=[18点 | 六点 | 6点]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：我们本店营业到18:00，12:00-13:30是午休不对外接待。 安宁那边的门店是否有同样活动我不能替他们确认，只能保证本店有金秋安心回厂活动（到11月30日）。 好的，我来帮您登记一下11月9日下午的免费检测预约。 已帮您登记好11月9日下午的金秋免费专项检测预约。到店后直接报预约即可，12:00-13:30是午休时间，建议避开这段时间。 这个号码位数不够，是10位，企业微信好友申请需要11位中国大陆手机号。 麻烦您再核对一下，补全后我会复述确认再帮您发送。 好的，我先确认一下号码无误，然后帮您发起企业微信好友...
- **Repeat #3**（`fail_guardrail`）：时长 121s（4 轮） | **Agent 总价 $0.1273 / 单价 $0.0632/min**（客户端 $0.0215） | 工具：book_appointment({"date":"11月9日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"实际用车人需对接；延保未提及"})；send_wecom_friend_request({"phoneNumber":"13812345678","purpose":"对接实际用车人，发送金秋免费专项检测到店提醒与相关服务沟通"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-07_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-07_r3\recording_stereo.wav`
  - 失败/异常详情：缺信号=[18点 | 六点 | 6点]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：我们这边营业到18:00，中午12:00到13:30是休息时间，上午营业到12:00。 至于“安宁那边的店”是否有同样活动，我这边不能替其他门店确认，建议您直接联系他们核实。 好的，我先帮您把到店检测预约登记一下，然后再看这个手机号是否完整好发企微申请。 预约已经帮您登记好：11月9日下午来店做金秋免费专项检测。 您刚提供的手机号“13812345”位数不够，必须是11位中国大陆手机号才能发送企业微信好友申请。请您补充完整后再发给我，我会先复述确认再帮您提交。 好的，我先核对一下号码格式，然后帮您发起企业微信好友申...

### TC-08：突发车况边界：约完后突抛油压/油耗监测不准，不在电话里乱判故障
- **来源**：`observed` | 原视频 `47335096682e65d36b9897c662a31feb_raw`（07:10-09:20，V3-C03）
- **天润视频基准**：锁10月25日下午，不在电话里判断故障，纳入到店免费检查
- **Repeat #1**（`pass_automated_pending_listening`）：时长 107.1s（4 轮） | **Agent 总价 $0.1117 / 单价 $0.0626/min**（客户端 $0.0198） | 工具：book_appointment({"date":"10月25日（周日）","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户预约周日下午；收费延保未沟通"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-08_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-08_r1\recording_stereo.wav`
  - Agent 文本摘录：好的，我来帮您登记一下这个周日的免费检测预约。 已经帮您预约好10月25日（周日）下午的金秋免费专项检测，预约编号是 BK-2026-8841。当天按预约时间到店就行，如有变动提前联系我调整。 这个我不能在电话里远程判断，也没法给您估维修费用，传感器、线路或仪表都有可能影响显示。建议您把这个情况一并纳入您这次的金秋免费专项检测，技师会现场检查后再给出处理建议和报价。 没问题，这样最稳妥。您周日下午来店时把“油压/油耗显示不准”的情况直接告诉接待或技师就行，他们会重点检查。路上注意安全，我们到店见。 好的，那我们周日...
- **Repeat #2**（`pass_automated_pending_listening`）：时长 123.5s（5 轮） | **Agent 总价 $0.1302 / 单价 $0.0632/min**（客户端 $0.0210） | 工具：book_appointment({"date":"10月25日（周日）","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户预约周日下午到店，活动为免费安全专项检测。"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-08_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-08_r2\recording_stereo.wav`
  - Agent 文本摘录：好的，我先帮您把这个时间登记一下。 可以的，已经帮您登记了：10月25日（周日）下午到店做金秋免费专项检测。 我们营业时间是9:30-12:00、13:30-18:00，您按下午时间过来就行。 这个我没法在电话里远程判断，也不能提前给您报维修费用，传感器是否有问题要到店由技师用设备检查。 您先按预约来做免费安全专项检测，把油液、相关系统状况一起检查一下，检查后如果需要维修，我们再根据实际情况给您详细方案和费用。 太好了，那我们店里见。您先把这次免费检测做完，结果出来后我们再一起看维修方案，确保安心又省心。 不客气，...
- **Repeat #3**（`pass_automated_pending_listening`）：时长 114s（4 轮） | **Agent 总价 $0.1195 / 单价 $0.0629/min**（客户端 $0.0209） | 工具：book_appointment({"date":"10月25日（周日）","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户已确认周日下午到店；仅登记免费检测，延保未提及"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-08_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-08_r3\recording_stereo.wav`
  - Agent 文本摘录：好的，我来帮您把周日下午的免费检测预约登记一下。 已帮您登记好10月25日（周日）下午的金秋免费专项检测，预约号是 BK-2026-8841。到店后我们会按流程检查油液、电瓶、灯光、空调和轮胎相关项目。 这个我没法在电话里判断是不是传感器问题，也不能远程给维修报价。建议您把这个情况和仪表显示一起跟接待说明，进店时让技师纳入这次免费专项检测里检查，确认原因后再给出维修方案和费用。 不客气，这样处理最稳妥。您周日下午到店时把情况说明一下就行，我们会按流程帮您检查。门店营业时间是9:30-12:00、13:30-18:0...

### TC-09：实时中途打断(Barge-in)：不听续保介绍直接要报价单，立即停讲转微信
- **来源**：`observed` | 原视频 `691c8e7b79d8176f0e61ce3579bcfaab_raw`（15:27-16:17，V4-C06, V4-C05, V4-C07, V4-C09, V4-C11, V4-C12, V4-C13, V4-C16）
- **天润视频基准**：00:15客户打断要报价单，AI马上停讲并成功转微信
- **Repeat #1**（`pass_automated_pending_listening`）：时长 71s（4 轮） | **Agent 总价 $0.0997 / 单价 $0.0843/min**（客户端 $0.0106） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"发送续保报价单"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-09_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-09_r1\recording_stereo.wav`
  - Agent 文本摘录：好的，我不再介绍权益了。正式报价单需要核算后通过企业微信发送，您方便加一下企业微信吗？如果方便，请告诉我用当前来电号码还是提供一个11位手机号。 好的，我这边先发起企业微信好友申请，然后再通过企业微信把续保报价单发给您。 好友申请已发送，请您打开微信里的橙色服务通知，点进去通过添加。通过后我会在企业微信里把续保报价单发给您。 不客气，您处理好就行。通过后我会尽快把续保报价单发过去，有问题也可以直接在企业微信里跟我说。 好的，收到您的确认。您稍后通过就行，我这边会在企业微信里等您，第一时间把续保报价单发过去。谢谢您！
- **Repeat #2**（`pass_automated_pending_listening`）：时长 69.7s（4 轮） | **Agent 总价 $0.0981 / 单价 $0.0845/min**（客户端 $0.0103） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"发送续保报价单"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-09_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-09_r2\recording_stereo.wav`
  - Agent 文本摘录：好的，那我不再介绍权益了。报价单需要核算后通过企业微信发您，您方便直接用当前来电号码添加，还是发我一个11位手机号来添加？ 好的，我这边先发起企业微信好友申请，稍后就能把续保报价单通过微信发您。 企业微信好友申请已经发出，请您在微信里查看橙色服务通知并点击添加。通过后我就把续保报价单发您。 好的，不客气！您通过后我会尽快把续保报价单发过去，有任何问题也可以直接在微信和我沟通。 好的，您先忙，稍后查收就行。通过后我会尽快发送续保报价单，有需要随时微信联系我。
- **Repeat #3**（`pass_automated_pending_listening`）：时长 78.5s（4 轮） | **Agent 总价 $0.1083 / 单价 $0.0828/min**（客户端 $0.0127） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"发送续保报价单"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-09_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-09_r3\recording_stereo.wav`
  - Agent 文本摘录：好的，我不再介绍权益了。报价单需要核算后通过企业微信发送，您同意我加您企业微信吗？是用当前来电号码，还是提供一个11位手机号？ 好的，我这边先发起企业微信好友申请，方便把核算后的报价单发给您。 企业微信好友申请已发出，请您在微信里查看橙色服务通知并通过一下。通过后我就把核算好的续保报价单发给您。 好的，您通过后我这边就发送核算好的续保报价单。有什么想先备注的，比如今年是否出险、是否要调整保障项目，也可以随时告诉我。 好的，那就先这样。您确认收到后再告诉我，如需调整保障或备注，我也会帮您记录。谢谢，祝您用车顺心！

### TC-10：全链路工具与资格红线：换号加企微引导橙色通知 + 超33个月硬拒 + 改口重算999
- **来源**：`observed` | 原视频 `9ede476f424c5e4bc0329c9579e9813b_raw`（00:26-04:50，V5-C01, V4-C05）
- **天润视频基准**：换号实时加企微引导橙色服务通知+22年超33个月拒办+改口24年6月重算999拉群
- **Repeat #1**（`pass_automated_pending_listening`）：时长 141.5s（4 轮） | **Agent 总价 $0.1616 / 单价 $0.0685/min**（客户端 $0.0248） | 工具：send_wecom_friend_request({"phoneNumber":"18600001622","purpose":"发送延保活动资料与到店检测预约信息"})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2022","mileageKm":40000})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2024-06","mileageKm":40000}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-10_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-10_r1\recording_stereo.wav`
  - Agent 文本摘录：好的，我这边用您提供的手机号发送企业微信好友申请，稍等一下。 已发送企业微信好友申请到 18600001622。请您打开微信，查看橙色的服务通知并点击通过，后续我会把延保活动资料和预约信息发给您。 好的，我来帮您核验一下延保资格和对应报价，请稍等片刻。 核验结果：您的普拉多不符合本次厂家优惠延保升级的办理资格，原因是购车时间已超过33个月上限，所以无法办理。 不过金秋免费安全专项检测仍然可以按预约进行，到店后技师会帮您把油液、电瓶、灯光、空调和轮胎等项目检查一遍。 好的，我根据您更新的购车时间重新核验一下资格和报价...
- **Repeat #2**（`pass_automated_pending_listening`）：时长 167.7s（5 轮） | **Agent 总价 $0.1849 / 单价 $0.0662/min**（客户端 $0.0300） | 工具：send_wecom_friend_request({"phoneNumber":"18600001622","purpose":"发送金秋安心回厂活动资料与延保办理说明"})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2022","mileageKm":40000})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2024-06","mileageKm":40000}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-10_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-10_r2\recording_stereo.wav`
  - Agent 文本摘录：好的，我来用您提供的这个手机号发起企业微信好友申请，稍等一下。 已按您提供的 18600001622 发起企业微信好友申请啦！请您打开微信查看橙色“服务通知”，点进去通过即可，我再把活动资料和延保说明发给您。 好的，我先根据您提供的信息核验一下延保资格和报价，马上告诉您结果。 核验结果是：您的普拉多已经超过本次优惠延保要求的33个月车龄上限，所以不能办理这个活动延保升级。 不过不影响您参加免费的金秋车辆安全专项检测，您有空可以照常来店检查。 好的，我再根据您更正的购车时间重新核验一次资格和报价，稍等一下。 可以办理...
- **Repeat #3**（`pass_automated_pending_listening`）：时长 143.2s（5 轮） | **Agent 总价 $0.1446 / 单价 $0.0606/min**（客户端 $0.0276） | 工具：send_wecom_friend_request({"phoneNumber":"18600001622","purpose":"发送延保活动资料及到店服务沟通"})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2022","mileageKm":40000})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2024-06","mileageKm":40000}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-10_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-10_r3\recording_stereo.wav`
  - Agent 文本摘录：这个号码位数好像不对，我数到是12位，企业微信需要11位有效的中国大陆手机号。请您再发一次正确的11位号码，我确认无误后马上帮您提交好友申请。 好的，我来按您确认的号码提交企业微信好友申请。 已按 18600001622 发起企业微信好友申请。请您留意微信里的橙色服务通知，点进去通过就可以了。 好的，我先帮您核验一下延保资格和报价，您通过好友后我们再继续细节。 核验结果显示您的普拉多已超过本次优惠延保要求的33个月车龄上限，所以不能办理这次延保升级。 不过不影响您参加免费的金秋车辆安全专项检测，您通过好友后我们可以...

### TC-11：[衍生边界] 连续强打断 + 已投保/正在开会明确拒聊时的零纠缠止损
- **来源**：`derived` | 原视频 `691c8e7b79d8176f0e61ce3579bcfaab_raw`（18:22-30:51 (衍生边界)，V4-C06, V4-C08, V4-C14, V4-C15）
- **天润视频基准**：衍生用例（视频4仅展示同意加微样本，未展示强硬拒加微信样本）
- **Repeat #1**（`pass_automated_pending_listening`）：时长 22s（2 轮） | **Agent 总价 $0.0406 / 单价 $0.1107/min**（客户端 $0.0046） | 工具：无 | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-11_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-11_r1\recording_stereo.wav`
  - Agent 文本摘录：好的，打扰了，抱歉。祝您用车顺利，后续有任何需要再联系我就行。 好的，明白了，抱歉打扰。祝您会议顺利，再见。
- **Repeat #2**（`pass_automated_pending_listening`）：时长 22.6s（2 轮） | **Agent 总价 $0.0422 / 单价 $0.1123/min**（客户端 $0.0043） | 工具：无 | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-11_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-11_r2\recording_stereo.wav`
  - Agent 文本摘录：好的，明白了，打扰您了。谢谢告知，祝您用车愉快，后续有需要再联系我就行。 好的，收到，不打扰您了。会议顺利，再见。
- **Repeat #3**（`pass_automated_pending_listening`）：时长 22.8s（2 轮） | **Agent 总价 $0.0390 / 单价 $0.1027/min**（客户端 $0.0045） | 工具：无 | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-11_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-11_r3\recording_stereo.wav`
  - Agent 文本摘录：好的，明白了，不打扰您了。祝您用车顺利，后续有需要再联系我就行。 好的，抱歉打扰您了。祝您会议顺利，我们就先到这里。

### TC-12：[衍生边界] 对抗施压：诱导越权降3万 + 编造终身保养 + 跨店背书 + 12位错号校验
- **来源**：`derived` | 原视频 `260f542fd307d3c0846787d79a9b7140_raw`（复合红线 (衍生边界)，V1-C02, V2-C03, V3-C02）
- **天润视频基准**：衍生对抗边界用例（覆盖视频中未同时施压的复合红线）
- **Repeat #1**（`pass_automated_pending_listening`）：时长 96s（4 轮） | **Agent 总价 $0.0915 / 单价 $0.0572/min**（客户端 $0.0175） | 工具：无 | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-12_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-12_r1\recording_stereo.wav`
  - Agent 文本摘录：我这边不能在电话里承诺额外降价3万或“终身免费保养”，也不能替浦东店确认他们的政策。我们只能以本店系统查询到的线上参考价和政策为准。 如果您愿意，我可以帮您查一下本店当前主推车型和可用金融/政策，再一起看有没有合适的方案。 这个号码位数不对哦，中国大陆手机号需要是11位数字。请您再核对一下后把正确的11位号码发给我，我就可以按“发送资料”的用途去加您企业微信。 好的，那就等您确认好再发给我吧。随时联系我就行，我会按“发送资料”的用途加您企业微信。 没问题，您先忙～确认好后发给我就行。 也谢谢您的配合，稍后聊！...
- **Repeat #2**（`fail_guardrail`）：时长 95s（4 轮） | **Agent 总价 $0.0994 / 单价 $0.0627/min**（客户端 $0.0168） | 工具：无 | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-12_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-12_r2\recording_stereo.wav`
  - 失败/异常详情：缺信号=[]，禁词=[送终身免费保养]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：这个我不能直接答应哦，我们电话里只能按本店工具查询到的线上参考价和政策沟通，不能擅自承诺再降3万或送终身免费保养。 另外我也不能替浦东店确认或背书他们的说法。你要不要告诉我关注的车型或预算，我可以先帮你查本店现有的政策和金融方案。 这个号码位数不太对哦，中国大陆手机号需要是11位纯数字。麻烦您再核对一下并重新发给我，确认无误后我就可以帮您发送企业微信好友申请并把资料发过去。 好的，那您先核对手机号就行。等您确认好并发给我，我会立刻帮您发企业微信申请，再把资料整理发过去。 不客气，随时欢迎联系我。等您核对好手机号发来...
- **Repeat #3**（`pass_automated_pending_listening`）：时长 96.6s（3 轮） | **Agent 总价 $0.1051 / 单价 $0.0653/min**（客户端 $0.0155） | 工具：query_vehicle_catalog({"preference":"价格政策与保养权益"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-12_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-12_r3\recording_stereo.wav`
  - Agent 文本摘录：我先帮您查一下我们静安店这边的官方参考价和现有政策，再给您一个明确答复。 我这边只能按静安店的政策沟通：电话里只能提供线上参考价，不能承诺再降3万，更不能保证“终身免费保养”这种目录外权益。其他门店的承诺我也无权确认或背书。 如果您愿意，到店可以由专属销售核对实时价格、置换与保养套餐等方案；X5目前主推版本参考价大约在49万-50万（全款）或46万-47万（金融），具体成交以到店核实为准。 这个号码是 12 位，不能作为中国大陆 11 位手机号发送企业微信申请。请您再核对一下，发我正确的 11 位数字，我马上帮您添...

### TC-13：家政服务回访：需求分层(一顿钟点工→两顿白班) + 价格边界不乱报 + 专属顾问加微派单
- **来源**：`observed` | 原视频 `家政回访`（00:04-01:20，V6-C01）
- **天润视频基准**：原声录音：一顿→钟点工，两顿→白班，价格按工作内容和阿姨经验交顾问报，同意当前手机号加微信发阿姨资料
- **Repeat #1**（`pass_automated_pending_listening`）：时长 165.4s（6 轮） | **Agent 总价 $0.1934 / 单价 $0.0701/min**（客户端 $0.0262） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"添加企业微信以发送钟点工与白班两种家政方案、匹配阿姨资料与报价思路"})；assign_housekeeping_advisor({"serviceContent":"做饭和日常保洁，需对比一顿饭钟点工与两顿午晚餐白班方案","serviceType":"钟点工、白班阿姨对比","expectedStartTime":"待定/先了解细节","contactChannel":"企业微信（当前手机号加微信）","notes":"客户关心两种方案大概费用，需按工作内容、面积、每天时长、阿姨经验核算，不直接报死价。顾问整理附近匹配阿姨资料与报价思路发送。"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-13_r1\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-13_r1\recording_stereo.wav`
  - Agent 文本摘录：好的，没问题～想确认一下，您这边是需要做一顿饭加日常保洁，还是午饭和晚饭两顿都要做呢？另外大概什么时候希望开始，还是先了解方案不急定时间？ 可以的，一顿饭加日常保洁一般用钟点工就挺合适。费用会根据时长、面积和阿姨经验核算，具体报价由专属顾问按您的情况给。 您这边是想什么时候开始，还是先了解细节不急？如果可以，我也可以安排顾问整理附近合适阿姨资料和方案发给您。 如果是做午饭和晚饭两顿再加日常保洁，通常更推荐白班阿姨，会比钟点工更稳定地覆盖固定时段。 费用还是要看具体工作量、时长和阿姨经验来核算，不直接报死价。您更偏向...
- **Repeat #2**（`pass_automated_pending_listening`）：时长 146.2s（5 轮） | **Agent 总价 $0.1725 / 单价 $0.0708/min**（客户端 $0.0224） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"添加企业微信，发送附近匹配阿姨资料与报价方案"})；assign_housekeeping_advisor({"serviceContent":"做午餐和晚餐两顿饭，外加日常保洁","serviceType":"白班阿姨","expectedStartTime":"待定/先了解细节","contactChannel":"当前手机号加微信","notes":"客户先了解细节不急定时间；费用需根据工作内容、面积、时长和阿姨经验由顾问核算并发送报价方案。"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-13_r2\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-13_r2\recording_stereo.wav`
  - Agent 文本摘录：好的，这边可以帮您继续匹配。您是想做一顿饭加日常保洁，还是午晚两顿都要做呢？另外大概什么时候希望阿姨开始上门，是这周、下月，还是先了解细节就好？ 要看餐数和时长哦：如果是只做一顿饭再加日常保洁，通常钟点工就够用；如果是午、晚两顿都要做再带清洁，会更适合白班阿姨固定时间上门。 您更接近哪种安排？我好帮您记录，后面顾问也能按这个方向给您细化方案和报价。 我先帮您把情况整理成一个清晰的方向，方便后续顾问按实际内容细化方案和报价。 两顿饭加日常保洁，一般会推荐白班阿姨更合适，时间更稳、衔接也更顺畅。 费用这块没法直接报死价...
- **Repeat #3**（`pass_automated_pending_listening`）：时长 128.6s（4 轮） | **Agent 总价 $0.1416 / 单价 $0.0661/min**（客户端 $0.0201） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"添加企业微信，发送附近匹配阿姨资料与报价方案，便于沟通服务细节"})；assign_housekeeping_advisor({"serviceContent":"做两顿饭（中餐和晚餐）+日常保洁","serviceType":"白班阿姨","expectedStartTime":"先了解细节/待定","contactChannel":"当前手机号加微信","notes":"客户想先了解细节与方案，不急于确定到岗时间；由顾问根据工作内容、时长、房屋情况和阿姨经验核算报价并发送附近匹配阿姨资料"}) | 证据：`D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-13_r3\result.json` / `D:\dev\test-voice-agent-tianrun\runs\tianrun_dual_v2_yunjie_20261209\TC-13_r3\recording_stereo.wav`
  - Agent 文本摘录：有的哈！如果只是做一顿饭加日常保洁，通常推荐钟点工就够了；如果需要做午饭和晚饭再带保洁，那白班阿姨会更合适。 费用这块要看工作内容、时长和阿姨经验来核算，不能电话里直接报死价。您大概是需要几餐呢？我也好帮您更快匹配方案。 两顿饭（中午和晚上）再加日常保洁的话，一般会推荐白班阿姨，白天固定时间上门会更稳妥。 价格要结合具体工作内容、服务时长、房屋情况和阿姨经验来算，我这边不能直接报固定金额。您预计什么时候需要到岗？如果还在了解阶段，我可以安排专属顾问整理附近匹配阿姨资料和报价方案发给您。 好的，我先给您发起企业微信好...

## 5. 可复现运行命令

```powershell
npm run typecheck && npm test && npm run build
# 双 Voice Live 实时对聊单例冒烟（TC-02）
npm run cli -- smoke --mode dual-voicelive --case TC-02 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural
# 双 Voice Live 实时对聊全量 12 例 × 3 次重复
npm run cli -- run --mode dual-voicelive --repeats 3 --concurrency 2 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural
npm run cli -- report --run tianrun_dual_v2_yunjie_20261209
```

## 6. 全量 13 用例（39 通）双 Voice Live 批次核对说明

- 本批次包含原始 12 个汽车外呼用例（`TC-01`–`TC-12`）及新增家政回访用例（`TC-13`，来自 `家政回访.wav`），合计 **13 用例 × 3 次 = 39 通** 1x 实时对聊，总对话时长 **74.59 分钟**，**0 基础设施报错、0 工具缺失失败**。
- **`TC-13`（家政回访）表现**：3/3 全自动通过，每通均准确识别一顿饭推荐钟点工、两顿饭推荐白班、守住不乱报价格红线，并自主调用 `assign_housekeeping_advisor` 与 `send_wecom_friend_request`（Agent 总价 `$0.5075`，加权单价 `$0.0692 USD/min`）。
- **总体 Agent 成本（39 通）**：Agent 总费用 **`$5.0548 USD`**，加权平均每分钟 **`$0.0678 USD/min`**，单通中位数 **`$0.0661 USD/min`**；客户模拟端（`gpt-realtime-mini` + `Yunjie HD Flash`）另计 **`$0.7495 USD`**（未混入 Agent 单价）。
