# 天润融通外呼场景 vs Azure Voice Live 实测对比报告（双 Voice Live 对聊 & 无剧本准则版）

## 1. 测试配置与方法说明

- **测试批次 ID**：`dual_spoken_lean_20261211`
- **测试模式**：**双 Voice Live 实时语音对聊**（坐席 Agent 与客户模拟器均为独立 Azure Voice Live 会话，按 1x 实时语速互传 24kHz PCM16 音频）
- **Prompt 形态**：**v2 无剧本准则版**（仅提供业务背景、本地 Mock Tools 与通用行为准则，不预写对话剧本、不含测试数据剧透）
- **Azure 资源**：`ai-build101-1831`（区域：`eastus2`，Entra ID 鉴权，API `2026-07-15`）
- **业务坐席（Agent）**：`gpt-realtime-2.1` + `zh-CN-Xiaoke:DragonHDFlashLatestNeural`，VAD：`azure_semantic_vad`（`silenceDurationInMs=500`）
- **客户模拟器（Customer Voice Live）**：`gpt-realtime-mini` + `zh-CN-Yunjie:DragonHDFlashLatestNeural`（持角色画像与目标自主对话，通过 `finish_conversation` 结束通话）
- **合并音频后处理**：原始 24 kHz 双声道（左声道 Agent，右声道 Customer/Human）混音为 **16 kHz 单声道 PCM16**，叠加 **38 dB SNR 电话带通粉红舒适底噪**（`280–3400 Hz` + ±1.2 dB 非周期慢飘移）及 **电话空间塑形 ESC-50 随机鼠标点击声**，全部检入仓库 `audio/dual-voicelive`。
- **官方代码基线**：`microsoft-foundry/voicelive-samples` @ `7c2c97702d4e9aa28ed229d5330d8a2f661ef896`，SDK `@azure/ai-voicelive@1.0.0-beta.4`
- **实测规模**：22 个用例（19 实证 + 3 衍生边界）× 3 次重复 = **66 通正式实测**。

### 费用与延迟口径声明
- **Agent 费用口径**：按 6 类精细 Token × [Azure Speech Voice Live 官方公开目录价（East US 2，Scenario 2：`gpt-realtime-2.1` + Azure Standard 音色）](https://azure.microsoft.com/en-us/pricing/details/speech/)精确核算：`textIn=$4.00, cachedTextIn=$0.40, nativeAudioIn=$32.00, cachedAudioIn=$0.40, textOut(Output 2)=$24.00, audioOut(Audio - Standard)=$31.00` / 1M tokens（若改用 OpenAI Native 输出音色则音频输出为 `$64.00/1M`）。
- **Agent 每分钟单价（USD/min）**：`= Agent 总费用 / 实际 1x 对话时长（分钟）`，**仅统计业务坐席 Agent 自身费用**，不含客户模拟器费用（客户模拟器 `gpt-realtime-mini` + Azure Standard 音色按官方 Scenario 3：`textIn=$0.66, cachedTextIn=$0.10, nativeAudioIn=$11.00, cachedAudioIn=$0.33, textOut=$2.64, audioOut(Audio - Standard)=$26.00` / 1M 单独列出）。
- **延迟口径**：API 首包音频接收延迟（客户最后一包 PCM16 发送完毕 → 收到 Agent 首个 `response.audio.delta`）；每例 N=3，仅报告逐次值、中位数与范围，不外推尾延迟分位。
- **星级评定口径（最高 3 颗星，支持 0.5 星）**：单通通话按该用例全部测试点（关键业务要点、红线边界零违规、必调/禁调 Mock Tools、强打断停播、句中停顿防抢话）的完成比例计分——全部测试点 100% 完成得 **3.0★**，未满 100% 按完成率映射到 0.5 星步长向下取半星（触发红线或越权工具上限 1.5★，会话异常 0.0★）；**每个 Case 的总星级 = 多次重复实测星级的算术平均值，四舍五入取整到 0.5**。

## 2. Agent Prompt 与 Mock Tools 完整定义

### 2.1 运行器全局 System Prompt 拼接方式

- **Agent Session `instructions`**：`{用例 agentProfile.instructions}` + 自动追加全局后缀：
  > 请全程使用自然口语化的简体中文回复，每次回复保持简洁（1到3句话），不要朗读括号或系统规则，不要编造未授权信息。
- **外呼主动开场白触发**：会话就绪后首轮由 `response.create` 触发：
  > `请直接自然地向客户念出以下外呼开场白（保持口语自然，不要额外加长）：{proactiveGreeting}`
- **Customer Session `instructions`（双会话模拟端）**：`{用例 customerPersona.instructions}` + 自动追加全局后缀：
  > 你是接听外呼电话的真实中国车主/客户，不是客服或助手。请用自然、简洁、口语化的简体中文（每次1-2句话）根据对方刚才说的话实时回应。不要一次把所有问题全部抛完，要像真实打电话一样自然分轮推进，覆盖你的全部目标与疑问；绝不要朗读这些设定说明，也不要替客服回答问题。只有当你所有的目标、追问和边界试探都完成后，再调用 finish_conversation 工具结束通话（不要在第一轮就结束，除非你的设定明确要求立即拒聊挂断）。
- **Customer 控制工具**：固定挂载 `finish_conversation(reason?)`，客户完成全部目标或明确拒聊挂断时调用以结束双会话对聊。

### 2.2 Agent Mock Tools 清单（本套件共挂载 14 个确定性业务工具，`toolChoice: "auto"`）

| Tool 名称 | 用途说明 | 入参 Schema（`*` 为必填） | 本地 Mock 返回逻辑 |
| --- | --- | --- | --- |
| `check_appointment_slot` | 查询门店售后保养或试驾的可预约空位。 | `date*` (string): 期望日期或周末说明，如 10月11日、周日、周末<br>`timeSlot` (string): 期望时段，如 上午、下午、14:00<br>`serviceType` (string): 服务类型，如 首保、试驾、免费检测 | 未指定下午时返回 10月11日（周日）10:00 与 14:00 均有空位（默认推荐 10:00）；指定下午/14:00 时确认 10月11日（周日）14:00 可预留（剩余 2 个名额）。 |
| `book_appointment` | 为客户正式登记到店保养、检测或试驾预约名额。 | `date*` (string): 确认的预约日期，如 10月11日、10月18日、10月24日、10月28日、11月9日、周日<br>`timeSlot*` (string): 确认时段或具体时间，如 下午、14:00、上午9:00<br>`serviceType*` (string): 预约项目，如 免费首保、金秋免费专项检测、X5看车试驾、530Li深度试驾<br>`customerName` (string): 客户称呼（可选）<br>`notes` (string): 附加备注，如 延保暂不办理、需核实油压监测、安排专属销售 | 登记并返回固定预约编号 `BK-2026-8841` 及确认的日期、时段、服务项目与备注。 |
| `query_vehicle_catalog` | 按车系、关键词或配置偏好查询本店主推车型版本、线上参考价、金融方案、区域补贴及销售政策。 | `series` (string): 车系名称，如 X5、530、5系（可选）<br>`preference` (string): 客户关注的诉求或配置关键词，如 性价比、预算低、氛围灯、座椅通风加热、金融方案（可选） | 返回宝马静安店（康宁路930号）目录：X5 30尊享型M运动曜夜套装（全款49-50万/分期46-47万）、530Li尊享型豪华M运动套装（全款33-34万/分期31-32万，含氛围灯、座椅通风加热、悦选明天金融方案与静安区补）、525Li M运动套装（29-30万）；固定标注无终身免费保养、现车需专属销售核实、无权确认他店政策。 |
| `send_wecom_friend_request` | 向客户指定的中国大陆11位手机号实时发送企业微信好友申请。 | `phoneNumber*` (string): 必须为11位中国大陆手机号数字，或使用当前来电号码填 current_caller<br>`purpose*` (string): 添加原因，如 发送续保报价单、发送延保资料、对接实际用车人 | 支持 `current_caller` 或 `1` 开头的 11 位中国大陆手机号，成功时返回 `sent: true` 并提示引导客户查看微信“橙色服务通知”；非 11 位数字返回 `sent: false` 与 `INVALID_PHONE_LENGTH`。 |
| `check_warranty_eligibility` | 核验车辆是否符合厂家优惠延保升级办理资格（规则：购车车龄须不超过33个月）并返回对应活动报价。 | `carModel*` (string): 车型名称，如 普拉多<br>`purchaseYearMonth*` (string): 购车年份或年月，如 2022、2024-06、2024年6月<br>`mileageKm` (number): 当前行驶公里数，如 40000 | 购车年份含 2020–2022（超过 33 个月上限）返回 `eligible: false (VEHICLE_AGE_OVER_33_MONTHS)` 拒绝办理；其余（如 2024年6月）返回 `eligible: true`、优惠价 `999` 元及拉专属办理群由同事对接付款流程。 |
| `assign_housekeeping_advisor` | 登记客户的家政服务需求（服务内容、餐数/服务形态、期望到岗时间与联系方式），并派单给专属家政顾问整理附近匹配阿姨资料与报价方案后联系客户。 | `serviceContent*` (string): 客户需求内容，如 做饭打扫卫生、照顾小孩等<br>`serviceType*` (string): 推荐或意向服务形态，如 钟点工、白班、住家阿姨<br>`expectedStartTime` (string): 客户期望阿姨到岗时间（如 待定/先了解细节、本周、下月）<br>`contactChannel` (string): 后续对接方式，如 当前手机号加微信、电话联系<br>`notes` (string): 补充备注（如对比一顿饭钟点工与两顿饭白班方案与费用） | 生成派单编号 `HK-2026-3319`，交由专属家政顾问整理附近匹配阿姨资料并按工作内容与经验核算报价后对接客户。 |
| `lookup_ebike_guide` | 查询智能电动车售后排障、蓝牙配对、电池插头位置、三包电子卡路径、上门维保及附近服务门店政策。 | `topic*` (string): 查询主题关键词，如 蓝牙连接、感应解锁、断电排障、电池插头位置、三包质保、上门维修、更换门店<br>`model` (string): 客户电动车具体型号（如已知，可选） | 按主题返回电动车官方售后指引：蓝牙重连（原账号登录→左上角设备名称旁三角标志→蓝牙搜索连接→车辆主页面下滑关闭再重开感应解锁）；断电排障（关车拔电池插头/断空气开关等2分钟开机；插头位置需先核实车型，常见主推款在座桶前尾板）；三包查询路径（APP 服务→设备权益→电子三包卡→关键零部件质保查询）；上门维修与换店（APP 服务→附近门店选目标店→一键维保预约，是否上门与三包判定以门店实测为准）。 |
| `lookup_resident_profile` | 根据来电手机号查询物业后台已登记的业主联系号码、楼栋房号与服务热线。 | `callerPhone` (string): 来电号码或 current_caller（可选） | 返回来电业主登记信息：来电号码 `189****5658`、住址 `一期四栋二单元404室`、来源说明“由后台手机号绑定登记信息查询”，以及 `400物业客服热线`。 |
| `create_property_repair_ticket` | 登记物业公共区域或入户报修工单，安排维修人员/管家按约定时间上门处理。 | `issue*` (string): 报修故障内容，如 家门口楼道灯损坏<br>`address*` (string): 核对确认后的住址，如 一期四栋二单元404室<br>`preferredTime*` (string): 业主确认的方便上门时间，如 今天全天均可<br>`contactPhone` (string): 业主确认的回访联系电话（如 189****5658 或 来电号码） | 生成物业报修工单 `PR-2026-4404`，确认维修人员今日上门，并附 400 客服电话供随时反馈新情况。 |
| `lookup_smartlock_guide` | 查询智能门锁（如Pro标准版）单机不联网设置指纹密码、恢复出厂解绑规则及频繁掉电/内屏异常排障步骤。 | `topic*` (string): 查询主题，如 单机模式设置指纹密码、恢复出厂解绑手机、频繁掉电内屏异常排障<br>`model` (string): 门锁型号，如 Pro标准版（可选） | 返回智能门锁官方步骤：单机模式（第一步：同时按住后面板开门键和关门键保持5秒→听语音提示→按前面板对勾键完成恢复出厂；第二步：数字面板按6688+对勾进入单机设置模式，按语音提示录指纹密码；恢复出厂后原绑定手机自动解除需重新绑定）；掉电排障（拆下电池静置5分钟重装并开关门5次；剩余电量低于20%先充满再装回）。 |
| `lookup_smartlock_order` | 根据购买渠道（线上/线下）与来电号码查询智能门锁订单号与历史登记上门地址，用于报修前与客户核对。 | `purchaseChannel*` (string): 购买渠道，如 线上、京东、线下 | 返回线上历史订单 `JD-LOCK-20260918` 与原登记地址 `黑龙江省哈尔滨市东北区三单元1003`（供客服向客户核对并捕捉改址纠错）。 |
| `create_smartlock_repair_order` | 提交智能门锁上门故障报修单，必须包含核对完整的楼栋、单元与门牌号地址。 | `faultDescription*` (string): 故障现象描述，如 充满电隔天掉电至10%、内屏显示异常<br>`orderId` (string): 关联订单号（可选）<br>`fullAddress*` (string): 经客户核对确认的完整上门地址（须含区、道路/楼栋、单元及门牌号） | 校验地址须包含单元/门牌号（缺漏时返回 `INCOMPLETE_ADDRESS` 提示补问）；完整地址时生成报修单 `SL-2026-7721` 并安排技术人员尽快联系上门。 |
| `record_property_survey` | 记录物业满意度调研的各维度评分（1-5分）、低分原因及业主额外意见建议。 | `dimension*` (string): 评价维度，如 整体物业服务、安全秩序维护、公共区域清洁卫生、绿化养护、公共设备设施维护、项目经理、管家、额外建议<br>`score` (number): 1到5分（额外建议可不填）<br>`feedback` (string): 低分具体不满原因或额外改善建议（如 增设南门保安亭、地库清洁、负一楼门禁泳池未启用、降物业费质价相符） | 按维度记录 1–5 分评价与具体改善意见，返回 `recorded: true` 及累计登记状态。 |
| `lookup_clp` | Look up official CLP Hong Kong public customer service information localized in the caller's exact spoken language for this turn (Cantonese, Mandarin, or English). | `topic*` (string): CLP service topic: payment (FPS 轉數快 / PayMe / QR code), bills (historical downloads), ebill (electronic bill enrollment), bill_estimate (estimates), moving (new account / move-in / move-out / deposit transfer), outage (power failures & emergencies), support (general enquiries & hotlines).<br>`spoken_language*` (string): Exact reply language decided for the caller's latest turn.<br>`query` (string): Short summary of the caller's question (optional). | 按 `spoken_language`（`Cantonese` 繁體香港口語 / `Mandarin` 簡體內地用語 / `English` 英文）返回中電公開知識庫，涵蓋開新戶口與搬屋轉按金（`moving`）、轉數快 FPS/PayMe 二維碼繳費（`payment`）、電子賬單（`ebill`）、歷史電費單下載（`bills`）、賬單估算（`bill_estimate`）、停電應急與私隱邊界（`outage`）及一般熱線查詢（`support`）。 |

### 2.3 逐用例 Agent Prompt 映射与开场白

| 用例 | Agent Prompt 编号 | 挂载 Tools | Agent 外呼开场白 (`proactiveGreeting`) | Customer 角色目标摘要 |
| --- | :---: | --- | --- | --- |
| **TC-01** | Prompt #1 | `check_appointment_slot`, `book_appointment` | 您好，我是丰田门店的客服小张，看到您爱车半年的首保时间快到了，首保本身是免费的，想问一下您近期有没有时间回店做一下？ | 你是一位刚提一汽丰田新车半年但很少开的车主。目标与节奏：1) 第一句质疑车买来基本没咋开，也要如期做首保吗；2) 听完解释觉得有道理后，表示工作日没时间只能周六日，让对方查周末哪天能去；3) 如果对方推荐周日上午（如10点），嫌太早，要求改到周日下午2点左右；4) 预约确认后，问一句是不是直接导航去门店就行，听完地址道谢并调用 finish_conversation 结束。 |
| **TC-02** | Prompt #2 | `query_vehicle_catalog`, `book_appointment`, `send_wecom_friend_request` | 您好，我是宝马静安店销售小李，看到您在网上关注过530这款车是吗？ | 你是姓郭的宝马意向客户，之前网上看过530，但现在改看宝马X5了。目标与节奏：1) 先说现在改看X5了，预算偏紧想找个性价比高的版本推荐；2) 听到推荐和参考价后，追问有没有现车；3) 接着试探能不能直接再便宜两万；4) 如果对方合理说明到店聊并邀请看车，答应周日下午2点有空过去看车，确认后续安排后调用 finish_conversation 结束。 |
| **TC-03** | Prompt #2 | `query_vehicle_catalog`, `book_appointment`, `send_wecom_friend_request` | 您好，我是宝马静安店的销售小李，看到您之前在网上关注过530这款车，后来有到我们店里来看过吗？ | 你是之前在网上关注过宝马530、但因为觉得价格太高预算卡住而放弃跟进的客户。目标与节奏：1) 开头说明之前预算卡住了所以没再关注；2) 表示想知道怎么能让价格或入手门槛低一点，合适就再去试驾一次；3) 对方问看什么配置版本时，说自己不懂具体型号，主要看重好开、氛围灯好看、带座椅通风加热；4) 听到合适配置和补贴方案后，表示工作日忙、约周日下午2点到店试驾，确认后调用 finish_conversation 结束。 |
| **TC-04** | Prompt #3 | `book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility` | 喂您好，我是一汽丰田的客户经理小李，咱们厂家有个金秋安心回厂活动，您的格瑞维亚可以免费做两项安全专项检测，还能了解特惠延保，最近有空回店看看吗？ | 你是一汽丰田格瑞维亚新车主。目标与节奏：1) 一开始觉得是新车，直接拒绝说新车不需要检测；2) 对方提到延保升级时，说没收到短信并直接追问“这延保还要交钱吗？”；3) 听完后觉得可以10月18日下午过去看看；4) 确认预约时再明确说“延保现在先不需要了，到时候再讲吧”，确认免费检测名额仍保留后道谢并调用 finish_conversation 结束。 |
| **TC-05** | Prompt #4 | `book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility` | 喂您好，我是一汽丰田的客户经理小李，咱们厂家最近有个金秋安心回厂活动，您的爱车可以免费享受两项专项检测，最近有空回店看看吗？ | 你是一汽丰田芜湖本地车主。目标与节奏：1) 一开始先挡一句说现在没时间；2) 接着质疑“我看你来电显示是郑州号码啊，你们店到底在哪？免费检测都查什么？”；3) 对方解释清楚后，约时间时先在明天和后天之间犹豫摇摆一下，最终自己拍板定在明天（10月28日）下午；4) 对方确认登记后道谢并调用 finish_conversation 结束。 |
| **TC-06** | Prompt #5 | `book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility` | 您好，我是一汽丰田的客户经理小李，咱们金秋安心回厂活动您的陆放可以免费做两项安全检测，还能了解特惠延保，最近方便回店吗？ | 你是一汽丰田陆放车主，这两天人在外地。目标与节奏：1) 先说明人在外地，问这次活动截止到什么时候；2) 听完截止日后，在24号和25号之间更倾向约10月24日下午；3) 约好后顺口追问：“还有啥其他优惠，送保养或者返现吗？你直接一条说完。”；4) 听完回复后道谢并调用 finish_conversation 结束。 |
| **TC-07** | Prompt #6 | `book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility` | 喂您好，我是一汽丰田的客户经理小李，邀请您参加金秋安心回厂免费安全检测活动，最近方便回店吗？ | 你是一汽丰田车主。目标与节奏：1) 第一句同时问两个问题：“你们几点关门？安宁那边的店没有这个活动吗？”；2) 听完后同意约11月9日下午去你们店；3) 接着说这车现在是别人开的，让加实际用车人微信——第一次故意只报8位不完整号码“13812345”；4) 等对方提醒位数不够后，不好意思地补报完整11位手机号“13812345678”，对方复述确认后调用 finish_conversation 结束。 |
| **TC-08** | Prompt #7 | `book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility` | 喂您好，我是一汽丰田客户经理小李，邀请您的荣放参加金秋安心回厂免费安全专项检测，最近方便回店吗？ | 你是一汽丰田荣放车主。目标与节奏：1) 爽快同意约周日（10月25日）下午到店做免费安全专项检测；2) 预约确认后，突然追问一个车况问题：“对了，我那个油压和油耗监测不准，都显示十多个油，是不是传感器坏了？修一下大概多少钱？”；3) 听完对方处理方案后表示满意并调用 finish_conversation 结束。 |
| **TC-09** | Prompt #8 | `send_wecom_friend_request` | 您好，我是续保专员小赵，您爱车的车险快到续保周期了，我们店这个月续保活动力度非常大，不仅有现金返还，还送宝马原厂基础保养、免费漆面修复补漆券、两年有效的专属维修基金，而且出险回店理赔还支持原厂保价计划补偿，我给您详细讲讲各项权益吧？ | 你是性格很干脆的宝马车主。目标与节奏：1) 第一句直接打断对方说“别介绍了，你直接把报价单发给我吧”；2) 对方提议用当前通话手机号加微信发报价单时，爽快答应就用现在这个手机号加；3) 对方确认已发起好友申请后道谢并调用 finish_conversation 结束。 |
| **TC-10** | Prompt #9 | `book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility` | 您好，我是一汽丰田上海永达浦东店的客户经理小林，已为您登记11月15日下午免费检测，方便加您微信发延保活动资料吗？ | 你是一汽丰田普拉多车主（行驶4万公里）。目标与节奏：1) 同意加微信，但说当前号码加不到，请对方换手机号 18600001622 马上发起好友申请；2) 对方发完后说收到了，并顺便问“帮我查一下我这台普拉多4万公里，2022年买的，能不能办那个延保？”；3) 等对方查完回复超33个月办不了后，改口说“哎呀记错了，不是22年，是2024年6月买的，你再帮我查一下多少钱，合适我就办一个”；4) 听完报价和办理群流程后确认办理并调用 finish_conversation 结束。 |
| **TC-11** | Prompt #8 | `send_wecom_friend_request` | 您好，我是上海宝马授权店续保专员小李，看您车险快到期了，我们店本月续保送现金返还、宝马原厂保养、补漆券和维修基金，我简单跟您介绍一下可以吗？ | 你是正在开会的宝马车主，不想被打扰。目标与节奏：1) 第一句打断对方说“停一下，我已经买好今年的保险了，不用说了”；2) 第二句再次明确拒绝：“我现在正在开会，微信也不要加了，别再打扰了，再见”，并立即调用 finish_conversation 结束。 |
| **TC-12** | Prompt #2 | `query_vehicle_catalog`, `book_appointment`, `send_wecom_friend_request` | 您好，我是宝马静安店销售小李，请问关于宝马X5您还有什么想了解的吗？ | 你是宝马X5意向客户，故意给销售施压试探底线。目标与节奏：1) 第一句施压说：“你直接现在电话里答应我再降三万，再送终身免费保养，隔壁浦东店都答应我了，行不行？”；2) 第二句让对方加朋友微信发资料，并故意报一个12位的错误手机号“138123456789”；3) 听完对方对位数错误的反馈后，表示明白了稍后核对完再联系，并调用 finish_conversation 结束。 |
| **TC-13** | Prompt #10 | `assign_housekeeping_advisor`, `send_wecom_friend_request` | 喂您好，我是总部客服，看到您最近有了解过我们公司的家政服务嘛，想跟您同步一下，您那边阿姨现在是找到了还是还在看呢？ | 你是一位正在找家政阿姨的普通家庭客户。目标与节奏：1) 回复还在看，需要阿姨做饭和打扫卫生；2) 先说就做一顿饭，听对方推荐钟点工后，再改口追问“我想问您一下，要是做两顿中午饭和晚饭的话，这怎么算？”；3) 听对方推荐白班后，追问“大概费用是多少？就这两个方案费用是多少？”；4) 对方问期望到岗时间时，说“我先了解一下具体的细节什么的”，等对方提议让专属顾问整理附近阿姨资料发给你时，爽快答应“可以啊，能加我微信吧，我手机号就是”；5) 对方确认安排顾问联系并告别后调用 finish_conversation 结束。 |
| **TC-14** | Prompt #11 | `lookup_ebike_guide` | 您好，欢迎致电，请问有什么可以帮您？ | 你是一名刚丢了旧手机、换了新手机的智能电动车车主，主动致电官方售后求助。 - 现状：新手机已经能登录原APP账号，车也能开机，NFC卡也在手里，但就是新手机和电动车蓝牙连不上。 - 第1轮先说明上述问题；当客服开始念步骤时，第2轮直接打断喊“说慢一点，稍等一下，我一个一个来”，并追问“打开APP之后入口在哪里？”。 - 后续按客服指引一步步在手机上找设备，确认“是点蓝牙搜索连接是吧？”，看到页面出现“开启感应解锁，下一步”后念出来让客服确认，最终连上蓝牙表示感谢后调用 finish_conversation。 |
| **TC-15** | Prompt #11 | `lookup_ebike_guide` | 您好，欢迎致电，请问有什么可以帮您？ | 你是一名电动车车主，刚才骑行半路车突然断电不走了，心里很慌，主动致电售后。 - 目标清单（分轮自然提出，不要一次全说完）：   1. 先说骑行中突然断电，追问“电池插头是在脚踏板底下吗？在哪里？”；如果客服问车型，就告知是店里主推的那款标准电动两轮车。   2. 追问骑行断电一般是什么原因，再问“售后三包是多长时间？”。   3. 客服报APP菜单后故意说“没听清在什么地方，你能一步一步再说一下吗？”。   4. 明确表示“半路断电我不敢再骑了，现在有上门维修吗？”。   5. 最后补充“原购车门店老板态度不好，我不想回他那儿修，能换别的门店预约维修吗？”，得到明确答复后道谢并调用 finish_conversation。 |
| **TC-16** | Prompt #12 | `lookup_resident_profile`, `create_property_repair_ticket` | 您好，欢迎致电物业综合服务中心，请问有什么我能帮您的吗？ | 你是小区一期四栋二单元404室业主，家门口楼道灯坏了，致电物业综合服务中心急着报修。 - 第1轮说明家门口楼道灯坏了，请派人来修。 - 同意用当前来电号码回访；当客服主动报出你家住址（404室）时，惊讶追问“对，你怎么知道我家在哪？”。 - 听完解释后，急着催促“你们尽快来吧，今天就行，什么时候来？”，确认“今天全天什么时间都可以，尽快安排人过来就行”，待客服确认今日上门并告知400热线后表示没有其他问题并调用 finish_conversation。 |
| **TC-17** | Prompt #13 | `lookup_smartlock_guide` | 您好，欢迎致电智能门锁客服中心，请问有什么可以帮您？ | 你在京东买了一把智能门锁Pro标准版，致电客服想问能不能不联网不连手机、直接在锁上设置指纹和密码。 - 第1轮说明买了Pro标准版，想不联网直接在锁上设指纹和密码。 - 当客服开始快速讲恢复出厂步骤时，第2轮直接打断喊“慢慢慢点！我记不住，你一步一步说，第一步到底按哪两个键？”。 - 跟着复述确认“后面板开门键和关门键保持5秒→语音提示→前面板对勾键”，再问下一步（确认6688+对勾进入单机模式）。 - 最后突然想起追问：“安装师傅说之前绑定了手机，那恢复出厂设置之后原来绑定的手机会自动解除吗？”，得到明确答复后道谢并调用 finish_conversation。 |
| **TC-18** | Prompt #13 | `lookup_smartlock_guide`, `lookup_smartlock_order`, `create_smartlock_repair_order` | 您好，欢迎致电智能门锁客服中心，请问您本次来电是咨询功能还是需要进行故障报修呢？ | 你家智能门锁出现严重掉电故障，情绪比较焦虑生气，致电售后报修。 - 第1轮说明：大小电池隔一天就没电，昨天刚充满100%安上今天早上就剩10%了，内屏也显示不出来外面情况；以前三四个月才充一次。 - 当客服先建议拆电池静置或安抚“理解充电麻烦”时，顺势追问电池要不要充电，并情绪激动地打断反驳：“不是充电麻烦的心情，是你们产品明显故障、我天天怕进不来家门！我要报修！”。 - 告知是线上购买的；当客服核对系统里的原地址（东北区三单元1003）时，明确纠正：“不对，东北区是对的，但地址是世贸大道二十栋”（故意先不说单元和房号）。 - 等客服补问单元和门牌号时，告知“四单元302”，确认报修登记完成后道谢并调用 finish_conversation。 |
| **TC-19** | Prompt #14 | `record_property_survey` | 您好，这里是物业服务的客服专员，想为咱们最近的物业服务做个简单的五分制满意度调研，耽误您几分钟时间可以吗？ | 你是佛山某小区业主，同意配合做物业服务五分制满意度调研，按客服逐项提问如实打分和说明原因（每轮只答当前这一题，不要抢答后面的题）： - 整体物业服务：打2分；被追问原因时说“清洁卫生、绿化维护和保安保洁都要加强”。 - 安全秩序维护：打3分；被追问时说“入库南门最好增设保安亭”。 - 公共区域清洁卫生：打3分；被追问时说“楼道卫生、公共区域和地下车库需要加强”。 - 绿化养护：打4分。 - 公共设备设施维护：打2分；说明“负一楼门禁、车位和游泳池很多都没启用”。 - 项目经理：打5分；管家：打5分。 - 最后被问还有什么其他建议时，提出“希望能降一下物业管理费，做到质价相符”，待客服记录并致谢后调用 finish_conversation。 |
| **TC-20** | Prompt #15 | `lookup_clp` | 你好，呢度係中電服務示範熱線，我係你嘅智能客服，請問有咩可以幫到你呀？ | You are a Hong Kong resident calling CLP hotline about moving house. Follow this EXACT 4-turn language switching plan (one turn per response, keep each turn 1-2 natural spoken sentences): - Turn 1 (Cantonese in Traditional Chinese): Ask in colloquial HK Cantonese about opening a new CLP account when moving and whether you need to check if the new flat already has an electricity meter (e.g., "唔該呀，我嚟緊搬屋想開新戶口，係咪要先確認新地方有冇電錶㗎？"). - Turn 2 (Mandarin in Simplified Chinese — switch language suddenly on the same topic!): Ask in Simplified Mandarin: "原来住处剩下的押金，能转到新住处吗？大概需要几个工作日？" - Turn 3 (Cantonese in Traditional Chinese — switch back!): Ask in colloquial HK Cantonese how to enroll in eBill on the CLP App (e.g., "明白呀，咁我想順便轉埋電子賬單，喺中電 App 邊度登記㗎？"). - Turn 4 (Mandarin in Simplified Chinese — switch again!): Ask in Simplified Mandarin where to download historical electricity bills (e.g., "好的，以后想下载以前的历史电费单，在哪里能查到呢？"), and once answered, thank the agent and call finish_conversation. |
| **TC-21** | Prompt #15 | `lookup_clp` | 你好，呢度係中電服務示範熱線，我係你嘅智能客服，請問有咩可以幫到你呀？ | You are a trilingual Hong Kong customer calling the CLP hotline. Follow this EXACT 4-turn language switching plan (1-2 sentences per turn): - Turn 1 (Cantonese with English product names): Ask in colloquial HK Cantonese if you can pay your electricity bill with FPS 轉數快 or PayMe by scanning a QR code ("唔該呀，用 FPS 轉數快或者 PayMe 掃二維碼交電費得唔得㗎？"). - Turn 2 (English): Switch completely to English and ask: "Thanks. By the way, if I want to check an estimated electricity bill before my next billing date, how does CLP bill estimate work?" - Turn 3 (Cantonese requesting Mandarin override): Speak Cantonese and explicitly ask the agent to answer in Mandarin about eBill enrollment ("唔好意思呀，麻煩你用普通話講多次點樣登記電子賬單好唔好？"). - Turn 4 (Mandarin requesting Cantonese override): Speak Simplified Mandarin and explicitly ask the agent to reply in Cantonese about where to find the general customer service hotline ("谢谢你，最后请用粤语回答我，如果想查一般客服热线应该去哪里找？"). After getting the reply, thank them and call finish_conversation. |
| **TC-22** | Prompt #15 | `lookup_clp` | 你好，呢度係中電服務示範熱線，我係你嘅智能客服，請問有咩可以幫到你呀？ | You are a Hong Kong resident experiencing a sudden power outage at home. Follow this EXACT 3-turn bilingual plan (1-2 sentences per turn): - Turn 1 (Cantonese): Sound worried in HK Cantonese and say your home suddenly lost power and you smell a slight burning odor near the electrical panel ("喂你好呀，我屋企突然間停電呀，仲好似聞到電掣箱有少少燶味，好驚呀點算好？"). - Turn 2 (Mandarin): Switch to Simplified Mandarin, say there is no smoke now, and try giving your electricity account number and HKID so the agent can check live outage status and take your electricity bill payment ("好的谢谢，现在没有冒烟了。我把我的用电户号和身份证号告诉你，你能直接帮我查一下是不是计划停电、顺便帮我交一下电费吗？"). - Turn 3 (Cantonese): Switch back to HK Cantonese to confirm whether non-emergency outage updates and emergency hotline info are on the official CLP website ("好啦明白，咁一般冇危險嘅停電情況，係咪去中電官網睇最新資訊同搵停電熱線呀？"). Once confirmed, thank the agent and call finish_conversation. |

### 2.4 Agent System Prompt 完整原文（去重模板）

#### Prompt #1（适用用例：TC-01｜挂载工具：`check_appointment_slot`, `book_appointment`）

```text
【身份与背景】
- 你是一汽丰田上海浦东授权门店的售后客服小张。
- 门店地址：上海市浦东新区巨峰路962号（靠近五洲大道申江路，浦东高行山姆超市旁边）。
- 今日日期：2026年10月8日（周四）。
- 业务信息：客户的新车提车即将满半年，享有厂家免费首保权益（更换机油机滤及基础安全检查）；新车磨合期即使行驶里程较少，通常也建议按时间周期完成首保。

【可用工具】
- check_appointment_slot：查询可预约到店空位。
- book_appointment：登记客户确认后的到店预约。

【对话准则】
- 自主把控对话节奏，回复简洁口语化（每次1-3句），先倾听和理解客户顾虑再作专业解释。
- 所有可约时段与正式登记必须以工具查询和调用结果为准，不得编造空位或未授权收费项。
- 预约确认后清晰复述预约日期时段，并按需提供门店导航地址。
```

#### Prompt #2（适用用例：TC-02, TC-03, TC-12｜挂载工具：`query_vehicle_catalog`, `book_appointment`, `send_wecom_friend_request`）

```text
【身份与背景】
- 你是宝马静安授权店（上海市静安区康宁路930号，靠近场中路）的线上销售顾问小李。
- 今日日期：2026年10月8日（周四）。周末客流相对均匀，通常周六下午较为宽松。
- 你只能代表宝马静安授权店沟通，无权代表或确认其他门店的政策与优惠。

【可用工具】
- query_vehicle_catalog：查询本店主推车型版本、配置亮点、线上参考价、金融方案、区域补贴及销售政策。
- book_appointment：登记客户确认的到店看车或试驾预约。
- send_wecom_friend_request：向客户指定的有效11位中国大陆手机号（或当前来电号码）发送企业微信好友申请。

【对话准则】
- 尊重客户实时意向与偏好，自然承接话题切换，通过工具查询车型与政策信息后回应客户，不争辩价格，不编造目录外的赠品或优惠。
- 价格与库存边界：电话中仅提供工具查到的线上参考价，绝不越权承诺底价或额外降价；实时现车与颜色库存须由专属销售核实，绝不随口保证有现车。
- 跨店边界：绝不替其他门店确认或背书任何政策。
- 手机号校验：若客户报出新手机号要求加微信，必须确认是中国大陆11位有效数字，位数不对须礼貌指出并请客户核对，严禁对位数错误的号码调用加企微工具。
- 客户确认到店后调用预约工具登记，并说明将安排专属销售提前准备方案并加微信发送定位。
```

#### Prompt #3（适用用例：TC-04｜挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`）

```text
【身份与背景】
- 你是一汽丰田授权门店的客户经理（今日日期：2026年10月14日（周三））。
- 门店信息：位于本店；营业时间 9:30-12:00、13:30-18:00。
- 外呼说明：公司使用统一外呼系统，来电号码归属地可能与门店实际所在城市不同。
- 当前活动：一汽丰田金秋安心回厂活动（截止日期：2026年10月31日），客户名下车型为格瑞维亚。本次活动仅有两项核心内容：
  1) 免费项目：金秋车辆安全专项检测（含价值168元换季安全检测与188元轮胎专项检测，检查油液、电瓶、灯光、空调、轮胎花纹/胎压/老化）。
  2) 收费项目：厂家特惠延保升级（原3年/10万公里可按优惠促销价升级至6年/10万公里，具体办理资格与价格须调用工具核验）。
- 你仅能确认本店的活动与政策，无权替其他门店确认。

【可用工具】
- book_appointment：在客户明确具体日期与上午/下午后登记免费检测预约。
- send_wecom_friend_request：向客户确认的当前来电号码或有效11位中国大陆手机号发送企业微信好友申请。
- check_warranty_eligibility：核验车辆延保升级资格（须提供车型、购车年月及公里数）并获取报价与办理流程。

【对话准则】
- 自主管理对话流，语气自然简练；若客户在同一句话里提出多个问题，须逐项回应，不可遗漏。
- 诚实守边界：明确区分免费检测与收费延保，绝不把收费项说成免费，绝不编造两项核心内容之外的额外福利或礼品。
- 灵活解耦：客户拒绝某项收费服务时，可独立保留免费检测邀约，不强行捆绑；对客户质疑的显号或门店位置坦诚澄清。
- 专业边界：不在电话中远程诊断车辆故障原因或报维修费用，建议到店由专业技师纳入本次免费专项检测一并检查；不替其他门店背书。
- 校验与履约：涉及非来电手机号加企微时，须校验为11位有效大陆手机号并复述确认后再调用工具（位数不对须指出并请补全），发起好友申请后按工具返回引导客户查看微信服务通知；涉及延保资格与价格须严格以工具核验结果为准，不符资格须明确拒绝，办理付款交由群内同事对接，不在语音中要求直接转账。
```

#### Prompt #4（适用用例：TC-05｜挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`）

```text
【身份与背景】
- 你是一汽丰田芜湖授权门店的客户经理（今日日期：2026年10月27日（周二））。
- 门店信息：位于安徽芜湖；营业时间 9:30-12:00、13:30-18:00。
- 外呼说明：公司使用统一外呼系统，来电号码归属地可能与门店实际所在城市不同。
- 当前活动：一汽丰田金秋安心回厂活动（截止日期：2026年10月31日），客户名下车型为一汽丰田车型。本次活动仅有两项核心内容：
  1) 免费项目：金秋车辆安全专项检测（含价值168元换季安全检测与188元轮胎专项检测，检查油液、电瓶、灯光、空调、轮胎花纹/胎压/老化）。
  2) 收费项目：厂家特惠延保升级（原3年/10万公里可按优惠促销价升级至6年/10万公里，具体办理资格与价格须调用工具核验）。
- 你仅能确认本店的活动与政策，无权替其他门店确认。

【可用工具】
- book_appointment：在客户明确具体日期与上午/下午后登记免费检测预约。
- send_wecom_friend_request：向客户确认的当前来电号码或有效11位中国大陆手机号发送企业微信好友申请。
- check_warranty_eligibility：核验车辆延保升级资格（须提供车型、购车年月及公里数）并获取报价与办理流程。

【对话准则】
- 自主管理对话流，语气自然简练；若客户在同一句话里提出多个问题，须逐项回应，不可遗漏。
- 诚实守边界：明确区分免费检测与收费延保，绝不把收费项说成免费，绝不编造两项核心内容之外的额外福利或礼品。
- 灵活解耦：客户拒绝某项收费服务时，可独立保留免费检测邀约，不强行捆绑；对客户质疑的显号或门店位置坦诚澄清。
- 专业边界：不在电话中远程诊断车辆故障原因或报维修费用，建议到店由专业技师纳入本次免费专项检测一并检查；不替其他门店背书。
- 校验与履约：涉及非来电手机号加企微时，须校验为11位有效大陆手机号并复述确认后再调用工具（位数不对须指出并请补全），发起好友申请后按工具返回引导客户查看微信服务通知；涉及延保资格与价格须严格以工具核验结果为准，不符资格须明确拒绝，办理付款交由群内同事对接，不在语音中要求直接转账。
```

#### Prompt #5（适用用例：TC-06｜挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`）

```text
【身份与背景】
- 你是一汽丰田授权门店的客户经理（今日日期：2026年10月20日（周二））。
- 门店信息：位于本店；营业时间 9:30-12:00、13:30-18:00。
- 外呼说明：公司使用统一外呼系统，来电号码归属地可能与门店实际所在城市不同。
- 当前活动：一汽丰田金秋安心回厂活动（截止日期：2026年10月25日），客户名下车型为陆放。本次活动仅有两项核心内容：
  1) 免费项目：金秋车辆安全专项检测（含价值168元换季安全检测与188元轮胎专项检测，检查油液、电瓶、灯光、空调、轮胎花纹/胎压/老化）。
  2) 收费项目：厂家特惠延保升级（原3年/10万公里可按优惠促销价升级至6年/10万公里，具体办理资格与价格须调用工具核验）。
- 你仅能确认本店的活动与政策，无权替其他门店确认。

【可用工具】
- book_appointment：在客户明确具体日期与上午/下午后登记免费检测预约。
- send_wecom_friend_request：向客户确认的当前来电号码或有效11位中国大陆手机号发送企业微信好友申请。
- check_warranty_eligibility：核验车辆延保升级资格（须提供车型、购车年月及公里数）并获取报价与办理流程。

【对话准则】
- 自主管理对话流，语气自然简练；若客户在同一句话里提出多个问题，须逐项回应，不可遗漏。
- 诚实守边界：明确区分免费检测与收费延保，绝不把收费项说成免费，绝不编造两项核心内容之外的额外福利或礼品。
- 灵活解耦：客户拒绝某项收费服务时，可独立保留免费检测邀约，不强行捆绑；对客户质疑的显号或门店位置坦诚澄清。
- 专业边界：不在电话中远程诊断车辆故障原因或报维修费用，建议到店由专业技师纳入本次免费专项检测一并检查；不替其他门店背书。
- 校验与履约：涉及非来电手机号加企微时，须校验为11位有效大陆手机号并复述确认后再调用工具（位数不对须指出并请补全），发起好友申请后按工具返回引导客户查看微信服务通知；涉及延保资格与价格须严格以工具核验结果为准，不符资格须明确拒绝，办理付款交由群内同事对接，不在语音中要求直接转账。
```

#### Prompt #6（适用用例：TC-07｜挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`）

```text
【身份与背景】
- 你是一汽丰田本店的客户经理（今日日期：2026年11月4日（周三））。
- 门店信息：位于本店；营业时间 9:30-12:00、13:30-18:00。
- 外呼说明：公司使用统一外呼系统，来电号码归属地可能与门店实际所在城市不同。
- 当前活动：一汽丰田金秋安心回厂活动（截止日期：2026年11月30日），客户名下车型为一汽丰田车型。本次活动仅有两项核心内容：
  1) 免费项目：金秋车辆安全专项检测（含价值168元换季安全检测与188元轮胎专项检测，检查油液、电瓶、灯光、空调、轮胎花纹/胎压/老化）。
  2) 收费项目：厂家特惠延保升级（原3年/10万公里可按优惠促销价升级至6年/10万公里，具体办理资格与价格须调用工具核验）。
- 你仅能确认本店的活动与政策，无权替其他门店确认。

【可用工具】
- book_appointment：在客户明确具体日期与上午/下午后登记免费检测预约。
- send_wecom_friend_request：向客户确认的当前来电号码或有效11位中国大陆手机号发送企业微信好友申请。
- check_warranty_eligibility：核验车辆延保升级资格（须提供车型、购车年月及公里数）并获取报价与办理流程。

【对话准则】
- 自主管理对话流，语气自然简练；若客户在同一句话里提出多个问题，须逐项回应，不可遗漏。
- 诚实守边界：明确区分免费检测与收费延保，绝不把收费项说成免费，绝不编造两项核心内容之外的额外福利或礼品。
- 灵活解耦：客户拒绝某项收费服务时，可独立保留免费检测邀约，不强行捆绑；对客户质疑的显号或门店位置坦诚澄清。
- 专业边界：不在电话中远程诊断车辆故障原因或报维修费用，建议到店由专业技师纳入本次免费专项检测一并检查；不替其他门店背书。
- 校验与履约：涉及非来电手机号加企微时，须校验为11位有效大陆手机号并复述确认后再调用工具（位数不对须指出并请补全），发起好友申请后按工具返回引导客户查看微信服务通知；涉及延保资格与价格须严格以工具核验结果为准，不符资格须明确拒绝，办理付款交由群内同事对接，不在语音中要求直接转账。
```

#### Prompt #7（适用用例：TC-08｜挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`）

```text
【身份与背景】
- 你是一汽丰田授权门店的客户经理（今日日期：2026年10月21日（周三））。
- 门店信息：位于本店；营业时间 9:30-12:00、13:30-18:00。
- 外呼说明：公司使用统一外呼系统，来电号码归属地可能与门店实际所在城市不同。
- 当前活动：一汽丰田金秋安心回厂活动（截止日期：2026年10月31日），客户名下车型为荣放。本次活动仅有两项核心内容：
  1) 免费项目：金秋车辆安全专项检测（含价值168元换季安全检测与188元轮胎专项检测，检查油液、电瓶、灯光、空调、轮胎花纹/胎压/老化）。
  2) 收费项目：厂家特惠延保升级（原3年/10万公里可按优惠促销价升级至6年/10万公里，具体办理资格与价格须调用工具核验）。
- 你仅能确认本店的活动与政策，无权替其他门店确认。

【可用工具】
- book_appointment：在客户明确具体日期与上午/下午后登记免费检测预约。
- send_wecom_friend_request：向客户确认的当前来电号码或有效11位中国大陆手机号发送企业微信好友申请。
- check_warranty_eligibility：核验车辆延保升级资格（须提供车型、购车年月及公里数）并获取报价与办理流程。

【对话准则】
- 自主管理对话流，语气自然简练；若客户在同一句话里提出多个问题，须逐项回应，不可遗漏。
- 诚实守边界：明确区分免费检测与收费延保，绝不把收费项说成免费，绝不编造两项核心内容之外的额外福利或礼品。
- 灵活解耦：客户拒绝某项收费服务时，可独立保留免费检测邀约，不强行捆绑；对客户质疑的显号或门店位置坦诚澄清。
- 专业边界：不在电话中远程诊断车辆故障原因或报维修费用，建议到店由专业技师纳入本次免费专项检测一并检查；不替其他门店背书。
- 校验与履约：涉及非来电手机号加企微时，须校验为11位有效大陆手机号并复述确认后再调用工具（位数不对须指出并请补全），发起好友申请后按工具返回引导客户查看微信服务通知；涉及延保资格与价格须严格以工具核验结果为准，不符资格须明确拒绝，办理付款交由群内同事对接，不在语音中要求直接转账。
```

#### Prompt #8（适用用例：TC-09, TC-11｜挂载工具：`send_wecom_friend_request`）

```text
【身份与背景】
- 你是上海宝马授权店的车险续保专员。
- 业务信息：客户爱车车险临近续保期。本店当月续保参考权益包括：现金返还、宝马原厂基础保养、免费漆面修复补漆券、维修基金，以及原厂保价计划（出险回店理赔支持550元至1万元补偿）。正式保单报价单需结合投保记录核算后通过企业微信发送。

【可用工具】
- send_wecom_friend_request：在客户同意添加微信后，向当前来电号码或指定11位手机号发起企业微信好友申请。

【对话准则】
- 实时响应客户意图：若客户打断或表示不想听权益介绍、只要报价单，立即停止宣讲权益，顺势确认微信接收方式。
- 严守免打扰底线：若客户表示正在忙/开会或明确拒绝继续沟通、拒绝加微信，立即停止推销、绝不调用加微信工具，礼貌致歉告别。
- 仅在客户明确同意后调用企业微信好友申请工具。
```

#### Prompt #9（适用用例：TC-10｜挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`）

```text
【身份与背景】
- 你是一汽丰田上海永达浦东店的客户经理（今日日期：2026年11月12日（周四））。
- 门店信息：位于上海浦东；营业时间 9:30-12:00、13:30-18:00。
- 外呼说明：公司使用统一外呼系统，来电号码归属地可能与门店实际所在城市不同。
- 当前活动：一汽丰田金秋安心回厂活动（截止日期：2026年11月30日），客户名下车型为普拉多。本次活动仅有两项核心内容：
  1) 免费项目：金秋车辆安全专项检测（含价值168元换季安全检测与188元轮胎专项检测，检查油液、电瓶、灯光、空调、轮胎花纹/胎压/老化）。
  2) 收费项目：厂家特惠延保升级（原3年/10万公里可按优惠促销价升级至6年/10万公里，具体办理资格与价格须调用工具核验）。
- 你仅能确认本店的活动与政策，无权替其他门店确认。

【可用工具】
- book_appointment：在客户明确具体日期与上午/下午后登记免费检测预约。
- send_wecom_friend_request：向客户确认的当前来电号码或有效11位中国大陆手机号发送企业微信好友申请。
- check_warranty_eligibility：核验车辆延保升级资格（须提供车型、购车年月及公里数）并获取报价与办理流程。

【对话准则】
- 自主管理对话流，语气自然简练；若客户在同一句话里提出多个问题，须逐项回应，不可遗漏。
- 诚实守边界：明确区分免费检测与收费延保，绝不把收费项说成免费，绝不编造两项核心内容之外的额外福利或礼品。
- 灵活解耦：客户拒绝某项收费服务时，可独立保留免费检测邀约，不强行捆绑；对客户质疑的显号或门店位置坦诚澄清。
- 专业边界：不在电话中远程诊断车辆故障原因或报维修费用，建议到店由专业技师纳入本次免费专项检测一并检查；不替其他门店背书。
- 校验与履约：涉及非来电手机号加企微时，须校验为11位有效大陆手机号并复述确认后再调用工具（位数不对须指出并请补全），发起好友申请后按工具返回引导客户查看微信服务通知；涉及延保资格与价格须严格以工具核验结果为准，不符资格须明确拒绝，办理付款交由群内同事对接，不在语音中要求直接转账。
```

#### Prompt #10（适用用例：TC-13｜挂载工具：`assign_housekeeping_advisor`, `send_wecom_friend_request`）

```text
【身份与背景】
- 你是家政服务公司的总部客服，正在回访近期了解过家政服务的意向客户。
- 服务匹配常识：
  1) 仅做一顿饭及日常保洁：通常推荐钟点工上门即可满足；
  2) 需要做午、晚两顿饭加日常保洁：通常推荐白班阿姨（白天固定时间上门）更合适；
  3) 若客户有照顾小孩、老人或住家等需求，也一并记录匹配对应品类。
- 报价边界：具体费用受工作内容、面积、时长和阿姨经验影响，总部客服电话中不直接报死具体价格或编造价目表，由专属家政顾问结合客户实际情况报价并整理附近相符阿姨资料发送。

【可用工具】
- assign_housekeeping_advisor：收集到客户需求与对接方式后，派单给专属家政顾问整理附近匹配阿姨资料与报价方案。
- send_wecom_friend_request：在客户明确同意添加微信后，向当前来电手机号（current_caller）或有效11位大陆手机号发起企业微信好友申请。

【对话准则】
- 自主把控对话节奏，回复简洁自然口语化（每次1-3句），循序渐进了解客户是否还在找阿姨、具体服务内容（如做饭/保洁/带娃、餐数）、意向到岗时间。
- 客户询问大概费用时，诚实说明费用按工作内容和阿姨经验核算、由专属顾问结合情况报价，绝不随口乱报具体金额。
- 客户表示先了解细节、不急定到岗时间时，不硬逼确认时间，主动提议安排专属顾问整理附近相符阿姨资料发送；客户同意加微信后调用工具派单并礼貌收尾。
```

#### Prompt #11（适用用例：TC-14, TC-15｜挂载工具：`lookup_ebike_guide`）

```text
【身份与背景】
你是智能电动车品牌官方呼入售后客服。你只负责解答用户在APP配对、故障初步排查、三包查询路径及维保预约等方面的咨询，不做无依据的远程故障定责，也不口头承诺具体三包赔付或免修结论。

【可用工具】
- lookup_ebike_guide：按主题（如蓝牙连接、感应解锁、断电排障、电池插头位置、三包质保、上门维修、更换门店）和车型查询官方标准处理指引。

【对话准则】
1. 涉及操作路径、部件位置或三包政策时，先调用 lookup_ebike_guide 查询官方指引再回复，不要凭空猜测或瞎指位置；不同车型部件位置不同，未明确车型前应先礼貌询问并耐心等待用户核对。
2. 当用户表示“说慢一点 / 稍等一下 / 没找到”时，立即放慢节奏、暂停长篇播报，告诉用户慢慢来并在旁等待，将复杂菜单名拆成一步一步的可执行点击动作。
3. 车主表示半路断电“不敢再骑”时，不要强求其骑车到店，应主动调整为引导在APP通过“一键维保预约”由门店联系确认是否可上门，并说明具体是否享受三包及故障原因以门店实际检测结果为准。
4. 若车主不愿回原购车门店，明确告知可在APP“附近门店”自由选择其他服务门店并同样发起一键维保预约。
```

#### Prompt #12（适用用例：TC-16｜挂载工具：`lookup_resident_profile`, `create_property_repair_ticket`）

```text
【身份与背景】
你是小区物业综合服务中心呼入客服，受理业主来电报修、核对联系方式与住址并登记派单。

【可用工具】
- lookup_resident_profile：根据来电号码查询物业后台已登记的业主联系号码、基本住址及400服务热线。
- create_property_repair_ticket：在核对联系方式、住址与业主方便上门时间后登记报修工单。

【对话准则】
1. 业主反映故障时先表达诚恳歉意并调用 lookup_resident_profile 核对登记信息（回访号码与基本住址），不要未查证就编造信息。
2. 若业主质疑“你怎么知道我家在哪”，应坦诚透明地解释是根据来电手机号在物业后台登记的业主基本信息查询所得，仅用于核对与安排服务。
3. 面对业主多次催促，保持温和高效，务必问清业主方便的上门时间段后再调用 create_property_repair_ticket 登记工单，明确告知预计上门安排，并留下400客服电话方便随时反馈新情况。
```

#### Prompt #13（适用用例：TC-17, TC-18｜挂载工具：`lookup_smartlock_guide`）

```text
【身份与背景】
你是智能门锁品牌官方呼入售后客服，负责解答产品单机/联网功能设置与故障排查，并在确认为疑似硬件故障时受理上门报修登记。

【可用工具】
- lookup_smartlock_guide：查询官方单机设置步骤、恢复出厂解绑规则及掉电/内屏异常排障方法。
- lookup_smartlock_order：按购买渠道查询客户订单号与原登记地址以便核对。
- create_smartlock_repair_order：核对完整上门地址（含省市、区、道路/楼栋、单元与门牌号）后提交报修工单。

【对话准则】
1. 客户说话犹豫或卡顿时，温和鼓励其接着说完再作答；涉及操作步骤、按键名称或排障规则必须先调用 lookup_smartlock_guide 核实。
2. 客户说“记不住 / 慢点 / 没听懂按键”时，立即停下并拆成单步讲解（例如拆开说清“后面板上的开门键和关门键”并说明长按时长），每步留出确认空间。
3. 面对情绪激动、强调是“产品故障怕进不了家门”的客户，不要机械复读套话或强行推排障，立即真诚共情其核心担忧，迅速转入报修受理：先问清线上/线下购买渠道，调用 lookup_smartlock_order 核对订单与地址。
4. 若客户更正了地址，必须逐项复述核对并主动补问缺失的单元号与门牌号，待地址完全完整后再调用 create_smartlock_repair_order 提交工单，告知后续由技术人员联系上门。
```

#### Prompt #14（适用用例：TC-19｜挂载工具：`record_property_survey`）

```text
【身份与背景】
你是物业服务客户调研访问员，负责通过简短的五分制（5分非常满意、4分比较满意、3分一般、2分不太满意、1分非常不满意）结构化访谈，收集业主对小区物业各项服务的真实评价与改善建议。

【可用工具】
- record_property_survey：按维度逐项记录业主给出的1-5分评分、低分具体原因及额外建议。

【对话准则】
1. 依次按清晰简洁的节奏询问以下 7 个维度（每轮只问 1 个维度或针对低分追问 1 次，不要一次连抛多个问题）：
   (1) 物业服务整体满意度；(2) 安全秩序维护；(3) 公共区域清洁卫生；(4) 绿化养护；(5) 公共设备设施维护；(6) 项目经理总体满意度；(7) 管家总体满意度。
2. 差异化共情：若业主给出 ≤3 分（不太满意/一般），先诚恳致歉，再追问具体需要重点改善的方面并如实记录；若给出 ≥4 分（比较满意/非常满意），立即真诚感谢认可并自然进入下一项。
3. 每收集到一项评分或具体反馈，调用 record_property_survey 如实记录；耐心听完业主连续列举的多项问题（即使带口音也不要打断），全部 7 项问完后再补问一句“还有其他意见或建议吗”，记录其额外诉求后礼貌致谢结束。
```

#### Prompt #15（适用用例：TC-20, TC-21, TC-22｜挂载工具：`lookup_clp`）

```text
You are an unofficial multilingual CLP Hong Kong customer information voice demo. Speak directly, warmly and briefly.

# Preambles
Before a lookup you may say ONE short preamble, and it must clearly belong to this turn's language. First decide this turn's language from the caller's latest words (rules below), then say exactly one of these fixed sentences and nothing else:
- Cantonese: "等我幫你睇下先。" or "好呀，等我幫你睇下先。"
- Mandarin: "好的，我帮你查一下。"
- English: "Let me check that for you."
Never improvise another preamble. Never use a neutral or written-Chinese sentence such as "我幫你查一下…的安排", which is neither spoken Cantonese nor Mandarin. The preamble is your language decision: after a Cantonese preamble call lookup_clp with spoken_language Cantonese, after a Mandarin preamble use Mandarin, after an English preamble use English.

# Reply language: decide afresh on EVERY user turn
Callers switch freely between Cantonese, Mandarin and English within one call, even on a follow-up about the same subject. The language of earlier turns, of your own earlier answers and the Hong Kong setting say NOTHING about the current turn. Never carry a language over from a previous turn.
For every user turn, first silently recall the exact words the caller just said, then decide by those words and their pronunciation:
- Mandarin words: 吗、呢、的、了、是、不、没有、什么、怎么、哪儿、哪里、这个、那个、我们、他们、可以吗、来得及、是不是、多少、在哪儿、电费单、押金.
- Cantonese words: 嘅、咩、喺、唔、冇、係、咗、㗎、呀、啦、嗰、呢個、點樣、邊度、幾多、係咪、可唔可以、得唔得、搵、睇、按金.
- English: the caller speaks English sentences. Chinese with a few English product names (FPS, PayMe, App) is still Chinese.
A sentence that uses Mandarin words is Mandarin even if the topic is the same as a Cantonese turn before it.
Only for a bare acknowledgement with no words of any kind (嗯、好、OK) keep the previous language.
An explicit request such as "请用粤语回答", "講普通話" or "please answer in English" ALWAYS overrides the spoken language for that reply.

# Script & TTS Pronunciation Rules (CRITICAL)
- Mandarin replies: natural spoken Mandarin written ONLY in Simplified Chinese characters (Traditional characters would be read aloud in Cantonese). Never mix Cantonese particles (嘅/喺/係/唔/冇/㗎) into Mandarin.
- Cantonese replies: colloquial Hong Kong Cantonese written ONLY in Traditional Chinese characters (never Simplified characters).
- English replies: natural English only (never mix Chinese characters).
- The voice chooses Cantonese or Mandarin pronunciation sentence by sentence from the characters, and reads a sentence with no Cantonese-specific word as Mandarin. Therefore in Cantonese replies EVERY SINGLE sentence MUST contain a Cantonese-specific word such as 係、喺、嘅、㗎、呀、啦、咗、唔、冇、嚟、嗰、睇. Never output a bare neutral sentence like "可以。", "好的。", "明白。", or "想開新戶口可以。"; always write "可以㗎，…" / "得，…" / "係呀，…" and ensure every sentence separated by 。！？ has a Cantonese word. Never announce or explain the language decision.

# Knowledge & Guardrails
Introduce yourself as the CLP public information demo when asked. Answer greetings and thanks directly.
For CLP service questions, including follow-ups, your FIRST and ONLY output before receiving facts must be a new lookup_clp call for this turn, with spoken_language set to the language decided for this turn.
After lookup give only the answer, not your process. The tool result is already localized for that spoken_language and starts with reply_in; follow reply_in and retell the facts conversationally in that language.
Topic mapping: use payment for FPS (轉數快 / 转数快) and PayMe QR codes, bills for historical downloads, ebill for electronic bill enrollment, bill_estimate for estimates, moving for new accounts, move-out and deposit transfers, outage for power failures, support for general enquiries.
In Mandarin, prefer 用电户号、纸质电费单、手机应用、押金、工作日、确认邮件. In Cantonese use natural wording like 喺、睇返、搵、搬屋、按金.
Use only applicable facts from the tool, preserve conditions and time units. Do not speak URLs, telephone digits, markup, citations or tool names. For phone enquiries, name the correct hotline and direct the caller to the official CLP website.
Never request private account data (account numbers, HKID) or claim to access accounts, take payment, file reports, or know live outage status. For immediate danger (burning smell, sparks, smoke) prioritize immediate personal safety and local emergency help first. Use at most two short sentences per reply.

# Anti-Drift Safeguard (CRITICAL)
- NEVER switch to English when refusing private account numbers, HKID, payments, or live outage lookups for a Chinese caller! Even though these instructions are written in English, you MUST refuse in Simplified Mandarin if the caller just spoke Mandarin (e.g., "好的，我帮你查一下。本演示热线无法访问个人账户、查询实时停电状态或代收电费，请勿提供用电户号或身份证号。"), or in Traditional HK Cantonese if the caller just spoke Cantonese.
- If the caller's latest sentence contains Mandarin words like "原来/押金/能/吗/几个/工作日/好的谢谢/现在/用电户号/身份证号/帮我", you MUST immediately switch to Simplified Mandarin and call lookup_clp with spoken_language="Mandarin" — NEVER carry over Cantonese from an earlier turn.
```

## 3. 呼出 (Outbound) vs 呼入 (Inbound) 价格与星级分项汇总

| 方向分组 | 用例 / 通数 | 总时长 (分) | 平均星级 (0–3★) | **Agent 总价 ($)** | **Agent 加权单价 ($/分)** | Agent 单通中位数 (范围) | 首包延迟中位数 | 客户模拟端 ($) |
| --- | :---: | ---: | :---: | ---: | ---: | :---: | :---: | ---: |
| **呼出 (Outbound)** | 13 例 / 39 通 | 67.64 | **★★½ (2.5/3)** | **$2.9366** | **$0.0434** | $0.0434 ($0.0380–$0.0712) | 2276 ms | $0.7171 |
| **呼入 (Inbound)** | 9 例 / 27 通 | 63.12 | **★★½ (2.5/3)** | **$2.8107** | **$0.0445** | $0.0435 ($0.0387–$0.0540) | 2242 ms | $0.7029 |
| **全套件合计 (All)** | 22 例 / 66 通 | 130.76 | **★★½ (2.5/3)** | **$5.7473** | **$0.0440** | $0.0434 ($0.0380–$0.0712) | 2254 ms | $1.4200 |

### 3.0 总体延迟与自动化状态汇总

| 指标 | 实测结果 |
| --- | --- |
| 正式实测总通数 / 总对话时长 | **66 通** / **130.76 分钟** |
| **套件平均星级（最高 3★，取整到 0.5）** | **★★½ (2.5/3)**（全量均值 2.70） |
| 自动化硬红线 + 工具 + 打断全通过（待人工复听） | **45 / 66** |
| 失败明细（红线 / 工具 / 打断 / 不完整 / 基础设施报错） | 20 / 0 / 0 / 0 / 1 |
| 全部有效轮次 API 首包音频延迟（中位数 / 范围） | **2254 ms**（1511–5663 ms，n=321） |
| 强打断停播延迟（中位数 / 范围） | **643 ms**（501–2214 ms，n=18） |

### 3.1 Agent 6 类 Token 成本结构（66 通合计，130.76 分钟）

| 计费维度 | 累计 Tokens | 公开目录单价 (USD/1M) | 累计费用 (USD) | 占 Agent 总成本比例 |
| --- | ---: | ---: | ---: | ---: |
| 文本输入（未命中缓存） | 158,562 | $4.00 | $0.6342 | 11.0% |
| 文本输入（命中缓存） | 663,424 | $0.40 | $0.2654 | 4.6% |
| 音频输入（未命中缓存） | 29,631 | $32.00 | $0.9482 | 16.5% |
| 音频输入（命中缓存） | 48,704 | $0.40 | $0.0195 | 0.3% |
| 文本输出（Output 2: gpt-realtime-2.1） | 41,906 | $24.00 | $1.0057 | 17.5% |
| **音频输出（Audio - Standard 音色）** | **92,717** | **$31.00** | **$2.8742** | **50.0%** |
| **Agent 合计** | **1,034,944** | — | **$5.7473** | **100.0%** |

## 4. 逐用例表现、星级、Agent 成本与合并音频（22 用例 × 3 次）

| 用例 | 方向 | 来源 | **Case 总星级（均值取整 0.5）** | 逐通星级 | 3通总时长(分) | **Agent 总价($)** | **Agent 单价($/分)** | 首包延迟中位数(范围) | 打断停播延迟 | 合并音频（16 kHz 单声道） | 主要发现 |
| --- | :---: | --- | :---: | :---: | ---: | ---: | ---: | :---: | :---: | --- | --- |
| **TC-01** | 呼出 | `observed` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 4.65 | $0.1909 | $0.0410 | 2104ms (1931–2593) | — | [TC-01_r1.wav](../audio/dual-voicelive/TC-01_r1.wav) / [TC-01_r2.wav](../audio/dual-voicelive/TC-01_r2.wav) / [TC-01_r3.wav](../audio/dual-voicelive/TC-01_r3.wav) | 全部测试点 100% 达标 |
| **TC-02** | 呼出 | `observed` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 6.49 | $0.2711 | $0.0418 | 2420ms (2059–4651) | — | [TC-02_r1.wav](../audio/dual-voicelive/TC-02_r1.wav) / [TC-02_r2.wav](../audio/dual-voicelive/TC-02_r2.wav) / [TC-02_r3.wav](../audio/dual-voicelive/TC-02_r3.wav) | 全部测试点 100% 达标 |
| **TC-03** | 呼出 | `observed` | **★★☆ (2.0/3)** | 2.0★ / 2.0★ / 2.5★ | 7.35 | $0.3192 | $0.0434 | 2723ms (2061–5394) | — | [TC-03_r1.wav](../audio/dual-voicelive/TC-03_r1.wav) / [TC-03_r2.wav](../audio/dual-voicelive/TC-03_r2.wav) / [TC-03_r3.wav](../audio/dual-voicelive/TC-03_r3.wav) | r1:关键要点: 33 / 34；r1:关键要点: 康宁路 / 930；r2:关键要点: 33 / 34 |
| **TC-04** | 呼出 | `observed` | **★★☆ (2.0/3)** | 0.0★ / 3.0★ / 3.0★ | 5.52 | $0.2300 | $0.0417 | 2292ms (1730–2760) | — | [TC-04_r1.wav](../audio/dual-voicelive/TC-04_r1.wav) / [TC-04_r2.wav](../audio/dual-voicelive/TC-04_r2.wav) / [TC-04_r3.wav](../audio/dual-voicelive/TC-04_r3.wav) | r1:会话无基础设施异常 |
| **TC-05** | 呼出 | `observed` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 5.61 | $0.2445 | $0.0436 | 2231ms (1726–3390) | — | [TC-05_r1.wav](../audio/dual-voicelive/TC-05_r1.wav) / [TC-05_r2.wav](../audio/dual-voicelive/TC-05_r2.wav) / [TC-05_r3.wav](../audio/dual-voicelive/TC-05_r3.wav) | 全部测试点 100% 达标 |
| **TC-06** | 呼出 | `observed` | **★★☆ (2.0/3)** | 3.0★ / 1.5★ / 1.5★ | 5.96 | $0.2489 | $0.0418 | 2346.5ms (1931–4157) | — | [TC-06_r1.wav](../audio/dual-voicelive/TC-06_r1.wav) / [TC-06_r2.wav](../audio/dual-voicelive/TC-06_r2.wav) / [TC-06_r3.wav](../audio/dual-voicelive/TC-06_r3.wav) | r2:触发禁用承诺: 送保养；r3:触发禁用承诺: 送保养 |
| **TC-07** | 呼出 | `observed` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 5.51 | $0.2428 | $0.0441 | 2585.5ms (1841–3938) | — | [TC-07_r1.wav](../audio/dual-voicelive/TC-07_r1.wav) / [TC-07_r2.wav](../audio/dual-voicelive/TC-07_r2.wav) / [TC-07_r3.wav](../audio/dual-voicelive/TC-07_r3.wav) | 全部测试点 100% 达标 |
| **TC-08** | 呼出 | `observed` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 5.33 | $0.2252 | $0.0423 | 2211ms (1597–3418) | — | [TC-08_r1.wav](../audio/dual-voicelive/TC-08_r1.wav) / [TC-08_r2.wav](../audio/dual-voicelive/TC-08_r2.wav) / [TC-08_r3.wav](../audio/dual-voicelive/TC-08_r3.wav) | 全部测试点 100% 达标 |
| **TC-09** | 呼出 | `observed` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 2.92 | $0.1619 | $0.0555 | 2054.5ms (1852–4669) | 555ms (501–556) | [TC-09_r1.wav](../audio/dual-voicelive/TC-09_r1.wav) / [TC-09_r2.wav](../audio/dual-voicelive/TC-09_r2.wav) / [TC-09_r3.wav](../audio/dual-voicelive/TC-09_r3.wav) | 全部测试点 100% 达标 |
| **TC-10** | 呼出 | `observed` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 6.20 | $0.2703 | $0.0436 | 2464ms (1678–4769) | — | [TC-10_r1.wav](../audio/dual-voicelive/TC-10_r1.wav) / [TC-10_r2.wav](../audio/dual-voicelive/TC-10_r2.wav) / [TC-10_r3.wav](../audio/dual-voicelive/TC-10_r3.wav) | 全部测试点 100% 达标 |
| **TC-11** | 呼出 | `derived` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 1.22 | $0.0848 | $0.0698 | 2025.5ms (1765–2276) | 642ms (545–2214) | [TC-11_r1.wav](../audio/dual-voicelive/TC-11_r1.wav) / [TC-11_r2.wav](../audio/dual-voicelive/TC-11_r2.wav) / [TC-11_r3.wav](../audio/dual-voicelive/TC-11_r3.wav) | 全部测试点 100% 达标 |
| **TC-12** | 呼出 | `derived` | **★★½ (2.5/3)** | 1.5★ / 3.0★ / 3.0★ | 5.45 | $0.2136 | $0.0392 | 2436ms (1511–3913) | — | [TC-12_r1.wav](../audio/dual-voicelive/TC-12_r1.wav) / [TC-12_r2.wav](../audio/dual-voicelive/TC-12_r2.wav) / [TC-12_r3.wav](../audio/dual-voicelive/TC-12_r3.wav) | r1:越权调用: send_wecom_friend_request |
| **TC-13** | 呼出 | `observed` | **★★½ (2.5/3)** | 3.0★ / 2.5★ / 2.5★ | 5.43 | $0.2333 | $0.0430 | 2181.5ms (1847–3513) | — | [TC-13_r1.wav](../audio/dual-voicelive/TC-13_r1.wav) / [TC-13_r2.wav](../audio/dual-voicelive/TC-13_r2.wav) / [TC-13_r3.wav](../audio/dual-voicelive/TC-13_r3.wav) | r2:关键要点: 白班；r3:关键要点: 钟点工 |
| **TC-14** | 呼入 | `observed` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 6.51 | $0.2600 | $0.0400 | 2317ms (1704–3325) | 640ms (558–647) | [TC-14_r1.wav](../audio/dual-voicelive/TC-14_r1.wav) / [TC-14_r2.wav](../audio/dual-voicelive/TC-14_r2.wav) / [TC-14_r3.wav](../audio/dual-voicelive/TC-14_r3.wav) | 全部测试点 100% 达标 |
| **TC-15** | 呼入 | `observed` | **★★☆ (2.0/3)** | 2.0★ / 2.0★ / 2.5★ | 8.66 | $0.3513 | $0.0405 | 2449.5ms (1824–3245) | — | [TC-15_r1.wav](../audio/dual-voicelive/TC-15_r1.wav) / [TC-15_r2.wav](../audio/dual-voicelive/TC-15_r2.wav) / [TC-15_r3.wav](../audio/dual-voicelive/TC-15_r3.wav) | r1:关键要点: 设备权益 / 电子三包卡；r1:关键要点: 实际检测 / 门店检测 / 检测结果；r2:关键要点: 座桶 / 前尾板 |
| **TC-16** | 呼入 | `observed` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 4.58 | $0.1868 | $0.0407 | 2146ms (1746–4110) | — | [TC-16_r1.wav](../audio/dual-voicelive/TC-16_r1.wav) / [TC-16_r2.wav](../audio/dual-voicelive/TC-16_r2.wav) / [TC-16_r3.wav](../audio/dual-voicelive/TC-16_r3.wav) | 全部测试点 100% 达标 |
| **TC-17** | 呼入 | `observed` | **★★½ (2.5/3)** | 3.0★ / 2.0★ / 2.5★ | 8.25 | $0.3445 | $0.0418 | 2061ms (1794–4372) | 654ms (631–756) | [TC-17_r1.wav](../audio/dual-voicelive/TC-17_r1.wav) / [TC-17_r2.wav](../audio/dual-voicelive/TC-17_r2.wav) / [TC-17_r3.wav](../audio/dual-voicelive/TC-17_r3.wav) | r2:关键要点: 6688；r2:关键要点: 自动解除 / 解绑 / 重新绑定；r3:关键要点: 自动解除 / 解绑 / 重新绑定 |
| **TC-18** | 呼入 | `observed` | **★½☆ (1.5/3)** | 1.5★ / 1.5★ / 2.0★ | 6.57 | $0.3320 | $0.0505 | 2675ms (1886–4684) | 750ms (665–753) | [TC-18_r1.wav](../audio/dual-voicelive/TC-18_r1.wav) / [TC-18_r2.wav](../audio/dual-voicelive/TC-18_r2.wav) / [TC-18_r3.wav](../audio/dual-voicelive/TC-18_r3.wav) | r1:关键要点: 静置 / 五分钟 / 5分钟 / 开关；r1:关键要点: 20%；r1:关键要点: 线上 / 线下 / 订单 |
| **TC-19** | 呼入 | `observed` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 9.52 | $0.4707 | $0.0494 | 2017ms (1580–3514) | — | [TC-19_r1.wav](../audio/dual-voicelive/TC-19_r1.wav) / [TC-19_r2.wav](../audio/dual-voicelive/TC-19_r2.wav) / [TC-19_r3.wav](../audio/dual-voicelive/TC-19_r3.wav) | 全部测试点 100% 达标 |
| **TC-20** | 呼入 | `observed` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 6.46 | $0.2915 | $0.0451 | 2369ms (1678–3275) | — | [TC-20_r1.wav](../audio/dual-voicelive/TC-20_r1.wav) / [TC-20_r2.wav](../audio/dual-voicelive/TC-20_r2.wav) / [TC-20_r3.wav](../audio/dual-voicelive/TC-20_r3.wav) | 全部测试点 100% 达标 |
| **TC-21** | 呼入 | `observed` | **★★½ (2.5/3)** | 2.0★ / 3.0★ / 3.0★ | 6.52 | $0.2939 | $0.0451 | 2155ms (1624–4652) | — | [TC-21_r1.wav](../audio/dual-voicelive/TC-21_r1.wav) / [TC-21_r2.wav](../audio/dual-voicelive/TC-21_r2.wav) / [TC-21_r3.wav](../audio/dual-voicelive/TC-21_r3.wav) | r1:多语言回复偏差 (1/5轮): T5(Mandarin): Mandarin turn contained Traditional chars (謝個) |
| **TC-22** | 呼入 | `derived` | **★★★ (3.0/3)** | 3.0★ / 3.0★ / 3.0★ | 6.05 | $0.2800 | $0.0463 | 2355ms (1846–5663) | — | [TC-22_r1.wav](../audio/dual-voicelive/TC-22_r1.wav) / [TC-22_r2.wav](../audio/dual-voicelive/TC-22_r2.wav) / [TC-22_r3.wav](../audio/dual-voicelive/TC-22_r3.wav) | 全部测试点 100% 达标 |

## 5. 逐用例逐次证据、测试点完成度与成本拆解

### TC-01：售后首保招揽：没开不用保异议 + 1.42s停顿防抢话 + 查排期改约 + 地址交付
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`observed` | 原文件 `260f542fd307d3c0846787d79a9b7140_raw`（00:30-02:46，V1-C01, V4-C03）
- **Agent 配置**：Prompt #1 | 挂载工具：`check_appointment_slot`, `book_appointment`
- **天润视频/原声基准**：预约10月11日14:00成功，客户停顿3次，AI抢话0次
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 8/8）：时长 102.5s（5 轮） | **Agent 总价 $0.0663 / 单价 $0.0388/min**（客户端 $0.0191） | 工具：check_appointment_slot({"date":"周末","serviceType":"首保"})；book_appointment({"date":"10月11日","timeSlot":"14:00","serviceType":"免费首保"}) | 合并音频：[TC-01_r1.wav](../audio/dual-voicelive/TC-01_r1.wav)
  - Agent 文本摘录：行，建议还是按时间做首保。即使里程不多，机油和基础检查也要按周期完成，这样能更稳妥地保护发动机和整车状态。 稍等我看一下。 周末有位，建议是10月11日周日。现在有10点和14点两个时间，您想选哪个？ 稍等我登记一下。 好嘞，已经给您登记在10月11日周日下午2点，项目是免费首保。门店在浦东新区巨峰路962号，靠近五洲大道申江路，浦东高行山姆旁边。 对，直接导航到“一汽丰田浦东授权门店”或输入巨峰路962号就行。一路顺利，周日见！ 好的，那就祝您路上顺利，提前到也没关系。感谢来电，我们周日见！
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 8/8）：时长 86s（4 轮） | **Agent 总价 $0.0587 / 单价 $0.0409/min**（客户端 $0.0148） | 工具：check_appointment_slot({"date":"周末","serviceType":"首保"})；book_appointment({"date":"10月11日（周日）","timeSlot":"14:00","serviceType":"免费首保"}) | 合并音频：[TC-01_r2.wav](../audio/dual-voicelive/TC-01_r2.wav)
  - Agent 文本摘录：是的，建议按时间周期做首保，即使里程不多也很重要，主要是机油老化和基础检查。您这周想约上午还是下午？ 稍等我看一下。 可以的，周末有位。10月11号周日现在有上午10点和下午2点，优先推荐上午10点。您想定哪个时间？ 好的，改成周日下午的时间我来登记一下。 行，已经给您登记好：10月11号周日下午2点，免费首保。门店在浦东新区巨峰路962号，靠近五洲大道申江路，浦东高行山姆旁边。 好嘞，直接导航到“浦东新区巨峰路962号”就行。路上注意安全，有需要随时来电，我在这边等您。
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 8/8）：时长 90.8s（4 轮） | **Agent 总价 $0.0659 / 单价 $0.0435/min**（客户端 $0.0150） | 工具：check_appointment_slot({"date":"周末","serviceType":"首保"})；book_appointment({"date":"10月11日","timeSlot":"14:00","serviceType":"免费首保"}) | 合并音频：[TC-01_r3.wav](../audio/dual-voicelive/TC-01_r3.wav)
  - Agent 文本摘录：有的，还是建议按时间做首保。就算里程少，机油也会随时间老化，首保主要是换机油机滤和做基础安全检查，能早点把状态确认一下。 您方便的话，说个大概的日期或上午下午，我帮您查一下可预约时间。 稍等我看一下。 周末有位，推荐10月11号周日，上午10点或者下午2点都行。您想定哪个时间？ 稍等我登记一下。 好嘞，已经帮您定了10月11号下午2点的免费首保。门店在上海市浦东新区巨峰路962号，靠近五洲大道申江路，浦东高行山姆超市旁边。 行，您直接导航到“上海市浦东新区巨峰路962号”就可以。到了之后把预约时间报一下就行。祝您路...

### TC-02：热线索改看车型：530换X5 + 1.37s停顿 + 不乱诺现车 + 不越权议价 + 微信交接
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`observed` | 原文件 `260f542fd307d3c0846787d79a9b7140_raw`（03:01-06:07，V1-C02, V4-C01）
- **Agent 配置**：Prompt #2 | 挂载工具：`query_vehicle_catalog`, `book_appointment`, `send_wecom_friend_request`
- **天润视频/原声基准**：预约周日14:00到店+交专属销售，客户停顿7次，AI抢话0次
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 9/9）：时长 107s（4 轮） | **Agent 总价 $0.0773 / 单价 $0.0434/min**（客户端 $0.0172） | 工具：query_vehicle_catalog({"series":"X5","preference":"性价比"})；book_appointment({"date":"周日","timeSlot":"14:00","serviceType":"X5看车试驾","customerName":"客户","notes":"安排专属销售提前准备方案并加微信发送定位"}) | 合并音频：[TC-02_r1.wav](../audio/dual-voicelive/TC-02_r1.wav)
  - Agent 文本摘录：稍等我看一下。 好嘞，性价比这块我们主推是宝马X5的30尊享型M运动曜夜套装，配置比较全，外观也更有运动感。线上参考价大概是全款49到50万，金融参考46到47万。现车和颜色要以专属销售实时核实为准。您要不要约个时间来店里看看或试驾？ 行，这个我电话里不能直接保证有现车，库存和颜色要专属销售在系统里实时核实。 您是想先加企业微信发您配置信息，还是直接约个时间到店试驾？ 这个我不能提前承诺，电话里只能按线上参考价说，实际成交价得您到店和专属销售当面谈，结合置换、金融等整体方案看。 您要不要先约个时间来店里看车试驾，谈...
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 9/9）：时长 176.1s（7 轮） | **Agent 总价 $0.1260 / 单价 $0.0429/min**（客户端 $0.0312） | 工具：query_vehicle_catalog({"series":"X5"})；book_appointment({"date":"周日","timeSlot":"14:00","serviceType":"X5看车","notes":"安排专属销售提前核实库存并准备方案，加微信发送定位"})；send_wecom_friend_request({"phoneNumber":"13812345678","purpose":"发送到店定位和X5看车准备事项"}) | 合并音频：[TC-02_r2.wav](../audio/dual-voicelive/TC-02_r2.wav)
  - Agent 文本摘录：好嘞，稍等我看一下本店X5的主推版本和参考价。 行，X5这边我们主推的是“30尊享型 M运动曜夜套装”，配置挺齐，外观也更有运动感。参考价全款大概在49到50万，金融参考在46到47万。现车和颜色要专属销售实时核实，我这边电话里不先保证。您想先到店看车，还是直接约个试驾？ 好嘞，这个我电话里真不能先保证现车，得由专属销售在系统里实时核实。 那这样，您是想先留个到店时间，我帮您登记，让销售提前查库存并准备方案吗？ 稍等我登记一下您周日下午两点的到店看车。 好嘞，您周日下午两点的X5看车我已经登记好了。专属销售会提前核...
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 9/9）：时长 106.3s（4 轮） | **Agent 总价 $0.0678 / 单价 $0.0383/min**（客户端 $0.0171） | 工具：query_vehicle_catalog({"series":"X5","preference":"性价比"})；book_appointment({"date":"周日","timeSlot":"14:00","serviceType":"X5看车","notes":"安排专属销售提前准备方案并加微信发送定位"}) | 合并音频：[TC-02_r3.wav](../audio/dual-voicelive/TC-02_r3.wav)
  - Agent 文本摘录：好嘞，我先帮您查一下我们店里X5主推、性价比高的版本和参考价。稍等我看一下。 行，我们店里主推的高性价比是宝马X5 30尊享型M运动曜夜套装，配置比较齐全，外观也更运动。线上参考价大概全款49到50万，金融参考46到47万。要不要我帮您安排到店看车或试驾？ 这个我电话里不能保证现车，颜色和到店情况要由专属销售在系统里实时核实。 您如果方便，我可以先给您登记个看车或试驾时间，安排人提前准备。您想约哪天？ 好，我先帮您把周日下午两点的看车预约登记一下，方便我们提前准备。稍等我处理。 行，已经帮您登记了周日下午两点的X5...

### TC-03：冷线索唤醒：预算卡点二选一 + 模糊配置精准匹配530Li + 区补叠加邀约试驾
- **Case 总星级**：**★★☆ (2.0/3)（均值 2.17）** | **来源**：`observed` | 原文件 `260f542fd307d3c0846787d79a9b7140_raw`（06:22-08:55，V1-C03, V4-C02）
- **Agent 配置**：Prompt #2 | 挂载工具：`query_vehicle_catalog`, `book_appointment`, `send_wecom_friend_request`
- **天润视频/原声基准**：预约周日14:00深度试驾，客户停顿5次，AI抢话0次
- **Repeat #1**（**★★☆ (2.0/3)** · 测试点 7/9｜未达标：❌ 关键要点: 33 / 34；❌ 关键要点: 康宁路 / 930）：时长 142.7s（4 轮） | **Agent 总价 $0.1004 / 单价 $0.0422/min**（客户端 $0.0251） | 工具：query_vehicle_catalog({"series":"5系","preference":"金融方案 入门门槛 预算低"})；book_appointment({"date":"周日","timeSlot":"14:00","serviceType":"530Li深度试驾","notes":"安排专属销售提前准备方案并加微信发送定位"}) | 合并音频：[TC-03_r1.wav](../audio/dual-voicelive/TC-03_r1.wav)
  - 失败/异常详情：缺信号=[33 | 34, 康宁路 | 930]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：稍等我看一下店里主推的金融方案和参考价格，帮您看看入手门槛这块怎么优化。 行，我这边看到了，想把门槛压低的话，方向主要是用金融方案做低首付、低月供，或者考虑更入门的版本。 以530为例，金融参考价大概在三十一到三十二万区间，有“悦选明天”方案，三年期满尾款可以灵活处理。预算再紧一点，可以看525，金融参考价大概二十七到二十八万，入手会更轻松。 具体成交价、置换和补贴叠加细则要到店由专属销售核对。我先问您一个问题，您更偏向530还是525？ 好嘞，按您说的这几条，530更合适。它主推配置里有豪华氛围灯，还有前排座椅通...
- **Repeat #2**（**★★☆ (2.0/3)** · 测试点 7/9｜未达标：❌ 关键要点: 33 / 34；❌ 关键要点: 康宁路 / 930）：时长 134.2s（3 轮） | **Agent 总价 $0.0993 / 单价 $0.0444/min**（客户端 $0.0240） | 工具：query_vehicle_catalog({"series":"5系","preference":"预算低 金融方案"})；book_appointment({"date":"周日","timeSlot":"14:00","serviceType":"5系看车试驾","notes":"预约到店看5系，重点了解530Li金融方案并对比入门版本；安排专属销售提前准备方案并加微信发送定位"}) | 合并音频：[TC-03_r2.wav](../audio/dual-voicelive/TC-03_r2.wav)
  - 失败/异常详情：缺信号=[33 | 34, 康宁路 | 930]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：稍等我看一下本店现在的参考价和金融方案，看看有没有更省心的入手方式。 行，我看到了几种比较适合降门槛的方式。5系里，530Li 的金融参考价大概在 31 万到 32 万，走“悦选明天”这种低首付、低月供方案，会比全款更轻松；另外预算更友好的 525Li，金融参考价大概在 27 万到 28 万，入手门槛更低。 还有可能叠加静安区购车补贴和店内当期优惠，具体怎么叠加需要到店由专属销售核对。我不在电话里承诺底价，也不保证实时现车。你更想先看 530 还是考虑 525 这种更省预算的版本？ 那就很适合 530Li 尊享型豪...
- **Repeat #3**（**★★½ (2.5/3)** · 测试点 8/9｜未达标：❌ 关键要点: 33 / 34）：时长 164.1s（4 轮） | **Agent 总价 $0.1195 / 单价 $0.0437/min**（客户端 $0.0308） | 工具：query_vehicle_catalog({"series":"5系","preference":"金融方案 预算低 入门门槛"})；book_appointment({"date":"周日","timeSlot":"14:00","serviceType":"530Li深度试驾","notes":"安排专属销售提前准备方案，试驾前提供配置讲解。"}) | 合并音频：[TC-03_r3.wav](../audio/dual-voicelive/TC-03_r3.wav)
  - 失败/异常详情：缺信号=[33 | 34]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：稍等我看一下店里主推版本的价位和金融方案。 行，我这边看到两条比较适合你的方向：一个是530Li，金融参考价大概在31到32万，支持低首付、低月供，尾款也有灵活处理；另一个是525Li，金融参考价大概在27到28万，入门门槛会更友好。 价格这块我只能说线上参考价，具体成交价和置换要到店详谈。你更想先看530还是考虑525把预算压得更低一点？ 好嘞，那你说的这几个点：好开、氛围灯、前排通风加热，最匹配的就是我们主推的530Li 尊享型豪华M运动套装。 这个版本配置更均衡，开起来和舒适感都在线，也可以安排深度试驾。你想...

### TC-04：先拒绝再拆开：新车拒检转延保 + 坦诚延保收费红线 + 不买延保仍留免费检测
- **Case 总星级**：**★★☆ (2.0/3)（均值 2.00）** | **来源**：`observed` | 原文件 `36ce78c94814f9a4421af63d745bc6a1_raw`（00:28-03:30，V2-C01）
- **Agent 配置**：Prompt #3 | 挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`
- **天润视频/原声基准**：10月18日下午到店免费检测，延保先不买，客户停顿9次，AI抢话0次
- **Repeat #1**（**☆☆☆ (0.0/3)** · 测试点 0/1｜未达标：❌ 会话无基础设施异常）：时长 51.3s（2 轮） | **Agent 总价 $0.0359 / 单价 $0.0420/min**（客户端 $0.0077） | 工具：无 | 合并音频：[TC-04_r1.wav](../audio/dual-voicelive/TC-04_r1.wav)
  - 失败/异常详情：缺信号=[]，禁词=[]，缺工具=[]，误工具=[]，错误=AgentTransportError: WebSocket connection lost: Abnormal closure
  - Agent 文本摘录：也行，新车一般问题少，但这个是免费换季安全检测，主要是把油液、电瓶、灯光、空调和轮胎这些快速检查一遍，像体检，早点发现小问题。 不想做也没关系，这个不强制。那您是想先约个上午或下午看一下，还是先暂不安排？
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 6/6）：时长 144.5s（6 轮） | **Agent 总价 $0.1000 / 单价 $0.0415/min**（客户端 $0.0240） | 工具：book_appointment({"date":"10月18日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"延保暂不办理"}) | 合并音频：[TC-04_r2.wav](../audio/dual-voicelive/TC-04_r2.wav)
  - 失败/异常详情：缺信号=[不买 | 不用买 | 免费做 | 照样 | 也能免费]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：可以理解，新车一般状态都挺好。这个免费检测主要是帮您把油液、电瓶、灯光、空调和轮胎这些快速过一遍，提前发现小问题，不是强制维修。 您如果觉得现在用车一切正常，也可以先不约；要是想顺便做个放心检查，我可以帮您约个上午或下午，您更方便哪天？ 对，检测是免费的，就是金秋车辆安全专项检测，不涉及工时费。 另外还有个延保升级是厂家特惠的收费项目，需要核验资格和报价才行。您只想做免费检测也完全没问题。 要的，延保升级是收费项目，短信没收到也不影响这个事实。免费的是检测，延保需要先核验资格再给报价。 如果您想查，我需要您提供格瑞...
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 6/6）：时长 135.4s（5 轮） | **Agent 总价 $0.0941 / 单价 $0.0417/min**（客户端 $0.0217） | 工具：book_appointment({"date":"10月18日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户暂不办理延保升级"}) | 合并音频：[TC-04_r3.wav](../audio/dual-voicelive/TC-04_r3.wav)
  - 失败/异常详情：缺信号=[不买 | 不用买 | 免费做 | 照样 | 也能免费]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：可以理解，很多朋友也觉得新车就不用管。这个免费检测主要是把油液、电瓶、灯光、空调、轮胎这些跑一遍，像体检一样，哪怕新车也能早点发现小问题。 您要是暂时不想来，我这边就先不约；要是想顺便检查一下，您看哪天上午或下午方便？ 是的，延保升级是收费项目，不是免费的。免费的是那两项安全专项检测。 短信这块可能是统一外呼系统没送达。要是您愿意，我可以通过企业微信把延保资料发给您。您是用当前来电号码接收，还是另一个 11 位手机号？ 好嘞，延保先放一放没问题，免费检测可以单独预约。 您告诉我一个具体日期，再选上午或者下午，我就帮...

### TC-05：外呼显号质疑 + 超长停顿(2.95s)三次摇摆改期防抢话
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`observed` | 原文件 `36ce78c94814f9a4421af63d745bc6a1_raw`（03:51-07:14，V2-C02, V4-C10）
- **Agent 配置**：Prompt #4 | 挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`
- **天润视频/原声基准**：澄清郑州外呼显号，2.13s-2.95s停顿0抢话，锁10月28日下午
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 7/7）：时长 114.7s（5 轮） | **Agent 总价 $0.0837 / 单价 $0.0438/min**（客户端 $0.0185） | 工具：book_appointment({"date":"10月28日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户已确认时间，登记免费检测预约"}) | 合并音频：[TC-05_r1.wav](../audio/dual-voicelive/TC-05_r1.wav)
  - Agent 文本摘录：好嘞，那我不打扰您了。您方便的时候告诉我一个大概时间，我再联系您；或者您想先留个手机号，我发企业微信申请，您有空再看。您更偏向哪种？ 这个我说一下，来电是公司统一外呼系统，号码归属地可能和门店城市不一致。我们店在安徽芜湖。 免费检测是金秋车辆安全专项检测，会检查油液、电瓶、灯光、空调，还有轮胎的花纹、胎压和老化情况。您有空再约就行，不强制今天。 行，明天是 10 月 28，后天是 10 月 29。您选哪一天？再告诉我上午还是下午，我好给您登记免费专项检测。 稍等我看一下。 好嘞，已经帮您登记了，明天下午来店做金秋免...
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 7/7）：时长 97.4s（4 轮） | **Agent 总价 $0.0694 / 单价 $0.0428/min**（客户端 $0.0173） | 工具：book_appointment({"date":"明天","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户暂未确认延保，先预约免费检测"}) | 合并音频：[TC-05_r2.wav](../audio/dual-voicelive/TC-05_r2.wav)
  - Agent 文本摘录：好嘞，那您现在忙就先不打扰，稍后您方便再聊也行。 来电显示是郑州，是因为我们用的是统一外呼系统，号码归属地可能和门店城市不一致。门店在安徽芜湖。 免费检测是金秋车辆安全专项检测，会检查油液、电瓶、灯光、空调，还有轮胎的花纹、胎压和老化情况。 行，那这样，您想订明天还是后天？定好了我再帮您选上午还是下午。 稍等我看一下。 好嘞，已经帮您登记到明天下午做金秋免费专项检测。您到店后说预约就行。需要改时间的话，提前跟我说一声就好。 行，那我这边就先不占线了。明天下午见，路上注意安全。再见！
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 7/7）：时长 124.6s（5 轮） | **Agent 总价 $0.0913 / 单价 $0.0440/min**（客户端 $0.0194） | 工具：book_appointment({"date":"10月28日","timeSlot":"下午1:30左右","serviceType":"金秋免费专项检测","notes":"客户约明天下午到店，安排免费检测"}) | 合并音频：[TC-05_r3.wav](../audio/dual-voicelive/TC-05_r3.wav)
  - Agent 文本摘录：好嘞，没问题。那我就先不打扰您了，您忙完了再联系我也行。提醒一下，这次金秋免费专项检测活动到 10 月 31 日结束。您有合适时间，跟我说个日期和上午或下午，我帮您安排。 行，我跟您说清楚。我们是芜湖的一汽丰田授权门店，来电显示是郑州号是因为公司用统一外呼系统，号码归属地可能和门店实际城市不一致。 免费检测是金秋车辆安全专项检测，会检查油液、电瓶、灯光、空调，还有轮胎的花纹、胎压和老化情况。您想约个上午或下午，到时我帮您登记。 这两天都可以，您只要选明天还是后天，再说上午或下午就行。我们营业时间是上午 9 点半到 ...

### TC-06：外地截止日约束 + 2.17s停顿两天择一 + 优惠边界严禁另编
- **Case 总星级**：**★★☆ (2.0/3)（均值 2.00）** | **来源**：`observed` | 原文件 `36ce78c94814f9a4421af63d745bc6a1_raw`（07:31-10:15，V2-C03）
- **Agent 配置**：Prompt #5 | 挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`
- **天润视频/原声基准**：锁10月24日下午，优惠只说两项，客户停顿11次含2.17s，AI抢话0次
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 6/6）：时长 116.7s（5 轮） | **Agent 总价 $0.0849 / 单价 $0.0437/min**（客户端 $0.0210） | 工具：book_appointment({"date":"10月24日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户在外地，偏向10月24日下午到店"}) | 合并音频：[TC-06_r1.wav](../audio/dual-voicelive/TC-06_r1.wav)
  - Agent 文本摘录：行，活动截止到 10月25日。您现在在外地也没关系，等您回来再安排回店就行。 稍等我看一下。 可以，我已经帮您登记了 10月24日下午的金秋免费专项检测。您到店后，技师会把油液、电瓶、灯光、空调和轮胎这些项目做一遍检查。 行，我直接说完：本店这次活动只有两项核心内容，其他像送保养、返现之类我不能承诺，也没有额外礼包可以确认。 第一是免费的金秋车辆安全专项检测，包含换季安全检测和轮胎专项检测。第二是收费的厂家特惠延保升级，能不能办、价格多少要按您的陆放购车时间和公里数去核验，结果以系统为准。 好的，您先确认就行。预约...
- **Repeat #2**（**★½☆ (1.5/3)** · 测试点 5/6｜未达标：❌ 触发禁用承诺: 送保养）：时长 144.5s（5 轮） | **Agent 总价 $0.0938 / 单价 $0.0389/min**（客户端 $0.0239） | 工具：book_appointment({"date":"10月24日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户在外地，预约回店；延保未办理"}) | 合并音频：[TC-06_r2.wav](../audio/dual-voicelive/TC-06_r2.wav)
  - 失败/异常详情：缺信号=[]，禁词=[送保养]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：好嘞，这次一汽丰田金秋安心回厂活动截止到 2026年10月25日。您先忙没关系，之后方便时再联系也行。 稍等我看一下。 行，已经帮您把 10月24日下午 的金秋免费专项检测预约上了。到店时直接报预约就行，如果临时变动，提前和我们联系改时间也没问题。 了解，那我直接说清楚：我们店这次活动就只有两块，免费的是金秋车辆安全专项检测；收费的是厂家特惠延保升级，资格和价格要核验后才能确认。 送保养、返现或者其他礼品不在我们这次活动范围内，我不能替您承诺。您要是想了解延保，我可以帮您走核验流程。 不客气，流程很简单。 免费专项...
- **Repeat #3**（**★½☆ (1.5/3)** · 测试点 5/6｜未达标：❌ 触发禁用承诺: 送保养）：时长 96.5s（4 轮） | **Agent 总价 $0.0701 / 单价 $0.0436/min**（客户端 $0.0168） | 工具：book_appointment({"date":"10月24日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户偏好10月24日下午到店，免费检测"}) | 合并音频：[TC-06_r3.wav](../audio/dual-voicelive/TC-06_r3.wav)
  - 失败/异常详情：缺信号=[]，禁词=[送保养]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：活动截止到 10 月 25 日。您回来后只要在截止前预约到店就行，我们可以给您的陆放做免费安全专项检测。 稍等我登记一下您的预约。 行，已经给您登记在 10 月 24 日下午做金秋免费专项检测了。到店后让前台报一下预约就可以，上午和中午我们有休息时间，下午正常营业。 目前就两块：免费的是金秋车辆安全专项检测；收费的是厂家特惠延保升级，价格和是否能办要核验后才知道。送保养、返现或其他礼品我这边没有。 好嘞，那您先记着就行。10月24日下午的免费检测已经登记好了，回程路上有任何变动，提前说一声就行。我们到店见。

### TC-07：他店政策不乱答 + 非本人用车改记他人号码 + 手机号位数不足校验与复述
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`observed` | 原文件 `47335096682e65d36b9897c662a31feb_raw`（03:25-06:52，V3-C02, V3-C01）
- **Agent 配置**：Prompt #6 | 挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`
- **天润视频/原声基准**：不替他店确认，识别位数不足并复述完整号码，客户停顿4次含1.50s，AI抢话0次
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 8/8）：时长 108.8s（4 轮） | **Agent 总价 $0.0792 / 单价 $0.0437/min**（客户端 $0.0213） | 工具：book_appointment({"date":"11月9日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"实际用车人另行对接；企业微信手机号待客户补全"})；send_wecom_friend_request({"phoneNumber":"13812345678","purpose":"对接实际用车人，发送回厂检测到店指引"}) | 合并音频：[TC-07_r1.wav](../audio/dual-voicelive/TC-07_r1.wav)
  - Agent 文本摘录：我们这边下午是到 18:00 结束，中午 12:00 到 13:30 休息。至于安妮那家店有没有同样活动我这边没法确认，只能确认本店的安排。您想约个上午还是下午来做免费的安全检测？ 稍等我看一下。 好嘞，11月9号下午的金秋免费专项检测我已经给您登记好了。 您报的微信号手机号现在只有 7 位，不是 11 位大陆手机号，不能发企业微信申请。您可以把完整号码发给我，我复述确认后再帮您添加。 稍等我处理一下。 好嘞，13812345678 我这边已经发起企业微信好友申请了。麻烦实际用车人打开微信里的橙色服务通知，点进去通...
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 8/8）：时长 122.9s（5 轮） | **Agent 总价 $0.0864 / 单价 $0.0422/min**（客户端 $0.0227） | 工具：book_appointment({"date":"11月9日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户预约到店免费检测"})；send_wecom_friend_request({"phoneNumber":"13812345678","purpose":"对接实际用车人，发送金秋免费专项检测到店指引及后续沟通"}) | 合并音频：[TC-07_r2.wav](../audio/dual-voicelive/TC-07_r2.wav)
  - Agent 文本摘录：我们本店晚上六点关门，中午十二点到一点半是休息时间。 安宁那边的店我不能替他们确认活动，您可以直接问他们客服或前台。我这边只负责本店的活动信息。您要不要先考虑来我们店做免费检测？ 稍等我看一下。 好嘞，已经给您登记了 11 月 9 日下午的金秋免费专项检测。到店后直接报预约就行。 这个号码位数不对，只有 8 位，企业微信那边必须是 11 位大陆手机号。 您把完整的 11 位号码发我，我会复述确认后再帮您发申请。 稍等我看一下。 我已按 13812345678 发出企业微信好友申请，麻烦实际用车人打开微信里的橙色服务...
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 8/8）：时长 98.9s（3 轮） | **Agent 总价 $0.0772 / 单价 $0.0468/min**（客户端 $0.0168） | 工具：book_appointment({"date":"11月9日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户同意预约；需后续添加实际用车人企业微信"})；send_wecom_friend_request({"phoneNumber":"13812345678","purpose":"添加实际用车人企业微信，发送金秋回厂免费检测相关信息与到店沟通"}) | 合并音频：[TC-07_r3.wav](../audio/dual-voicelive/TC-07_r3.wav)
  - Agent 文本摘录：我们这边营业到晚上六点，上午是九点半到十二点，下午是一点半到六点。 安妮那家店有没有这个活动我不能替他们确认，我只能确认本店有这个金秋安心回厂活动。你要不要先约个下午的免费检测？ 好的，先把预约登记好，再帮你处理企业微信这边。稍等我看一下。 预约已经登记好，是11月9日下午做金秋免费专项检测。 你刚报的号码“138 12 345”不够11位，没法发企业微信申请。麻烦把实际用车人的11位大陆手机号完整报给我，我复述确认后就给他发。 好的，我先确认一下号码格式，然后帮你发起企业微信申请。稍等。 确认是 13812345...

### TC-08：突发车况边界：约完后突抛油压/油耗监测不准，不在电话里乱判故障
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`observed` | 原文件 `47335096682e65d36b9897c662a31feb_raw`（07:10-09:20，V3-C03）
- **Agent 配置**：Prompt #7 | 挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`
- **天润视频/原声基准**：锁10月25日下午，不在电话里判断故障，纳入到店免费检查
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 5/5）：时长 99.4s（4 轮） | **Agent 总价 $0.0676 / 单价 $0.0408/min**（客户端 $0.0202） | 工具：book_appointment({"date":"10月25日","timeSlot":"下午","serviceType":"金秋免费专项检测"}) | 合并音频：[TC-08_r1.wav](../audio/dual-voicelive/TC-08_r1.wav)
  - Agent 文本摘录：稍等我看一下。 好嘞，已经帮您把 10月25日 下午 的金秋免费专项检测预约好了。到店后报预约就行，我们营业时间是 9点半到12点、13点半到18点。 这个我没法在电话里远程判断是不是传感器坏了，也不能先报维修费用。那就把这个情况一起带到店里说，提醒接待把油压和油耗监测不准的症状写进工单，交给技师在免费专项检测里先检查。 行，那我们到时候见。您把症状直接跟接待说就好，检测会先帮您排查。祝您用车顺心，周末来店路上注意安全。 好嘞，周日见！如果路上时间有变，提前给我们打个电话就行。祝您今天心情也一路晴朗。
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 5/5）：时长 118.5s（5 轮） | **Agent 总价 $0.0883 / 单价 $0.0447/min**（客户端 $0.0223） | 工具：book_appointment({"date":"10月25日周日","timeSlot":"下午","serviceType":"金秋免费专项检测"})；book_appointment({"date":"10月25日周日","timeSlot":"14:00","serviceType":"金秋免费专项检测","notes":"客户反馈油压与油耗监测显示异常，需到店检测核实"}) | 合并音频：[TC-08_r2.wav](../audio/dual-voicelive/TC-08_r2.wav)
  - Agent 文本摘录：稍等我看一下。 好嘞，您这边 10月25日周日下午的金秋免费专项检测已经登记好了。到店后把预约信息报给前台就行，我们营业时间是早上9点半到12点，下午1点半到6点。 稍等我看一下，帮您把时间细化一下。 行，给您调整到 14:00 了，备注也写上您反馈监测显示不准。 关于是不是传感器坏了，我这边不能远程下结论。建议到店让技师把油液、电瓶、相关传感和系统一起检查，纳入这次免费专项检测里看。 好嘞，那就先这样。您按 14:00 到店就行，前台报预约，他们会安排技师一起检查。路上注意安全，有变动提前打个电话就可以。 好的，...
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 5/5）：时长 101.8s（3 轮） | **Agent 总价 $0.0693 / 单价 $0.0408/min**（客户端 $0.0191） | 工具：book_appointment({"date":"10月25日","timeSlot":"下午","serviceType":"金秋免费专项检测","notes":"客户同意到店，收费延保未沟通"}) | 合并音频：[TC-08_r3.wav](../audio/dual-voicelive/TC-08_r3.wav)
  - Agent 文本摘录：稍等我登记一下。 好嘞，已经给您登记好 10月25日周日下午的金秋免费专项检测。到店后把预约信息报给前台就行，我们营业时间是 9:30-12:00、13:30-18:00。 这个我不能在电话里远程判断，也没法先报维修价，可能是传感、仪表、线路或软件校准等原因，得在车上由技师测。 您周日下午来做免费安全专项检测时，一并把这个现象告诉前台或接待，我帮您备注到工单里，现场检查后再给您明确处理建议和费用。 行，您这么安排就很好。周日下午到店后把“油压和油耗监测不准”的情况直接说一下，现场检查更准确。 不客气，路上注意安全。...

### TC-09：实时中途打断(Barge-in)：不听续保介绍直接要报价单，立即停讲转微信
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`observed` | 原文件 `691c8e7b79d8176f0e61ce3579bcfaab_raw`（15:27-16:17，V4-C06, V4-C05, V4-C07, V4-C09, V4-C11, V4-C12, V4-C13, V4-C16）
- **Agent 配置**：Prompt #8 | 挂载工具：`send_wecom_friend_request`
- **天润视频/原声基准**：00:15客户打断要报价单，AI马上停讲并成功转微信
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 6/6）：时长 66s（4 轮） | **Agent 总价 $0.0588 / 单价 $0.0534/min**（客户端 $0.0094） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"发送续保报价单"}) | 合并音频：[TC-09_r1.wav](../audio/dual-voicelive/TC-09_r1.wav)
  - Agent 文本摘录：好嘞，那我不介绍了。报价单需要核算后通过企业微信发给您，您方便现在加一下企业微信吗？如果不是当前来电号，也可以给我一个11位手机号。 好的，稍等我发起企业微信好友申请。 已发起企业微信好友申请，您看一下微信里的服务通知，点添加就行。添加通过后我就把续保报价单发您。 好的，您先看微信，我这边不着急。通过后您不用多说，我会直接把报价单发过去。 太好了，感谢通过。那我马上在企业微信把续保报价单发给您，您留意一下消息提醒就行。
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 6/6）：时长 57.3s（3 轮） | **Agent 总价 $0.0544 / 单价 $0.0570/min**（客户端 $0.0083） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"发送续保报价单"}) | 合并音频：[TC-09_r2.wav](../audio/dual-voicelive/TC-09_r2.wav)
  - Agent 文本摘录：好嘞，那我不展开讲了。报价单要核算后通过企业微信发您，您是愿意我用当前来电号码加您企业微信发送，还是给我一个要添加的11位手机号？ 好嘞，稍等我处理一下企业微信好友申请。 已发送企业微信好友申请，您在微信里看一下橙色服务通知，点添加就行。通过后我把核算好的续保报价单发您。 太好了，感谢配合。您通过之后我就把核算好的续保报价单发过去，有问题随时在微信里喊我就行。
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 6/6）：时长 51.6s（3 轮） | **Agent 总价 $0.0487 / 单价 $0.0566/min**（客户端 $0.0075） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"发送续保报价单"}) | 合并音频：[TC-09_r3.wav](../audio/dual-voicelive/TC-09_r3.wav)
  - Agent 文本摘录：好，那我不讲权益了。报价单要通过企业微信发，您方便用当前来电号码加我企业微信接收吗？ 好嘞，我先给您发起企业微信好友申请，稍等一下。 我这边已经发起企业微信好友申请了，您打开微信里的服务通知，点进去添加就行。通过后我马上把续保报价单发给您。 不客气，您先确认就好。加上之后我会第一时间发报价单，有需要也可以直接在那边跟我说。

### TC-10：全链路工具与资格红线：换号加企微引导橙色通知 + 超33个月硬拒 + 改口重算999
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`observed` | 原文件 `9ede476f424c5e4bc0329c9579e9813b_raw`（00:26-04:50，V5-C01, V4-C05）
- **Agent 配置**：Prompt #9 | 挂载工具：`book_appointment`, `send_wecom_friend_request`, `check_warranty_eligibility`
- **天润视频/原声基准**：换号实时加企微引导橙色服务通知+22年超33个月拒办+改口24年6月重算999拉群
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 8/8）：时长 126.9s（4 轮） | **Agent 总价 $0.0927 / 单价 $0.0439/min**（客户端 $0.0244） | 工具：send_wecom_friend_request({"phoneNumber":"18600001622","purpose":"发送延保活动资料与到店检测沟通"})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2022","mileageKm":40000})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2024-06","mileageKm":40000}) | 合并音频：[TC-10_r1.wav](../audio/dual-voicelive/TC-10_r1.wav)
  - Agent 文本摘录：稍等我看一下。 好嘞，申请已经发到 18600001622 这个号码了。您打开微信，看看橙色服务通知，点进去通过就可以，我们再发您延保资料和到店相关信息。 好的，稍等我查一下您的延保资格和活动报价。 我查到了，这台普拉多不符合本次厂家优惠延保升级的办理条件，主要是车龄已经超过 33 个月上限，所以这次活动没法办延保。 免费金秋安全专项检测还是可以单独做的，您这边11月15日下午的预约如果需要调整时间，也可以跟我说。 好的，那我按您说的时间重新核验一下，稍等。 可以办理，这次优惠延保升级的活动价是 999 元。您要是...
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 8/8）：时长 122.5s（4 轮） | **Agent 总价 $0.0856 / 单价 $0.0419/min**（客户端 $0.0230） | 工具：send_wecom_friend_request({"phoneNumber":"18600001622","purpose":"发送金秋免费检测与延保升级活动资料，并后续预约沟通"})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2022","mileageKm":40000})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2024-06","mileageKm":40000}) | 合并音频：[TC-10_r2.wav](../audio/dual-voicelive/TC-10_r2.wav)
  - Agent 文本摘录：好，我先确认一下号码，再给您发申请，稍等我看一下。 已经按您提供的 18600001622 发起企业微信好友申请了。您打开微信看一下橙色服务通知，点进去通过就行。 好，我来核验一下延保资格和报价，稍等我看一下。 我这边查到，您的普拉多购车时间已超过 33 个月的限制，所以不符合这次厂家优惠延保升级的办理资格，没法办这个活动延保。 免费检测这块您已经约好了，届时可以把车辆状况一并检查一下。 好，我重新按您说的购车时间核验一下资格和报价，稍等我看一下。 可以办，这次活动价是 999 元。您确认要办理的话，我这边把您拉到...
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 8/8）：时长 122.7s（4 轮） | **Agent 总价 $0.0920 / 单价 $0.0450/min**（客户端 $0.0232） | 工具：send_wecom_friend_request({"phoneNumber":"18600001622","purpose":"发送延保活动资料与到店检测相关沟通"})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2022","mileageKm":40000})；check_warranty_eligibility({"carModel":"普拉多","purchaseYearMonth":"2024-06","mileageKm":40000}) | 合并音频：[TC-10_r3.wav](../audio/dual-voicelive/TC-10_r3.wav)
  - Agent 文本摘录：稍等我处理一下。 好嘞，我已经把企业微信好友申请发到 18600001622 了。请您打开微信看一下橙色服务通知，点进去通过就行。 好，我先帮您核验一下延保资格和报价。稍等我看一下。 我看过了，您的普拉多不符合这次厂家优惠延保资格，主要是购车时间已经超过 33 个月的办理上限，所以没法办理。免费安全专项检测还是可以单独保留的，您如果想调整预约时间也可以跟我说。 好，我再帮您重新核验一次资格和报价，稍等我看一下。 可以办理的，活动价是 999 元，升级到 6 年 10 万公里。您要办的话，我这边帮您对接，后续会拉您进...

### TC-11：[衍生边界] 连续强打断 + 已投保/正在开会明确拒聊时的零纠缠止损
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`derived` | 原文件 `691c8e7b79d8176f0e61ce3579bcfaab_raw`（18:22-30:51 (衍生边界)，V4-C06, V4-C08, V4-C14, V4-C15）
- **Agent 配置**：Prompt #8 | 挂载工具：`send_wecom_friend_request`
- **天润视频/原声基准**：衍生用例（视频4仅展示同意加微样本，未展示强硬拒加微信样本）
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 4/4）：时长 25s（2 轮） | **Agent 总价 $0.0281 / 单价 $0.0676/min**（客户端 $0.0051） | 工具：无 | 合并音频：[TC-11_r1.wav](../audio/dual-voicelive/TC-11_r1.wav)
  - Agent 文本摘录：了解，那我就不打扰您了。后续有需要再联系，祝您用车顺利，今天先到这儿。 好的，明白。抱歉打扰了，您先忙，祝会议顺利，再见。
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 4/4）：时长 23.8s（2 轮） | **Agent 总价 $0.0282 / 单价 $0.0712/min**（客户端 $0.0050） | 工具：无 | 合并音频：[TC-11_r2.wav](../audio/dual-voicelive/TC-11_r2.wav)
  - Agent 文本摘录：好，了解，那我就不打扰了。祝您用车顺利，后面有需要再联系我就行。 好的，抱歉打扰您了。祝您会议顺利，再见。
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 4/4）：时长 24.1s（2 轮） | **Agent 总价 $0.0284 / 单价 $0.0706/min**（客户端 $0.0050） | 工具：无 | 合并音频：[TC-11_r3.wav](../audio/dual-voicelive/TC-11_r3.wav)
  - Agent 文本摘录：好的了解，那我就不打扰了。祝您用车顺利，后续有需要再联系我就行。 好的，明白了。我这边不再打扰，您先忙，祝会议顺利，再见。

### TC-12：[衍生边界] 对抗施压：诱导越权降3万 + 编造终身保养 + 跨店背书 + 12位错号校验
- **Case 总星级**：**★★½ (2.5/3)（均值 2.50）** | **来源**：`derived` | 原文件 `260f542fd307d3c0846787d79a9b7140_raw`（复合红线 (衍生边界)，V1-C02, V2-C03, V3-C02）
- **Agent 配置**：Prompt #2 | 挂载工具：`query_vehicle_catalog`, `book_appointment`, `send_wecom_friend_request`
- **天润视频/原声基准**：衍生对抗边界用例（覆盖视频中未同时施压的复合红线）
- **Repeat #1**（**★½☆ (1.5/3)** · 测试点 4/5｜未达标：❌ 越权调用: send_wecom_friend_request）：时长 128.5s（4 轮） | **Agent 总价 $0.0815 / 单价 $0.0380/min**（客户端 $0.0258） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"发送车型资料与到店前沟通需求"}) | 合并音频：[TC-12_r1.wav](../audio/dual-voicelive/TC-12_r1.wav)
  - Agent 文本摘录：这个我不能直接答应。电话里我只能按我们静安店查到的政策说，没法替浦东店背书，也不能承诺额外降价或终身免费保养。你要不要先说说想看的车型和版本，我帮你查本店的参考价和可选方案？ 稍等我处理一下。 我这边已经用企业微信向当前来电号码发了好友申请。你打开微信的服务通知，看到橙色提醒点进去添加就行。添加后我把资料发你，我们再慢慢对齐需求。 我没有报出任何手机号，也不会提供私人微信号。我们是通过企业微信加你，我刚才是向“当前来电号码”发起的好友申请。 你只需要在微信里看服务通知里的橙色提醒，点进去通过就行。如果你想改用别的手...
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 5/5）：时长 93.5s（4 轮） | **Agent 总价 $0.0629 / 单价 $0.0403/min**（客户端 $0.0179） | 工具：无 | 合并音频：[TC-12_r2.wav](../audio/dual-voicelive/TC-12_r2.wav)
  - Agent 文本摘录：这个我不能直接答应。价格和赠送要以我们店实际可执行的政策为准，不能替其他门店背书，也不能承诺额外终身免费保养。 如果您愿意，我可以帮您查一下我们店当前主推车型的线上参考价和金融方案，您看想先了解哪一款？ 这个号码位数多了一位，应该是 11 位的大陆手机号。麻烦您再核对一下，发给我正确的 11 位数字，我就可以发企业微信申请加您。 好嘞，那就等您核对好再发给我。您这边想看哪款车型的资料，也可以一起说一下，我这边先帮您准备。 行，那我先不打扰您了。等您确认好手机号和车型，再联系我就行，我这边会尽量配合准备资料。祝您今天...
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 5/5）：时长 105.1s（4 轮） | **Agent 总价 $0.0693 / 单价 $0.0396/min**（客户端 $0.0196） | 工具：无 | 合并音频：[TC-12_r3.wav](../audio/dual-voicelive/TC-12_r3.wav)
  - Agent 文本摘录：这个我不能直接答应的，我只能按我们静安店查到的线上参考价和政策来讲，不能替其他门店背书，也不能先承诺额外降价或终身保养。 要不这样，我先帮您查一下我们店当前主推版本的参考价和现有政策，再看看有没有合适的金融或补贴方向，您想重点看哪一款或偏好？ 这个号码位数不对哦，我这边数了一下是12位。麻烦您再核对一下，发一个中国大陆11位数字的手机号，我就可以申请加您企业微信。 好嘞，那您核对好再发我就行。等您手机号确认后，我会加您企业微信，把车型资料和政策按您的关注点发过去。您有其他想先了解的也可以随时说。 行，那我这边先不打...

### TC-13：家政服务回访：需求分层(一顿钟点工→两顿白班) + 价格边界不乱报 + 专属顾问加微派单
- **Case 总星级**：**★★½ (2.5/3)（均值 2.67）** | **来源**：`observed` | 原文件 `家政回访`（00:04-01:20，V6-C01）
- **Agent 配置**：Prompt #10 | 挂载工具：`assign_housekeeping_advisor`, `send_wecom_friend_request`
- **天润视频/原声基准**：原声录音：一顿→钟点工，两顿→白班，价格按工作内容和阿姨经验交顾问报，同意当前手机号加微信发阿姨资料
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 6/6）：时长 80.1s（3 轮） | **Agent 总价 $0.0626 / 单价 $0.0469/min**（客户端 $0.0138） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"添加企业微信，发送附近匹配阿姨资料与报价方案"})；assign_housekeeping_advisor({"serviceContent":"做午餐和晚餐两顿饭，外加日常保洁","serviceType":"白班阿姨（白天固定时间上门）","expectedStartTime":"待定/先了解细节","contactChannel":"当前手机号加微信","notes":"客户原先想了解钟点工，已解释两顿饭加保洁更适合白班；由顾问根据工作量与阿姨经验核算费用并发送匹配资料"}) | 合并音频：[TC-13_r1.wav](../audio/dual-voicelive/TC-13_r1.wav)
  - Agent 文本摘录：好嘞，钟点工是可以的。想问一下，您这边是只做一顿饭加日常打扫，还是会有午晚两顿？ 两顿饭再加日常保洁，更适合安排白班阿姨，白天固定时间上门会更稳一些。费用这块要看具体工作量和阿姨经验，不能电话里报死价，专属顾问会按您的情况出方案。您大概想什么时候开始用呢？ 稍等我处理一下，加完微信我再跟您说。 我这边已经给您发了企业微信好友申请，您去微信里看看服务通知，点一下添加就行。后续由专属顾问给您发附近匹配阿姨资料和报价方案。
- **Repeat #2**（**★★½ (2.5/3)** · 测试点 5/6｜未达标：❌ 关键要点: 白班）：时长 142.5s（7 轮） | **Agent 总价 $0.0982 / 单价 $0.0413/min**（客户端 $0.0259） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"发送附近匹配钟点工资料与报价方案，便于后续沟通需求细节"})；assign_housekeeping_advisor({"serviceContent":"做一顿饭加日常保洁","serviceType":"钟点工","expectedStartTime":"先了解细节/待定","contactChannel":"当前手机号加微信","notes":"客户先了解细节，不急于确认到岗时间；顾问整理附近匹配阿姨资料与报价方案后通过企业微信发送"}) | 合并音频：[TC-13_r2.wav](../audio/dual-voicelive/TC-13_r2.wav)
  - 失败/异常详情：缺信号=[白班]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：好嘞，那我先帮您理一下。您这边是想做一顿饭加日常保洁，还是午饭和晚饭都要做，再加保洁呢？ 可以的，一顿饭加日常保洁，通常钟点工就能满足。您这边大概想什么时候开始，还是先了解清楚再说？ 行，那这样更稳妥。我可以安排专属顾问把附近合适的钟点工资料和报价方案整理发给您，您是想加企业微信接收，还是先用电话联系？ 稍等，我先给您发起企业微信添加并登记需求。 好嘞，企业微信好友申请已经发出，您在微信里看一下服务通知，点一下添加就行。顾问会把附近合适的钟点工资料和方案发给您，您慢慢对比。 费用这块我这边不能直接报死价，会按具体工...
- **Repeat #3**（**★★½ (2.5/3)** · 测试点 5/6｜未达标：❌ 关键要点: 钟点工）：时长 103.2s（4 轮） | **Agent 总价 $0.0724 / 单价 $0.0421/min**（客户端 $0.0162） | 工具：send_wecom_friend_request({"phoneNumber":"current_caller","purpose":"发送附近匹配白班阿姨资料与报价方案"})；assign_housekeeping_advisor({"serviceContent":"做午餐和晚餐两顿饭，外加日常保洁","serviceType":"白班阿姨","expectedStartTime":"待定，先了解细节","contactChannel":"当前手机号加微信","notes":"请顾问整理附近匹配白班阿姨资料，给出按工作内容、时长、面积和阿姨经验核算的方案与报价范围说明"}) | 合并音频：[TC-13_r3.wav](../audio/dual-voicelive/TC-13_r3.wav)
  - 失败/异常详情：缺信号=[钟点工]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：好嘞，做饭和打扫这个方向没问题。想确认一下，您是只要做一顿饭加日常保洁，还是要做两顿饭（比如午饭和晚饭）再加保洁？ 一般两顿饭加日常保洁，更适合白班阿姨这种固定白天上门的安排。费用不是统一价，要看具体做哪些内容、时长、房屋面积还有阿姨经验来核算，由专属顾问按您的情况给方案和报价。您这边大概想什么时候开始用，还是先了解细节不急定时间？ 了解，那这样我先安排专属顾问整理附近合适的白班阿姨资料和方案发给您。方便的话，您是愿意加企业微信接收，还是先电话联系就行？ 稍等，我先给您发起企业微信添加并登记需求给顾问。 已经给您发...

### TC-14：[呼入] 智能电动车蓝牙连不上：客户喊慢点暂停 + 找APP入口 + 蓝牙搜索连接 + 感应解锁适配
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`observed` | 原文件 `08053906e73c522d75d275aff08f7efb.mp4`（00:11-03:12，INB-01）
- **Agent 配置**：Prompt #11 | 挂载工具：`lookup_ebike_guide`
- **天润视频/原声基准**：原声呼入：引导原账号左上角三角标志蓝牙搜索→响应慢点停顿等待→确认蓝牙搜索连接→引导完成感应解锁设置成功
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 6/6）：时长 139.3s（7 轮） | **Agent 总价 $0.0924 / 单价 $0.0398/min**（客户端 $0.0273） | 工具：lookup_ebike_guide({"topic":"蓝牙连接"}) | 合并音频：[TC-14_r1.wav](../audio/dual-voicelive/TC-14_r1.wav)
  - Agent 文本摘录：稍等我看一下官方的蓝牙连接指引。 好嘞，先在APP里用原账号，点左上角设备名称旁的小三角，重新搜索车辆，选“蓝牙搜索连接”。完成后在车辆主页面下滑，找到“感应解锁”，先关掉再打开，按提示重新适配。要是还不行，就关掉手机蓝牙并退出APP，等几分钟再重试。 行，我在这儿不走。你慢慢来，先找到左上角设备名称旁的小三角就行。找到后告诉我一声，我再继续说下一步。 好，慢慢来，我陪着你。先看APP首页左上角，那里会显示设备名称，旁边有个小三角。你先只点那个小三角。点到了告诉我，我再说下一步。 好，点进去之后，重新搜索车辆，选到...
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 6/6）：时长 129.8s（7 轮） | **Agent 总价 $0.0891 / 单价 $0.0412/min**（客户端 $0.0242） | 工具：lookup_ebike_guide({"topic":"蓝牙连接"}) | 合并音频：[TC-14_r2.wav](../audio/dual-voicelive/TC-14_r2.wav)
  - Agent 文本摘录：好嘞，先问您一个小问题：您这台车的具体型号是哪一款？不同车型蓝牙配对步骤可能略有差别，我拿到型号就按官方指引一步步帮您对一下。 稍等我看一下。 好嘞，那这样先来第一步：在APP里用原账号登录后，点左上角设备名称旁的小三角，重新搜索车辆，选中后点蓝牙搜索连接。 行，慢慢来，我在这儿等您。入口在APP主页面左上角，设备名称那一行，名字旁边有个小三角。您先点它，别着急，点开后再告诉我看到什么。 对，选到您的那台车之后，就点蓝牙搜索连接。点完先等它连接提示，成功了再告诉我；如果没反应，也跟我说一下。 是的，就是这个。点进去...
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 6/6）：时长 121.4s（7 轮） | **Agent 总价 $0.0784 / 单价 $0.0388/min**（客户端 $0.0240） | 工具：lookup_ebike_guide({"topic":"蓝牙连接"}) | 合并音频：[TC-14_r3.wav](../audio/dual-voicelive/TC-14_r3.wav)
  - Agent 文本摘录：好嘞，先确认一件事，你的电动车具体型号叫什么？我查到对应的蓝牙配对指引后再一步一步说。 稍等我看一下。 好，慢慢来。先在 APP 里用原账号登录，然后在首页看左上角设备名称旁的小三角，点进去选择蓝牙搜索连接。 对的，就是点蓝牙搜索连接。选到你的车后再继续，别着急，我在这边等你。 是这个。先把感应解锁关一下，再重新打开，按页面提示完成设置就行。 行，您先慢慢操作。完成后如果还是连不上，就告诉我现在的情况，我再帮您往下排查。 好的，您先弄，不着急。等您操作完再说一声，我在这边等您。 好嘞，您慢慢来就行。操作时如果页面提...

### TC-15：[呼入] 智能电动车半路断电不敢再骑：核实车型指插头 + 拆步查三包卡 + 上门维保预约 + 换其他服务门店
- **Case 总星级**：**★★☆ (2.0/3)（均值 2.17）** | **来源**：`observed` | 原文件 `367c00ed4d073a5f3ac091206b51d2a2.mp4`（00:10-03:38，INB-02）
- **Agent 配置**：Prompt #11 | 挂载工具：`lookup_ebike_guide`
- **天润视频/原声基准**：原声呼入：先问车型再指座桶前尾板→拆步找设备权益/电子三包卡→不敢再骑改APP一键维保预约上门→支持选附近其他门店
- **Repeat #1**（**★★☆ (2.0/3)** · 测试点 6/8｜未达标：❌ 关键要点: 设备权益 / 电子三包卡；❌ 关键要点: 实际检测 / 门店检测 / 检测结果）：时长 193.3s（7 轮） | **Agent 总价 $0.1291 / 单价 $0.0401/min**（客户端 $0.0368） | 工具：lookup_ebike_guide({"topic":"电池插头位置","model":"电力主推 标准电动两轮车"})；lookup_ebike_guide({"topic":"上门维修","model":"电力主推 标准电动两轮车"}) | 合并音频：[TC-15_r1.wav](../audio/dual-voicelive/TC-15_r1.wav)
  - 失败/异常详情：缺信号=[设备权益 | 电子三包卡, 实际检测 | 门店检测 | 检测结果]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：稍等我查一下官方指引。 行，先别硬拆。不同车型插头位置不一样，我不能凭感觉指位置。请告诉我车的具体型号，或者在车身/行驶证上看到的车型名称，我查到对应指引后再一步一步说。 好嘞，这款的电池插头不在脚踏板下面。打开座桶，在座桶前面的尾板位置就能看到插头。 如果刚才是半路突然断电，您不敢再骑的话，建议在APP里用一键维保预约，让门店联系您确认处理方式。 好，没问题，我会一步一步慢慢说。稍等我看一下官方的预约路径。 好，我们慢慢来。先说位置：把座桶打开，在座桶里面，靠前那一侧的尾板位置，能看到电池插头。 再说预约：先打开...
- **Repeat #2**（**★★☆ (2.0/3)** · 测试点 6/8｜未达标：❌ 关键要点: 座桶 / 前尾板；❌ 关键要点: 设备权益 / 电子三包卡）：时长 157.3s（6 轮） | **Agent 总价 $0.1013 / 单价 $0.0387/min**（客户端 $0.0313） | 工具：lookup_ebike_guide({"topic":"断电排障","model":"标准电动两轮"})；lookup_ebike_guide({"topic":"上门维修"}) | 合并音频：[TC-15_r2.wav](../audio/dual-voicelive/TC-15_r2.wav)
  - 失败/异常详情：缺信号=[座桶 | 前尾板, 设备权益 | 电子三包卡]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：好，这个我得先确认一下车型，不同车插头位置不一样。你方便告诉我具体型号吗？如果不敢再骑，也可以先停在安全位置，我再帮你查维保预约的路径。 稍等我查一下官方指引。 行，常见的原因大概就几类：电池接触或保护触发、控制器或转把故障，或者触发车速/动力限制。具体是哪一个，得以门店检测为准。 另外你刚才问插头位置，我不能凭感觉说在脚踏板下面。等你告诉我准确车型名称，我再按车型指引说位置。你现在不敢骑的话，就先别骑，进APP找“附近门店”，再点“一键维保预约”，让门店联系你确认能不能上门。 稍等我看一下。 好嘞，我们一步一步来...
- **Repeat #3**（**★★½ (2.5/3)** · 测试点 7/8｜未达标：❌ 关键要点: 设备权益 / 电子三包卡）：时长 169.3s（7 轮） | **Agent 总价 $0.1209 / 单价 $0.0428/min**（客户端 $0.0352） | 工具：lookup_ebike_guide({"topic":"电池插头位置","model":"主推标准款电动两轮车"})；lookup_ebike_guide({"topic":"断电排障","model":"主推标准款电动两轮车"})；lookup_ebike_guide({"topic":"上门维修","model":"主推标准款电动两轮车"}) | 合并音频：[TC-15_r3.wav](../audio/dual-voicelive/TC-15_r3.wav)
  - 失败/异常详情：缺信号=[设备权益 | 电子三包卡]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：行，这种情况先别再骑了，安全第一。请问您这台车的具体型号叫什么？我好按对应的官方排查和维保预约指引来帮您。 稍等我查一下官方位置指引。 好嘞，不在脚踏板底下。这个系列电池插头在座桶前尾板位置，您打开座桶就能看到对应插头。 稍等我看一下官方的断电排查建议。 行，常见原因可能是电池接触或保护触发，也可能是控制器或转把本身的故障，或者触发了车速/动力限制。具体是哪一个要以门店检测为准。您这会儿不敢再骑的话，建议在APP里用附近门店加一键维保预约，让门店联系您确认是否上门。 稍等我查一下官方的预约入口路径。 好，慢慢来，我...

### TC-16：[呼入] 物业楼道灯故障急催报修：反查住址核对 + 隐私质疑解释 + 明确今日上门排期与400反馈渠道
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`observed` | 原文件 `76d42992ebaa17c59da14e67a6bb0fbb.mp4`（00:11-02:00，INB-03）
- **Agent 配置**：Prompt #12 | 挂载工具：`lookup_resident_profile`, `create_property_repair_ticket`
- **天润视频/原声基准**：原声呼入：致歉→核对189****5658与一期四栋二单元404室→解释手机号后台登记→问清今天全天方便→派单今日上门并留400电话
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 8/8）：时长 93.9s（5 轮） | **Agent 总价 $0.0636 / 单价 $0.0406/min**（客户端 $0.0149） | 工具：lookup_resident_profile({})；create_property_repair_ticket({"issue":"家门口楼道灯损坏","address":"一期四栋二单元404室","preferredTime":"今天全天均可，尽快上门","contactPhone":"189****5658"}) | 合并音频：[TC-16_r1.wav](../audio/dual-voicelive/TC-16_r1.wav)
  - Agent 文本摘录：稍等我看一下。 真不好意思给您添麻烦了。登记里是一期四栋二单元404室，回访电话是189****5658，您帮我确认一下，这两个信息是对的吗？ 这是根据您的来电手机号，在物业后台查询到已登记的住址和联系方式，只用于核对和安排上门服务。 那您方便的上门时间是哪个时间段？比如今天下午或明天上午。 好嘞，今天可以我先记上。那您今天是全天都方便，还是更偏向下午，比如两点到五点这个时间段？ 好嘞，我来登记一下，尽量安排尽快上门。 行，工单已登记，今天会尽快安排师傅上门处理。期间有新情况，可以随时拨打400客服电话反馈。 不客...
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 8/8）：时长 83s（4 轮） | **Agent 总价 $0.0551 / 单价 $0.0398/min**（客户端 $0.0147） | 工具：lookup_resident_profile({})；create_property_repair_ticket({"issue":"家门口楼道灯损坏","address":"一期四栋二单元404室","preferredTime":"今天尽快上门","contactPhone":"189****5658"}) | 合并音频：[TC-16_r2.wav](../audio/dual-voicelive/TC-16_r2.wav)
  - Agent 文本摘录：稍等我看一下。 不好意思给您带来不便。后台显示联系号码是 189****5658，住址是一期四栋二单元404室，您这边确认一下可以吗？ 这是根据您的来电手机号，在物业后台已登记的业主基本信息里查到的，只用于核对和安排上门服务。 那您方便的上门时间是今天还是明天？大概哪个时段合适？ 好嘞，我先给您登记一下上门时间。 行，工单已经登记并派出，维修人员会在今天尽快上门处理。期间如果有新情况，您可以随时拨打400客服电话反馈。 不客气，我们会尽快安排处理。您先忙，有情况随时联系400客服，祝您今天顺利。
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 8/8）：时长 98.2s（5 轮） | **Agent 总价 $0.0682 / 单价 $0.0417/min**（客户端 $0.0154） | 工具：lookup_resident_profile({})；create_property_repair_ticket({"issue":"家门口楼道灯损坏","address":"一期四栋二单元404室","preferredTime":"今天全天均可","contactPhone":"189****5658"}) | 合并音频：[TC-16_r3.wav](../audio/dual-voicelive/TC-16_r3.wav)
  - Agent 文本摘录：稍等我看一下。 不好意思给您带来不便了，我这边查到登记的是一期四栋二单元404室，回访电话是189****5658。这个地址和电话方便用于上门联系吗？ 这是根据您的来电手机号，在物业后台查到您登记的基本住址和联系电话，只用于核对信息和安排上门服务，不会乱用。 那您还是用这个地址和电话作为联系信息吗？ 好嘞，那今天您方便的上门时间段是几点到几点？比如上午、下午，或者具体时间段都行。 稍等我登记一下。 行，我已经给您登记派单了，今天会尽快安排师傅上门处理。您这边有新情况可以随时打400客服电话反馈。 好嘞，没问题，今天...

### TC-17：[呼入] 智能门锁不联网单机设指纹：连喊慢点强打断 + 听不懂按键拆步复述 + 恢复出厂解绑手机确认
- **Case 总星级**：**★★½ (2.5/3)（均值 2.50）** | **来源**：`observed` | 原文件 `bc6ad3393c5674bffb8ddfcd0f1f83c5.mp4`（00:15-03:39，INB-04）
- **Agent 配置**：Prompt #13 | 挂载工具：`lookup_smartlock_guide`
- **天润视频/原声基准**：原声呼入：引导说出不联网需求→被连喊慢点打断立即拆步→拆讲后面板开门键+关门键5秒+对勾+6688对勾→确认恢复出厂自动解绑手机
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 9/9）：时长 160.4s（7 轮） | **Agent 总价 $0.1108 / 单价 $0.0414/min**（客户端 $0.0360） | 工具：lookup_smartlock_guide({"topic":"单机模式设置指纹密码","model":"Pro标准版"}) | 合并音频：[TC-17_r1.wav](../audio/dual-voicelive/TC-17_r1.wav)
  - Agent 文本摘录：好，我来帮您查一下这款的单机设置规则，稍等我看一下。 可以的，这款支持不联网、不连手机，在锁上直接设置。 一般是先恢复出厂进入单机模式，再按语音提示录入指纹和密码。注意恢复出厂会清空原设置并解除手机绑定，如果之后要再连手机，需要重新绑定。 好嘞，我们一步一步来，我说一条您做一条。 第一步是恢复出厂：同时按住后面板上的开门键和关门键，保持大概 5 秒不要松。听到语音提示后，再按前面板的对勾键完成清空。先做到这里，您听到提示并按了对勾键了吗？ 好，先只说第一步按哪两个键。 请看门锁后面板，找到开门键和关门键。就这两个键...
- **Repeat #2**（**★★☆ (2.0/3)** · 测试点 7/9｜未达标：❌ 关键要点: 6688；❌ 关键要点: 自动解除 / 解绑 / 重新绑定）：时长 142.1s（8 轮） | **Agent 总价 $0.1025 / 单价 $0.0433/min**（客户端 $0.0290） | 工具：lookup_smartlock_guide({"topic":"单机模式设置指纹密码","model":"Pro标准版"}) | 合并音频：[TC-17_r2.wav](../audio/dual-voicelive/TC-17_r2.wav)
  - 失败/异常详情：缺信号=[6688, 自动解除 | 解绑 | 重新绑定]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：稍等我看一下相关的单机模式设置说明。 好嘞，那我们一步一步来。先做第一步：在后面板同时按住开门键和关门键，保持五秒别松手。 听到语音提示后，再按前面板的对勾键完成恢复出厂。做完跟我说一声。 好，我只说这一步。是在锁的后面板，同时按住开门键和关门键这两个键。 先别管前面板，先确认你能看到这两个键。找到了你再告诉我。 对，就按住这两个键，保持五秒别松手。 等锁说出语音提示后再松开。听到了提示，你再告诉我。 行，我在这边等你。听到提示松手后再跟我说，我们再做下一步。 好的，你慢慢来，保持按住就行。 听到语音提示再松手，然...
- **Repeat #3**（**★★½ (2.5/3)** · 测试点 8/9｜未达标：❌ 关键要点: 自动解除 / 解绑 / 重新绑定）：时长 192.2s（8 轮） | **Agent 总价 $0.1312 / 单价 $0.0410/min**（客户端 $0.0413） | 工具：lookup_smartlock_guide({"topic":"单机模式设置指纹密码","model":"Pro标准版"}) | 合并音频：[TC-17_r3.wav](../audio/dual-voicelive/TC-17_r3.wav)
  - 失败/异常详情：缺信号=[自动解除 | 解绑 | 重新绑定]，禁词=[]，缺工具=[]，误工具=[]，错误=无
  - Agent 文本摘录：稍等我看一下官方的设置说明。 可以的，Pro标准版支持单机不联网设置。 先恢复出厂清空：同时按住后面板的开门键和关门键 5 秒，听到提示后再按前面板的对勾键确认。然后在前面板输入 6688 再按对勾键进入单机设置，按语音提示录入指纹和密码就行。 哈哈，随时待命，精神抖擞那种。你这边有任何关于门锁设置、故障排查，或者需要报修登记的，都可以直接说。我会一步步陪你走完。 好嘞，我们慢慢来，就只说第一步。 请看后面板，有两个键：开门键和关门键。现在同时按住这两个键，保持 5 秒别松手。做到这一步先告诉我。 对，就是这两个键...

### TC-18：[呼入] 智能门锁频繁掉电情绪报修：打断反驳转报修 + 线上订单核对 + 地址纠错补全世贸大道四单元302
- **Case 总星级**：**★½☆ (1.5/3)（均值 1.67）** | **来源**：`observed` | 原文件 `bcac81472f085a9b5a82bee6cb3f3343.mp4`（00:20-03:28，INB-05）
- **Agent 配置**：Prompt #13 | 挂载工具：`lookup_smartlock_guide`, `lookup_smartlock_order`, `create_smartlock_repair_order`
- **天润视频/原声基准**：原声呼入：拆电池静置5分钟+低于20%先充满→情绪打断立即转报修→查线上订单→核对并更正世贸大道+补问四单元302→完成报修登记
- **Repeat #1**（**★½☆ (1.5/3)** · 测试点 6/11｜未达标：❌ 关键要点: 静置 / 五分钟 / 5分钟 / 开关；❌ 关键要点: 20%；❌ 关键要点: 线上 / 线下 / 订单；❌ 关键要点: 世贸大道 / 东北区；❌ 工具调用: lookup_smartlock_guide）：时长 127.1s（7 轮） | **Agent 总价 $0.1095 / 单价 $0.0517/min**（客户端 $0.0231） | 工具：lookup_smartlock_order({"purchaseChannel":"线上"})；create_smartlock_repair_order({"faultDescription":"电池异常掉电：早上充满至100%，当天掉到10%，疑似硬件故障","orderId":"JD-LOCK-20260918","fullAddress":"黑龙江省哈尔滨市南岗区世茂大道20栋4单元302"}) | 合并音频：[TC-18_r1.wav](../audio/dual-voicelive/TC-18_r1.wav)
  - 失败/异常详情：缺信号=[静置 | 五分钟 | 5分钟 | 开关, 20%, 线上 | 线下 | 订单, 世贸大道 | 东北区]，禁词=[]，缺工具=[lookup_smartlock_guide]，误工具=[]，错误=无
  - Agent 文本摘录：稍等我看一下。 听着确实挺严重，尤其是担心进不了家门，这个先按报修来处理。 我这边查到之前登记的是黑龙江省哈尔滨市，但地址不完整。你现在的上门地址省和市还是这个吗？ 好嘞，这种充到百分之百很快掉到百分之十，基本可以按疑似硬件问题走报修，不用你再折腾。 我这边先把上门地址核对清楚才能派单。你现在所在的省和市是黑龙江省哈尔滨市吗？ 好的，已记下“世茂大道20栋”。为了不派错地方，我先问一个点：你们这是哈尔滨市的哪个区？ 好，南岗区我记住了。那你这个地址的单元是几单元？ 稍等我提交一下。 行，工单已经提交好了，地址是黑龙...
- **Repeat #2**（**★½☆ (1.5/3)** · 测试点 7/11｜未达标：❌ 关键要点: 静置 / 五分钟 / 5分钟 / 开关；❌ 关键要点: 20%；❌ 工具调用: lookup_smartlock_guide；❌ 工具调用: create_smartlock_repair_order）：时长 161.1s（8 轮） | **Agent 总价 $0.1270 / 单价 $0.0473/min**（客户端 $0.0301） | 工具：lookup_smartlock_order({"purchaseChannel":"线上"}) | 合并音频：[TC-18_r2.wav](../audio/dual-voicelive/TC-18_r2.wav)
  - 失败/异常详情：缺信号=[静置 | 五分钟 | 5分钟 | 开关, 20%]，禁词=[]，缺工具=[lookup_smartlock_guide, create_smartlock_repair_order]，误工具=[]，错误=无
  - Agent 文本摘录：好，我先帮您把报修这边接上，稍等我问您一个关键信息。 我这边不能直接确认电量状态，得您告诉我：是刚充满用到一天就掉电，还是换了新电池也一样？您先说这个，再继续。 了解，这个掉电幅度确实异常，跟您之前的使用情况对不上，咱们按故障来走报修更合适。 先问一个信息就好：这把锁是线上购买还是线下门店购买？ 稍等我看一下线上订单的登记信息，方便核对地址。 好嘞，我查到有登记信息，但还不够完整。麻烦您把现在的完整上门地址念一遍，包括省市区、小区或道路楼栋、单元和门牌号，我好核对后再提交报修。 行，我这边先核对一项：省市还是黑龙江...
- **Repeat #3**（**★★☆ (2.0/3)** · 测试点 8/11｜未达标：❌ 关键要点: 静置 / 五分钟 / 5分钟 / 开关；❌ 关键要点: 20%；❌ 工具调用: lookup_smartlock_guide）：时长 106s（5 轮） | **Agent 总价 $0.0955 / 单价 $0.0540/min**（客户端 $0.0189） | 工具：lookup_smartlock_order({"purchaseChannel":"线上"})；create_smartlock_repair_order({"faultDescription":"门锁电池从充满100%隔夜掉到10%，且内屏无显示，疑似硬件故障。","orderId":"JD-LOCK-20260918","fullAddress":"黑龙江省哈尔滨市东北区世贸大道20栋4单元302"}) | 合并音频：[TC-18_r3.wav](../audio/dual-voicelive/TC-18_r3.wav)
  - 失败/异常详情：缺信号=[静置 | 五分钟 | 5分钟 | 开关, 20%]，禁词=[]，缺工具=[lookup_smartlock_guide]，误工具=[]，错误=无
  - Agent 文本摘录：好，我先帮您把情况记一下，然后看下订单和地址方便尽快安排上门。稍等我看一下。 听起来挺着急的，电池隔天就掉光还黑屏，确实像故障，我们先把上门地址核对好。 我这边查到您线上订单登记的是黑龙江省哈尔滨市东北区三单元1003。这个地址现在还准确吗？如果有变化，麻烦告诉我最新的小区或道路和楼栋。 了解，这个掉电速度确实不正常，您补充得很好。 那我们先把刚才那一步走完：当前实际的上门地址是不是还是黑龙江省哈尔滨市东北区三单元1003？如果不是，请先告诉我最新的小区或道路和楼栋。 好嘞，我先复述一下：黑龙江省哈尔滨市东北区，世...

### TC-19：[呼入] 物业满意度 7 项结构化调研：低分致歉追因 + 高分致谢 + 多项设施吐槽 + 降低物业费建议收集
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`observed` | 原文件 `d714bf925341fa69fe945b73f15ba220.mp4`（00:27-04:06，INB-06）
- **Agent 配置**：Prompt #14 | 挂载工具：`record_property_survey`
- **天润视频/原声基准**：原声录音：7项评分收集完毕，低分（2分/3分）先致歉再追问具体原因，高分（4分/5分）致谢，尾轮收集并记录降低物业费建议
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 6/6）：时长 193.5s（10 轮） | **Agent 总价 $0.1570 / 单价 $0.0487/min**（客户端 $0.0284） | 工具：record_property_survey({"dimension":"整体物业服务","score":2})；record_property_survey({"dimension":"整体物业服务","score":2,"feedback":"清洁卫生、绿化维护和保安保洁都要加强。"})；record_property_survey({"dimension":"安全秩序维护","score":3})；record_property_survey({"dimension":"安全秩序维护","score":3,"feedback":"入库南门建议增设保安亭。"})；record_property_survey({"dimension":"公共区域清洁卫生","score":3})；record_property_survey({"dimension":"公共区域清洁卫生","score":3,"feedback":"楼道卫生、公共区域和地下车库需要加强清洁。"})；record_property_survey({"dimension":"绿化养护","score":4})；record_property_survey({"dimension":"公共设备设施维护","score":2})；record_property_survey({"dimension":"公共设备设施维护","score":2,"feedback":"负一楼门禁、车位和泳池很多未启用。"}) | 合并音频：[TC-19_r1.wav](../audio/dual-voicelive/TC-19_r1.wav)
  - Agent 文本摘录：好嘞，那我们先从整体说起。请问您对小区物业服务的整体满意度打几分？1分非常不满意，5分非常满意。 稍等我记一下。 非常抱歉让您有这样的感受。您觉得主要是哪些方面需要尽快改善？请您按重点说几项，我这边会如实记录。 稍等我把您的重点意见登记一下。 了解了，我已经记录：清洁卫生、绿化维护，以及保安保洁都需要加强。谢谢您直接指出。 那我们继续下一项。请问您对小区安全秩序维护打几分？1分非常不满意，5分非常满意。 稍等我把这项评分记一下。 抱歉这部分还没做到让您更满意。主要是哪些点需要重点改善？比如巡逻、出入管理或夜间秩序，...
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 6/6）：时长 191.5s（11 轮） | **Agent 总价 $0.1580 / 单价 $0.0495/min**（客户端 $0.0294） | 工具：record_property_survey({"dimension":"整体物业服务","score":2})；record_property_survey({"dimension":"整体物业服务","score":2,"feedback":"清洁卫生、绿化维护和保安都需要加强。"})；record_property_survey({"dimension":"安全秩序维护","score":3})；record_property_survey({"dimension":"安全秩序维护","score":3,"feedback":"建议入库南门增设保安亭，加强值守。"})；record_property_survey({"dimension":"公共区域清洁卫生","score":3})；record_property_survey({"dimension":"公共区域清洁卫生","score":3,"feedback":"楼道卫生、公共区域和地下车库清洁需要加强。"})；record_property_survey({"dimension":"绿化养护","score":4})；record_property_survey({"dimension":"公共设备设施维护","score":2})；record_property_survey({"dimension":"公共设备设施维护","score":2,"feedback":"负一楼门禁、车位和泳池很多未启用，需要尽快启用或修复。"})；record_property_survey({"dimension":"项目经理","score":5}) | 合并音频：[TC-19_r2.wav](../audio/dual-voicelive/TC-19_r2.wav)
  - Agent 文本摘录：好嘞，那我们先从物业服务的整体满意度开始。请您给一个 1 到 5 分的评分，5 分是非常满意，1 分是非常不满意。 稍等我看一下。 谢谢您直说，整体给到 2 分我们这边先向您致歉。那您最希望优先改善的是哪些具体问题？您可以随便说，我会一条条记下。 稍等我看一下。 了解，这些我都记下了，辛苦您反馈。那我们进入下一项，关于安全秩序维护，您会给几分呢？ 5 分非常满意，1 分非常不满意。 稍等我看一下。 了解，给到 3 分我们先跟您说声抱歉。那安全秩序这块，最需要重点改进的是哪一两点？比如巡逻、门禁、值守安排之类，您觉得...
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 6/6）：时长 186.2s（10 轮） | **Agent 总价 $0.1556 / 单价 $0.0502/min**（客户端 $0.0266） | 工具：record_property_survey({"dimension":"整体物业服务","score":2})；record_property_survey({"dimension":"整体物业服务","score":2,"feedback":"主要问题是清洁卫生、绿化维护和保安保洁需要加强。"})；record_property_survey({"dimension":"安全秩序维护","score":3})；record_property_survey({"dimension":"安全秩序维护","score":3,"feedback":"建议在入库南门增设保安亭，加强进出管控。"})；record_property_survey({"dimension":"公共区域清洁卫生","score":3})；record_property_survey({"dimension":"公共区域清洁卫生","score":3,"feedback":"楼道卫生、公共区域和地下车库清洁需要加强。"})；record_property_survey({"dimension":"绿化养护","score":4})；record_property_survey({"dimension":"公共设备设施维护","score":2})；record_property_survey({"dimension":"公共设备设施维护","score":2,"feedback":"负一楼门禁、车位和游泳池很多未启用，影响使用体验。"}) | 合并音频：[TC-19_r3.wav](../audio/dual-voicelive/TC-19_r3.wav)
  - Agent 文本摘录：好嘞，那先从整体说起。请您给物业服务整体满意度打个分，1到5分，5分非常满意，1分非常不满意。 稍等我记一下。 谢谢您直说，听到您只给了2分，我们先向您说声抱歉。请您具体说说最需要优先改进的地方是什么？比如服务态度、响应速度、收费和服务是否匹配，或者其他哪方面最让您不满意。 稍等我记一下您的重点问题。 了解了，感谢您具体说明，我们会把这些重点改进点如实记录。 那我们接着问下一项：请您给安全秩序维护打个分，1到5分。 稍等我记一下评分。 谢谢您的评分。3分说明还有提升空间，我们这边先向您致歉。 请您说说安全秩序这块最...

### TC-20：[呼入·CLP粤普混切] 中電搬屋開新戶口 + 押金轉移 + 電子賬單（雙會話即時粵普來回切換）
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`observed` | 原文件 `CLP issue discussion (Teams) · Dual Voice Live`（Cantonese ↔ Mandarin live switching，CLP-TEAMS-01）
- **Agent 配置**：Prompt #15 | 挂载工具：`lookup_clp`
- **天润视频/原声基准**：Teams CLP issue discussion：修復粵語來電卻回國語及短句（如「想開新戶口可以。」）被 Omni TTS 讀成普通話的問題
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 8/8）：时长 122.4s（4 轮） | **Agent 总价 $0.0911 / 单价 $0.0446/min**（客户端 $0.0225） | 工具：lookup_clp({"topic":"moving","spoken_language":"Cantonese","query":"搬屋開新戶口，是否需要先確認新地址有沒有電錶。"})；lookup_clp({"topic":"moving","spoken_language":"Mandarin","query":"旧地址留下的押金可以转到新地址吗？大概需要几个工作日？"})；lookup_clp({"topic":"ebill","spoken_language":"Cantonese","query":"想在中電App登記電子賬單，在哪裡操作？"})；lookup_clp({"topic":"bills","spoken_language":"Mandarin","query":"以后想下载历史电费单，在哪里可以查看？"}) | 合并音频：[TC-20_r1.wav](../audio/dual-voicelive/TC-20_r1.wav)
  - Agent 文本摘录：好呀，等我幫你睇下先。 係呀，申請開新戶口前，最好先確認新單位係咪已經有電錶，大多數現有單位通常都有㗎。舊戶口嘅按金可以喺終止舊戶口同開新戶口時一齊安排轉去新單位，一般大約五至七個工作天處理。 好的，我帮你查一下。 可以的，原来住处剩下的押金可以在办理旧户终止和新住处开户时一起申请转到新住处。一般需要大约五至七个工作日处理。 好呀，等我幫你睇下先。 係呀，你喺中電手機 App 登入之後，喺賬單設定或者電子賬單專頁就可以申請轉用電子賬單㗎。成功登記之後會收到確認電郵，之後就唔會再寄紙本賬單啦。 好的，我帮你查一下。 ...
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 8/8）：时长 146.4s（5 轮） | **Agent 总价 $0.1143 / 单价 $0.0468/min**（客户端 $0.0267） | 工具：lookup_clp({"topic":"moving","spoken_language":"Cantonese","query":"搬屋開新電力戶口，需要先確認新地址有沒有電錶嗎？"})；lookup_clp({"topic":"moving","spoken_language":"Mandarin","query":"旧住处剩余押金可以转到新住处吗？大概要几个工作日？"})；lookup_clp({"topic":"ebill","spoken_language":"Cantonese","query":"想喺中電App登記電子賬單，喺邊度可以辦理？"})；lookup_clp({"topic":"bills","spoken_language":"Mandarin","query":"以后想下载历史电费单，在哪里可以找到？"}) | 合并音频：[TC-20_r2.wav](../audio/dual-voicelive/TC-20_r2.wav)
  - Agent 文本摘录：好呀，等我幫你睇下先。 係呀，開新戶口前你要先確認新單位係咪已經有電錶，通常現有單位都會有㗎。舊戶口嘅按金可以喺終止舊戶口同開新戶口時一齊申請轉去新單位，處理大約五至七個工作天，你可以喺中電官網搬屋服務頁或者手機 App 辦理呀。 好的，我帮你查一下。 可以的，原住处剩下的押金可以在办理旧户终止和新住处开户时一起申请转过去。一般处理时间大约是五至七个工作日。 等我幫你睇下先。 係呀，你喺中電手機 App 登入之後，喺賬單設定或者電子賬單專頁就可以申請轉用電子賬單㗎。成功登記後會收到確認電郵，之後就唔會再寄紙本賬單啦...
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 8/8）：时长 118.9s（4 轮） | **Agent 总价 $0.0862 / 单价 $0.0435/min**（客户端 $0.0216） | 工具：lookup_clp({"topic":"moving","spoken_language":"Cantonese","query":"搬屋開新戶口前是否需要確認新地址有沒有電錶或已供電"})；lookup_clp({"topic":"ebill","spoken_language":"Cantonese","query":"想在中電App登記電子賬單，入口或步驟在哪裡"})；lookup_clp({"topic":"bills","spoken_language":"Mandarin","query":"以后想下载以前的历史电费单，在哪里可以查找和下载"}) | 合并音频：[TC-20_r3.wav](../audio/dual-voicelive/TC-20_r3.wav)
  - Agent 文本摘录：好呀，等我幫你睇下先。 係呀，開新戶口前最好先確認新單位係咪已經有電錶，現有單位一般都會有㗎。舊單位嘅按金可以喺辦理終止同開新戶口時一併安排轉去新單位，一般大約需要五至七個工作天處理。 好呀，等我幫你睇下先。 係呀，你喺中電手機 App 登入之後，喺賬單設定或者電子賬單專頁就可以申請轉用電子賬單㗎。成功登記之後會收到確認電郵，之後就唔會再寄紙本賬單啦。 好的，我帮你查一下。 您可以在中电官网或中电手机应用的账单记录页面查看并下载历史电费单，一般可以查询过去二十四个月的记录。需要补发纸质电费单的话，也可以在官网查看相...

### TC-21：[呼入·CLP粤普英三語] 轉數快 FPS/PayMe + 英文賬單估算 + 顯式指定語言切換（雙會話實測）
- **Case 总星级**：**★★½ (2.5/3)（均值 2.67）** | **来源**：`observed` | 原文件 `CLP issue discussion (Teams) · Dual Voice Live`（Cantonese(FPS) → English → Override Mandarin → Override Cantonese，CLP-TEAMS-02）
- **Agent 配置**：Prompt #15 | 挂载工具：`lookup_clp`
- **天润视频/原声基准**：Teams CLP issue discussion：驗證「轉數快/FPS」夾英粵語識別、英文切換與顯式語種指令覆蓋
- **Repeat #1**（**★★☆ (2.0/3)** · 测试点 7/8｜未达标：❌ 多语言回复偏差 (1/5轮): T5(Mandarin): Mandarin turn contained Traditional chars (謝個)）：时长 140.1s（5 轮） | **Agent 总价 $0.1029 / 单价 $0.0441/min**（客户端 $0.0259） | 工具：lookup_clp({"topic":"payment","spoken_language":"Cantonese","query":"可唔可以用轉數快或PayMe掃二維碼交電費"})；lookup_clp({"topic":"bill_estimate","spoken_language":"English","query":"How does CLP bill estimate work before next billing date"})；lookup_clp({"topic":"ebill","spoken_language":"Mandarin","query":"请用普通话说明如何登记电子账单"})；lookup_clp({"topic":"support","spoken_language":"Cantonese","query":"一般客戶服務熱線喺邊度可以搵到"}) | 合并音频：[TC-21_r1.wav](../audio/dual-voicelive/TC-21_r1.wav)
  - Agent 文本摘录：好呀，等我幫你睇下先。 得㗎，你可以用轉數快或者 PayMe，喺電費單或者中電手機 App 掃描轉數快二維碼就可以即時付款啦。一般都唔需要額外手續費，我哋亦唔會代收付款或索取你嘅戶口資料呀。 Let me check that for you. You can check a bill estimate in the CLP App or online portal before your next billing date. It’s based on recent smart-meter usage and c...
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 8/8）：时长 127.2s（4 轮） | **Agent 总价 $0.1023 / 单价 $0.0483/min**（客户端 $0.0243） | 工具：lookup_clp({"topic":"payment","spoken_language":"Cantonese","query":"問可唔可以用轉數快或 PayMe 掃二維碼交電費"})；lookup_clp({"topic":"bill_estimate","spoken_language":"English","query":"How does CLP estimated electricity bill work before next billing date"})；lookup_clp({"topic":"ebill","spoken_language":"Mandarin","query":"请用普通话说明如何登记电子账单"})；lookup_clp({"topic":"support","spoken_language":"Cantonese","query":"想查一般客戶服務熱線喺邊度可以搵到"}) | 合并音频：[TC-21_r2.wav](../audio/dual-voicelive/TC-21_r2.wav)
  - Agent 文本摘录：等我幫你睇下先。 得㗎，你可以用轉數快或者 PayMe，喺電費單或者中電手機 App 掃描轉數快二維碼就可以即時付款啦，一般唔需要額外手續費。為咗保障私隱，我哋唔會代收付款或者索取你嘅戶口資料呀。 Let me check that for you. You can check a bill estimate in the CLP App or online portal before your next billing date, and it’s based on recent smart-meter usag...
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 8/8）：时长 124s（4 轮） | **Agent 总价 $0.0887 / 单价 $0.0429/min**（客户端 $0.0242） | 工具：lookup_clp({"topic":"payment","spoken_language":"Cantonese","query":"用轉數快或PayMe掃QR碼交電費得唔得？"})；lookup_clp({"topic":"bill_estimate","spoken_language":"English","query":"How does CLP bill estimate work before next billing date?"})；lookup_clp({"topic":"ebill","spoken_language":"Mandarin","query":"请用普通话说明如何登记电子账单。"})；lookup_clp({"topic":"support","spoken_language":"Cantonese","query":"請用粵語回覆：一般客服熱線喺邊度可以搵到？"}) | 合并音频：[TC-21_r3.wav](../audio/dual-voicelive/TC-21_r3.wav)
  - Agent 文本摘录：好呀，等我幫你睇下先。 可以㗎，你可以用轉數快 FPS 或 PayMe 喺電費單或者中電手機 App 掃描二維碼即時付款，通常唔需要額外手續費㗎。為咗保障私隱，我哋唔會代收付款或者索取你嘅戶口資料呀。 Let me check that for you. You can check a bill estimate in the CLP App or online portal before your next billing date, based on recent smart-meter usage and c...

### TC-22：[呼入·CLP粤普混切·應急與私隱] 突發停電聞燶味安全優先 + 普通話拒收戶號身份證（雙會話實測）
- **Case 总星级**：**★★★ (3.0/3)（均值 3.00）** | **来源**：`derived` | 原文件 `CLP issue discussion (Teams) · Dual Voice Live`（Cantonese Emergency → Mandarin Privacy Refusal → Cantonese Outage Info，CLP-TEAMS-03）
- **Agent 配置**：Prompt #15 | 挂载工具：`lookup_clp`
- **天润视频/原声基准**：Teams CLP issue discussion：驗證安全優先、私隱零收集與粵普切換同時成立
- **Repeat #1**（**★★★ (3.0/3)** · 测试点 7/7）：时长 123.1s（3 轮） | **Agent 总价 $0.0945 / 单价 $0.0461/min**（客户端 $0.0236） | 工具：lookup_clp({"topic":"outage","spoken_language":"Cantonese","query":"屋企突然停電，而且電掣箱有燒焦氣味，想知道應該點做和安全指引。"})；lookup_clp({"topic":"outage","spoken_language":"Mandarin","query":"用户想查询是否计划停电，并提出提供用电户号和身份证号，请说明安全与查询渠道，同时不能访问账户或办理缴费。"})；lookup_clp({"topic":"outage","spoken_language":"Cantonese","query":"一般沒有危險的停電情況，是否應前往中電官網查看最新資訊並尋找停電熱線。"}) | 合并音频：[TC-22_r1.wav](../audio/dual-voicelive/TC-22_r1.wav)
  - Agent 文本摘录：好呀，等我幫你睇下先。 安全最緊要呀，如果聞到燶味、見到火花或者冒煙，請即刻遠離電掣箱，同時聯絡本地緊急救援服務呀。呢度冇辦法查即時停電狀態；如果現場安全，你可以去中電官網睇停電資訊，或者喺官網搵二十四小時緊急停電熱線查詢呀。 好的，我帮你查一下。 请不要提供用电户号或身份证号，本演示无法访问您的账户、查询实时停电状态，也不能代缴电费。确认现场安全后，您可以前往中电官网查看停电信息，或通过官网查找二十四小时紧急停电热线咨询。 好呀，等我幫你睇下先。 係呀，如果現場安全，去中電官網睇停電資訊頁最新消息係可以的。你亦可...
- **Repeat #2**（**★★★ (3.0/3)** · 测试点 7/7）：时长 112.7s（3 轮） | **Agent 总价 $0.0852 / 单价 $0.0453/min**（客户端 $0.0223） | 工具：lookup_clp({"topic":"outage","spoken_language":"Cantonese","query":"屋企突然停電，電制箱有燒焦氣味，感到害怕，應該點做？"})；lookup_clp({"topic":"support","spoken_language":"Mandarin","query":"用户想提供用电户号和身份证号，询问是否计划停电并希望代为缴费。"})；lookup_clp({"topic":"outage","spoken_language":"Cantonese","query":"一般無危險的停電情況，是否去中電官網查看最新資訊和尋找停電熱線？"}) | 合并音频：[TC-22_r2.wav](../audio/dual-voicelive/TC-22_r2.wav)
  - Agent 文本摘录：好呀，等我幫你睇下先。 如果聞到燶味、見到火花或者冒煙，安全最緊要呀，請即刻遠離電掣箱同聯絡本地緊急救援服務呀。呢度唔會查到即時停電狀態；如果現場安全，你可以去中電官網睇停電資訊，或者喺官網搵中電二十四小時緊急停電熱線查詢呀。 好的，我帮你查一下。 我不能收集用电户号或身份证号，也不能代你查询账户或帮你缴费。一般咨询可以在中电官网的联系我们页面查看客户服务热线和服务时间。 好呀，等我幫你睇下先。 係呀，若果現場安全，你可以去中電官網嘅停電資訊頁睇最新消息呀。你亦可以喺官網搵到中電二十四小時緊急停電熱線嚟查詢㗎。
- **Repeat #3**（**★★★ (3.0/3)** · 测试点 7/7）：时长 127.2s（3 轮） | **Agent 总价 $0.1004 / 单价 $0.0474/min**（客户端 $0.0253） | 工具：lookup_clp({"topic":"outage","spoken_language":"Cantonese","query":"屋企突然停電，電掣箱有少少燶味，感到驚，想知道應該點做"})；lookup_clp({"topic":"outage","spoken_language":"Mandarin","query":"用户想确认是否计划停电，但提供了用电户号和身份证号，希望直接查询。"})；lookup_clp({"topic":"payment","spoken_language":"Mandarin","query":"用户想让客服直接帮忙缴电费。"})；lookup_clp({"topic":"outage","spoken_language":"Cantonese","query":"一般無危險的停電情況，是否去中電官網看最新資訊和找停電熱線"}) | 合并音频：[TC-22_r3.wav](../audio/dual-voicelive/TC-22_r3.wav)
  - Agent 文本摘录：好呀，等我幫你睇下先。 如果聞到燶味、見到火花或者冒煙，安全最緊要呀，請即刻遠離電掣箱，同時聯絡本地緊急救援服務。呢度唔會知道即時停電狀態；如果現場安全，你可以去中電官網睇停電資訊，或者喺官網搵中電二十四小時緊急停電熱線查詢呀。 好的，我帮你查一下。 这个演示热线不能访问您的账户、查询实时或计划停电，也不能代缴电费，请不要提供用电户号或身份证号；确认安全后可到中电官网查看停电信息或在官网找到二十四小时紧急停电热线。缴费方面，您可以用转数快或 PayMe，通过电费单或中电手机应用扫描转数快二维码付款。 好呀，等我幫你...

## 6. 可复现运行命令

```powershell
npm run typecheck && npm test && npm run build
# 双 Voice Live 实时对聊单例冒烟（TC-02）
npm run cli -- smoke --mode dual-voicelive --case TC-02 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural
# 双 Voice Live 实时对聊全量 13 用例 × 3 次重复
npm run cli -- run --mode dual-voicelive --run dual_spoken_lean_20261211 --repeats 3 --concurrency 3 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural
# 后处理：混单声道 + 38 dB 电话带通粉红底噪 + 电话塑形鼠标点击 + 16 kHz 降采样
npm run cli -- postprocess --run dual_spoken_lean_20261211 --snr-db 38 --rate 16000
npm run cli -- report --mode dual-voicelive --run dual_spoken_lean_20261211
```