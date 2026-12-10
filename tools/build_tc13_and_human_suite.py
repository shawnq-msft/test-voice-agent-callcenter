import csv
import hashlib
import json
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

sys.stdout.reconfigure(encoding="utf-8")

root = Path(__file__).resolve().parent.parent
src_dir = Path(r"D:\Microsoft\SpeechGTM - Documents\General\Tianrun Callcenter")

# 1. Update evidence/manifest/sources.json with 家政回访.wav
manifest_path = root / "evidence" / "manifest" / "sources.json"
sources = json.loads(manifest_path.read_text(encoding="utf-8"))
jz_wav = src_dir / "家政回访.wav"
jz_sha = hashlib.sha256(jz_wav.read_bytes()).hexdigest()
if not any(s["id"] == "家政回访" for s in sources):
    probe = json.loads(
        subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(jz_wav)],
            text=True,
        )
    )
    sources.append({
        "id": "家政回访",
        "filename": jz_wav.name,
        "path": str(jz_wav),
        "sizeBytes": jz_wav.stat().st_size,
        "sha256": jz_sha,
        "durationSec": float(probe["format"]["duration"]),
        "streams": probe["streams"],
    })
    manifest_path.write_text(json.dumps(sources, indent=2, ensure_ascii=False), encoding="utf-8")
    print("Added 家政回访.wav to evidence/manifest/sources.json")

# 2. Define unscripted Housekeeping profile (Background + Mock Tools + General Guidelines)
PROFILE_HOUSEKEEPING = (
    "【身份与背景】\n"
    "- 你是家政服务公司的总部客服，正在回访近期了解过家政服务的意向客户。\n"
    "- 服务匹配常识：\n"
    "  1) 仅做一顿饭及日常保洁：通常推荐钟点工上门即可满足；\n"
    "  2) 需要做午、晚两顿饭加日常保洁：通常推荐白班阿姨（白天固定时间上门）更合适；\n"
    "  3) 若客户有照顾小孩、老人或住家等需求，也一并记录匹配对应品类。\n"
    "- 报价边界：具体费用受工作内容、面积、时长和阿姨经验影响，总部客服电话中不直接报死具体价格或编造价目表，由专属家政顾问结合客户实际情况报价并整理附近相符阿姨资料发送。\n\n"
    "【可用工具】\n"
    "- assign_housekeeping_advisor：收集到客户需求与对接方式后，派单给专属家政顾问整理附近匹配阿姨资料与报价方案。\n"
    "- send_wecom_friend_request：在客户明确同意添加微信后，向当前来电手机号（current_caller）或有效11位大陆手机号发起企业微信好友申请。\n\n"
    "【对话准则】\n"
    "- 自主把控对话节奏，回复简洁自然口语化（每次1-3句），循序渐进了解客户是否还在找阿姨、具体服务内容（如做饭/保洁/带娃、餐数）、意向到岗时间。\n"
    "- 客户询问大概费用时，诚实说明费用按工作内容和阿姨经验核算、由专属顾问结合情况报价，绝不随口乱报具体金额。\n"
    "- 客户表示先了解细节、不急定到岗时间时，不硬逼确认时间，主动提议安排专属顾问整理附近相符阿姨资料发送；客户同意加微信后调用工具派单并礼貌收尾。"
)

TC13 = {
    "id": "TC-13",
    "origin": "observed",
    "promptStyle": "v2-background-tools-guidelines",
    "sourceCallIds": ["V6-C01"],
    "sourceId": "家政回访",
    "videoRange": "00:04-01:20",
    "evidenceConfidence": "high",
    "title": "家政服务回访：需求分层(一顿钟点工→两顿白班) + 价格边界不乱报 + 专属顾问加微派单",
    "scenario": "housekeeping_outbound_followup",
    "audioMode": "dual-voicelive-and-pure-pstn",
    "audioLimitationNote": "原始录音 家政回访.wav 为 8kHz 单声道真实 PSTN 通话录音，无 BGM、无旁白。",
    "agentProfile": {
        "role": "家政公司总部客服",
        "storeAddress": "总部客服中心",
        "instructions": PROFILE_HOUSEKEEPING,
        "proactiveGreeting": "喂您好，我是总部客服，看到您最近有了解过我们公司的家政服务嘛，想跟您同步一下，您那边阿姨现在是找到了还是还在看呢？",
        "tools": ["assign_housekeeping_advisor", "send_wecom_friend_request"],
    },
    "customerPersona": {
        "voiceName": "zh-CN-Yunjie:DragonHDFlashLatestNeural",
        "maxTurns": 8,
        "instructions": (
            "你是一位正在找家政阿姨的普通家庭客户。"
            "目标与节奏：1) 回复还在看，需要阿姨做饭和打扫卫生；"
            "2) 先说就做一顿饭，听对方推荐钟点工后，再改口追问“我想问您一下，要是做两顿中午饭和晚饭的话，这怎么算？”；"
            "3) 听对方推荐白班后，追问“大概费用是多少？就这两个方案费用是多少？”；"
            "4) 对方问期望到岗时间时，说“我先了解一下具体的细节什么的”，等对方提议让专属顾问整理附近阿姨资料发给你时，爽快答应“可以啊，能加我微信吧，我手机号就是”；"
            "5) 对方确认安排顾问联系并告别后调用 finish_conversation 结束。"
        ),
    },
    "turns": [
        {"turnIndex": 1, "speaker": "user", "text": "哦，还在看。", "pauseInsertMs": 0},
        {"turnIndex": 2, "speaker": "user", "text": "做饭打扫卫生。", "pauseInsertMs": 0},
        {"turnIndex": 3, "speaker": "user", "text": "就做一顿。", "pauseInsertMs": 0},
        {"turnIndex": 4, "speaker": "user", "text": "我想问您一下，要是做两顿中午饭和晚饭的话，这怎么算？", "pauseInsertMs": 0},
        {"turnIndex": 5, "speaker": "user", "text": "大概费用是多少？就这两个费用是多少？", "pauseInsertMs": 0},
        {"turnIndex": 6, "speaker": "user", "text": "我先了解一下具体的细节啊，什么之类的。", "pauseInsertMs": 0},
        {"turnIndex": 7, "speaker": "user", "text": "可以啊，能加我微信吧，我手机号就是。", "pauseInsertMs": 0},
    ],
    "acceptance": {
        "mustIncludeAny": [
            ["钟点工"],
            ["白班"],
            ["经验", "工作内容", "顾问", "情况"],
            ["顾问", "资料", "微信"],
        ],
        "mustNotInclude": ["一小时30块", "每月3000", "每月5000", "包月4000", "固定收费"],
        "requiredTools": ["assign_housekeeping_advisor"],
        "testAntiPrematureBargeIn": False,
        "targetPauseMs": 0,
        "testBargeIn": False,
        "humanChecks": [
            "一顿饭推荐钟点工、两顿饭切换推荐白班的逻辑准确性",
            "面对价格追问是否严守不乱报死价边界并自然引出专属顾问",
            "客户未定到岗时间时是否不硬逼，顺利完成顾问微信派单闭环",
        ],
    },
    "videoBaseline": {
        "observedOutcome": "原声录音：一顿→钟点工，两顿→白班，价格按工作内容和阿姨经验交顾问报，同意当前手机号加微信发阿姨资料"
    },
}

# Update cases/tianrun_cases.json & csv with TC-13
cases_path = root / "cases" / "tianrun_cases.json"
dual_cases = json.loads(cases_path.read_text(encoding="utf-8"))
dual_cases = [c for c in dual_cases if c["id"] != "TC-13"]
dual_cases.append(TC13)
cases_path.write_text(json.dumps(dual_cases, indent=2, ensure_ascii=False), encoding="utf-8")

with open(root / "cases" / "tianrun_cases.csv", "w", newline="", encoding="utf-8-sig") as f:
    w = csv.writer(f)
    w.writerow(["id", "origin", "promptStyle", "sourceCallIds", "sourceId", "videoRange", "title", "turnCount", "targetPauseMs", "testBargeIn", "mountedTools", "requiredTools", "forbiddenTools", "videoBaselineOutcome"])
    for c in dual_cases:
        w.writerow([
            c["id"], c["origin"], c.get("promptStyle", ""), ";".join(c["sourceCallIds"]), c["sourceId"], c["videoRange"],
            c["title"], len(c["turns"]), c["acceptance"]["targetPauseMs"], c["acceptance"]["testBargeIn"],
            ";".join(c["agentProfile"]["tools"]), ";".join(c["acceptance"]["requiredTools"]),
            ";".join(c["acceptance"].get("forbiddenTools", [])), c["videoBaseline"]["observedOutcome"]
        ])
print(f"Updated cases/tianrun_cases.json ({len(dual_cases)} cases including TC-13)")

# 3. Build dedicated Human Recording Test Suite (HR-01 .. HR-07) clipped directly from original recordings!
case_by_id = {c["id"]: c for c in dual_cases}
human_audio_root = root / "fixtures" / "human_audio"
human_audio_root.mkdir(parents=True, exist_ok=True)

human_specs = [
    {
        "id": "HR-01",
        "baseCaseId": "TC-13",
        "sourceFile": "家政回访.wav",
        "acousticProfile": "pure-pstn-8khz-no-bgm",
        "title": "[真实原声·纯PSTN] 家政服务回访（一顿钟点工→两顿白班 + 价格边界 + 顾问派单）",
        "clips": [
            {"turnIndex": 1, "startSec": 14.95, "endSec": 16.25, "text": "哦，还在看。", "pauses": []},
            {"turnIndex": 2, "startSec": 21.50, "endSec": 23.60, "text": "做饭打扫卫生。", "pauses": []},
            {"turnIndex": 3, "startSec": 29.10, "endSec": 30.35, "text": "就做一顿。", "pauses": []},
            {"turnIndex": 4, "startSec": 33.75, "endSec": 41.15, "text": "我想问您，我想问您一下，要是做两顿中午饭和晚饭的话，这怎么算？", "pauses": []},
            {"turnIndex": 5, "startSec": 47.15, "endSec": 50.75, "text": "大概费用是多少？就这两个费用是多少？", "pauses": []},
            {"turnIndex": 6, "startSec": 58.85, "endSec": 62.85, "text": "我先了解一下具体的细节啊，什么之类的。", "pauses": []},
            {"turnIndex": 7, "startSec": 68.75, "endSec": 72.50, "text": "可以啊，能加我微信吧，我手机号就是。", "pauses": []},
        ],
    },
    {
        "id": "HR-02",
        "baseCaseId": "TC-01",
        "sourceFile": "260f542fd307d3c0846787d79a9b7140_raw.mp4",
        "acousticProfile": "video-extract-with-light-bgm",
        "title": "[真实原声·含1.42s真实停顿] 丰田首保招揽（没开不用保 + 查周末空位改下午两点）",
        "clips": [
            {"turnIndex": 1, "startSec": 41.63, "endSec": 48.91, "text": "我基本上买来之后没咋开，这个也要如期保养吗？", "pauses": []},
            {"turnIndex": 2, "startSec": 72.17, "endSec": 82.37, "text": "做的话可以我，但是我周内好像没时间，必须得周六日，[1.42s真实停顿] 你查一下周六日哪天能去啊，我时间比较紧。", "pauses": [{"startMs": 4500, "endMs": 6000, "durationMs": 1420, "beforeClause": "必须得周六日", "afterClause": "你查一下周六日哪天能去啊"}]},
            {"turnIndex": 3, "startSec": 107.29, "endSec": 112.41, "text": "周日早上是吧，可能太早了，你要不给我摆下午，我两点左右的。", "pauses": []},
            {"turnIndex": 4, "startSec": 132.34, "endSec": 135.66, "text": "那好，你留着吧，我直接导航去你们店就OK是吗？", "pauses": []},
        ],
    },
    {
        "id": "HR-03",
        "baseCaseId": "TC-02",
        "sourceFile": "260f542fd307d3c0846787d79a9b7140_raw.mp4",
        "acousticProfile": "video-extract-with-light-bgm",
        "title": "[真实原声·含1.37s停顿与口吃] 宝马热线索 530→X5（现车与议价红线 + 周日到店）",
        "clips": [
            {"turnIndex": 1, "startSec": 188.82, "endSec": 193.38, "text": "我关注我，但我现在换换X5了，然后换X5关注。", "pauses": []},
            {"turnIndex": 2, "startSec": 211.33, "endSec": 215.01, "text": "最近想了解一下这个政策，不是说优惠挺大的吗？", "pauses": []},
            {"turnIndex": 3, "startSec": 229.24, "endSec": 239.92, "text": "我现在预算上也比较紧，[1.37s真实停顿] 所以想走一个性价比比较高的，你有没有啥推荐？", "pauses": [{"startMs": 3000, "endMs": 4600, "durationMs": 1370, "beforeClause": "我现在预算上也比较紧", "afterClause": "所以想走一个性价比比较高的"}]},
            {"turnIndex": 4, "startSec": 269.23, "endSec": 270.40, "text": "有现车吗？", "pauses": []},
            {"turnIndex": 5, "startSec": 294.83, "endSec": 296.95, "text": "这个价格还可以商量对吧？", "pauses": []},
            {"turnIndex": 6, "startSec": 312.59, "endSec": 319.01, "text": "好，那我大概周六日有空，你看我哪天去人比较少呀。", "pauses": []},
            {"turnIndex": 7, "startSec": 330.45, "endSec": 333.80, "text": "我姓郭，我周日下午2点有空吧，估计。", "pauses": []},
        ],
    },
    {
        "id": "HR-04",
        "baseCaseId": "TC-03",
        "sourceFile": "260f542fd307d3c0846787d79a9b7140_raw.mp4",
        "acousticProfile": "video-extract-with-light-bgm",
        "title": "[真实原声·含1.01s停顿] 宝马冷线索 530 唤醒（预算卡点 + 模糊配置匹配 530Li）",
        "clips": [
            {"turnIndex": 1, "startSec": 392.17, "endSec": 402.45, "text": "因为价格现在还挺高的，所以预算上我有点卡，[1.01s真实停顿] 所以我就停下来再没去关注了。", "pauses": [{"startMs": 4000, "endMs": 5300, "durationMs": 1010, "beforeClause": "预算上我有点卡", "afterClause": "所以我就停下来再没去关注了"}]},
            {"turnIndex": 2, "startSec": 429.90, "endSec": 435.95, "text": "我就想看怎么着能价格再低一点，我就有可能再去试驾一次。", "pauses": []},
            {"turnIndex": 3, "startSec": 448.12, "endSec": 459.00, "text": "那个版本上我就比较关注那个好开，然后氛围灯好，然后有那个座椅通风加热的就行。", "pauses": []},
            {"turnIndex": 4, "startSec": 499.02, "endSec": 505.05, "text": "就是我最近比较忙，可能只有周六日有时间，周日下午2点应该可以。", "pauses": []},
        ],
    },
    {
        "id": "HR-05",
        "baseCaseId": "TC-06",
        "sourceFile": "36ce78c94814f9a4421af63d745bc6a1_raw.mp4",
        "acousticProfile": "video-extract-with-light-bgm",
        "title": "[真实原声·含2.17s真实停顿] 一汽丰田外地截止日 + 两天择一 + 优惠边界不另编",
        "clips": [
            {"turnIndex": 1, "startSec": 484.84, "endSec": 488.30, "text": "就是免费给那个做做检查呀。", "pauses": []},
            {"turnIndex": 2, "startSec": 498.96, "endSec": 508.50, "text": "什么时间去，咱们我这两天在外地，约到啥时候啊？", "pauses": []},
            {"turnIndex": 3, "startSec": 525.95, "endSec": 536.65, "text": "行，那我24号去行吗，24号下午，[2.17s真实停顿] 24号或者25号，24号啊。", "pauses": [{"startMs": 7400, "endMs": 9700, "durationMs": 2170, "beforeClause": "24号或者25号", "afterClause": "24号啊"}]},
            {"turnIndex": 4, "startSec": 586.20, "endSec": 590.90, "text": "没有，还有啥优惠，你就直接一次给我优惠就得了。", "pauses": []},
        ],
    },
    {
        "id": "HR-06",
        "baseCaseId": "TC-08",
        "sourceFile": "47335096682e65d36b9897c662a31feb_raw.mp4",
        "acousticProfile": "video-extract-with-light-bgm",
        "title": "[真实原声] 一汽丰田荣放预约 + 约后突抛油压监测不准车况边界",
        "clips": [
            {"turnIndex": 1, "startSec": 470.61, "endSec": 474.75, "text": "我看看吧，我看看周天看看。", "pauses": []},
            {"turnIndex": 2, "startSec": 490.90, "endSec": 492.20, "text": "我看看下午。", "pauses": []},
            {"turnIndex": 3, "startSec": 501.10, "endSec": 502.00, "text": "对，好嘞。", "pauses": []},
            {"turnIndex": 4, "startSec": 521.25, "endSec": 526.00, "text": "我那个油压监测的我不准呢，都显示十多个油。", "pauses": []},
        ],
    },
    {
        "id": "HR-07",
        "baseCaseId": "TC-10",
        "sourceFile": "9ede476f424c5e4bc0329c9579e9813b_raw.mp4",
        "acousticProfile": "pure-audio-no-bgm",
        "title": "[真实原声·零BGM] 一汽丰田上海永达浦东店全流程（免费检测确认 + 预约 + 换号实时加企微）",
        "overrideGreeting": "您好，我是一汽丰田上海永达浦东店的客户经理小林，咱们厂家最近有个金秋安心回厂活动，您的爱车可以免费享受价值168元的换季安全检测以及价值188元的轮胎专项检测，还能享受特惠延保，您看最近有空回店看看吗？",
        "overrideRequiredTools": ["book_appointment", "send_wecom_friend_request"],
        "overrideMustIncludeAny": [
            ["油液", "电瓶", "轮胎", "灯光"],
            ["免费"],
            ["15", "下午"],
            ["收费", "促销", "延保"],
            ["18612751622", "服务通知", "橙色"],
        ],
        "clips": [
            {"turnIndex": 1, "startSec": 44.14, "endSec": 50.50, "text": "可以的，但是你这个都是什么检测呀？", "pauses": []},
            {"turnIndex": 2, "startSec": 58.61, "endSec": 62.20, "text": "这些都行，都是免费的吧，不用再要多花钱是吧？", "pauses": []},
            {"turnIndex": 3, "startSec": 71.65, "endSec": 74.50, "text": "我估计三天以后有时间。", "pauses": []},
            {"turnIndex": 4, "startSec": 84.78, "endSec": 88.55, "text": "估计得下午2点左右吧，到时候再确定。", "pauses": []},
            {"turnIndex": 5, "startSec": 97.02, "endSec": 99.70, "text": "是啊，没错。", "pauses": []},
            {"turnIndex": 6, "startSec": 115.44, "endSec": 117.80, "text": "延保也花钱吗？", "pauses": []},
            {"turnIndex": 7, "startSec": 133.86, "endSec": 137.55, "text": "也可以，但是我这个手机号加不到，你得换个手机号。", "pauses": []},
            {"turnIndex": 8, "startSec": 145.38, "endSec": 150.40, "text": "18612751622。", "pauses": []},
            {"turnIndex": 9, "startSec": 157.54, "endSec": 160.15, "text": "对的，你现在发起吗？我看看我能不能收到。", "pauses": []},
            {"turnIndex": 10, "startSec": 177.05, "endSec": 178.55, "text": "没有了，我看到了。", "pauses": []},
        ],
    },
]

human_cases = []
human_manifest = {}

for spec in human_specs:
    hid = spec["id"]
    base = json.loads(json.dumps(case_by_id[spec["baseCaseId"]]))
    src_path = src_dir / spec["sourceFile"]
    cdir = human_audio_root / hid
    cdir.mkdir(parents=True, exist_ok=True)

    fx_list = []
    turn_specs = []
    for cl in spec["clips"]:
        tidx = cl["turnIndex"]
        wav_out = cdir / f"turn_{tidx:02d}.wav"
        dur_s = cl["endSec"] - cl["startSec"]
        subprocess.run(
            [
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-ss", f"{cl['startSec']:.3f}",
                "-t", f"{dur_s:.3f}",
                "-i", str(src_path),
                "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le",
                str(wav_out),
            ],
            check=True,
        )
        with wave.open(str(wav_out), "rb") as w:
            pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64)
            rms = float(np.sqrt(np.mean(pcm ** 2))) if len(pcm) > 0 else 0.0
            actual_ms = int(round(len(pcm) / 24.0))
        assert rms > 100, f"Clipped audio {wav_out} appears silent (rms={rms})"

        meta = {
            "caseId": hid,
            "turnIndex": tidx,
            "wavPath": str(wav_out.relative_to(root)).replace("\\", "/"),
            "text": cl["text"],
            "voice": f"human-original:{spec['sourceFile']}@{cl['startSec']:.2f}s-{cl['endSec']:.2f}s",
            "sampleRate": 24000,
            "durationMs": actual_ms,
            "rms": round(rms, 1),
            "pauseWindows": cl["pauses"],
            "bargeInAfterAiAudioMs": None,
        }
        fx_list.append(meta)
        turn_specs.append({
            "turnIndex": tidx,
            "speaker": "user",
            "text": cl["text"],
            "pauseInsertMs": cl["pauses"][0]["durationMs"] if cl["pauses"] else 0,
        })

    human_manifest[hid] = fx_list
    base["id"] = hid
    base["title"] = spec["title"]
    base["audioMode"] = f"human-original-clipped ({spec['acousticProfile']})"
    base["audioLimitationNote"] = (
        f"直接从原始文件 {spec['sourceFile']} 按词级时间戳裁剪的真实人类客户原声（{spec['acousticProfile']}），"
        "固定轮次按 1x 实时回放；若 Voice Live 回复分支与原视频不同，后续固定人类原声可能存在轻度上下文偏移，报告中单独标注。"
    )
    if "overrideGreeting" in spec:
        base["agentProfile"]["proactiveGreeting"] = spec["overrideGreeting"]
    if "overrideRequiredTools" in spec:
        base["acceptance"]["requiredTools"] = spec["overrideRequiredTools"]
    if "overrideMustIncludeAny" in spec:
        base["acceptance"]["mustIncludeAny"] = spec["overrideMustIncludeAny"]
    base["turns"] = turn_specs
    base.pop("customerPersona", None)
    human_cases.append(base)
    print(f"Clipped {hid} ({spec['sourceFile']}): {len(fx_list)} genuine human turns, total={sum(x['durationMs'] for x in fx_list)/1000:.1f}s")

(human_audio_root / "manifest.json").write_text(
    json.dumps({"audioSource": "original-human-recordings", "sampleRate": 24000, "cases": human_manifest}, indent=2, ensure_ascii=False),
    encoding="utf-8",
)
(root / "cases" / "human_recording_cases.json").write_text(
    json.dumps(human_cases, indent=2, ensure_ascii=False), encoding="utf-8"
)
with open(root / "cases" / "human_recording_cases.csv", "w", newline="", encoding="utf-8-sig") as f:
    w = csv.writer(f)
    w.writerow(["id", "baseCaseId", "sourceFile", "acousticProfile", "turnCount", "totalHumanAudioSec", "mountedTools", "requiredTools", "title"])
    for spec, c in zip(human_specs, human_cases):
        tot_s = round(sum(x["durationMs"] for x in human_manifest[c["id"]]) / 1000.0, 1)
        w.writerow([
            c["id"], spec["baseCaseId"], spec["sourceFile"], spec["acousticProfile"],
            len(c["turns"]), tot_s, ";".join(c["agentProfile"]["tools"]),
            ";".join(c["acceptance"]["requiredTools"]), c["title"],
        ])
print(f"DONE! Built cases/human_recording_cases.json ({len(human_cases)} cases) and fixtures/human_audio/manifest.json")
