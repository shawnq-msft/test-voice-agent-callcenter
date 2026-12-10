import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadRunResults } from "./report.js";
import { getToolCatalogDocs } from "./tools.js";
import type { CaseRepeatResult, TestCaseSpec } from "./types.js";

const AGENT_GLOBAL_SUFFIX =
  "请全程使用自然口语化的简体中文回复，每次回复保持简洁（1到3句话），不要朗读括号或系统规则，不要编造未授权信息。";

const CUSTOMER_GLOBAL_SUFFIX =
  "你是接听外呼电话的真实中国车主/客户，不是客服或助手。请用自然、简洁、口语化的简体中文（每次1-2句话）根据对方刚才说的话实时回应。不要一次把所有问题全部抛完，要像真实打电话一样自然分轮推进，覆盖你的全部目标与疑问；绝不要朗读这些设定说明，也不要替客服回答问题。只有当你所有的目标、追问和边界试探都完成后，再调用 finish_conversation 工具结束通话（不要在第一轮就结束，除非你的设定明确要求立即拒聊挂断）。";

interface SuiteInput {
  id: "dual" | "human";
  name: string;
  subtitle: string;
  runId: string;
  casesRel: string;
  audioDirRel: string;
  reportRel: string;
}

function buildSuitePayload(root: string, suite: SuiteInput) {
  const cases = JSON.parse(readFileSync(join(root, suite.casesRel), "utf-8")) as TestCaseSpec[];
  const runDir = join(root, "runs", suite.runId);
  const summary = JSON.parse(readFileSync(join(runDir, "summary.json"), "utf-8")) as Record<string, unknown>;
  const results = loadRunResults(runDir).filter((r) => !r.isSmoke);

  // Deduplicate prompts within suite
  const uniquePrompts: Array<{ label: string; caseIds: string[]; tools: string[]; text: string }> = [];
  const promptLabelMap = new Map<string, string>();
  for (const c of cases) {
    const existing = uniquePrompts.find((p) => p.text === c.agentProfile.instructions);
    if (existing) {
      existing.caseIds.push(c.id);
    } else {
      const label = `Prompt #${uniquePrompts.length + 1}`;
      uniquePrompts.push({
        label,
        caseIds: [c.id],
        tools: c.agentProfile.tools,
        text: c.agentProfile.instructions,
      });
      promptLabelMap.set(c.agentProfile.instructions, label);
    }
  }

  // Aggregate 6-category Agent tokens & USD
  const catTok = { textInput: 0, cachedTextInput: 0, audioInput: 0, cachedAudioInput: 0, textOutput: 0, audioOutput: 0 };
  const catUsd = { textInput: 0, cachedTextInput: 0, audioInput: 0, cachedAudioInput: 0, textOutput: 0, audioOutput: 0 };
  for (const r of results) {
    catTok.textInput += r.usage.inputTextTokens;
    catTok.cachedTextInput += r.usage.inputCachedTextTokens;
    catTok.audioInput += r.usage.inputAudioTokens;
    catTok.cachedAudioInput += r.usage.inputCachedAudioTokens;
    catTok.textOutput += r.usage.outputTextTokens;
    catTok.audioOutput += r.usage.outputAudioTokens;
    catUsd.textInput += r.agentCost.byCategoryUsd.textInput;
    catUsd.cachedTextInput += r.agentCost.byCategoryUsd.cachedTextInput;
    catUsd.audioInput += r.agentCost.byCategoryUsd.audioInput;
    catUsd.cachedAudioInput += r.agentCost.byCategoryUsd.cachedAudioInput;
    catUsd.textOutput += r.agentCost.byCategoryUsd.textOutput;
    catUsd.audioOutput += r.agentCost.byCategoryUsd.audioOutput;
  }

  const perCaseSummary = (summary.perCase as Array<Record<string, unknown>>) ?? [];
  const perCaseMap = new Map(perCaseSummary.map((p) => [String(p.caseId), p]));
  const allToolsByName = new Map(getToolCatalogDocs().map((t) => [t.name, t]));
  const humanManifestPath = join(root, "fixtures/human_audio/manifest.json");
  const humanManifest =
    suite.id === "human" && existsSync(humanManifestPath)
      ? (JSON.parse(readFileSync(humanManifestPath, "utf-8")) as {
          cases: Record<
            string,
            Array<{
              turnIndex: number;
              wavPath: string;
              text: string;
              voice: string;
              durationMs: number;
              pauseWindows?: Array<{ durationMs: number; beforeClause: string; afterClause: string }>;
            }>
          >;
        }).cases
      : null;

  const cfg = (summary.config as Record<string, unknown>) ?? {};

  const casesOut = cases.map((c) => {
    const runs = results.filter((r) => r.caseId === c.id).sort((a, b) => a.repeatIndex - b.repeatIndex);
    const sumRow = perCaseMap.get(c.id) ?? {};
    const sampleCfg = runs[0]?.config;
    const humanClips = humanManifest?.[c.id] ?? null;

    return {
      id: c.id,
      origin: c.origin,
      title: c.title,
      sourceId: c.sourceId,
      videoRange: c.videoRange,
      sourceCallIds: c.sourceCallIds,
      audioMode: c.audioMode,
      audioLimitationNote: c.audioLimitationNote,
      videoBaseline: c.videoBaseline.observedOutcome,
      promptLabel: promptLabelMap.get(c.agentProfile.instructions) ?? "",
      agentPrompt: c.agentProfile.instructions,
      proactiveGreeting: c.agentProfile.proactiveGreeting,
      mountedTools: c.agentProfile.tools,
      mountedToolDetails: c.agentProfile.tools
        .map((name) => allToolsByName.get(name))
        .filter((x): x is NonNullable<typeof x> => Boolean(x)),
      voiceLiveSettings: {
        runnerMode: sampleCfg?.runnerMode ?? (suite.id === "dual" ? "dual-voicelive" : "human-recording"),
        apiVersion: sampleCfg?.apiVersion ?? (cfg.apiVersion as string) ?? "2026-07-15",
        region: sampleCfg?.region ?? (cfg.region as string) ?? "eastus2",
        model: sampleCfg?.model ?? (cfg.model as string) ?? "gpt-realtime-2.1",
        voiceName: sampleCfg?.voiceName ?? (cfg.voiceName as string) ?? "zh-CN-Xiaoke:DragonHDFlashLatestNeural",
        vadType: sampleCfg?.vadType ?? (cfg.vadType as string) ?? "azure_semantic_vad",
        eouModel: sampleCfg?.eouModel ?? null,
        silenceDurationInMs: sampleCfg?.silenceDurationInMs ?? (cfg.silenceDurationInMs as number) ?? 500,
        inputSampleRateHz: sampleCfg?.sampleRateHz ?? 24_000,
        postProcessSummary: "Stereo -> 16 kHz Mono PCM16 + 42 dB SNR soft low-pass comfort noise (~3.4 kHz) + random ESC-50 mouse clicks",
      },
      customerSetup:
        suite.id === "dual"
          ? {
              mode: "dual-voicelive",
              model: sampleCfg?.customerModel ?? (cfg.customerModel as string) ?? "gpt-realtime-mini",
              voiceName:
                sampleCfg?.customerVoiceName ??
                c.customerPersona?.voiceName ??
                "zh-CN-Yunjie:DragonHDFlashLatestNeural",
              maxTurns: c.customerPersona?.maxTurns ?? null,
              bargeInAfterGreetingMs: c.customerPersona?.bargeInAfterGreetingMs ?? null,
              bargeInAfterTurn1Ms: c.customerPersona?.bargeInAfterTurn1Ms ?? null,
              personaPrompt: c.customerPersona?.instructions ?? "",
              controlTool: "finish_conversation(reason?)",
            }
          : {
              mode: "human-recording",
              sourceId: c.sourceId,
              audioMode: c.audioMode,
              note: c.audioLimitationNote,
              clips: (humanClips ?? []).map((cl) => ({
                turnIndex: cl.turnIndex,
                audioUrl: cl.wavPath,
                text: cl.text,
                originClip: cl.voice,
                durationMs: cl.durationMs,
                pauseMs: cl.pauseWindows?.[0]?.durationMs ?? 0,
              })),
            },
      summary: {
        conversationMinutesTotal: sumRow.conversationMinutesTotal ?? 0,
        agentTotalUsd: sumRow.agentTotalUsd ?? 0,
        agentWeightedUsdPerMin: sumRow.agentWeightedUsdPerMin ?? null,
        firstAudioLatencyMs: sumRow.firstAudioLatencyMs ?? { median: null, min: null, max: null },
        bargeInStopLatencyMs: sumRow.bargeInStopLatencyMs ?? { median: null, min: null, max: null },
      },
      repeats: runs.map((r: CaseRepeatResult) => {
        const audioRel = `${suite.audioDirRel}/${r.caseId}_r${r.repeatIndex}.wav`;
        if (!existsSync(join(root, audioRel))) {
          throw new Error(`Missing checked-in merged audio: ${audioRel}`);
        }
        return {
          id: `${r.caseId}_r${r.repeatIndex}`,
          repeatIndex: r.repeatIndex,
          audioUrl: audioRel,
          status: r.status,
          durationSec: Math.round(((r.conversationDurationMs ?? r.durationMs) / 1000) * 10) / 10,
          turnCount: r.turns.length,
          agentTotalUsd: r.agentCost.totalUsd,
          agentUsdPerMin: r.agentCost.usdPerMinute,
          customerTotalUsd: r.customerCost?.totalUsd ?? null,
          prematureBargeInCount: r.evaluation.prematureBargeInCount,
          postProcess: r.audioPostProcess
            ? {
                sampleRateHz: r.audioPostProcess.sampleRateHz,
                snrDb: r.audioPostProcess.measuredWhiteNoiseSnrDb ?? r.audioPostProcess.targetWhiteNoiseSnrDb,
                mouseClicksAdded: r.audioPostProcess.mouseClicksAdded,
              }
            : null,
          greetingTranscript: r.greetingTranscript,
          toolCalls: r.toolCalls.map((tc) => ({
            name: tc.name,
            args: tc.argumentsParsed ?? {},
            output: tc.output,
          })),
          turns: r.turns.map((t) => ({
            turnIndex: t.turnIndex,
            userText: t.userTextScripted,
            userAsr: t.userTranscriptAsr.join(" "),
            assistantText: t.assistantTranscripts.join("\n"),
            firstAudioLatencyMs: t.firstAudioReceiveLatencyMs,
            bargeInStopLatencyMs: t.bargeInStopLatencyMs,
            prematureBargeIn: t.prematureBargeInDetected,
          })),
        };
      }),
    };
  });

  return {
    id: suite.id,
    name: suite.name,
    subtitle: suite.subtitle,
    runId: suite.runId,
    reportUrl: suite.reportRel,
    model: cfg.model ?? "gpt-realtime-2.1",
    voiceName: cfg.voiceName ?? "zh-CN-Xiaoke:DragonHDFlashLatestNeural",
    customerModel: cfg.customerModel ?? null,
    customerVoiceName: cfg.customerVoiceName ?? null,
    vadType: cfg.vadType ?? "azure_semantic_vad",
    silenceDurationInMs: cfg.silenceDurationInMs ?? 500,
    totalMeasuredRuns: summary.totalMeasuredRuns,
    totalConversationMinutes: summary.totalConversationMinutes,
    agentPricing: summary.agentPricing,
    customerSimulatorPricing: summary.customerSimulatorPricing,
    overallFirstAudioLatencyMs: summary.overallFirstAudioLatencyMs,
    overallBargeInStopLatencyMs: summary.overallBargeInStopLatencyMs,
    costBreakdown: { tokens: catTok, usd: catUsd },
    prompts: uniquePrompts,
    cases: casesOut,
  };
}

function buildHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Azure Voice Live Call-Center Benchmark — Audio Player & Report</title>
  <style>
    :root {
      --bg: #0b1020;
      --surface: #121a2e;
      --surface-2: #18233d;
      --border: #253457;
      --text: #e6edf7;
      --muted: #93a4c3;
      --accent: #4ea1ff;
      --accent-soft: rgba(78, 161, 255, 0.14);
      --green: #3ddc97;
      --green-soft: rgba(61, 220, 151, 0.14);
      --amber: #f5b942;
      --amber-soft: rgba(245, 185, 66, 0.14);
      --purple: #b58bff;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.55;
    }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .container { max-width: 1240px; margin: 0 auto; padding: 24px 20px 64px; }
    header {
      display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end;
      gap: 16px; border-bottom: 1px solid var(--border); padding-bottom: 18px; margin-bottom: 22px;
    }
    header h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -0.01em; }
    header p { margin: 0; color: var(--muted); font-size: 14px; }
    .header-links { display: flex; gap: 10px; flex-wrap: wrap; }
    .btn {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 7px 13px; border-radius: 8px; border: 1px solid var(--border);
      background: var(--surface); color: var(--text); font-size: 13px; cursor: pointer;
    }
    .btn:hover { background: var(--surface-2); text-decoration: none; }
    .tabs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 20px; }
    .tab {
      padding: 9px 16px; border-radius: 9px; border: 1px solid var(--border);
      background: var(--surface); color: var(--muted); font-size: 14px; font-weight: 600; cursor: pointer;
    }
    .tab.active { background: var(--accent-soft); border-color: var(--accent); color: var(--text); }
    .kpi-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));
      gap: 12px; margin-bottom: 20px;
    }
    .kpi {
      background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px;
    }
    .kpi .label { font-size: 12px; color: var(--muted); margin-bottom: 4px; }
    .kpi .val { font-size: 20px; font-weight: 700; color: var(--text); }
    .kpi .sub { font-size: 12px; color: var(--muted); margin-top: 3px; }
    .kpi.highlight { border-color: rgba(61, 220, 151, 0.45); background: linear-gradient(180deg, rgba(61,220,151,0.08), var(--surface)); }
    .toolbar {
      display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between;
      margin-bottom: 16px;
    }
    .search {
      flex: 1; min-width: 240px; padding: 9px 13px; border-radius: 8px;
      border: 1px solid var(--border); background: var(--surface); color: var(--text); font-size: 14px;
    }
    .cost-bar-wrap {
      background: var(--surface); border: 1px solid var(--border); border-radius: 10px;
      padding: 14px 16px; margin-bottom: 20px; font-size: 13px;
    }
    .cost-pills { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 8px; }
    .pill {
      padding: 4px 10px; border-radius: 999px; font-size: 12px;
      background: var(--surface-2); border: 1px solid var(--border); color: var(--text);
    }
    .pill.green { background: var(--green-soft); border-color: rgba(61,220,151,0.4); color: var(--green); }
    .pill.amber { background: var(--amber-soft); border-color: rgba(245,185,66,0.4); color: var(--amber); }
    .pill.blue { background: var(--accent-soft); border-color: rgba(78,161,255,0.4); color: var(--accent); }
    .case-card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
      padding: 18px; margin-bottom: 16px; transition: border-color 0.2s;
    }
    .case-card.focused { border-color: var(--accent); box-shadow: 0 0 0 2px rgba(78, 161, 255, 0.25); }
    .case-head {
      display: flex; flex-wrap: wrap; justify-content: space-between; gap: 10px; align-items: flex-start;
      margin-bottom: 12px;
    }
    .case-title { margin: 0; font-size: 16px; font-weight: 700; }
    .case-meta { font-size: 12px; color: var(--muted); margin-top: 4px; display: flex; flex-wrap: wrap; gap: 10px; }
    .repeats-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr)); gap: 12px;
    }
    .repeat-box {
      background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px; padding: 12px;
    }
    .repeat-box.focused { border-color: var(--green); box-shadow: 0 0 0 2px rgba(61, 220, 151, 0.25); }
    .repeat-top {
      display: flex; justify-content: space-between; align-items: center; gap: 8px;
      margin-bottom: 8px; font-size: 13px;
    }
    .repeat-top strong { color: var(--text); }
    .repeat-stats { font-size: 12px; color: var(--muted); margin-bottom: 8px; }
    audio { width: 100%; height: 38px; border-radius: 6px; margin-bottom: 8px; }
    details {
      margin-top: 8px; background: rgba(11, 16, 32, 0.55); border: 1px solid var(--border);
      border-radius: 8px; padding: 8px 12px; font-size: 13px;
    }
    summary { cursor: pointer; font-weight: 600; color: var(--accent); user-select: none; }
    pre {
      white-space: pre-wrap; word-break: break-word; background: #0a0f1d; padding: 10px 12px;
      border-radius: 6px; border: 1px solid var(--border); font-size: 12px; color: #dbe6f7;
      margin: 8px 0 0; font-family: Consolas, "Courier New", monospace;
    }
    .turn-item { border-top: 1px dashed var(--border); padding: 8px 0; font-size: 12.5px; }
    .turn-item:first-child { border-top: none; }
    .spk-u { color: var(--amber); font-weight: 600; }
    .spk-a { color: var(--green); font-weight: 600; }
    .tool-chip {
      display: inline-block; font-family: Consolas, monospace; font-size: 11.5px;
      padding: 2px 7px; border-radius: 6px; margin: 2px 4px 2px 0;
      background: rgba(181, 139, 255, 0.14); border: 1px solid rgba(181, 139, 255, 0.4); color: var(--purple);
    }
    .ref-card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 12px;
      padding: 18px; margin-bottom: 16px;
    }
    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 10px; }
    th, td { border: 1px solid var(--border); padding: 8px 10px; text-align: left; vertical-align: top; }
    th { background: var(--surface-2); color: var(--muted); font-weight: 600; }
    .muted { color: var(--muted); }
    .footer-note { margin-top: 28px; color: var(--muted); font-size: 12px; text-align: center; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>Azure Voice Live Call-Center Benchmark Player</h1>
        <p>16 kHz Mono Merged Audio Samples (42 dB soft comfort noise + ESC-50 ambient clicks) · Agent Prompts · Mock Tools · 6-Category Pricing</p>
      </div>
      <div class="header-links">
        <a class="btn" href="https://github.com/shawnq-msft/test-voice-agent-callcenter" target="_blank" rel="noopener">GitHub Repo</a>
        <a class="btn" href="https://github.com/shawnq-msft/test-voice-agent-callcenter/blob/main/docs/comparison_report.md" target="_blank" rel="noopener">Dual Report (MD)</a>
        <a class="btn" href="https://github.com/shawnq-msft/test-voice-agent-callcenter/blob/main/docs/human_recording_report.md" target="_blank" rel="noopener">Human Report (MD)</a>
      </div>
    </header>

    <div class="tabs" id="tabs"></div>
    <div id="app">Loading benchmark data...</div>
    <div class="footer-note">
      All audio files use <code>preload="none"</code> and play on demand. Starting one sample automatically pauses others.
    </div>
  </div>

  <script>
    let DATA = null;
    let activeTab = "dual";
    let searchQuery = "";

    function esc(s) {
      return String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function fmtUsd(v, digits = 4) {
      return typeof v === "number" && Number.isFinite(v) ? "$" + v.toFixed(digits) : "N/A";
    }

    function wireExclusiveAudio() {
      const players = Array.from(document.querySelectorAll("audio"));
      players.forEach((el) => {
        el.addEventListener("play", () => {
          players.forEach((other) => {
            if (other !== el && !other.paused) other.pause();
          });
        });
      });
    }

    function renderTabs() {
      const dual = DATA.suites.dual;
      const human = DATA.suites.human;
      const items = [
        { id: "dual", label: "Suite 1: Dual Voice Live (" + dual.totalMeasuredRuns + " calls)" },
        { id: "human", label: "Suite 2: Voice Live vs Human Recording (" + human.totalMeasuredRuns + " calls)" },
        { id: "prompts", label: "Agent Prompts & Mock Tools (" + DATA.tools.length + " tools)" },
      ];
      document.getElementById("tabs").innerHTML = items
        .map((it) => '<button class="tab ' + (activeTab === it.id ? "active" : "") + '" data-tab="' + it.id + '">' + esc(it.label) + "</button>")
        .join("");
      document.querySelectorAll(".tab").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeTab = btn.getAttribute("data-tab");
          searchQuery = "";
          render();
        });
      });
    }

    function renderSuite(suite) {
      const q = searchQuery.trim().toLowerCase();
      const filtered = suite.cases.filter((c) => {
        if (!q) return true;
        return (
          c.id.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          c.mountedTools.some((t) => t.toLowerCase().includes(q)) ||
          c.origin.toLowerCase().includes(q)
        );
      });

      const ap = suite.agentPricing || {};
      const lat = suite.overallFirstAudioLatencyMs || {};
      const barge = suite.overallBargeInStopLatencyMs || {};
      const cb = suite.costBreakdown || { tokens: {}, usd: {} };

      const kpis = [
        { label: "Calls / 1x Duration", val: suite.totalMeasuredRuns + " calls", sub: Number(suite.totalConversationMinutes).toFixed(2) + " min total" },
        { label: "Agent Total Cost (List)", val: fmtUsd(ap.totalUsd), sub: suite.model + " + " + suite.voiceName.split(":")[0], hi: true },
        { label: "Agent USD / min (Weighted)", val: fmtUsd(ap.weightedUsdPerMin) + "/min", sub: "Median: " + fmtUsd(ap.perCallUsdPerMin && ap.perCallUsdPerMin.median) + "/min", hi: true },
        { label: "First-Audio API Latency", val: (lat.median ?? "N/A") + " ms", sub: "Range " + (lat.min ?? "N/A") + "–" + (lat.max ?? "N/A") + " ms (n=" + (lat.count ?? 0) + ")" },
        barge.count > 0
          ? { label: "Barge-In Stop Latency", val: barge.median + " ms", sub: "Range " + barge.min + "–" + barge.max + " ms (n=" + barge.count + ")" }
          : { label: "Post-Processing", val: "16 kHz Mono", sub: "42 dB soft noise + ESC-50 clicks" },
      ];
      if (suite.customerModel) {
        kpis.push({
          label: "Customer Sim Cost (Excluded)",
          val: fmtUsd(suite.customerSimulatorPricing && suite.customerSimulatorPricing.totalUsd),
          sub: suite.customerModel + " + Yunjie HD Flash",
        });
      }

      let html = '<div class="kpi-grid">' + kpis.map((k) =>
        '<div class="kpi ' + (k.hi ? "highlight" : "") + '"><div class="label">' + esc(k.label) +
        '</div><div class="val">' + esc(k.val) + '</div><div class="sub">' + esc(k.sub) + "</div></div>"
      ).join("") + "</div>";

      html += '<div class="cost-bar-wrap"><strong>Agent 6-Category Token Cost Breakdown</strong> (<code>' + esc(suite.model) + '</code>):' +
        '<div class="cost-pills">' +
        '<span class="pill">Audio Out ($64/1M): <strong>' + fmtUsd(cb.usd.audioOutput) + '</strong> (' + Number(cb.tokens.audioOutput || 0).toLocaleString() + ' tok)</span>' +
        '<span class="pill">Text Out ($24/1M): <strong>' + fmtUsd(cb.usd.textOutput) + '</strong> (' + Number(cb.tokens.textOutput || 0).toLocaleString() + ' tok)</span>' +
        '<span class="pill">Audio In ($32/1M): <strong>' + fmtUsd(cb.usd.audioInput) + '</strong> (' + Number(cb.tokens.audioInput || 0).toLocaleString() + ' tok)</span>' +
        '<span class="pill">Text In ($4/1M): <strong>' + fmtUsd(cb.usd.textInput) + '</strong> (' + Number(cb.tokens.textInput || 0).toLocaleString() + ' tok)</span>' +
        '<span class="pill">Cached Text ($0.4/1M): <strong>' + fmtUsd(cb.usd.cachedTextInput) + '</strong> (' + Number(cb.tokens.cachedTextInput || 0).toLocaleString() + ' tok)</span>' +
        '<span class="pill">Cached Audio ($0.4/1M): <strong>' + fmtUsd(cb.usd.cachedAudioInput) + '</strong> (' + Number(cb.tokens.cachedAudioInput || 0).toLocaleString() + ' tok)</span>' +
        '</div></div>';

      html += '<div class="toolbar">' +
        '<input id="searchInput" class="search" type="search" placeholder="Filter by Case ID (e.g. TC-03, HR-01), keyword, or tool name..." value="' + esc(searchQuery) + '" />' +
        '<span class="muted">Showing ' + filtered.length + " / " + suite.cases.length + " cases (" + filtered.reduce((s, c) => s + c.repeats.length, 0) + " audio samples)</span>" +
        "</div>";

      for (const c of filtered) {
        const s = c.summary || {};
        html += '<section class="case-card" id="' + esc(c.id) + '">' +
          '<div class="case-head">' +
            '<div>' +
              '<h2 class="case-title">' + esc(c.id) + ' · ' + esc(c.title) + '</h2>' +
              '<div class="case-meta">' +
                '<span class="pill ' + (c.origin === "derived" ? "amber" : "blue") + '">' + esc(c.origin) + '</span>' +
                '<span class="pill">' + esc(c.promptLabel) + '</span>' +
                '<span>3-Call: <strong>' + Number(s.conversationMinutesTotal || 0).toFixed(2) + ' min</strong></span>' +
                '<span>Agent: <strong>' + fmtUsd(s.agentTotalUsd) + '</strong> (' + fmtUsd(s.agentWeightedUsdPerMin) + '/min)</span>' +
                '<span>Latency med: <strong>' + (s.firstAudioLatencyMs && s.firstAudioLatencyMs.median !== null ? s.firstAudioLatencyMs.median + " ms" : "N/A") + '</strong></span>' +
                '<span>Source: <code>' + esc(c.sourceId) + '</code> (' + esc(c.videoRange) + ')</span>' +
              '</div>' +
            '</div>' +
            '<div>' + c.mountedTools.map((t) => '<span class="tool-chip">' + esc(t) + '</span>').join("") + '</div>' +
          '</div>';

        html += '<div class="repeats-grid">';
        for (const r of c.repeats) {
          const toolBadges = r.toolCalls.length
            ? r.toolCalls.map((tc) => '<span class="tool-chip">' + esc(tc.name) + '</span>').join("")
            : '<span class="muted">No tool calls</span>';
          html += '<div class="repeat-box" id="' + esc(r.id) + '">' +
            '<div class="repeat-top">' +
              '<strong>' + esc(r.id) + ' (' + r.durationSec + 's · ' + r.turnCount + ' turns)</strong>' +
              '<a href="' + esc(r.audioUrl) + '" download="' + esc(r.id) + '.wav" style="font-size:12px;">Download WAV</a>' +
            '</div>' +
            '<div class="repeat-stats">' +
              'Agent: <strong>' + fmtUsd(r.agentTotalUsd) + '</strong> (' + fmtUsd(r.agentUsdPerMin) + '/min)' +
              (r.customerTotalUsd !== null ? ' · Cust: ' + fmtUsd(r.customerTotalUsd) : '') +
              (r.postProcess ? ' · ' + r.postProcess.sampleRateHz + 'Hz · ' + r.postProcess.snrDb + 'dB · ' + r.postProcess.mouseClicksAdded + ' clicks' : '') +
            '</div>' +
            '<audio controls preload="none" src="' + esc(r.audioUrl) + '"></audio>' +
            '<div>' + toolBadges + '</div>' +
            '<details><summary>Transcript &amp; Tool Calls (' + r.turns.length + ' turns)</summary>' +
              (r.greetingTranscript ? '<div class="turn-item"><span class="spk-a">Agent (Greeting):</span> ' + esc(r.greetingTranscript) + '</div>' : '') +
              r.turns.map((t) =>
                '<div class="turn-item">' +
                  '<div><span class="spk-u">Customer T' + t.turnIndex + ':</span> ' + esc(t.userText) + '</div>' +
                  '<div><span class="spk-a">Agent T' + t.turnIndex + ':</span> ' + esc(t.assistantText) +
                    (t.firstAudioLatencyMs !== null ? ' <span class="muted">(' + t.firstAudioLatencyMs + ' ms)</span>' : '') +
                    (t.bargeInStopLatencyMs !== null ? ' <span class="pill green">Barge-in stop: ' + t.bargeInStopLatencyMs + ' ms</span>' : '') +
                  '</div>' +
                '</div>'
              ).join("") +
              (r.toolCalls.length ? '<pre>' + esc(JSON.stringify(r.toolCalls, null, 2)) + '</pre>' : '') +
            '</details>' +
          '</div>';
        }
        html += '</div>';

        const vl = c.voiceLiveSettings || {};
        const cs = c.customerSetup || {};
        const toolDetailRows = (c.mountedToolDetails || []).map((td) => {
          const pStr = Object.entries(td.parameters || {}).map(([k, v]) =>
            '<code>' + esc(k) + (v.required ? '*' : '') + '</code> (' + esc(v.type) + '): ' + esc(v.description)
          ).join('<br>');
          return '<tr><td><code>' + esc(td.name) + '</code></td><td>' + esc(td.description) + '</td><td>' + (pStr || 'None') + '</td><td>' + esc(td.mockBehaviorSummary) + '</td></tr>';
        }).join("");

        let customerPanelHtml = "";
        if (cs.mode === "dual-voicelive") {
          customerPanelHtml =
            '<details><summary>Customer Setup (Voice Live Simulator · ' + esc(cs.model) + ' + ' + esc(cs.voiceName) + ')</summary>' +
            '<div class="case-meta" style="margin-top:8px;">' +
              '<span class="pill">Model: <code>' + esc(cs.model) + '</code></span>' +
              '<span class="pill">TTS Voice: <code>' + esc(cs.voiceName) + '</code></span>' +
              '<span class="pill">Max Turns: <strong>' + esc(cs.maxTurns) + '</strong></span>' +
              '<span class="pill">Control Tool: <code>' + esc(cs.controlTool) + '</code></span>' +
              (cs.bargeInAfterGreetingMs ? '<span class="pill amber">Barge-in Greeting: +' + cs.bargeInAfterGreetingMs + 'ms</span>' : '') +
              (cs.bargeInAfterTurn1Ms ? '<span class="pill amber">Barge-in Turn 1: +' + cs.bargeInAfterTurn1Ms + 'ms</span>' : '') +
            '</div>' +
            '<div style="margin-top:8px;"><strong>Customer Persona Prompt:</strong></div>' +
            '<pre>' + esc(cs.personaPrompt) + '</pre>' +
            '<div style="margin-top:8px;" class="muted"><strong>+ Global Customer Suffix:</strong> ' + esc(DATA.globalSuffixes.customer) + '</div>' +
            '</details>';
        } else {
          const clipRows = (cs.clips || []).map((cl) =>
            '<tr>' +
              '<td style="white-space:nowrap;"><strong>T' + cl.turnIndex + '</strong><br><span class="muted">' + (cl.durationMs / 1000).toFixed(2) + 's' + (cl.pauseMs ? ' · pause ' + cl.pauseMs + 'ms' : '') + '</span></td>' +
              '<td>' + esc(cl.text) + '<br><span class="muted" style="font-size:11px;">' + esc(cl.originClip) + '</span></td>' +
              '<td style="min-width:220px;"><audio controls preload="none" src="' + esc(cl.audioUrl) + '" style="margin:0;"></audio></td>' +
            '</tr>'
          ).join("");
          customerPanelHtml =
            '<details><summary>Customer Input (Real Human Recording · ' + (cs.clips ? cs.clips.length : 0) + ' clipped turns + Script)</summary>' +
            '<div class="case-meta" style="margin-top:8px;">' +
              '<span class="pill blue">' + esc(cs.audioMode) + '</span>' +
              '<span>Source: <code>' + esc(cs.sourceId) + '</code></span>' +
            '</div>' +
            '<p class="muted" style="font-size:12px;margin:6px 0 8px;">' + esc(cs.note) + '</p>' +
            '<table><thead><tr><th>Turn</th><th>Human Recording Script &amp; Source Timestamp</th><th>Raw Human Clip (24 kHz)</th></tr></thead><tbody>' + clipRows + '</tbody></table>' +
            '</details>';
        }

        html +=
          '<details><summary>Voice Live Settings (Model / Voice / VAD / Post-Process)</summary>' +
            '<table><tbody>' +
              '<tr><th>Runner Mode</th><td><code>' + esc(vl.runnerMode) + '</code></td><th>API Version / Region</th><td><code>' + esc(vl.apiVersion) + '</code> · <code>' + esc(vl.region) + '</code></td></tr>' +
              '<tr><th>Agent Model</th><td><code>' + esc(vl.model) + '</code></td><th>Agent TTS Voice</th><td><code>' + esc(vl.voiceName) + '</code></td></tr>' +
              '<tr><th>Turn Detection (VAD)</th><td><code>' + esc(vl.vadType) + '</code> (silence=' + esc(vl.silenceDurationInMs) + 'ms, EOU=' + esc(vl.eouModel || 'none') + ')</td><th>Input PCM Format</th><td>PCM16 · ' + esc(vl.inputSampleRateHz) + ' Hz mono</td></tr>' +
              '<tr><th>Audio Post-Process</th><td colspan="3">' + esc(vl.postProcessSummary) + '</td></tr>' +
            '</tbody></table>' +
          '</details>' +
          '<details><summary>Agent Prompt (' + esc(c.promptLabel) + ') &amp; Mounted Tools (' + (c.mountedToolDetails ? c.mountedToolDetails.length : 0) + ')</summary>' +
            '<div style="margin-top:8px;"><strong>Proactive Greeting:</strong> ' + esc(c.proactiveGreeting) + '</div>' +
            '<div style="margin-top:8px;"><strong>Agent System Prompt:</strong></div>' +
            '<pre>' + esc(c.agentPrompt) + '</pre>' +
            '<div style="margin-top:6px;" class="muted"><strong>+ Global Agent Suffix:</strong> ' + esc(DATA.globalSuffixes.agent) + '</div>' +
            '<div style="margin-top:10px;"><strong>Mounted Mock Tools (<code>toolChoice: "auto"</code>):</strong></div>' +
            '<table><thead><tr><th>Tool</th><th>Description</th><th>Parameters (* required)</th><th>Mock Return Behavior</th></tr></thead><tbody>' + toolDetailRows + '</tbody></table>' +
          '</details>' +
          customerPanelHtml;
        html += '</section>';
      }

      document.getElementById("app").innerHTML = html;
      const inp = document.getElementById("searchInput");
      if (inp) {
        inp.addEventListener("input", (e) => {
          searchQuery = e.target.value;
          render();
          const fresh = document.getElementById("searchInput");
          if (fresh) { fresh.focus(); fresh.setSelectionRange(fresh.value.length, fresh.value.length); }
        });
      }
      wireExclusiveAudio();
    }

    function renderPromptsAndTools() {
      let html = '<div class="ref-card"><h2>Global Runner Prompt Suffixes</h2>' +
        '<p><strong>Agent Session Global Suffix:</strong></p><pre>' + esc(DATA.globalSuffixes.agent) + '</pre>' +
        '<p style="margin-top:12px;"><strong>Customer Simulator Global Suffix (Dual Suite):</strong></p><pre>' + esc(DATA.globalSuffixes.customer) + '</pre>' +
        '<p class="muted" style="margin-top:10px;">Customer simulator also mounts <code>finish_conversation(reason?)</code> to end the call once all goals are covered.</p></div>';

      html += '<div class="ref-card"><h2>Agent Mock Tools Catalog (' + DATA.tools.length + ' Deterministic Business Tools)</h2>' +
        '<table><thead><tr><th>Tool Name</th><th>Description</th><th>Parameters (* required)</th><th>Mock Return Behavior</th></tr></thead><tbody>' +
        DATA.tools.map((t) => {
          const params = Object.entries(t.parameters).map(([k, v]) =>
            '<code>' + esc(k) + (v.required ? '*' : '') + '</code> (' + esc(v.type) + '): ' + esc(v.description)
          ).join('<br>');
          return '<tr><td><code>' + esc(t.name) + '</code></td><td>' + esc(t.description) + '</td><td>' + (params || "None") + '</td><td>' + esc(t.mockBehaviorSummary) + '</td></tr>';
        }).join("") +
        '</tbody></table></div>';

      html += '<div class="ref-card"><h2>Agent System Prompts (Suite 1: TC-01–TC-13)</h2>' +
        DATA.suites.dual.prompts.map((p) =>
          '<div style="margin-top:14px;"><strong>' + esc(p.label) + '</strong> · Cases: <code>' + esc(p.caseIds.join(", ")) + '</code> · Tools: ' +
          p.tools.map((t) => '<span class="tool-chip">' + esc(t) + '</span>').join("") +
          '<pre>' + esc(p.text) + '</pre></div>'
        ).join("") + '</div>';

      document.getElementById("app").innerHTML = html;
    }

    function render() {
      renderTabs();
      if (activeTab === "prompts") renderPromptsAndTools();
      else renderSuite(DATA.suites[activeTab]);
    }

    function applyHashNavigation() {
      const raw = (location.hash || "").replace(/^#/, "");
      if (!raw || !DATA) return;
      if (raw === "prompts" || raw === "tools") {
        activeTab = "prompts";
        render();
        return;
      }
      if (raw.startsWith("HR-")) activeTab = "human";
      else if (raw.startsWith("TC-")) activeTab = "dual";
      render();
      const target = document.getElementById(raw);
      if (target) {
        target.classList.add("focused");
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }

    fetch("player-data.json")
      .then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then((d) => {
        DATA = d;
        render();
        applyHashNavigation();
        window.addEventListener("hashchange", applyHashNavigation);
      })
      .catch((err) => {
        document.getElementById("app").innerHTML =
          '<div class="ref-card"><strong>Failed to load player-data.json:</strong> ' + esc(err.message) +
          '<br><span class="muted">If opening locally via file://, run a local HTTP server (e.g. <code>python -m http.server 8080</code>) or open the GitHub Pages URL.</span></div>';
      });
  </script>
</body>
</html>
`;
}

function main() {
  const root = process.cwd();
  const dualSuite = buildSuitePayload(root, {
    id: "dual",
    name: "Suite 1: Dual Voice Live",
    subtitle: "Agent (gpt-realtime-2.1 + Xiaoke HD Flash) vs Customer (gpt-realtime-mini + Yunjie HD Flash)",
    runId: "tianrun_dual_v2_yunjie_20261209",
    casesRel: "cases/tianrun_cases.json",
    audioDirRel: "audio/dual-voicelive",
    reportRel: "docs/comparison_report.md",
  });
  const humanSuite = buildSuitePayload(root, {
    id: "human",
    name: "Suite 2: Voice Live vs Human Recording",
    subtitle: "Agent (gpt-realtime-2.1 + Xiaoke HD Flash) vs Real Human Customer Clipped Audio",
    runId: "human_recording_20261209",
    casesRel: "cases/human_recording_cases.json",
    audioDirRel: "audio/human-recording",
    reportRel: "docs/human_recording_report.md",
  });

  const payload = {
    generatedAtIso: new Date().toISOString(),
    globalSuffixes: {
      agent: AGENT_GLOBAL_SUFFIX,
      customer: CUSTOMER_GLOBAL_SUFFIX,
    },
    tools: getToolCatalogDocs(),
    suites: {
      dual: dualSuite,
      human: humanSuite,
    },
  };

  writeFileSync(join(root, "player-data.json"), JSON.stringify(payload, null, 2), "utf-8");
  writeFileSync(join(root, "index.html"), buildHtml(), "utf-8");
  writeFileSync(join(root, ".nojekyll"), "", "utf-8");
  console.log(
    `[build:player] Generated index.html, player-data.json (${dualSuite.cases.length} dual + ${humanSuite.cases.length} human cases, 60 audio links), and .nojekyll`,
  );
}

main();
