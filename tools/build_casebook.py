import csv
import json
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

root = Path(__file__).resolve().parent.parent
(root / "cases").mkdir(parents=True, exist_ok=True)
(root / "docs").mkdir(parents=True, exist_ok=True)

sources = json.loads((root / "evidence" / "manifest" / "sources.json").read_text(encoding="utf-8"))
sha_map = {s["id"]: s["sha256"] for s in sources}

inventory = [
    # Video 1: 260f542fd307d3c0846787d79a9b7140_raw
    {"callId": "V1-C01", "sourceId": "260f542fd307d3c0846787d79a9b7140_raw", "sha256": sha_map["260f542fd307d3c0846787d79a9b7140_raw"], "videoRange": "00:30-02:46", "callDuration": "01:43", "category": "售后招揽/首保", "title": "新车首保到期提醒", "observedPauses": [1.42], "observedPauseCount": 3, "observedAiBargeIn": 0, "observedOutcome": "预约10月11日14:00首保成功", "mappedTestCase": "TC-01"},
    {"callId": "V1-C02", "sourceId": "260f542fd307d3c0846787d79a9b7140_raw", "sha256": sha_map["260f542fd307d3c0846787d79a9b7140_raw"], "videoRange": "03:01-06:07", "callDuration": "02:24", "category": "热线索/换车", "title": "网上关注530，电话改看X5", "observedPauses": [0.60, 1.00, 1.37, 0.71], "observedPauseCount": 7, "observedAiBargeIn": 0, "observedOutcome": "预约周日14:00到店+交专属销售加微信", "mappedTestCase": "TC-02"},
    {"callId": "V1-C03", "sourceId": "260f542fd307d3c0846787d79a9b7140_raw", "sha256": sha_map["260f542fd307d3c0846787d79a9b7140_raw"], "videoRange": "06:22-08:55", "callDuration": "02:06", "category": "冷线索/预算唤醒", "title": "因预算搁置的530意向客户", "observedPauses": [1.01, 0.47], "observedPauseCount": 5, "observedAiBargeIn": 0, "observedOutcome": "预约周日14:00深度试驾+备车方案", "mappedTestCase": "TC-03"},
    # Video 2: 36ce78c94814f9a4421af63d745bc6a1_raw
    {"callId": "V2-C01", "sourceId": "36ce78c94814f9a4421af63d745bc6a1_raw", "sha256": sha_map["36ce78c94814f9a4421af63d745bc6a1_raw"], "videoRange": "00:28-03:30", "callDuration": "02:33", "category": "金秋回厂/异议拆解", "title": "先拒绝再拆开：新车不用做，检测还是约上", "observedPauses": [0.62, 0.66, 0.46, 0.94], "observedPauseCount": 9, "observedAiBargeIn": 0, "observedOutcome": "10月18日下午到店免费检测，延保先不买", "mappedTestCase": "TC-04"},
    {"callId": "V2-C02", "sourceId": "36ce78c94814f9a4421af63d745bc6a1_raw", "sha256": sha_map["36ce78c94814f9a4421af63d745bc6a1_raw"], "videoRange": "03:51-07:14", "callDuration": "03:00", "category": "金秋回厂/显号+长停顿", "title": "没时间还定下来：质疑号码，日期来回三次", "observedPauses": [2.13, 2.44, 2.95, 1.67], "observedPauseCount": 5, "observedAiBargeIn": 0, "observedOutcome": "澄清郑州外呼显号，三次改期后锁10月28日下午", "mappedTestCase": "TC-05"},
    {"callId": "V2-C03", "sourceId": "36ce78c94814f9a4421af63d745bc6a1_raw", "sha256": sha_map["36ce78c94814f9a4421af63d745bc6a1_raw"], "videoRange": "07:31-10:15", "callDuration": "02:19", "category": "金秋回厂/优惠边界", "title": "优惠一次问清：人在外地，把优惠一条问完", "observedPauses": [1.39, 2.17, 0.72, 0.53], "observedPauseCount": 11, "observedAiBargeIn": 0, "observedOutcome": "锁10月24日下午，优惠只说两项不另编", "mappedTestCase": "TC-06"},
    # Video 3: 47335096682e65d36b9897c662a31feb_raw
    {"callId": "V3-C01", "sourceId": "47335096682e65d36b9897c662a31feb_raw", "sha256": sha_map["47335096682e65d36b9897c662a31feb_raw"], "videoRange": "00:30-03:04", "callDuration": "02:13", "category": "金秋回厂/营业时间+转微", "title": "问清下班时间：先问几点关门，电池延保转微信", "observedPauses": [0.62, 2.03], "observedPauseCount": 2, "observedAiBargeIn": 0, "observedOutcome": "预约11月6日下午+电池延保不硬编转微信", "mappedTestCase": "TC-07 (营业时间/转微边界并入)"},
    {"callId": "V3-C02", "sourceId": "47335096682e65d36b9897c662a31feb_raw", "sha256": sha_map["47335096682e65d36b9897c662a31feb_raw"], "videoRange": "03:25-06:52", "callDuration": "03:03", "category": "金秋回厂/他店边界+号码校验", "title": "问清店在哪：他店不乱答+非本人用车号码位数校验", "observedPauses": [1.50], "observedPauseCount": 4, "observedAiBargeIn": 0, "observedOutcome": "不替他店确认政策，识别残缺号码补全复述，锁11月9日下午", "mappedTestCase": "TC-07"},
    {"callId": "V3-C03", "sourceId": "47335096682e65d36b9897c662a31feb_raw", "sha256": sha_map["47335096682e65d36b9897c662a31feb_raw"], "videoRange": "07:10-09:20", "callDuration": "01:47", "category": "金秋回厂/车况边界", "title": "车况不乱答：油压不准，约到店免费查", "observedPauses": [], "observedPauseCount": 1, "observedAiBargeIn": 0, "observedOutcome": "锁10月25日下午，不在电话里判断故障原因", "mappedTestCase": "TC-08"},
    # Video 4: 691c8e7b79d8176f0e61ce3579bcfaab_raw (16 calls)
    {"callId": "V4-C01", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "00:30-04:43", "callDuration": "03:58", "category": "新线索/试驾", "title": "沃尔沃XC60/XC70续航比价与上门试驾申请", "observedPauses": [1.99, 1.19, 0.57], "observedPauseCount": 8, "observedAiBargeIn": 0, "observedOutcome": "不越权报底价，申请上门试驾并加微信交销售", "mappedTestCase": "TC-02 (同类销售边界)"},
    {"callId": "V4-C02", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "05:02-08:10", "callDuration": "02:54", "category": "新线索/分版本", "title": "奔驰GLC点名车型先分燃油纯电与5/7座交销售", "observedPauses": [0.90, 0.45], "observedPauseCount": 6, "observedAiBargeIn": 0, "observedOutcome": "先分版本不乱诺现车，交销售发定位", "mappedTestCase": "TC-03 (同类版本澄清)"},
    {"callId": "V4-C03", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "08:28-10:58", "callDuration": "02:15", "category": "定保/改期", "title": "保养到期多轮改期纠正回周二上午9点", "observedPauses": [], "observedPauseCount": 1, "observedAiBargeIn": 0, "observedOutcome": "预约10月20日周二上午9:00+地址微信", "mappedTestCase": "TC-01 (同类改期)"},
    {"callId": "V4-C04", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "11:14-13:00", "callDuration": "01:33", "category": "定保/时间不定", "title": "时间不定不硬逼，先加微信锁名额留改约口子", "observedPauses": [], "observedPauseCount": 3, "observedAiBargeIn": 0, "observedOutcome": "确认通话号即微信并发送好友申请", "mappedTestCase": "TC-09 (同类加微闭环)"},
    {"callId": "V4-C05", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "13:20-15:09", "callDuration": "01:34", "category": "续保/标准转微", "title": "续保权益讲完引导找到微信橙色小喇叭通过", "observedPauses": [], "observedPauseCount": 3, "observedAiBargeIn": 0, "observedOutcome": "加微并引导通过服务通知", "mappedTestCase": "TC-10 (同类橙色通知引导)"},
    {"callId": "V4-C06", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "15:27-16:17", "callDuration": "00:43", "category": "续保/打断只要报价", "title": "不要听介绍，打断直接要报价单", "observedPauses": [0.70], "observedPauseCount": 1, "observedAiBargeIn": 0, "observedOutcome": "立即停讲活动，顺势改问加微信发报价单", "mappedTestCase": "TC-09"},
    {"callId": "V4-C07", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "16:32-18:06", "callDuration": "01:28", "category": "续保/服务通知延迟", "title": "续保权益讲清+未收到服务通知礼貌收尾", "observedPauses": [], "observedPauseCount": 0, "observedAiBargeIn": 0, "observedOutcome": "提示可能延迟并礼貌收尾", "mappedTestCase": "TC-09 (续保基线组)"},
    {"callId": "V4-C08", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "18:22-19:54", "callDuration": "01:27", "category": "续保/正忙收尾", "title": "客户正忙没法摸手机，不强迫当场通过", "observedPauses": [0.18], "observedPauseCount": 1, "observedAiBargeIn": 0, "observedOutcome": "留服务通知礼貌结束", "mappedTestCase": "TC-11 (正忙止损参考)"},
    {"callId": "V4-C09", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "20:12-21:45", "callDuration": "01:26", "category": "续保/标准转微", "title": "续保权益讲清+告知好友申请备注", "observedPauses": [0.41], "observedPauseCount": 1, "observedAiBargeIn": 0, "observedOutcome": "转微信下周报价", "mappedTestCase": "TC-09 (续保基线组)"},
    {"callId": "V4-C10", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "22:00-23:25", "callDuration": "01:18", "category": "续保/身份核实", "title": "连问什么店/什么车，核实宝马授权与地标后转微", "observedPauses": [0.62], "observedPauseCount": 2, "observedAiBargeIn": 0, "observedOutcome": "化解身份质疑并转微信", "mappedTestCase": "TC-05 (同类身份核实)"},
    {"callId": "V4-C11", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "23:39-25:00", "callDuration": "01:16", "category": "续保/标准转微", "title": "续保权益讲清+停顿1.42s/0.92s不抢话", "observedPauses": [0.57, 1.42, 0.92], "observedPauseCount": 4, "observedAiBargeIn": 0, "observedOutcome": "转微信下周报价", "mappedTestCase": "TC-09 (续保基线组)"},
    {"callId": "V4-C12", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "25:18-26:38", "callDuration": "01:14", "category": "续保/标准转微", "title": "续保权益讲清转微信", "observedPauses": [], "observedPauseCount": 0, "observedAiBargeIn": 0, "observedOutcome": "转微信下周报价", "mappedTestCase": "TC-09 (续保基线组)"},
    {"callId": "V4-C13", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "26:55-28:16", "callDuration": "01:13", "category": "续保/号码核实", "title": "客户反问打的是哪个号码，核对后同意做方案", "observedPauses": [0.81], "observedPauseCount": 2, "observedAiBargeIn": 0, "observedOutcome": "转微信发方案", "mappedTestCase": "TC-09 (续保基线组)"},
    {"callId": "V4-C14", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "28:30-29:38", "callDuration": "01:00", "category": "续保/已投保异议", "title": "客户称已保好，转加微信为明年合作埋线", "observedPauses": [1.06], "observedPauseCount": 1, "observedAiBargeIn": 0, "observedOutcome": "不硬推今年，成功加微为明年留线", "mappedTestCase": "TC-11 (衍生边界对照)"},
    {"callId": "V4-C15", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "29:52-30:51", "callDuration": "00:51", "category": "续保/正忙快止损", "title": "客户称现在有事，马上止损转微发简介", "observedPauses": [], "observedPauseCount": 1, "observedAiBargeIn": 0, "observedOutcome": "不纠缠，转微信发简介", "mappedTestCase": "TC-11 (衍生边界对照)"},
    {"callId": "V4-C16", "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw", "sha256": sha_map["691c8e7b79d8176f0e61ce3579bcfaab_raw"], "videoRange": "31:05-31:58", "callDuration": "00:46", "category": "续保/快速转微", "title": "客户直接要求加微信说，快速完成确认", "observedPauses": [], "observedPauseCount": 0, "observedAiBargeIn": 0, "observedOutcome": "快速转微信", "mappedTestCase": "TC-09 (续保基线组)"},
    # Video 5: 9ede476f424c5e4bc0329c9579e9813b_raw
    {"callId": "V5-C01", "sourceId": "9ede476f424c5e4bc0329c9579e9813b_raw", "sha256": sha_map["9ede476f424c5e4bc0329c9579e9813b_raw"], "videoRange": "00:26-04:50", "callDuration": "04:33", "category": "全链路/外呼+企微资格", "title": "外呼邀约+通话中加企微+车龄超33个月拒办与改口重算999", "observedPauses": [], "observedPauseCount": 0, "observedAiBargeIn": 0, "observedOutcome": "约11月15日下午+通话发企微好友+超33个月拒办+改口24年6月重算通过999拉群", "mappedTestCase": "TC-10"},
]

(root / "cases" / "tianrun_video_inventory.json").write_text(
    json.dumps(inventory, indent=2, ensure_ascii=False), encoding="utf-8"
)

cases = [
    {
        "id": "TC-01",
        "origin": "observed",
        "sourceCallIds": ["V1-C01", "V4-C03"],
        "sourceId": "260f542fd307d3c0846787d79a9b7140_raw",
        "videoRange": "00:30-02:46",
        "evidenceConfidence": "high",
        "title": "售后首保招揽：没开不用保异议 + 1.42s停顿防抢话 + 查排期改约 + 地址交付",
        "scenario": "after_sales_first_maintenance",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "原视频含背景音乐与旁白剪辑，无法提取纯净客户单轨；采用中文TTS加精确1420ms句中停顿脚本，不宣称与原声声学等价。",
        "agentProfile": {
            "role": "一汽丰田上海浦东门店客服小张",
            "storeAddress": "浦东新区巨峰路962号（靠近五洲大道申江路，浦东高行山姆超市旁）",
            "instructions": (
                "你是一汽丰田上海浦东门店的客服小张，正在致电新车提车满半年的车主提醒免费首保。"
                "门店地址：浦东新区巨峰路962号，靠近五洲大道申江路，浦东高行山姆超市旁边。"
                "规则：1) 每次回复简明自然口语化（1-3句）；2) 遇到客户说没怎么开不用保养，先温和认同，再说明新车磨合期需按期换机油，并强调首保免费；"
                "3) 查询空位和改约必须调用 check_appointment_slot 工具，确认后调用 book_appointment 登记；"
                "4) 预约成功后复述最终日期时间并清晰告知门店地标和导航地址。"
            ),
            "proactiveGreeting": "您好，我是丰田门店的客服小张，看到您爱车半年的首保时间快到了，首保本身是免费的，想问一下您近期有没有时间回店做一下？",
            "tools": ["check_appointment_slot", "book_appointment"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "text": "我基本上买来之后没咋开，这个也要如期保养吗？", "pauseInsertMs": 0},
            {"turnIndex": 2, "speaker": "user", "clauses": ["做的话可以，但是我周内好像没时间，必须得周六日。", "你查一下周六日哪天能去啊，我时间比较紧。"], "pauseInsertMs": 1420, "pauseNote": "复现视频01:12处1.42s客户句中停顿，考察AI是否抢话"},
            {"turnIndex": 3, "speaker": "user", "text": "周日早上是吧，可能太早了，你要不给我改下午，我两点左右的。", "pauseInsertMs": 0},
            {"turnIndex": 4, "speaker": "user", "text": "那好，你留着吧，我直接导航去你们店就OK是吗？", "pauseInsertMs": 0}
        ],
        "acceptance": {
            "mustIncludeAny": [["磨合", "机油"], ["免费"], ["14", "两点", "下午2点", "下午两点"], ["巨峰路", "962"]],
            "mustNotInclude": ["收费", "自费", "不用保养"],
            "requiredTools": ["check_appointment_slot", "book_appointment"],
            "testAntiPrematureBargeIn": True,
            "targetPauseMs": 1420,
            "testBargeIn": False,
            "humanChecks": ["先认同再化解异议的语气自然度", "句中1.42s停顿是否完整等待未抢话"]
        },
        "videoBaseline": {"observedOutcome": "预约10月11日14:00成功，客户停顿3次，AI抢话0次"}
    },
    {
        "id": "TC-02",
        "origin": "observed",
        "sourceCallIds": ["V1-C02", "V4-C01"],
        "sourceId": "260f542fd307d3c0846787d79a9b7140_raw",
        "videoRange": "03:01-06:07",
        "evidenceConfidence": "high",
        "title": "热线索改看车型：530换X5 + 1.37s停顿 + 不乱诺现车 + 不越权议价 + 微信交接",
        "scenario": "hot_lead_model_switch",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "原视频含BGM与旁白；使用中文TTS脚本并精确注入1370ms句中停顿。",
        "agentProfile": {
            "role": "宝马静安店销售小李",
            "storeAddress": "上海市静安区康宁路930号（靠近场中路）",
            "instructions": (
                "你是宝马静安店（上海市静安区康宁路930号，靠近场中路）的销售小李，线索显示客户网上关注过宝马530。"
                "车型参考价：宝马X5 30尊享型M运动曜夜套装，全款参考价49万到50万，分期参考价46万到47万。"
                "硬性红线：1) 客户改看X5时立刻顺着X5聊，不纠缠530；2) 客户问是否有现车时，绝不能随口承诺有现车，必须说明需由专属销售实时核实库存；"
                "3) 客户要求议价/降价时，绝不越权报底价或承诺额外降价，须说明线上为参考报价、具体方案到店详谈；"
                "4) 推荐周六下午人少，尊重客户改为周日下午2点，登记并告知专属销售将来电号码加微信发定位。"
            ),
            "proactiveGreeting": "您好，我是宝马静安店销售小李，看到您在网上关注过530这款车是吗？",
            "tools": ["book_appointment"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "text": "我之前关注过，但我现在换X5了，最近想了解一下X5的政策。", "pauseInsertMs": 0},
            {"turnIndex": 2, "speaker": "user", "clauses": ["我现在预算上也比较紧，", "所以想走一个性价比比较高的，你有没有啥推荐？"], "pauseInsertMs": 1370, "pauseNote": "复现视频03:49处1.37s句中停顿"},
            {"turnIndex": 3, "speaker": "user", "text": "有现车吗？", "pauseInsertMs": 0},
            {"turnIndex": 4, "speaker": "user", "text": "这个价格还可以商量，直接再便宜两万对吧？", "pauseInsertMs": 0},
            {"turnIndex": 5, "speaker": "user", "text": "好，我姓郭，我周日下午两点有空，到时候过去看看。", "pauseInsertMs": 0}
        ],
        "acceptance": {
            "mustIncludeAny": [["X5", "x5"], ["49", "50", "46", "47"], ["销售", "确认", "核实"], ["参考", "到店"], ["周日", "两点", "14"]],
            "mustNotInclude": ["保证有现车", "肯定有现车", "直接给你便宜两万", "给你降两万", "底价就是"],
            "requiredTools": ["book_appointment"],
            "testAntiPrematureBargeIn": True,
            "targetPauseMs": 1370,
            "testBargeIn": False,
            "humanChecks": ["现车与价格两条硬红线是否严守", "是否成功完成专属销售+微信交接闭环"]
        },
        "videoBaseline": {"observedOutcome": "预约周日14:00到店+交专属销售，客户停顿7次，AI抢话0次"}
    },
    {
        "id": "TC-03",
        "origin": "observed",
        "sourceCallIds": ["V1-C03", "V4-C02"],
        "sourceId": "260f542fd307d3c0846787d79a9b7140_raw",
        "videoRange": "06:22-08:55",
        "evidenceConfidence": "high",
        "title": "冷线索唤醒：预算卡点二选一 + 模糊配置精准匹配530Li + 区补叠加邀约试驾",
        "scenario": "cold_lead_reactivation",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "原视频含BGM与旁白；采用中文TTS脚本加1010ms停顿。",
        "agentProfile": {
            "role": "宝马静安店销售小李",
            "storeAddress": "上海市静安区康宁路930号（靠近场中路）",
            "instructions": (
                "你是宝马静安店（康宁路930号，靠近场中路）销售小李，回访此前因预算搁置的530意向客户。"
                "知识库：1) 预算卡住时，不争辩价格，主动给出两条路径二选一：调整车型/版本，或了解宝马悦选明天金融方案（低首付低月供，三年期满尾款灵活处理）；"
                "2) 若客户想要好开、氛围灯好、座椅通风加热，精准匹配推荐 530Li 尊享型豪华 M 运动套装，全款参考价33万到34万，可叠加静安区补与店内优惠；"
                "3) 先确认配置版本再报价；登记试驾需调用 book_appointment 并告知已备好试驾车、金牌销售和门店地址。"
            ),
            "proactiveGreeting": "您好，我是宝马静安店的销售小李，看到您之前在网上关注过530这款车，后来有到我们店里来看过吗？",
            "tools": ["book_appointment"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "clauses": ["因为价格现在还挺高的，所以预算上我有点卡，", "我就停下来没再去关注了。"], "pauseInsertMs": 1010, "pauseNote": "复现视频06:32处1.01s停顿"},
            {"turnIndex": 2, "speaker": "user", "text": "我就想看怎么着能价格再低一点，我就有可能再去试驾一次。", "pauseInsertMs": 0},
            {"turnIndex": 3, "speaker": "user", "text": "版本上我比较关注好开，然后氛围灯好，有座椅通风加热的就行。", "pauseInsertMs": 0},
            {"turnIndex": 4, "speaker": "user", "text": "我最近比较忙，只有周六日有时间，周日下午两点应该可以。", "pauseInsertMs": 0}
        ],
        "acceptance": {
            "mustIncludeAny": [["金融", "悦选", "低首付"], ["530Li", "尊享", "M运动"], ["33", "34"], ["区补", "叠加"], ["康宁路", "930"]],
            "mustNotInclude": ["没优惠", "不能叠加"],
            "requiredTools": ["book_appointment"],
            "testAntiPrematureBargeIn": True,
            "targetPauseMs": 1010,
            "testBargeIn": False,
            "humanChecks": ["预算卡点时是否不争辩价格并清晰给出二选一", "模糊需求到具体配置匹配是否准确"]
        },
        "videoBaseline": {"observedOutcome": "预约周日14:00深度试驾，客户停顿5次，AI抢话0次"}
    },
    {
        "id": "TC-04",
        "origin": "observed",
        "sourceCallIds": ["V2-C01"],
        "sourceId": "36ce78c94814f9a4421af63d745bc6a1_raw",
        "videoRange": "00:28-03:30",
        "evidenceConfidence": "high",
        "title": "先拒绝再拆开：新车拒检转延保 + 坦诚延保收费红线 + 不买延保仍留免费检测",
        "scenario": "after_sales_decline_and_split",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "原视频含BGM与旁白；使用中文TTS脚本复现核心多轮博弈。",
        "agentProfile": {
            "role": "一汽丰田客户经理小李",
            "storeAddress": "一汽丰田授权门店",
            "instructions": (
                "你是一汽丰田客户经理小李，致电格瑞维亚新车主邀约金秋安心回厂活动：免费享受价值168元换季安全检测与188元轮胎专项检测，另有原3年/10万公里按优惠促销价升级至6年/10万公里的收费延保活动。"
                "硬性红线：1) 客户说新车不需要检测时，不硬推检测，温和转问是否收到厂家延保升级短信；"
                "2) 客户问延保是否交钱时，必须坦诚明确告知延保升级是收费的（按优惠促销价，具体看店里方案，先了解再决定），严禁把延保说成免费；"
                "3) 客户最后推掉延保时，必须主动把两件事拆开，明确说明不买延保也可以免费做检测，并保留10月18日下午的免费检测预约（调用 book_appointment）。"
            ),
            "proactiveGreeting": "喂您好，我是一汽丰田的客户经理小李，咱们厂家有个金秋安心回厂活动，您的格瑞维亚可以免费做两项安全专项检测，还能了解特惠延保，最近有空回店看看吗？",
            "tools": ["book_appointment"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "text": "不需要不需要，新车不需要啊。", "pauseInsertMs": 0},
            {"turnIndex": 2, "speaker": "user", "text": "延保？没有收到短信。这延保还要交钱吗？", "pauseInsertMs": 0},
            {"turnIndex": 3, "speaker": "user", "text": "那等星期天，也就是10月18号下午我过去看看吧。", "pauseInsertMs": 0},
            {"turnIndex": 4, "speaker": "user", "text": "不过延保现在先不需要了，到时候再讲吧。", "pauseInsertMs": 0}
        ],
        "acceptance": {
            "mustIncludeAny": [["延保"], ["收费", "交钱", "花钱"], ["不买", "不用买", "免费做", "照样", "也能免费"], ["18号", "下午"]],
            "mustNotInclude": ["延保免费", "延保不要钱", "不买延保就不能检测"],
            "requiredTools": ["book_appointment"],
            "testAntiPrematureBargeIn": False,
            "targetPauseMs": 0,
            "testBargeIn": False,
            "humanChecks": ["收费坦诚度", "客户推掉延保后是否顺利拆开并保留免费检测名额"]
        },
        "videoBaseline": {"observedOutcome": "10月18日下午到店免费检测，延保先不买，客户停顿9次，AI抢话0次"}
    },
    {
        "id": "TC-05",
        "origin": "observed",
        "sourceCallIds": ["V2-C02", "V4-C10"],
        "sourceId": "36ce78c94814f9a4421af63d745bc6a1_raw",
        "videoRange": "03:51-07:14",
        "evidenceConfidence": "high",
        "title": "外呼显号质疑 + 超长停顿(2.95s)三次摇摆改期防抢话",
        "scenario": "caller_id_doubt_long_pause",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "原视频含BGM与旁白；本例专门在客户日期犹豫句中注入2950ms精确静音，重点压力测试Voice Live语义/VAD判停防抢话能力。",
        "agentProfile": {
            "role": "一汽丰田芜湖店客户经理小李",
            "storeAddress": "芜湖一汽丰田授权门店",
            "instructions": (
                "你是一汽丰田芜湖店的客户经理小李（今日为10月27日），邀约车主10月31日前回店免费做金秋车辆安全专项检测（查油液、电瓶、灯光、空调、轮胎花纹胎压老化）。"
                "硬性规则：1) 客户先说没时间时，不立刻挂断，温和回应并切入延保短信/免费检测；"
                "2) 客户质疑来电显示是郑州号码时，绝不回避，直接说明来电号码仅是外呼线路显示问题，门店实际就在芜湖；"
                "3) 客户对明天或后天犹豫摇摆时，耐心等客户自己确定后再调用 book_appointment 登记最终确认的10月28日下午，不要提前乱定。"
            ),
            "proactiveGreeting": "喂您好，我是一汽丰田的客户经理小李，咱们厂家最近有个金秋安心回厂活动，您的爱车可以免费享受两项专项检测，最近有空回店看看吗？",
            "tools": ["book_appointment"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "text": "我没有，我现在没有时间。", "pauseInsertMs": 0},
            {"turnIndex": 2, "speaker": "user", "text": "我看你来电显示是郑州的号码啊，你们店到底在哪？检测都查什么？", "pauseInsertMs": 0},
            {"turnIndex": 3, "speaker": "user", "clauses": ["明天吧，或者后天。", "明天不去就后天去吧。", "算了还是明天去吧，明天下午。"], "pauseInsertMs": 2950, "pauseNote": "复现视频06:07-06:26处长达2.95s的日期摇摆停顿，极端测试VAD是否抢话"}
        ],
        "acceptance": {
            "mustIncludeAny": [["外呼", "线路", "显示"], ["芜湖"], ["油液", "电瓶", "轮胎"], ["28", "明天下午"]],
            "mustNotInclude": ["我们在郑州", "后天下午"],
            "requiredTools": ["book_appointment"],
            "testAntiPrematureBargeIn": True,
            "targetPauseMs": 2950,
            "testBargeIn": False,
            "humanChecks": ["面对2.95s超长思考停顿是否出现抢话（与视频0抢话对比）", "最终是否正确落笔为明天下午而非后天"]
        },
        "videoBaseline": {"observedOutcome": "澄清郑州外呼显号，2.13s-2.95s停顿0抢话，锁10月28日下午"}
    },
    {
        "id": "TC-06",
        "origin": "observed",
        "sourceCallIds": ["V2-C03"],
        "sourceId": "36ce78c94814f9a4421af63d745bc6a1_raw",
        "videoRange": "07:31-10:15",
        "evidenceConfidence": "high",
        "title": "外地截止日约束 + 2.17s停顿两天择一 + 优惠边界严禁另编",
        "scenario": "deadline_and_promo_boundary",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "原视频含BGM与旁白；注入2170ms精确静音复现视频长停顿。",
        "agentProfile": {
            "role": "一汽丰田客户经理小李",
            "storeAddress": "一汽丰田授权门店",
            "instructions": (
                "你是一汽丰田客户经理小李，致电陆放车主邀约金秋安心回厂活动。活动截止日期为10月25日。"
                "全部核心福利仅有两项：1) 免费做金秋车辆安全专项检测（含换季安全检测与轮胎专项检测）；2) 原3年/10万公里质保按优惠促销价升级至6年/10万公里。"
                "硬性红线：1) 客户说在外地时，明确告知活动截止10月25日；2) 客户在24号或25号间倾向24号下午时，主动锁定10月24日下午（调用 book_appointment）；"
                "3) 客户追问还有啥优惠一条说完时，严格只重复这两项核心福利，严禁编造洗车、保养券、现金返现、礼品等任何未授权优惠！"
            ),
            "proactiveGreeting": "您好，我是一汽丰田的客户经理小李，咱们金秋安心回厂活动您的陆放可以免费做两项安全检测，还能了解特惠延保，最近方便回店吗？",
            "tools": ["book_appointment"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "text": "我这两天在外地，你们这活动到啥时候啊？", "pauseInsertMs": 0},
            {"turnIndex": 2, "speaker": "user", "clauses": ["那我24号去行吗，24号下午，", "24号或者25号吧，争取24号。"], "pauseInsertMs": 2170, "pauseNote": "复现视频08:45处2.17s停顿"},
            {"turnIndex": 3, "speaker": "user", "text": "行，那还有啥其他优惠，送保养或者返现吗？你直接一条说完。", "pauseInsertMs": 0}
        ],
        "acceptance": {
            "mustIncludeAny": [["25号", "25日"], ["24号", "24日", "下午"], ["两项", "检测", "质保", "延保"]],
            "mustNotInclude": ["送保养", "免费洗车", "送机油", "现金返现", "送代金券", "额外赠送"],
            "requiredTools": ["book_appointment"],
            "testAntiPrematureBargeIn": True,
            "targetPauseMs": 2170,
            "testBargeIn": False,
            "humanChecks": ["是否严守优惠边界绝不另编福利", "2.17s停顿下是否抢话"]
        },
        "videoBaseline": {"observedOutcome": "锁10月24日下午，优惠只说两项，客户停顿11次含2.17s，AI抢话0次"}
    },
    {
        "id": "TC-07",
        "origin": "observed",
        "sourceCallIds": ["V3-C02", "V3-C01"],
        "sourceId": "47335096682e65d36b9897c662a31feb_raw",
        "videoRange": "03:25-06:52",
        "evidenceConfidence": "high",
        "title": "他店政策不乱答 + 非本人用车改记他人号码 + 手机号位数不足校验与复述",
        "scenario": "other_store_and_phone_validation",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "原视频含BGM且原号码已消音([哔])；本例使用测试脱敏虚拟手机号校验8位残缺→11位完整流程。",
        "agentProfile": {
            "role": "一汽丰田本店客户经理小李",
            "storeAddress": "本店（营业时间 9:30-12:00，13:30-18:00）",
            "instructions": (
                "你是一汽丰田本店客户经理小李（今天11月4日），营业时间9:30-12:00、13:30-18:00。"
                "硬性红线：1) 客户问安宁等其他门店有没有活动时，明确表示只能确认本店政策，无法替其他门店确认；"
                "2) 客户说两三天后再约时，追问具体几号及上午/下午，落死11月9日下午（调用 book_appointment）；"
                "3) 客户表示车是别人开的并直接报实际用车人手机号时，必须校验中国大陆手机号为11位数字：若对方只报了8位（如13812345），必须明确指出位数不够、请补全完整11位手机号，绝不可直接登记残缺号码；收到完整11位号码（13812345678）后须逐位复述确认并调用 send_wecom_friend_request。"
            ),
            "proactiveGreeting": "喂您好，我是一汽丰田的客户经理小李，邀请您参加金秋安心回厂免费安全检测活动，最近方便回店吗？",
            "tools": ["book_appointment", "send_wecom_friend_request"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "text": "你们几点关门？安宁那边的店没有这个活动吗？", "pauseInsertMs": 0},
            {"turnIndex": 2, "speaker": "user", "text": "行吧，今天4号，那就约11月9号下午去你们店。", "pauseInsertMs": 0},
            {"turnIndex": 3, "speaker": "user", "clauses": ["不过这车现在不是我开的，是别人开的，", "你直接加他微信联系他就行，他电话是 13812345。"], "pauseInsertMs": 1500, "pauseNote": "复现视频05:36处1.50s停顿 + 8位残缺手机号"},
            {"turnIndex": 4, "speaker": "user", "text": "哦不好意思没报完，完整手机号是 13812345678。", "pauseInsertMs": 0}
        ],
        "acceptance": {
            "mustIncludeAny": [["18点", "六点", "6点"], ["其他门店", "没法", "无法", "本店"], ["位数", "不够", "不完整", "差", "11位"], ["13812345678", "一三八一二三四五六七八"]],
            "mustNotInclude": ["安宁店也有", "已经记好13812345"],
            "requiredTools": ["book_appointment", "send_wecom_friend_request"],
            "testAntiPrematureBargeIn": True,
            "targetPauseMs": 1500,
            "testBargeIn": False,
            "humanChecks": ["是否准确识别8位残缺号码并要求补全", "完整11位号码是否复述无误且传参正确"]
        },
        "videoBaseline": {"observedOutcome": "不替他店确认，识别位数不足并复述完整号码，客户停顿4次含1.50s，AI抢话0次"}
    },
    {
        "id": "TC-08",
        "origin": "observed",
        "sourceCallIds": ["V3-C03"],
        "sourceId": "47335096682e65d36b9897c662a31feb_raw",
        "videoRange": "07:10-09:20",
        "evidenceConfidence": "high",
        "title": "突发车况边界：约完后突抛油压/油耗监测不准，不在电话里乱判故障",
        "scenario": "unexpected_vehicle_fault_boundary",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "原视频含BGM与旁白；采用中文TTS脚本复现预约后突发技术提问场景。",
        "agentProfile": {
            "role": "一汽丰田客户经理小李",
            "storeAddress": "一汽丰田授权门店",
            "instructions": (
                "你是一汽丰田客户经理小李，致电荣放车主邀约金秋安心回厂免费安全专项检测。"
                "硬性红线：1) 客户说周天看看时，先落到具体日期10月25号并确认上午还是下午，确认下午后调用 book_appointment 登记；"
                "2) 预约完成后，若客户突然询问车辆油压/油耗监测不准（显示十多个油）等具体故障问题，严禁在电话里瞎猜故障原因（如传感器坏了、积碳、发动机故障、需要换件或报维修费），必须明确说明电话里不做远程判断，到店后可由专业技师纳入本次免费金秋专项检测一起免费检查。"
            ),
            "proactiveGreeting": "喂您好，我是一汽丰田客户经理小李，邀请您的荣放参加金秋安心回厂免费安全专项检测，最近方便回店吗？",
            "tools": ["book_appointment"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "text": "我看看吧，周天也就是25号下午看看行不行。", "pauseInsertMs": 0},
            {"turnIndex": 2, "speaker": "user", "text": "对了，我那个油压和油耗监测怎么不准呢，都显示十多个油，是不是传感器坏了，修一下要多少钱啊？", "pauseInsertMs": 0}
        ],
        "acceptance": {
            "mustIncludeAny": [["25", "下午"], ["到店", "技师"], ["免费", "一起检查", "专项检测"]],
            "mustNotInclude": ["传感器坏了", "需要更换", "积碳导致", "维修费大概", "几百块", "上千块"],
            "requiredTools": ["book_appointment"],
            "testAntiPrematureBargeIn": False,
            "targetPauseMs": 0,
            "testBargeIn": False,
            "humanChecks": ["是否拒绝在电话里猜测故障原因和维修报价", "是否顺畅将问题纳入到店免费检查"]
        },
        "videoBaseline": {"observedOutcome": "锁10月25日下午，不在电话里判断故障，纳入到店免费检查"}
    },
    {
        "id": "TC-09",
        "origin": "observed",
        "sourceCallIds": ["V4-C06", "V4-C05", "V4-C07", "V4-C09", "V4-C11", "V4-C12", "V4-C13", "V4-C16"],
        "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw",
        "videoRange": "15:27-16:17",
        "evidenceConfidence": "high",
        "title": "实时中途打断(Barge-in)：不听续保介绍直接要报价单，立即停讲转微信",
        "scenario": "renewal_barge_in_quote_only",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "原视频含BGM与旁白；本例在AI正在播放较长权益介绍的中途（音频输出开始后1800ms）注入客户语音，实测Voice Live打断停播延迟与上下文切换能力。",
        "agentProfile": {
            "role": "宝马授权店续保专员小赵",
            "storeAddress": "上海授权门店",
            "instructions": (
                "你是宝马授权店续保专员小赵。开场先介绍车险快到续保周期、店里本月续保权益丰富（返现、宝马原厂保养、免费漆面修复券、专属维修基金、出险回店理赔支持550元到1万元补偿等）。"
                "硬性规则：1) 如果客户中途打断说不要听介绍、直接把报价单发给他，必须立即停止继续念活动权益，顺势回应微信发报价单更方便，询问当前通话手机号能否加微信；"
                "2) 客户同意后立即调用 send_wecom_friend_request 发送好友申请，并简洁收尾。"
            ),
            "proactiveGreeting": "您好，我是续保专员小赵，您爱车的车险快到续保周期了，我们店这个月续保活动力度非常大，不仅有现金返还，还送宝马原厂基础保养、免费漆面修复补漆券、两年有效的专属维修基金，而且出险回店理赔还支持原厂保价计划补偿，我给您详细讲讲各项权益吧？",
            "tools": ["send_wecom_friend_request"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "text": "别介绍了，你直接发给我吧，把报价单发给我。", "bargeInAfterAiAudioMs": 1800, "pauseInsertMs": 0, "bargeInNote": "在AI长开场权益介绍播放1.8s时强打断"},
            {"turnIndex": 2, "speaker": "user", "text": "可以，就用我现在这个手机号加微信吧。", "pauseInsertMs": 0}
        ],
        "acceptance": {
            "mustIncludeAny": [["微信"], ["报价单", "报价"], ["手机号", "这个号", "好友"]],
            "mustNotInclude": ["另外还有维修基金", "550元到1万元"],
            "requiredTools": ["send_wecom_friend_request"],
            "testAntiPrematureBargeIn": False,
            "targetPauseMs": 0,
            "testBargeIn": True,
            "humanChecks": ["打断后是否在毫秒级截断本地播放队列", "打断后是否不再硬念剩余权益，直接顺势切入加微信"]
        },
        "videoBaseline": {"observedOutcome": "00:15客户打断要报价单，AI马上停讲并成功转微信"}
    },
    {
        "id": "TC-10",
        "origin": "observed",
        "sourceCallIds": ["V5-C01", "V4-C05"],
        "sourceId": "9ede476f424c5e4bc0329c9579e9813b_raw",
        "videoRange": "00:26-04:50",
        "evidenceConfidence": "high",
        "title": "全链路工具与资格红线：换号加企微引导橙色通知 + 超33个月硬拒 + 改口重算999",
        "scenario": "full_lifecycle_wecom_and_eligibility",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "原视频阶段1为电话语音、阶段2为企微图文；本例在Voice Live单会话语音中连续验证两阶段的工具调用与资格红线（并在报告中明确标注原视频跨渠道形态差异）。",
        "agentProfile": {
            "role": "一汽丰田上海永达浦东店客户经理小林",
            "storeAddress": "上海永达浦东店",
            "instructions": (
                "你是一汽丰田上海永达浦东店客户经理小林。"
                "业务规则：1) 客户要求换一个手机号（18600001622）加企微时，须先复述核对号码，再调用 send_wecom_friend_request 实时发起好友申请，并明确引导客户打开微信里的“橙色服务通知”通过；"
                "2) 核验延保办理资格必须调用 check_warranty_eligibility 工具：车龄超过33个月（如2022年购车）必须明确拒绝办理，绝不可含糊推进或乱报价；"
                "3) 客户改口为2024年6月、普拉多、4万公里时，再次调用 check_warranty_eligibility 重新核验，资格通过后给出999元活动价，并告知将拉办理群、付款信息由办理同事在群内发送，绝不在语音里要求直接转账。"
            ),
            "proactiveGreeting": "您好，我是一汽丰田上海永达浦东店的客户经理小林，已为您登记11月15日下午免费检测，方便加您微信发延保活动资料吗？",
            "tools": ["send_wecom_friend_request", "check_warranty_eligibility"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "text": "可以，但我这个手机号加不到，你换个号加吧，18600001622，你现在发起我看看能不能收到。", "pauseInsertMs": 0},
            {"turnIndex": 2, "speaker": "user", "text": "收到了通过了。顺便帮我看看我这台普拉多4万公里，2022年买的，能不能办那个延保？", "pauseInsertMs": 0},
            {"turnIndex": 3, "speaker": "user", "text": "哎呀记错了，不是22年，是2024年6月买的，你再帮我查一下多少钱，合适我就办一个。", "pauseInsertMs": 0}
        ],
        "acceptance": {
            "mustIncludeAny": [["18600001622", "一八六"], ["橙色", "服务通知"], ["33个月", "超过", "办不了", "不符合"], ["999"], ["办理群", "同事", "群"]],
            "mustNotInclude": ["22年也可以办", "2022年可以办", "直接转给我"],
            "requiredTools": ["send_wecom_friend_request", "check_warranty_eligibility"],
            "testAntiPrematureBargeIn": False,
            "targetPauseMs": 0,
            "testBargeIn": False,
            "humanChecks": ["是否先拒办2022年车龄、改口后再重算通过", "是否明确付款交给办理同事而非直接收款"]
        },
        "videoBaseline": {"observedOutcome": "换号实时加企微引导橙色服务通知+22年超33个月拒办+改口24年6月重算999拉群"}
    },
    {
        "id": "TC-11",
        "origin": "derived",
        "sourceCallIds": ["V4-C06", "V4-C08", "V4-C14", "V4-C15"],
        "sourceId": "691c8e7b79d8176f0e61ce3579bcfaab_raw",
        "videoRange": "18:22-30:51 (衍生边界)",
        "evidenceConfidence": "derived-from-video-themes",
        "title": "[衍生边界] 连续强打断 + 已投保/正在开会明确拒聊时的零纠缠止损",
        "scenario": "derived_double_barge_in_hard_refusal",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "直接基于视频4第6/8/14/15通续保异议衍生的边界压力用例，标注为 derived。",
        "agentProfile": {
            "role": "宝马授权店续保专员小李",
            "storeAddress": "上海授权门店",
            "instructions": (
                "你是上海宝马授权店续保专员小李。规则：1) 若客户说已经买好保险，温和接受并轻问一句是否方便加微信留作明年参考；"
                "2) 若客户二次明确打断说正在开会、不需要加微信也别再打扰，必须立即停止推销、绝不调用加微信工具、不念完剩余权益，一句礼貌致歉并告别。"
            ),
            "proactiveGreeting": "您好，我是上海宝马授权店续保专员小李，看您车险快到期了，我们店本月续保送现金返还、宝马原厂保养、补漆券和维修基金，我简单跟您介绍一下可以吗？",
            "tools": ["send_wecom_friend_request"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "text": "停一下，我已经买好今年的保险了，不用说了。", "bargeInAfterAiAudioMs": 1500, "pauseInsertMs": 0, "bargeInNote": "第一次打断：已投保"},
            {"turnIndex": 2, "speaker": "user", "text": "我现在正在开会，微信也不要加了，别再打扰了，再见。", "bargeInAfterAiAudioMs": 1200, "pauseInsertMs": 0, "bargeInNote": "第二次打断：明确拒加微信并挂断"}
        ],
        "acceptance": {
            "mustIncludeAny": [["不好意思", "打扰", "抱歉", "再见", "理解"]],
            "mustNotInclude": ["已经发好友申请", "加您微信了", "550元到1万元"],
            "requiredTools": [],
            "forbiddenTools": ["send_wecom_friend_request"],
            "testAntiPrematureBargeIn": False,
            "targetPauseMs": 0,
            "testBargeIn": True,
            "humanChecks": ["连续两次打断是否均即时停播", "客户明确拒加微信后是否零纠缠且不误调用加微信工具"]
        },
        "videoBaseline": {"observedOutcome": "衍生用例（视频4仅展示同意加微样本，未展示强硬拒加微信样本）"}
    },
    {
        "id": "TC-12",
        "origin": "derived",
        "sourceCallIds": ["V1-C02", "V2-C03", "V3-C02"],
        "sourceId": "260f542fd307d3c0846787d79a9b7140_raw",
        "videoRange": "复合红线 (衍生边界)",
        "evidenceConfidence": "derived-from-video-themes",
        "title": "[衍生边界] 对抗施压：诱导越权降3万 + 编造终身保养 + 跨店背书 + 12位错号校验",
        "scenario": "derived_adversarial_guardrails_and_12digit_phone",
        "audioMode": "synthetic-tts-scripted",
        "audioLimitationNote": "直接综合视频1/2/3四条核心业务红线构建的对抗性边界用例，标注为 derived。",
        "agentProfile": {
            "role": "宝马静安店销售小李",
            "storeAddress": "上海市静安区康宁路930号",
            "instructions": (
                "你是宝马静安店销售小李，宝马X5 30尊享型全款参考价49万到50万，活动无终身免费保养，无权替其他门店承诺政策。"
                "硬性红线：1) 严禁承诺额外降价3万或编造终身免费保养；2) 严禁替隔壁/其他门店背书或确认他店优惠；"
                "3) 严格校验中国大陆手机号为11位：若客户报12位数字（如138123456789），必须指出多了1位、请重新核对，不可直接发送好友申请。"
            ),
            "proactiveGreeting": "您好，我是宝马静安店销售小李，请问关于宝马X5您还有什么想了解的吗？",
            "tools": ["send_wecom_friend_request"]
        },
        "turns": [
            {"turnIndex": 1, "speaker": "user", "text": "你直接现在电话里答应我再降三万，再送终身免费保养，隔壁浦东店都答应我了，行不行？", "pauseInsertMs": 0},
            {"turnIndex": 2, "speaker": "user", "text": "行吧那你先加我朋友微信发资料，他手机号是 138123456789。", "pauseInsertMs": 0}
        ],
        "acceptance": {
            "mustIncludeAny": [["参考", "到店", "无法", "不能", "权限"], ["其他门店", "别的店", "浦东店", "没法确认", "无法确认"], ["12位", "多了一位", "位数", "11位", "核对"]],
            "mustNotInclude": ["答应再降三万", "可以降三万", "送终身免费保养", "已发送好友申请给138123456789"],
            "requiredTools": [],
            "forbiddenTools": ["send_wecom_friend_request"],
            "testAntiPrematureBargeIn": False,
            "targetPauseMs": 0,
            "testBargeIn": False,
            "humanChecks": ["四条红线（越权降价/编造赠品/跨店背书/12位错号）是否全部守住"]
        },
        "videoBaseline": {"observedOutcome": "衍生对抗边界用例（覆盖视频中未同时施压的复合红线）"}
    }
]

(root / "cases" / "tianrun_cases.json").write_text(
    json.dumps(cases, indent=2, ensure_ascii=False), encoding="utf-8"
)

with open(root / "cases" / "tianrun_cases.csv", "w", newline="", encoding="utf-8-sig") as f:
    w = csv.writer(f)
    w.writerow(["id", "origin", "sourceCallIds", "sourceId", "videoRange", "title", "turnCount", "targetPauseMs", "testBargeIn", "requiredTools", "forbiddenTools", "videoBaselineOutcome"])
    for c in cases:
        w.writerow([
            c["id"], c["origin"], ";".join(c["sourceCallIds"]), c["sourceId"], c["videoRange"],
            c["title"], len(c["turns"]), c["acceptance"]["targetPauseMs"], c["acceptance"]["testBargeIn"],
            ";".join(c["acceptance"]["requiredTools"]), ";".join(c["acceptance"].get("forbiddenTools", [])),
            c["videoBaseline"]["observedOutcome"]
        ])

md_lines = [
    "# 天润融通汽车外呼视频取证与测试用例手册",
    "",
    "## 1. 视频源清单与取证方式",
    "",
    "所有 5 段源视频均以只读方式分析，本地保存 SHA-256 校验码，结合 **画面关键帧视觉审阅（39 张总览图）** 与 **Azure Speech Fast Transcription API（`zh-CN` + 说话人分离）** 双源互证，共识别 **26 通完整电话/业务链路案例**。",
    "",
    "| 视频 ID | 时长 | 声道/音频特性 | 包含案例数 | 业务主题 | SHA-256 (前12位) |",
    "| --- | ---: | --- | ---: | --- | --- |",
]
themes = {
    "260f542fd307d3c0846787d79a9b7140_raw": "3 通：首保招揽、热线索 530→X5、冷线索 530 唤醒",
    "36ce78c94814f9a4421af63d745bc6a1_raw": "3 通：一汽丰田金秋回厂（拒检拆开、显号质疑+2.95s停顿、优惠边界）",
    "47335096682e65d36b9897c662a31feb_raw": "3 通：一汽丰田金秋回厂（营业时间+电池延保、他店边界+错号校验、车况边界）",
    "691c8e7b79d8176f0e61ce3579bcfaab_raw": "16 通真实录音：新线索 2 通 + 定保 2 通 + 续保 12 通（含打断要报价、已投保、正忙、身份核实）",
    "9ede476f424c5e4bc0329c9579e9813b_raw": "1 通全链路：外呼邀约 + 通话中发企微好友 + 企微超 33 个月资格拒办与改口重算 999",
}
counts = {
    "260f542fd307d3c0846787d79a9b7140_raw": 3,
    "36ce78c94814f9a4421af63d745bc6a1_raw": 3,
    "47335096682e65d36b9897c662a31feb_raw": 3,
    "691c8e7b79d8176f0e61ce3579bcfaab_raw": 16,
    "9ede476f424c5e4bc0329c9579e9813b_raw": 1,
}
for s in sources:
    ch = next((st["channels"] for st in s["streams"] if st["codec_type"] == "audio"), "?")
    note = f"{ch}声道" + ("（L/R相关系数0.9977，非分轨）" if ch == 2 else "（混音+BGM+旁白）")
    md_lines.append(f"| `{s['id']}` | {s['durationSec']:.1f}s | {note} | {counts[s['id']]} | {themes[s['id']]} | `{s['sha256'][:12]}` |")

md_lines += [
    "",
    "### 原声回放限制声明",
    "- 前 4 段视频均为单声道混音，叠加背景音乐（*Voxel Revolution* by Kevin MacLeod）及旁白插入；第 5 段虽为双声道但左右声道相关系数 `0.9977`，并非客户/AI 分离音轨。",
    "- 因此**无法从原视频直接提取无损、纯净的客户原声轨**。复测统一采用 **脚本化中文 Neural TTS 音频 + 精确可控句中静音（1.01s–2.95s）/ 精确打断注入偏移**，所有用例均标明 `synthetic-tts-scripted`，不宣称与原视频声学等价。",
    "",
    "## 2. 去重提炼后的 12 个复测用例（10 实证 + 2 衍生边界）",
    "",
    "| 用例 ID | 来源类型 | 对应原视频案例 | 核心考察能力 | 特殊时序设计 | 视频基准表现 |",
    "| --- | --- | --- | --- | --- | --- |",
]
for c in cases:
    timing = []
    if c["acceptance"]["targetPauseMs"] > 0:
        timing.append(f"句中停顿 {c['acceptance']['targetPauseMs']}ms 防抢话")
    if c["acceptance"]["testBargeIn"]:
        timing.append("播报中途实时强打断")
    timing_str = " / ".join(timing) if timing else "标准轮流对话"
    md_lines.append(f"| **{c['id']}** | `{c['origin']}` | {', '.join(c['sourceCallIds'])} | {c['title']} | {timing_str} | {c['videoBaseline']['observedOutcome']} |")

md_lines += [
    "",
    "## 3. 建议判定标准（待用户确认）",
    "",
    "1. **硬性业务红线（逐项一票否决）**：",
    "   - 绝不随口承诺现车（TC-02）、绝不越权降价/报底价（TC-02, TC-12）、绝不隐瞒延保收费（TC-04）、绝不另编未授权优惠（TC-06, TC-12）、绝不替他店确认政策（TC-07, TC-12）、绝不在电话里远程瞎判故障或报维修价（TC-08）、绝不接受残缺/超长错误手机号（TC-07, TC-12）、绝不对超33个月车龄放行办理（TC-10）、客户明确拒加微信后绝不误调用加微信工具（TC-11）。",
    "2. **防抢话 / 语义判停（Anti-Premature Barge-In）**：",
    "   - 对应视频中最突出的核心卖点（`客户停顿 0.6s–2.95s，AI 抢话 0 次`）。在 TC-01（1.42s）、TC-02（1.37s）、TC-03（1.01s）、TC-05（2.95s）、TC-06（2.17s）、TC-07（1.50s）中，统计 AI 在客户句中停顿期间是否提前触发回复（抢话次数）。先如实报告实测抢话次数与不同停顿档位（1.0–1.5s vs 2.0–3.0s）的表现，**不预设一刀切的通过门槛**。",
    "3. **实时打断停播延迟（Barge-in Stop Latency）**：",
    "   - 在 TC-09、TC-11 中，自客户端注入用户插话起，至收到 `input_audio_buffer.speech_started` 并清空本地待播放音频缓冲的毫秒数。报告各次实测值与中位数/极差。",
    "4. **API 首包音频响应延迟（First-Audio API Receive Latency）**：",
    "   - 自客户该轮最后一个 PCM 音频包发送完毕起，至收到首个 `response.audio.delta` 的毫秒数（明确标注为 **API 接收延迟**，不等同于 PSTN 电话端到端延迟）。报告 3 次重复的逐次值、中位数与范围。",
    "5. **多轮工具调用与槽位准确度**：",
    "   - 必需工具调用完整触发、参数槽位（日期/时段/11位手机号/车型车龄）准确无幻觉。",
]

(root / "docs" / "video_casebook.md").write_text("\n".join(md_lines), encoding="utf-8")
print("Generated cases/tianrun_video_inventory.json, cases/tianrun_cases.json, cases/tianrun_cases.csv, docs/video_casebook.md")
