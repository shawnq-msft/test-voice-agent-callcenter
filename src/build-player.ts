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
  <title>Azure Voice Live Call-Center Benchmark Player</title>
  <style>
    :root {
      --bg: #0b1020;
      --surface: #11182b;
      --surface-2: #17213a;
      --surface-hover: #1d2a4a;
      --border: #243356;
      --text: #e6edf7;
      --muted: #8fa1c2;
      --accent: #4ea1ff;
      --accent-soft: rgba(78, 161, 255, 0.15);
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
      line-height: 1.5;
    }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    code { font-family: Consolas, "Courier New", monospace; font-size: 0.92em; }

    /* Compact sticky top bar */
    .topbar {
      position: sticky; top: 0; z-index: 20;
      background: rgba(11, 16, 32, 0.94); backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--border);
      padding: 10px 20px;
    }
    .topbar-inner {
      max-width: 1400px; margin: 0 auto;
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;
    }
    .brand { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
    .brand h1 { margin: 0; font-size: 16px; font-weight: 700; }
    .brand .tag {
      font-size: 11.5px; color: var(--muted);
      padding: 2px 8px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface);
    }
    .kpi-strip {
      display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 12.5px;
    }
    .kpi-chip {
      padding: 4px 10px; border-radius: 8px; background: var(--surface); border: 1px solid var(--border);
      color: var(--muted);
    }
    .kpi-chip strong { color: var(--text); }
    .kpi-chip.hi { border-color: rgba(61, 220, 151, 0.45); background: var(--green-soft); }
    .kpi-chip.hi strong { color: var(--green); }
    .top-actions { display: flex; gap: 6px; flex-wrap: wrap; }
    .btn {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 5px 11px; border-radius: 7px; border: 1px solid var(--border);
      background: var(--surface); color: var(--text); font-size: 12.5px; cursor: pointer;
    }
    .btn:hover { background: var(--surface-hover); text-decoration: none; }
    .btn.primary { background: var(--accent-soft); border-color: var(--accent); color: #fff; }

    /* Master-detail shell */
    .shell {
      max-width: 1400px; margin: 0 auto; padding: 16px 20px 48px;
      display: grid; grid-template-columns: 310px minmax(0, 1fr); gap: 18px; align-items: start;
    }
    @media (max-width: 900px) {
      .shell { grid-template-columns: 1fr; }
      .sidebar { position: static !important; max-height: none !important; }
    }

    /* Left sidebar */
    .sidebar {
      position: sticky; top: 64px; max-height: calc(100vh - 82px); overflow-y: auto;
      background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 12px;
    }
    .sidebar-controls { display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px; }
    .search {
      width: 100%; padding: 7px 10px; border-radius: 7px; border: 1px solid var(--border);
      background: var(--bg); color: var(--text); font-size: 13px;
    }
    .filter-pills { display: flex; gap: 5px; }
    .fpill {
      flex: 1; padding: 5px 6px; border-radius: 7px; border: 1px solid var(--border);
      background: var(--bg); color: var(--muted); font-size: 12px; font-weight: 600; cursor: pointer; text-align: center;
    }
    .fpill.active { background: var(--accent-soft); border-color: var(--accent); color: var(--text); }
    .group-label {
      font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
      color: var(--muted); padding: 10px 6px 5px; display: flex; justify-content: space-between;
    }
    .case-row {
      display: block; width: 100%; text-align: left; border: 1px solid transparent;
      background: transparent; color: var(--text); border-radius: 8px; padding: 8px 10px;
      cursor: pointer; margin-bottom: 3px; transition: background 0.12s;
    }
    .case-row:hover { background: var(--surface-2); }
    .case-row.active { background: var(--accent-soft); border-color: var(--accent); }
    .case-row-top { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: 13px; }
    .case-row-id { font-weight: 700; }
    .case-row-price { font-size: 11.5px; color: var(--green); font-family: Consolas, monospace; }
    .case-row-title {
      font-size: 12px; color: var(--muted); margin-top: 2px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }

    /* Right focused pane */
    .detail-pane {
      background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px;
      min-width: 0;
    }
    .detail-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .detail-title { margin: 0; font-size: 18px; font-weight: 700; }
    .detail-sub { font-size: 12.5px; color: var(--muted); margin-top: 5px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .pill {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 2px 8px; border-radius: 999px; font-size: 11.5px;
      background: var(--surface-2); border: 1px solid var(--border); color: var(--text);
    }
    .pill.blue { background: var(--accent-soft); border-color: rgba(78,161,255,0.45); color: var(--accent); }
    .pill.green { background: var(--green-soft); border-color: rgba(61,220,151,0.45); color: var(--green); }
    .pill.amber { background: var(--amber-soft); border-color: rgba(245,185,66,0.45); color: var(--amber); }
    .tool-chip {
      display: inline-flex; align-items: center; font-family: Consolas, monospace; font-size: 11.5px;
      padding: 3px 8px; border-radius: 6px; margin: 2px 4px 2px 0; cursor: pointer;
      background: rgba(181, 139, 255, 0.14); border: 1px solid rgba(181, 139, 255, 0.4); color: var(--purple);
    }
    .tool-chip:hover { background: rgba(181, 139, 255, 0.25); }

    /* Single focused audio player box */
    .player-card {
      margin-top: 16px; padding: 14px 16px; border-radius: 10px;
      background: var(--surface-2); border: 1px solid var(--border);
    }
    .player-top {
      display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px;
      margin-bottom: 10px;
    }
    .repeat-pills { display: flex; gap: 6px; flex-wrap: wrap; }
    .rpill {
      padding: 5px 12px; border-radius: 7px; border: 1px solid var(--border);
      background: var(--surface); color: var(--muted); font-size: 12.5px; font-weight: 600; cursor: pointer;
    }
    .rpill.active { background: var(--green-soft); border-color: var(--green); color: var(--green); }
    .player-stats { font-size: 12.5px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
    .player-stats strong { color: var(--text); }
    audio { width: 100%; height: 40px; border-radius: 6px; display: block; }
    .player-foot {
      margin-top: 8px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 8px;
      font-size: 12px; color: var(--muted);
    }

    /* Sub-tabs inside detail pane */
    .subtabs {
      display: flex; gap: 6px; flex-wrap: wrap;
      margin-top: 18px; border-bottom: 1px solid var(--border); padding-bottom: 8px;
    }
    .subtab {
      padding: 6px 13px; border-radius: 7px; border: 1px solid transparent;
      background: transparent; color: var(--muted); font-size: 13px; font-weight: 600; cursor: pointer;
    }
    .subtab:hover { background: var(--surface-2); color: var(--text); }
    .subtab.active { background: var(--accent-soft); border-color: var(--accent); color: var(--text); }
    .subpanel { margin-top: 14px; }

    /* Chat transcript bubbles */
    .chat-list { display: flex; flex-direction: column; gap: 10px; }
    .msg {
      padding: 10px 13px; border-radius: 10px; font-size: 13.5px; max-width: 92%;
      border: 1px solid var(--border);
    }
    .msg.agent { align-self: flex-start; background: #142238; border-color: rgba(61, 220, 151, 0.3); }
    .msg.user { align-self: flex-end; background: #211f35; border-color: rgba(245, 185, 66, 0.3); }
    .msg-head { font-size: 11.5px; color: var(--muted); margin-bottom: 4px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .msg-head .who-a { color: var(--green); font-weight: 700; }
    .msg-head .who-u { color: var(--amber); font-weight: 700; }
    .msg-body { white-space: pre-wrap; word-break: break-word; }

    pre {
      white-space: pre-wrap; word-break: break-word; background: #0a0f1d; padding: 12px 14px;
      border-radius: 8px; border: 1px solid var(--border); font-size: 12.5px; color: #dbe6f7;
      margin: 8px 0 0; font-family: Consolas, "Courier New", monospace;
    }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; margin-top: 8px; }
    th, td { border: 1px solid var(--border); padding: 7px 10px; text-align: left; vertical-align: top; }
    th { background: var(--surface-2); color: var(--muted); font-weight: 600; }
    details {
      margin-top: 10px; background: rgba(11, 16, 32, 0.5); border: 1px solid var(--border);
      border-radius: 8px; padding: 8px 12px; font-size: 12.5px;
    }
    summary { cursor: pointer; font-weight: 600; color: var(--accent); user-select: none; }
    .muted { color: var(--muted); }

    /* Modal for Global Settings / Cost / All Mock Tools */
    .modal-backdrop {
      position: fixed; inset: 0; z-index: 50; background: rgba(5, 8, 18, 0.72);
      display: none; align-items: center; justify-content: center; padding: 20px;
    }
    .modal-backdrop.open { display: flex; }
    .modal {
      width: min(920px, 100%); max-height: 86vh; overflow-y: auto;
      background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px;
    }
    .modal-head {
      display: flex; justify-content: space-between; align-items: center;
      border-bottom: 1px solid var(--border); padding-bottom: 10px; margin-bottom: 14px;
    }
    .modal-head h2 { margin: 0; font-size: 17px; }

    /* Live "Let me test" button & call modal */
    .btn.live-cta {
      background: linear-gradient(135deg, rgba(61, 220, 151, 0.22), rgba(78, 161, 255, 0.2));
      border-color: var(--green); color: #fff; font-weight: 700; padding: 6px 14px;
    }
    .btn.live-cta:hover { background: linear-gradient(135deg, rgba(61, 220, 151, 0.34), rgba(78, 161, 255, 0.32)); }
    .btn.danger { background: rgba(244, 88, 102, 0.18); border-color: #f45866; color: #ff8e99; font-weight: 600; }
    .btn.danger:hover { background: rgba(244, 88, 102, 0.3); }
    .live-bar {
      display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
      padding: 12px; border-radius: 9px; background: var(--surface-2); border: 1px solid var(--border);
      margin-bottom: 12px;
    }
    .dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; background: var(--muted); }
    .dot.ok { background: var(--green); box-shadow: 0 0 8px var(--green); }
    .dot.warn { background: var(--amber); }
    .dot.live { background: #f45866; box-shadow: 0 0 8px #f45866; }
    .meter-wrap {
      flex: 1; min-width: 110px; height: 8px; border-radius: 999px;
      background: var(--bg); border: 1px solid var(--border); overflow: hidden;
    }
    .meter-fill { height: 100%; width: 0%; background: linear-gradient(90deg, var(--green), var(--accent)); transition: width 60ms linear; }
    .live-feed {
      min-height: 210px; max-height: 360px; overflow-y: auto;
      padding: 12px; border-radius: 9px; background: #0a0f1d; border: 1px solid var(--border);
      display: flex; flex-direction: column; gap: 8px;
    }
    .live-sys { font-size: 12px; color: var(--muted); text-align: center; padding: 3px 0; }
    .proxy-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; font-size: 12.5px; }
    .proxy-input {
      flex: 1; min-width: 240px; padding: 6px 10px; border-radius: 7px;
      border: 1px solid var(--border); background: var(--bg); color: var(--text);
      font-family: Consolas, monospace; font-size: 12px;
    }
  </style>
</head>
<body>
  <div class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <h1>Azure Voice Live Benchmark</h1>
        <span class="tag" id="suiteTag">Human Recording Suite</span>
      </div>
      <div class="kpi-strip" id="kpiStrip"></div>
      <div class="top-actions">
        <button class="btn" id="btnSettings">⚙ Settings &amp; Cost</button>
        <button class="btn" id="btnTools">🔧 Mock Tools</button>
        <a class="btn" id="btnMdReport" href="https://github.com/shawnq-msft/test-voice-agent-callcenter/blob/main/docs/human_recording_report.md" target="_blank" rel="noopener">📄 MD Report</a>
        <a class="btn" href="https://github.com/shawnq-msft/test-voice-agent-callcenter" target="_blank" rel="noopener">GitHub</a>
      </div>
    </div>
  </div>

  <div class="shell">
    <aside class="sidebar">
      <div class="sidebar-controls">
        <input id="searchInput" class="search" type="search" placeholder="搜索用例 / 工具 / 关键词..." />
        <div class="filter-pills">
          <button class="fpill active" data-filter="all">全部 (20)</button>
          <button class="fpill" data-filter="human">Human (7)</button>
          <button class="fpill" data-filter="dual">Dual (13)</button>
        </div>
      </div>
      <div id="caseList">Loading...</div>
    </aside>

    <main class="detail-pane" id="detailPane">
      <p class="muted">Loading benchmark data...</p>
    </main>
  </div>

  <div class="modal-backdrop" id="modalBackdrop">
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-head">
        <h2 id="modalTitle">Details</h2>
        <button class="btn" id="btnCloseModal">✕ 关闭</button>
      </div>
      <div id="modalBody"></div>
    </div>
  </div>

  <script>
    let DATA = null;
    let listFilter = "all";
    let searchQuery = "";
    let activeSuiteId = "human"; // Default: HR suite on top
    let activeCaseId = "HR-01";
    let activeRepeatIndex = 1;
    let activeSubTab = "transcript"; // transcript | prompt | customer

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

    function shortTitle(title) {
      return String(title || "").replace(/^\[[^\]]+\]\s*/, "");
    }

    function getActiveSuiteAndCase() {
      const suite = DATA.suites[activeSuiteId] || DATA.suites.human;
      const tc = suite.cases.find((c) => c.id === activeCaseId) || suite.cases[0];
      activeCaseId = tc.id;
      const rep = tc.repeats.find((r) => r.repeatIndex === activeRepeatIndex) || tc.repeats[0];
      activeRepeatIndex = rep.repeatIndex;
      return { suite, tc, rep };
    }

    function renderTopBar(suite) {
      const ap = suite.agentPricing || {};
      const lat = suite.overallFirstAudioLatencyMs || {};
      document.getElementById("suiteTag").textContent =
        suite.id === "human" ? "Suite: Human Recording (21 calls)" : "Suite: Dual Voice Live (39 calls)";
      document.getElementById("btnMdReport").href =
        "https://github.com/shawnq-msft/test-voice-agent-callcenter/blob/main/" + suite.reportUrl;

      const chips = [
        '<span class="kpi-chip">时长 <strong>' + Number(suite.totalConversationMinutes).toFixed(1) + ' min</strong></span>',
        '<span class="kpi-chip hi">Agent 总价 <strong>' + fmtUsd(ap.totalUsd) + '</strong></span>',
        '<span class="kpi-chip hi">Agent 单价 <strong>' + fmtUsd(ap.weightedUsdPerMin) + '/min</strong></span>',
        '<span class="kpi-chip">首包延迟 <strong>' + (lat.median ?? "N/A") + ' ms</strong></span>',
      ];
      if (suite.customerModel) {
        chips.push('<span class="kpi-chip">客户模拟 <strong>' + fmtUsd(suite.customerSimulatorPricing && suite.customerSimulatorPricing.totalUsd) + '</strong></span>');
      }
      document.getElementById("kpiStrip").innerHTML = chips.join("");
    }

    function renderSidebar() {
      const q = searchQuery.trim().toLowerCase();
      const match = (c) => {
        if (!q) return true;
        return (
          c.id.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          c.mountedTools.some((t) => t.toLowerCase().includes(q))
        );
      };

      // HR suite strictly on top, Dual suite below
      const groups = [];
      if (listFilter === "all" || listFilter === "human") {
        groups.push({ suiteId: "human", label: "Human Recording (HR)", cases: DATA.suites.human.cases.filter(match) });
      }
      if (listFilter === "all" || listFilter === "dual") {
        groups.push({ suiteId: "dual", label: "Dual Voice Live (TC)", cases: DATA.suites.dual.cases.filter(match) });
      }

      let html = "";
      for (const g of groups) {
        if (!g.cases.length) continue;
        html += '<div class="group-label"><span>' + esc(g.label) + '</span><span>' + g.cases.length + '</span></div>';
        for (const c of g.cases) {
          const isActive = c.id === activeCaseId && g.suiteId === activeSuiteId;
          const rate = c.summary && c.summary.agentWeightedUsdPerMin;
          html +=
            '<button class="case-row ' + (isActive ? "active" : "") + '" data-suite="' + g.suiteId + '" data-case="' + esc(c.id) + '">' +
              '<div class="case-row-top">' +
                '<span class="case-row-id">' + esc(c.id) + '</span>' +
                '<span class="case-row-price">' + (rate ? fmtUsd(rate) + '/m' : '') + '</span>' +
              '</div>' +
              '<div class="case-row-title" title="' + esc(c.title) + '">' + esc(shortTitle(c.title)) + '</div>' +
            '</button>';
        }
      }
      if (!html) html = '<p class="muted" style="padding:10px;">无匹配用例</p>';
      document.getElementById("caseList").innerHTML = html;

      document.querySelectorAll(".case-row").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeSuiteId = btn.getAttribute("data-suite");
          activeCaseId = btn.getAttribute("data-case");
          activeRepeatIndex = 1;
          history.replaceState(null, "", "#" + activeCaseId + "_r1");
          render();
        });
      });
    }

    function renderDetail(suite, tc, rep) {
      const s = tc.summary || {};
      const cs = tc.customerSetup || {};
      const latMed = s.firstAudioLatencyMs && s.firstAudioLatencyMs.median !== null ? s.firstAudioLatencyMs.median + " ms" : "N/A";
      const bargeMed = s.bargeInStopLatencyMs && s.bargeInStopLatencyMs.median !== null ? s.bargeInStopLatencyMs.median + " ms" : null;

      let html =
        '<div class="detail-header">' +
          '<div>' +
            '<h2 class="detail-title">' + esc(tc.id) + ' · ' + esc(shortTitle(tc.title)) + '</h2>' +
            '<div class="detail-sub">' +
              '<span class="pill ' + (tc.origin === "derived" ? "amber" : "blue") + '">' + esc(tc.origin) + '</span>' +
              '<span class="pill">' + esc(tc.promptLabel) + '</span>' +
              '<span>3通合计 <strong>' + Number(s.conversationMinutesTotal || 0).toFixed(2) + ' min</strong></span>' +
              '<span>Agent <strong>' + fmtUsd(s.agentTotalUsd) + '</strong> (' + fmtUsd(s.agentWeightedUsdPerMin) + '/min)</span>' +
              '<span>首包延迟 <strong>' + esc(latMed) + '</strong></span>' +
              (bargeMed ? '<span class="pill green">强打断 ' + esc(bargeMed) + '</span>' : '') +
            '</div>' +
          '</div>' +
          '<div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;">' +
            '<button class="btn live-cta" id="btnLetMeTest">🎙 Let me test</button>' +
            '<div>' + tc.mountedTools.map((t) => '<button class="tool-chip" data-tool="' + esc(t) + '" title="点击查看工具定义">🔧 ' + esc(t) + '</button>').join("") + '</div>' +
          '</div>' +
        '</div>';

      // Focused Single Audio Player Card with r1/r2/r3 selector
      const calledToolBadges = rep.toolCalls.length
        ? rep.toolCalls.map((x) => '<span class="tool-chip" data-tool="' + esc(x.name) + '">' + esc(x.name) + '</span>').join("")
        : '<span class="muted">本通未触发工具</span>';

      html +=
        '<div class="player-card" id="' + esc(rep.id) + '">' +
          '<div class="player-top">' +
            '<div class="repeat-pills">' +
              tc.repeats.map((r) =>
                '<button class="rpill ' + (r.repeatIndex === rep.repeatIndex ? "active" : "") + '" data-rep="' + r.repeatIndex + '">Repeat #' + r.repeatIndex + ' (' + r.durationSec + 's)</button>'
              ).join("") +
            '</div>' +
            '<div class="player-stats">' +
              '<span>Agent: <strong>' + fmtUsd(rep.agentTotalUsd) + '</strong> (' + fmtUsd(rep.agentUsdPerMin) + '/min)</span>' +
              (rep.customerTotalUsd !== null ? '<span>客户模拟: ' + fmtUsd(rep.customerTotalUsd) + '</span>' : '') +
              '<a class="btn" href="' + esc(rep.audioUrl) + '" download="' + esc(rep.id) + '.wav">⬇ 下载 WAV</a>' +
            '</div>' +
          '</div>' +
          '<audio controls preload="none" src="' + esc(rep.audioUrl) + '"></audio>' +
          '<div class="player-foot">' +
            '<div>已调用工具：' + calledToolBadges + '</div>' +
            '<div>16 kHz Mono · ' + (rep.postProcess ? rep.postProcess.snrDb + ' dB · ' + rep.postProcess.mouseClicksAdded + ' clicks' : '') + ' · 原声基准：' + esc(tc.videoBaseline) + '</div>' +
          '</div>' +
        '</div>';

      // 3 clean sub-tabs
      const custTabLabel = cs.mode === "human-recording"
        ? "Customer 真实原声 & 台词 (" + (cs.clips ? cs.clips.length : 0) + " 段)"
        : "Customer TTS & Persona Prompt";
      html +=
        '<div class="subtabs">' +
          '<button class="subtab ' + (activeSubTab === "transcript" ? "active" : "") + '" data-sub="transcript">对话转写 (' + rep.turns.length + ' 轮)</button>' +
          '<button class="subtab ' + (activeSubTab === "prompt" ? "active" : "") + '" data-sub="prompt">Agent Prompt &amp; Tools (' + tc.mountedTools.length + ')</button>' +
          '<button class="subtab ' + (activeSubTab === "customer" ? "active" : "") + '" data-sub="customer">' + esc(custTabLabel) + '</button>' +
        '</div>' +
        '<div class="subpanel" id="subpanel"></div>';

      document.getElementById("detailPane").innerHTML = html;

      // Render active subpanel
      const sp = document.getElementById("subpanel");
      if (activeSubTab === "transcript") {
        let thtml = '<div class="chat-list">';
        if (rep.greetingTranscript) {
          thtml +=
            '<div class="msg agent">' +
              '<div class="msg-head"><span class="who-a">Agent (开场白)</span></div>' +
              '<div class="msg-body">' + esc(rep.greetingTranscript) + '</div>' +
            '</div>';
        }
        for (const t of rep.turns) {
          thtml +=
            '<div class="msg user">' +
              '<div class="msg-head"><span class="who-u">' + (cs.mode === "human-recording" ? "Human" : "Customer") + ' T' + t.turnIndex + '</span>' +
              (t.prematureBargeIn ? '<span class="pill amber">句中停顿触发抢话</span>' : '') + '</div>' +
              '<div class="msg-body">' + esc(t.userText) + '</div>' +
            '</div>' +
            '<div class="msg agent">' +
              '<div class="msg-head"><span class="who-a">Agent T' + t.turnIndex + '</span>' +
              (t.firstAudioLatencyMs !== null ? '<span>首包 ' + t.firstAudioLatencyMs + ' ms</span>' : '') +
              (t.bargeInStopLatencyMs !== null ? '<span class="pill green">打断停播 ' + t.bargeInStopLatencyMs + ' ms</span>' : '') +
              '</div>' +
              '<div class="msg-body">' + esc(t.assistantText || "(无语音输出)") + '</div>' +
            '</div>';
        }
        thtml += '</div>';
        if (rep.toolCalls.length) {
          thtml += '<details><summary>查看本通工具调用入参 &amp; 返回明细 (' + rep.toolCalls.length + ' 次)</summary><pre>' + esc(JSON.stringify(rep.toolCalls, null, 2)) + '</pre></details>';
        }
        sp.innerHTML = thtml;
      } else if (activeSubTab === "prompt") {
        const toolRows = (tc.mountedToolDetails || []).map((td) => {
          const pStr = Object.entries(td.parameters || {}).map(([k, v]) =>
            '<code>' + esc(k) + (v.required ? '*' : '') + '</code> (' + esc(v.type) + '): ' + esc(v.description)
          ).join('<br>');
          return '<tr><td><code>' + esc(td.name) + '</code></td><td>' + esc(td.description) + '</td><td>' + (pStr || "无") + '</td><td>' + esc(td.mockBehaviorSummary) + '</td></tr>';
        }).join("");
        sp.innerHTML =
          '<div style="font-size:13px;"><strong>外呼开场白 (Proactive Greeting)：</strong>' + esc(tc.proactiveGreeting) + '</div>' +
          '<div style="font-size:13px;margin-top:10px;"><strong>Agent System Prompt (' + esc(tc.promptLabel) + ')：</strong></div>' +
          '<pre>' + esc(tc.agentPrompt) + '</pre>' +
          '<div class="muted" style="font-size:12px;margin-top:6px;">+ 全局后缀：' + esc(DATA.globalSuffixes.agent) + '</div>' +
          '<div style="font-size:13px;margin-top:14px;"><strong>本用例挂载 Mock Tools (<code>toolChoice: "auto"</code>)：</strong></div>' +
          '<table><thead><tr><th>Tool</th><th>说明</th><th>入参 (* 必填)</th><th>Mock 返回逻辑</th></tr></thead><tbody>' + toolRows + '</tbody></table>';
      } else {
        if (cs.mode === "human-recording") {
          const clipRows = (cs.clips || []).map((cl) =>
            '<tr>' +
              '<td style="white-space:nowrap;"><strong>T' + cl.turnIndex + '</strong><br><span class="muted">' + (cl.durationMs / 1000).toFixed(2) + 's' + (cl.pauseMs ? ' · 停顿 ' + cl.pauseMs + 'ms' : '') + '</span></td>' +
              '<td>' + esc(cl.text) + '<br><span class="muted" style="font-size:11px;">' + esc(cl.originClip) + '</span></td>' +
              '<td style="min-width:230px;"><audio controls preload="none" src="' + esc(cl.audioUrl) + '"></audio></td>' +
            '</tr>'
          ).join("");
          sp.innerHTML =
            '<div class="detail-sub" style="margin-top:0;margin-bottom:8px;">' +
              '<span class="pill blue">' + esc(cs.audioMode) + '</span>' +
              '<span>原文件：<code>' + esc(cs.sourceId) + '</code> (' + esc(tc.videoRange) + ')</span>' +
            '</div>' +
            '<p class="muted" style="font-size:12.5px;margin:0 0 8px;">' + esc(cs.note) + '</p>' +
            '<table><thead><tr><th>轮次</th><th>真实原声台词 &amp; 源时间戳</th><th>原始客户裁剪音频 (24 kHz)</th></tr></thead><tbody>' + clipRows + '</tbody></table>';
        } else {
          sp.innerHTML =
            '<div class="detail-sub" style="margin-top:0;margin-bottom:10px;">' +
              '<span class="pill blue">Model: <code>' + esc(cs.model) + '</code></span>' +
              '<span class="pill">TTS Voice: <code>' + esc(cs.voiceName) + '</code></span>' +
              '<span class="pill">Max Turns: <strong>' + esc(cs.maxTurns) + '</strong></span>' +
              '<span class="pill">Control Tool: <code>' + esc(cs.controlTool) + '</code></span>' +
              (cs.bargeInAfterGreetingMs ? '<span class="pill amber">开场打断 +' + cs.bargeInAfterGreetingMs + 'ms</span>' : '') +
              (cs.bargeInAfterTurn1Ms ? '<span class="pill amber">第1轮打断 +' + cs.bargeInAfterTurn1Ms + 'ms</span>' : '') +
            '</div>' +
            '<div style="font-size:13px;"><strong>Customer Persona Prompt：</strong></div>' +
            '<pre>' + esc(cs.personaPrompt) + '</pre>' +
            '<div class="muted" style="font-size:12px;margin-top:6px;">+ 全局后缀：' + esc(DATA.globalSuffixes.customer) + '</div>';
        }
      }

      // Wire events inside detail pane
      document.querySelectorAll(".rpill").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeRepeatIndex = Number(btn.getAttribute("data-rep"));
          history.replaceState(null, "", "#" + activeCaseId + "_r" + activeRepeatIndex);
          render();
        });
      });
      document.querySelectorAll(".subtab").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeSubTab = btn.getAttribute("data-sub");
          render();
        });
      });
      document.querySelectorAll(".tool-chip[data-tool]").forEach((btn) => {
        btn.addEventListener("click", () => openToolsModal(btn.getAttribute("data-tool")));
      });
      const testBtn = document.getElementById("btnLetMeTest");
      if (testBtn) {
        testBtn.addEventListener("click", () => openLiveTestModal(tc));
      }
      wireExclusiveAudio();
    }

    /* ============== Live Browser "Let me test" Engine (Zero Browser Keys) ============== */
    const LIVE = {
      ws: null,
      micStream: null,
      micCtx: null,
      micNode: null,
      playCtx: null,
      nextPlayTime: 0,
      scheduledSources: [],
      muted: false,
      activeCaseId: null,
    };

    function getDefaultProxyBase() {
      const saved = sessionStorage.getItem("vl_proxy_url");
      if (saved) return saved;
      if (location.hostname === "127.0.0.1" || location.hostname === "localhost") {
        return (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/api/voicelive";
      }
      return "ws://127.0.0.1:4175/api/voicelive";
    }

    function proxyWsToHealthHttp(wsUrl) {
      try {
        const u = new URL(wsUrl);
        u.protocol = u.protocol === "wss:" ? "https:" : "http:";
        u.pathname = "/api/health";
        u.search = "";
        return u.toString();
      } catch {
        return null;
      }
    }

    function flushLivePlayback() {
      for (const src of LIVE.scheduledSources) {
        try { src.stop(); } catch { /* ignore */ }
      }
      LIVE.scheduledSources = [];
      if (LIVE.playCtx) {
        LIVE.nextPlayTime = LIVE.playCtx.currentTime;
      }
    }

    function scheduleAgentPcm16(arrayBuffer) {
      if (!LIVE.playCtx) return;
      const int16 = new Int16Array(arrayBuffer);
      if (int16.length === 0) return;
      const float32 = new Float32Array(int16.length);
      for (let i = 0; i < int16.length; i++) float32[i] = int16[i] / 32768;

      const audioBuf = LIVE.playCtx.createBuffer(1, float32.length, 24000);
      audioBuf.copyToChannel(float32, 0);
      const src = LIVE.playCtx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(LIVE.playCtx.destination);
      const startAt = Math.max(LIVE.playCtx.currentTime + 0.02, LIVE.nextPlayTime);
      src.start(startAt);
      LIVE.nextPlayTime = startAt + audioBuf.duration;
      LIVE.scheduledSources.push(src);
      src.onended = () => {
        const idx = LIVE.scheduledSources.indexOf(src);
        if (idx >= 0) LIVE.scheduledSources.splice(idx, 1);
      };
    }

    function downsampleToPcm16_24k(float32, srcRate) {
      const dstRate = 24000;
      if (srcRate === dstRate) {
        const out = new Int16Array(float32.length);
        for (let i = 0; i < float32.length; i++) {
          const s = Math.max(-1, Math.min(1, float32[i]));
          out[i] = s < 0 ? s * 32768 : s * 32767;
        }
        return out;
      }
      const ratio = srcRate / dstRate;
      const outLen = Math.max(1, Math.floor(float32.length / ratio));
      const out = new Int16Array(outLen);
      for (let i = 0; i < outLen; i++) {
        const pos = i * ratio;
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const a = float32[idx] || 0;
        const b = float32[Math.min(float32.length - 1, idx + 1)] || a;
        const s = Math.max(-1, Math.min(1, a + (b - a) * frac));
        out[i] = s < 0 ? s * 32768 : s * 32767;
      }
      return out;
    }

    function appendLiveFeed(html) {
      const feed = document.getElementById("liveFeed");
      if (!feed) return;
      const div = document.createElement("div");
      div.innerHTML = html;
      while (div.firstChild) feed.appendChild(div.firstChild);
      feed.scrollTop = feed.scrollHeight;
    }

    function setLiveUiState(state, detailText) {
      const dot = document.getElementById("liveDot");
      const status = document.getElementById("liveStatusText");
      const startBtn = document.getElementById("btnLiveStart");
      const stopBtn = document.getElementById("btnLiveStop");
      const muteBtn = document.getElementById("btnLiveMute");
      if (dot) dot.className = "dot " + (state === "live" ? "live" : state === "ready" ? "ok" : "warn");
      if (status) status.textContent = detailText;
      const running = state === "live" || state === "connecting";
      if (startBtn) startBtn.disabled = running;
      if (stopBtn) stopBtn.disabled = !running;
      if (muteBtn) muteBtn.disabled = !running;
    }

    function stopLiveCall(notifyServer = true) {
      flushLivePlayback();
      if (LIVE.ws) {
        try {
          if (notifyServer && LIVE.ws.readyState === WebSocket.OPEN) {
            LIVE.ws.send(JSON.stringify({ type: "stop" }));
          }
          LIVE.ws.close();
        } catch { /* ignore */ }
        LIVE.ws = null;
      }
      if (LIVE.micNode) {
        try { LIVE.micNode.disconnect(); } catch { /* ignore */ }
        LIVE.micNode = null;
      }
      if (LIVE.micStream) {
        for (const t of LIVE.micStream.getTracks()) t.stop();
        LIVE.micStream = null;
      }
      if (LIVE.micCtx) {
        try { LIVE.micCtx.close(); } catch { /* ignore */ }
        LIVE.micCtx = null;
      }
      if (LIVE.playCtx) {
        try { LIVE.playCtx.close(); } catch { /* ignore */ }
        LIVE.playCtx = null;
      }
      LIVE.muted = false;
      const fill = document.getElementById("liveMeterFill");
      if (fill) fill.style.width = "0%";
      const muteBtn = document.getElementById("btnLiveMute");
      if (muteBtn) muteBtn.textContent = "🔇 静音";
    }

    async function probeProxyHealth(wsBaseUrl) {
      const healthEl = document.getElementById("liveProxyHealth");
      const healthUrl = proxyWsToHealthHttp(wsBaseUrl);
      if (!healthEl || !healthUrl) return;
      healthEl.innerHTML = '<span class="muted">正在检测本地代理状态...</span>';
      try {
        const r = await fetch(healthUrl, { mode: "cors" });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const info = await r.json();
        healthEl.innerHTML =
          '<span class="pill green">✓ 代理已就绪</span> ' +
          '<span class="muted">' + esc(info.authMode || "Server-side Entra ID") + ' · ' + esc(info.model) + '</span>';
      } catch {
        healthEl.innerHTML =
          '<span class="pill amber">代理未启动</span> ' +
          '<span class="muted">请在本机运行 <code>npm run live</code>（监听 127.0.0.1:4175，服务端 Entra ID 鉴权，浏览器零 Key）</span>';
      }
    }

    async function startLiveCall(tc) {
      // Pause any sample audio player on the main page
      document.querySelectorAll("audio").forEach((a) => { if (!a.paused) a.pause(); });

      const proxyInput = document.getElementById("liveProxyInput");
      const proxyBase = (proxyInput ? proxyInput.value.trim() : "") || getDefaultProxyBase();
      sessionStorage.setItem("vl_proxy_url", proxyBase);

      let wsUrl;
      try {
        const u = new URL(proxyBase);
        if (u.protocol !== "ws:" && u.protocol !== "wss:") {
          throw new Error("代理地址必须以 ws:// 或 wss:// 开头");
        }
        u.searchParams.set("caseId", tc.id);
        wsUrl = u.toString();
      } catch (e) {
        appendLiveFeed('<div class="live-sys" style="color:#ff8e99;">代理 URL 无效：' + esc(e.message) + '</div>');
        return;
      }

      stopLiveCall(false);
      LIVE.activeCaseId = tc.id;
      setLiveUiState("connecting", "正在请求麦克风权限并连接代理...");

      try {
        LIVE.micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (err) {
        setLiveUiState("warn", "麦克风权限被拒绝或设备不可用");
        appendLiveFeed('<div class="live-sys" style="color:#ff8e99;">无法获取麦克风：' + esc(err.message || err) + '</div>');
        return;
      }

      try {
        LIVE.playCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 24000 });
        await LIVE.playCtx.resume();
        LIVE.nextPlayTime = LIVE.playCtx.currentTime;

        LIVE.micCtx = new (window.AudioContext || window.webkitAudioContext)();
        await LIVE.micCtx.resume();
      } catch (err) {
        stopLiveCall(false);
        setLiveUiState("warn", "浏览器 AudioContext 初始化失败");
        appendLiveFeed('<div class="live-sys" style="color:#ff8e99;">AudioContext 错误：' + esc(err.message || err) + '</div>');
        return;
      }

      const ws = new WebSocket(wsUrl);
      ws.binaryType = "arraybuffer";
      LIVE.ws = ws;

      let pcmQueue = [];
      let queuedSamples = 0;

      const handleMicFloat = (chunk) => {
        if (!LIVE.ws || LIVE.ws.readyState !== WebSocket.OPEN) return;
        let sumSq = 0;
        for (let i = 0; i < chunk.length; i++) sumSq += chunk[i] * chunk[i];
        const rms = Math.sqrt(sumSq / Math.max(1, chunk.length));
        const pct = LIVE.muted ? 0 : Math.min(100, Math.round(rms * 420));
        const fill = document.getElementById("liveMeterFill");
        if (fill) fill.style.width = pct + "%";

        const pcm24k = LIVE.muted
          ? new Int16Array(Math.max(1, Math.floor((chunk.length * 24000) / LIVE.micCtx.sampleRate)))
          : downsampleToPcm16_24k(chunk, LIVE.micCtx.sampleRate);
        pcmQueue.push(pcm24k);
        queuedSamples += pcm24k.length;
        // Stream ~100ms (2400 samples) chunks
        if (queuedSamples >= 2400) {
          const merged = new Int16Array(queuedSamples);
          let off = 0;
          for (const part of pcmQueue) {
            merged.set(part, off);
            off += part.length;
          }
          pcmQueue = [];
          queuedSamples = 0;
          LIVE.ws.send(merged.buffer);
        }
      };

      ws.onopen = async () => {
        setLiveUiState("connecting", "已连上本地代理，正在初始化 Azure Voice Live...");
        appendLiveFeed('<div class="live-sys">已连接到代理，等待 Azure Voice Live 会话就绪...</div>');
        try {
          const source = LIVE.micCtx.createMediaStreamSource(LIVE.micStream);
          if (LIVE.micCtx.audioWorklet) {
            const workletCode =
              "class MicProc extends AudioWorkletProcessor {" +
              "  process(inputs) {" +
              "    const ch = inputs[0] && inputs[0][0];" +
              "    if (ch) this.port.postMessage(new Float32Array(ch));" +
              "    return true;" +
              "  }" +
              "}" +
              "registerProcessor('vl-mic-proc', MicProc);";
            const blobUrl = URL.createObjectURL(new Blob([workletCode], { type: "application/javascript" }));
            await LIVE.micCtx.audioWorklet.addModule(blobUrl);
            URL.revokeObjectURL(blobUrl);
            const node = new AudioWorkletNode(LIVE.micCtx, "vl-mic-proc");
            node.port.onmessage = (ev) => handleMicFloat(ev.data);
            source.connect(node);
            LIVE.micNode = node;
          } else {
            const proc = LIVE.micCtx.createScriptProcessor(4096, 1, 1);
            proc.onaudioprocess = (ev) => handleMicFloat(ev.inputBuffer.getChannelData(0));
            source.connect(proc);
            proc.connect(LIVE.micCtx.destination);
            LIVE.micNode = proc;
          }
        } catch (err) {
          appendLiveFeed('<div class="live-sys" style="color:#ff8e99;">麦克风管线启动失败：' + esc(err.message || err) + '</div>');
          stopLiveCall(true);
          setLiveUiState("warn", "麦克风启动失败");
        }
      };

      ws.onmessage = (ev) => {
        if (ev.data instanceof ArrayBuffer) {
          scheduleAgentPcm16(ev.data);
          return;
        }
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "ready") {
            setLiveUiState("live", "通话中 · 随时开口可自然打断（Session " + (msg.sessionId || "").slice(0, 14) + "）");
            appendLiveFeed('<div class="live-sys">Azure Voice Live 已就绪（' + esc(msg.model) + ' · ' + esc(msg.voiceName) + '），Agent 正在主动开场...</div>');
          } else if (msg.type === "speech_started") {
            flushLivePlayback();
            setLiveUiState("live", "🎤 检测到您正在说话（已即时停播打断）...");
          } else if (msg.type === "speech_stopped") {
            setLiveUiState("live", "⏳ Agent 思考回复中...");
          } else if (msg.type === "user_transcript") {
            appendLiveFeed(
              '<div class="msg user"><div class="msg-head"><span class="who-u">你 (Mic ASR)</span></div><div class="msg-body">' +
              esc(msg.text) + '</div></div>'
            );
          } else if (msg.type === "assistant_transcript") {
            setLiveUiState("live", "🔊 Agent 回复中（随时开口可打断）");
            appendLiveFeed(
              '<div class="msg agent"><div class="msg-head"><span class="who-a">Agent' +
              (msg.isGreeting ? ' (开场白)' : '') + '</span></div><div class="msg-body">' +
              esc(msg.text) + '</div></div>'
            );
          } else if (msg.type === "tool_call") {
            appendLiveFeed(
              '<div class="live-sys"><span class="tool-chip">🔧 ' + esc(msg.name) + '</span> ' +
              '<code>' + esc(JSON.stringify(msg.args)) + '</code> → <code>' + esc(JSON.stringify(msg.output)) + '</code></div>'
            );
          } else if (msg.type === "usage") {
            const costEl = document.getElementById("liveCostTicker");
            if (costEl) {
              costEl.innerHTML =
                '实时 Agent 费用：<strong>' + fmtUsd(msg.totalUsd) + '</strong> (' +
                fmtUsd(msg.usdPerMinute) + '/min · ' + msg.conversationSec + 's)';
            }
          } else if (msg.type === "error") {
            appendLiveFeed('<div class="live-sys" style="color:#ff8e99;">服务端错误：' + esc(msg.message) + '</div>');
          }
        } catch {
          // ignore non-json
        }
      };

      ws.onerror = () => {
        appendLiveFeed(
          '<div class="live-sys" style="color:#ff8e99;">无法连接 WebSocket 代理。请确认已在本机运行 <code>npm run live</code>（127.0.0.1:4175）。</div>'
        );
      };

      ws.onclose = () => {
        stopLiveCall(false);
        setLiveUiState("warn", "通话已结束");
        appendLiveFeed('<div class="live-sys">通话已断开</div>');
      };
    }

    function openLiveTestModal(tc) {
      stopLiveCall(false);
      const vl = tc.voiceLiveSettings || {};
      const proxyDefault = getDefaultProxyBase();
      const body =
        '<div class="detail-sub" style="margin-top:0;margin-bottom:10px;">' +
          '<span class="pill blue">' + esc(vl.model) + '</span>' +
          '<span class="pill">' + esc(vl.voiceName) + '</span>' +
          '<span class="pill">' + esc(vl.vadType) + ' (' + esc(vl.silenceDurationInMs) + 'ms)</span>' +
          '<span class="pill green">🔒 服务端 Entra ID 鉴权 · 浏览器零 Key</span>' +
        '</div>' +
        '<div class="proxy-row">' +
          '<span class="muted">代理地址：</span>' +
          '<input id="liveProxyInput" class="proxy-input" type="text" value="' + esc(proxyDefault) + '" />' +
          '<button class="btn" id="btnLiveProbe">检测代理</button>' +
        '</div>' +
        '<div id="liveProxyHealth" style="margin-bottom:10px;font-size:12.5px;"></div>' +
        '<div class="live-bar">' +
          '<button class="btn live-cta" id="btnLiveStart">📞 开始通话</button>' +
          '<button class="btn" id="btnLiveMute" disabled>🔇 静音</button>' +
          '<button class="btn danger" id="btnLiveStop" disabled>🔴 挂断</button>' +
          '<span class="dot warn" id="liveDot"></span>' +
          '<span id="liveStatusText" style="font-size:12.5px;">待连接</span>' +
          '<div class="meter-wrap" title="麦克风音量"><div class="meter-fill" id="liveMeterFill"></div></div>' +
        '</div>' +
        '<div id="liveCostTicker" class="muted" style="font-size:12px;margin-bottom:8px;">实时 Agent 费用：待通话开始</div>' +
        '<div class="live-feed" id="liveFeed">' +
          '<div class="live-sys">点击「开始通话」后，Agent 将按本用例完全相同的 Prompt（' + esc(tc.promptLabel) + '）、音色和 ' + tc.mountedTools.length + ' 个 Mock Tools 主动致电开场，你可以直接语音对话或随时打断。</div>' +
        '</div>';

      openModal("🎙 Let me test · " + tc.id + " (" + shortTitle(tc.title) + ")", body);

      document.getElementById("btnLiveStart").addEventListener("click", () => startLiveCall(tc));
      document.getElementById("btnLiveStop").addEventListener("click", () => stopLiveCall(true));
      document.getElementById("btnLiveMute").addEventListener("click", () => {
        LIVE.muted = !LIVE.muted;
        const b = document.getElementById("btnLiveMute");
        if (b) b.textContent = LIVE.muted ? "🔊 取消静音" : "🔇 静音";
      });
      document.getElementById("btnLiveProbe").addEventListener("click", () => {
        const inp = document.getElementById("liveProxyInput");
        probeProxyHealth(inp ? inp.value.trim() : proxyDefault);
      });
      probeProxyHealth(proxyDefault);
    }

    function openModal(title, bodyHtml) {
      document.getElementById("modalTitle").textContent = title;
      document.getElementById("modalBody").innerHTML = bodyHtml;
      document.getElementById("modalBackdrop").classList.add("open");
    }

    function openSettingsModal() {
      const { suite } = getActiveSuiteAndCase();
      const vl = suite.cases[0].voiceLiveSettings || {};
      const cb = suite.costBreakdown || { tokens: {}, usd: {} };
      const totUsd = suite.agentPricing && suite.agentPricing.totalUsd ? suite.agentPricing.totalUsd : 0;
      const pct = (u) => (totUsd > 0 ? ((u / totUsd) * 100).toFixed(1) + "%" : "0%");

      const html =
        '<h3 style="margin:0 0 8px;font-size:14px;">Voice Live 全局配置（' + esc(suite.name) + '）</h3>' +
        '<table><tbody>' +
          '<tr><th>Runner Mode</th><td><code>' + esc(vl.runnerMode) + '</code></td><th>API Version / Region</th><td><code>' + esc(vl.apiVersion) + '</code> · <code>' + esc(vl.region) + '</code></td></tr>' +
          '<tr><th>Agent Model</th><td><code>' + esc(vl.model) + '</code></td><th>Agent TTS Voice</th><td><code>' + esc(vl.voiceName) + '</code></td></tr>' +
          '<tr><th>Turn Detection</th><td><code>' + esc(vl.vadType) + '</code> (silence=' + esc(vl.silenceDurationInMs) + 'ms, EOU=' + esc(vl.eouModel || "none") + ')</td><th>Input PCM</th><td>PCM16 · ' + esc(vl.inputSampleRateHz) + ' Hz mono</td></tr>' +
          (suite.customerModel ? '<tr><th>Customer Model</th><td><code>' + esc(suite.customerModel) + '</code></td><th>Customer Voice</th><td><code>' + esc(suite.customerVoiceName) + '</code></td></tr>' : '') +
          '<tr><th>Audio Post-Process</th><td colspan="3">' + esc(vl.postProcessSummary) + '</td></tr>' +
        '</tbody></table>' +
        '<h3 style="margin:16px 0 8px;font-size:14px;">Agent 6 类 Token 成本明细（' + suite.totalMeasuredRuns + ' 通 · ' + Number(suite.totalConversationMinutes).toFixed(2) + ' 分钟）</h3>' +
        '<table><thead><tr><th>计费维度</th><th>Tokens</th><th>单价 ($/1M)</th><th>费用 (USD)</th><th>占比</th></tr></thead><tbody>' +
          '<tr><td>音频输出</td><td>' + Number(cb.tokens.audioOutput || 0).toLocaleString() + '</td><td>$64.00</td><td><strong>' + fmtUsd(cb.usd.audioOutput) + '</strong></td><td>' + pct(cb.usd.audioOutput) + '</td></tr>' +
          '<tr><td>文本输出</td><td>' + Number(cb.tokens.textOutput || 0).toLocaleString() + '</td><td>$24.00</td><td>' + fmtUsd(cb.usd.textOutput) + '</td><td>' + pct(cb.usd.textOutput) + '</td></tr>' +
          '<tr><td>音频输入（未缓存）</td><td>' + Number(cb.tokens.audioInput || 0).toLocaleString() + '</td><td>$32.00</td><td>' + fmtUsd(cb.usd.audioInput) + '</td><td>' + pct(cb.usd.audioInput) + '</td></tr>' +
          '<tr><td>文本输入（未缓存）</td><td>' + Number(cb.tokens.textInput || 0).toLocaleString() + '</td><td>$4.00</td><td>' + fmtUsd(cb.usd.textInput) + '</td><td>' + pct(cb.usd.textInput) + '</td></tr>' +
          '<tr><td>文本输入（命中缓存）</td><td>' + Number(cb.tokens.cachedTextInput || 0).toLocaleString() + '</td><td>$0.40</td><td>' + fmtUsd(cb.usd.cachedTextInput) + '</td><td>' + pct(cb.usd.cachedTextInput) + '</td></tr>' +
          '<tr><td>音频输入（命中缓存）</td><td>' + Number(cb.tokens.cachedAudioInput || 0).toLocaleString() + '</td><td>$0.40</td><td>' + fmtUsd(cb.usd.cachedAudioInput) + '</td><td>' + pct(cb.usd.cachedAudioInput) + '</td></tr>' +
        '</tbody></table>';
      openModal("Voice Live Settings & 6-Category Agent Cost", html);
    }

    function openToolsModal(highlightTool) {
      const rows = DATA.tools.map((t) => {
        const pStr = Object.entries(t.parameters || {}).map(([k, v]) =>
          '<code>' + esc(k) + (v.required ? '*' : '') + '</code> (' + esc(v.type) + '): ' + esc(v.description)
        ).join('<br>');
        const hi = highlightTool && t.name === highlightTool ? ' style="background:rgba(78,161,255,0.12);"' : '';
        return '<tr' + hi + '><td><code>' + esc(t.name) + '</code></td><td>' + esc(t.description) + '</td><td>' + (pStr || "无") + '</td><td>' + esc(t.mockBehaviorSummary) + '</td></tr>';
      }).join("");
      openModal(
        highlightTool ? "Mock Tool: " + highlightTool : "全部 Agent Mock Tools (" + DATA.tools.length + ")",
        '<table><thead><tr><th>Tool</th><th>用途说明</th><th>入参 (* 必填)</th><th>Mock 返回逻辑</th></tr></thead><tbody>' + rows + '</tbody></table>'
      );
    }

    function render() {
      const { suite, tc, rep } = getActiveSuiteAndCase();
      renderTopBar(suite);
      renderSidebar();
      renderDetail(suite, tc, rep);
    }

    function applyHashNavigation() {
      const raw = (location.hash || "").replace(/^#/, "");
      if (!raw || !DATA) return;
      if (raw === "prompts" || raw === "tools") {
        render();
        openToolsModal(null);
        return;
      }
      const m = raw.match(/^(HR-\d+|TC-\d+)(?:_r(\d+))?$/);
      if (m) {
        activeCaseId = m[1];
        activeSuiteId = activeCaseId.startsWith("HR-") ? "human" : "dual";
        activeRepeatIndex = m[2] ? Number(m[2]) : 1;
        render();
        const activeBtn = document.querySelector('.case-row.active');
        if (activeBtn) activeBtn.scrollIntoView({ block: "nearest" });
      }
    }

    document.getElementById("btnSettings").addEventListener("click", openSettingsModal);
    document.getElementById("btnTools").addEventListener("click", () => openToolsModal(null));
    document.getElementById("btnCloseModal").addEventListener("click", () => {
      stopLiveCall(true);
      document.getElementById("modalBackdrop").classList.remove("open");
    });
    document.getElementById("modalBackdrop").addEventListener("click", (e) => {
      if (e.target.id === "modalBackdrop") {
        stopLiveCall(true);
        document.getElementById("modalBackdrop").classList.remove("open");
      }
    });
    window.addEventListener("beforeunload", () => stopLiveCall(true));
    document.getElementById("searchInput").addEventListener("input", (e) => {
      searchQuery = e.target.value;
      renderSidebar();
    });
    document.querySelectorAll(".fpill").forEach((btn) => {
      btn.addEventListener("click", () => {
        listFilter = btn.getAttribute("data-filter");
        document.querySelectorAll(".fpill").forEach((b) => b.classList.toggle("active", b === btn));
        renderSidebar();
      });
    });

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
        document.getElementById("detailPane").innerHTML =
          '<p><strong>Failed to load player-data.json:</strong> ' + esc(err.message) + '</p>';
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
