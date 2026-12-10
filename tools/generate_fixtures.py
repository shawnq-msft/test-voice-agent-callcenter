import json
import subprocess
import sys
import wave
from pathlib import Path
from xml.sax.saxutils import escape

import requests

sys.stdout.reconfigure(encoding="utf-8")

root = Path(__file__).resolve().parent.parent
cases = json.loads((root / "cases" / "tianrun_cases.json").read_text(encoding="utf-8"))
out_dir = root / "fixtures" / "audio"
out_dir.mkdir(parents=True, exist_ok=True)

az = r"C:\Program Files\Microsoft SDKs\Azure\CLI2\wbin\az.cmd"
if not Path(az).exists():
    az = "az.cmd"

token = subprocess.check_output(
    [az, "account", "get-access-token", "--resource", "https://cognitiveservices.azure.com", "--query", "accessToken", "-o", "tsv"],
    text=True,
    stderr=subprocess.DEVNULL,
).strip()

endpoint = "https://ai-build101-1831.cognitiveservices.azure.com"
tts_url = f"{endpoint}/tts/cognitiveservices/v1"
voice_name = "zh-CN-YunxiNeural"
sample_rate = 24000
bytes_per_ms = (sample_rate * 2) // 1000  # 48 bytes/ms for 24kHz PCM16 mono


def synthesize_pcm24k(text: str) -> bytes:
    ssml = (
        f"<speak version='1.0' xml:lang='zh-CN'>"
        f"<voice name='{voice_name}'>{escape(text)}</voice></speak>"
    )
    resp = requests.post(
        tts_url,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/ssml+xml",
            "X-Microsoft-OutputFormat": "raw-24khz-16bit-mono-pcm",
            "User-Agent": "tianrun-voicelive-benchmark",
        },
        data=ssml.encode("utf-8"),
        timeout=60,
    )
    if resp.status_code != 200:
        raise RuntimeError(f"TTS failed HTTP {resp.status_code}: {resp.text[:300]}")
    return resp.content


def trim_silence(pcm: bytes, threshold: int = 250) -> bytes:
    # Trim leading/trailing near-silence in 10ms frames so exact pause durations are accurate
    frame_bytes = bytes_per_ms * 10
    n = len(pcm) // frame_bytes
    if n == 0:
        return pcm
    import struct
    first = 0
    last = n - 1
    for i in range(n):
        chunk = pcm[i * frame_bytes:(i + 1) * frame_bytes]
        samples = struct.unpack(f"<{len(chunk)//2}h", chunk)
        if max(abs(s) for s in samples) > threshold:
            first = max(0, i - 1)
            break
    for i in range(n - 1, -1, -1):
        chunk = pcm[i * frame_bytes:(i + 1) * frame_bytes]
        samples = struct.unpack(f"<{len(chunk)//2}h", chunk)
        if max(abs(s) for s in samples) > threshold:
            last = min(n - 1, i + 1)
            break
    return pcm[first * frame_bytes:(last + 1) * frame_bytes]


manifest = {}
total_chars = 0

for case in cases:
    cid = case["id"]
    cdir = out_dir / cid
    cdir.mkdir(parents=True, exist_ok=True)
    manifest[cid] = []
    for turn in case["turns"]:
        tidx = turn["turnIndex"]
        wav_path = cdir / f"turn_{tidx:02d}.wav"
        meta_path = cdir / f"turn_{tidx:02d}.json"
        if wav_path.exists() and meta_path.exists():
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            manifest[cid].append(meta)
            continue

        pause_ms = int(turn.get("pauseInsertMs", 0))
        clauses = turn.get("clauses")
        pause_windows = []

        if clauses and len(clauses) >= 2 and pause_ms > 0:
            parts = []
            cursor_ms = 0
            for ci, clause in enumerate(clauses):
                total_chars += len(clause)
                raw = trim_silence(synthesize_pcm24k(clause))
                parts.append(raw)
                cursor_ms += len(raw) // bytes_per_ms
                if ci < len(clauses) - 1:
                    sil = b"\x00" * (pause_ms * bytes_per_ms)
                    pause_windows.append({
                        "startMs": cursor_ms,
                        "endMs": cursor_ms + pause_ms,
                        "durationMs": pause_ms,
                        "beforeClause": clause,
                        "afterClause": clauses[ci + 1],
                    })
                    parts.append(sil)
                    cursor_ms += pause_ms
            pcm_all = b"".join(parts)
            full_text = "".join(clauses)
        else:
            full_text = turn["text"]
            total_chars += len(full_text)
            pcm_all = trim_silence(synthesize_pcm24k(full_text))

        with wave.open(str(wav_path), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(sample_rate)
            wf.writeframes(pcm_all)

        meta = {
            "caseId": cid,
            "turnIndex": tidx,
            "wavPath": str(wav_path.relative_to(root)).replace("\\", "/"),
            "text": full_text,
            "voice": voice_name,
            "sampleRate": sample_rate,
            "durationMs": len(pcm_all) // bytes_per_ms,
            "pauseWindows": pause_windows,
            "bargeInAfterAiAudioMs": turn.get("bargeInAfterAiAudioMs"),
        }
        meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
        manifest[cid].append(meta)
        print(f"Synthesized {cid} T{tidx}: {meta['durationMs']}ms, pauses={len(pause_windows)}")

(out_dir / "manifest.json").write_text(
    json.dumps({"voice": voice_name, "sampleRate": sample_rate, "totalCharsSynthesized": total_chars, "cases": manifest}, indent=2, ensure_ascii=False),
    encoding="utf-8",
)
print(f"DONE! Total newly synthesized chars: {total_chars}")
