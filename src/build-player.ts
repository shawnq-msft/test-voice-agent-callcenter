import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  computeCaseStarSummary,
  computeStarRatingForRepeat,
  resolveVerifiedPrematureTurns,
  roundToHalfStar,
} from "./evaluator.js";
import { calculateCost } from "./pricing.js";
import { PROMPT_STYLES } from "./prompt-styles.js";
import { loadRunResults } from "./report.js";
import { getToolCatalogDocs, getToolsForCase } from "./tools.js";
import type { CaseRepeatResult, TestCaseSpec } from "./types.js";

const AGENT_GLOBAL_SUFFIX = PROMPT_STYLES["spoken-lean"].agentSuffix;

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

  // Aggregate 6-category Agent tokens & USD using current official rate card (Scenario 2: Azure Standard Voice)
  const catTok = { textInput: 0, cachedTextInput: 0, audioInput: 0, cachedAudioInput: 0, textOutput: 0, audioOutput: 0 };
  const catUsd = { textInput: 0, cachedTextInput: 0, audioInput: 0, cachedAudioInput: 0, textOutput: 0, audioOutput: 0 };
  const resolvedCosts = new Map<string, { agent: ReturnType<typeof calculateCost>; customer: ReturnType<typeof calculateCost> | null }>();
  for (const r of results) {
    const convMs = r.conversationDurationMs ?? r.durationMs;
    const ac = calculateCost(r.usage, r.config.model, convMs, "azure-standard");
    const cc =
      r.customerUsage && r.config.customerModel
        ? calculateCost(r.customerUsage, r.config.customerModel, convMs, "azure-standard")
        : null;
    resolvedCosts.set(`${r.caseId}_r${r.repeatIndex}`, { agent: ac, customer: cc });

    catTok.textInput += r.usage.inputTextTokens;
    catTok.cachedTextInput += r.usage.inputCachedTextTokens;
    catTok.audioInput += r.usage.inputAudioTokens;
    catTok.cachedAudioInput += r.usage.inputCachedAudioTokens;
    catTok.textOutput += r.usage.outputTextTokens;
    catTok.audioOutput += r.usage.outputAudioTokens;
    catUsd.textInput += ac.byCategoryUsd.textInput;
    catUsd.cachedTextInput += ac.byCategoryUsd.cachedTextInput;
    catUsd.audioInput += ac.byCategoryUsd.audioInput;
    catUsd.cachedAudioInput += ac.byCategoryUsd.cachedAudioInput;
    catUsd.textOutput += ac.byCategoryUsd.textOutput;
    catUsd.audioOutput += ac.byCategoryUsd.audioOutput;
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
    const repeatStars = runs.map((r) => computeStarRatingForRepeat(c, r, root));
    const caseStarSummary = computeCaseStarSummary(repeatStars);

    return {
      id: c.id,
      direction: c.direction ?? "outbound",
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
      agentGlobalSuffixOverride:
        c.agentProfile.globalSuffixOverride !== undefined ? c.agentProfile.globalSuffixOverride : null,
      requireMultilingualSwitch: Boolean(c.acceptance.requireMultilingualSwitch),
      expectedLanguages: c.acceptance.expectedLanguages ?? [],
      proactiveGreeting: c.agentProfile.proactiveGreeting,
      mountedTools: c.agentProfile.tools,
      mountedToolSchemas: getToolsForCase(c.agentProfile.tools),
      mountedToolDetails: c.agentProfile.tools
        .map((name) => allToolsByName.get(name))
        .filter((x): x is NonNullable<typeof x> => Boolean(x)),
      voiceLiveSettings: {
        runnerMode: sampleCfg?.runnerMode ?? (suite.id === "dual" ? "dual-voicelive" : "human-recording"),
        apiVersion: sampleCfg?.apiVersion ?? (cfg.apiVersion as string) ?? "2026-07-15",
        region: sampleCfg?.region ?? (cfg.region as string) ?? "eastus2",
        model: sampleCfg?.model ?? (cfg.model as string) ?? "gpt-realtime-2.1",
        voiceName:
          sampleCfg?.voiceName ??
          c.agentProfile.voiceName ??
          (cfg.voiceName as string) ??
          "zh-CN-Xiaoke:DragonHDFlashLatestNeural",
        transcriptionLanguage: c.agentProfile.transcriptionLanguage ?? "zh-CN",
        vadType: sampleCfg?.vadType ?? (cfg.vadType as string) ?? "azure_semantic_vad",
        eouModel: sampleCfg?.eouModel ?? "microsoft-decision-1.1",
        silenceDurationInMs: sampleCfg?.silenceDurationInMs ?? (cfg.silenceDurationInMs as number) ?? 500,
        inputSampleRateHz: sampleCfg?.sampleRateHz ?? 24_000,
        postProcessSummary: "Stereo -> 16 kHz Mono PCM16 + 38 dB SNR telephony-band pink CNG (280-3400 Hz + organic drift) + phone-shaped ESC-50 mouse clicks",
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
        starSummary: caseStarSummary,
        conversationMinutesTotal: sumRow.conversationMinutesTotal ?? 0,
        agentTotalUsd: sumRow.agentTotalUsd ?? 0,
        agentWeightedUsdPerMin: sumRow.agentWeightedUsdPerMin ?? null,
        firstAudioLatencyMs: sumRow.firstAudioLatencyMs ?? { median: null, min: null, max: null },
        bargeInStopLatencyMs: sumRow.bargeInStopLatencyMs ?? { median: null, min: null, max: null },
      },
      repeats: runs.map((r: CaseRepeatResult, idx: number) => {
        const audioRel = `${suite.audioDirRel}/${r.caseId}_r${r.repeatIndex}.wav`;
        if (!existsSync(join(root, audioRel))) {
          throw new Error(`Missing checked-in merged audio: ${audioRel}`);
        }
        const verifiedCutIns = resolveVerifiedPrematureTurns(r, root);
        const rc = resolvedCosts.get(`${r.caseId}_r${r.repeatIndex}`);
        return {
          id: `${r.caseId}_r${r.repeatIndex}`,
          repeatIndex: r.repeatIndex,
          audioUrl: audioRel,
          status: r.status,
          starRating: repeatStars[idx],
          durationSec: Math.round(((r.conversationDurationMs ?? r.durationMs) / 1000) * 10) / 10,
          turnCount: r.turns.length,
          agentTotalUsd: rc ? rc.agent.totalUsd : r.agentCost.totalUsd,
          agentUsdPerMin: rc ? rc.agent.usdPerMinute : r.agentCost.usdPerMinute,
          customerTotalUsd: rc && rc.customer ? rc.customer.totalUsd : null,
          prematureBargeInCount: verifiedCutIns.size,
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
            prematureBargeIn: verifiedCutIns.has(t.turnIndex),
          })),
        };
      }),
    };
  });

  const allCallStars = casesOut.flatMap((c) => c.repeats.map((r) => r.starRating?.stars ?? 0));
  const suiteRawAvg = allCallStars.length ? allCallStars.reduce((s, x) => s + x, 0) / allCallStars.length : 0;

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
    starSummary: {
      stars: roundToHalfStar(suiteRawAvg),
      maxStars: 3,
      rawAverage: Math.round(suiteRawAvg * 100) / 100,
    },
    pricingByDirection: summary.pricingByDirection ?? null,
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
    .star-wrap { display: inline-flex; align-items: center; gap: 3px; vertical-align: middle; }
    .star-icons { display: inline-flex; align-items: center; gap: 1px; line-height: 0; }
    .star-num { font-family: Consolas, monospace; font-weight: 700; color: var(--amber); font-size: 12px; }
    .case-row-right { display: inline-flex; align-items: center; gap: 6px; }
    .cp-strip {
      margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--border);
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px;
    }
    .cp-title { color: var(--muted); font-weight: 600; margin-right: 2px; }
    .cp-chip {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 2px 8px; border-radius: 6px; font-size: 11.5px; border: 1px solid var(--border);
    }
    .cp-chip.pass { background: rgba(61, 220, 151, 0.1); border-color: rgba(61, 220, 151, 0.35); color: #8af0c2; }
    .cp-chip.fail { background: rgba(244, 88, 102, 0.14); border-color: rgba(244, 88, 102, 0.5); color: #ff99a3; font-weight: 600; }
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

    /* Prominent "Let me test" CTA bar & call modal */
    .let-me-test-bar {
      margin-top: 14px;
      padding: 12px 16px;
      border-radius: 12px;
      background: linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(59, 130, 246, 0.18));
      border: 1.5px solid rgba(61, 220, 151, 0.55);
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
    }
    .let-me-test-copy { font-size: 13px; color: #dbe9ff; }
    .let-me-test-copy strong { color: #fff; font-size: 14px; display: block; margin-bottom: 2px; }
    .btn.live-hero {
      background: linear-gradient(135deg, #10b981, #2563eb);
      border: 1px solid rgba(255, 255, 255, 0.3);
      color: #ffffff;
      font-size: 16px;
      font-weight: 800;
      padding: 12px 26px;
      border-radius: 10px;
      letter-spacing: 0.01em;
      box-shadow: 0 6px 22px rgba(16, 185, 129, 0.38);
      transition: transform 0.12s ease, box-shadow 0.12s ease, filter 0.12s ease;
    }
    .btn.live-hero:hover {
      transform: translateY(-1px);
      filter: brightness(1.08);
      box-shadow: 0 8px 26px rgba(37, 99, 235, 0.45);
    }
    .btn.live-cta {
      background: linear-gradient(135deg, #10b981, #2563eb);
      border-color: rgba(255, 255, 255, 0.25); color: #fff; font-weight: 700; padding: 8px 16px; font-size: 14px;
    }
    .btn.live-cta:hover { filter: brightness(1.1); }
    .btn.danger { background: rgba(244, 88, 102, 0.18); border-color: #f45866; color: #ff8e99; font-weight: 600; }
    .btn.danger:hover { background: rgba(244, 88, 102, 0.3); }
    .cred-grid {
      display: grid; grid-template-columns: 1fr 1fr; gap: 10px;
      padding: 12px; border-radius: 9px; background: var(--surface-2); border: 1px solid var(--border);
      margin-bottom: 12px;
    }
    @media (max-width: 680px) { .cred-grid { grid-template-columns: 1fr; } }
    .field label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; font-weight: 600; }
    .field input {
      width: 100%; padding: 8px 10px; border-radius: 7px; border: 1px solid var(--border);
      background: var(--bg); color: var(--text); font-family: Consolas, monospace; font-size: 12.5px;
    }
    .cred-note {
      grid-column: 1 / -1; display: flex; flex-wrap: wrap; justify-content: space-between;
      align-items: center; gap: 8px; font-size: 11.5px; color: var(--muted);
    }
    .auth-tabs {
      grid-column: 1 / -1; display: flex; gap: 6px; align-items: center; flex-wrap: wrap;
    }
    .auth-tab {
      padding: 6px 12px; border-radius: 7px; border: 1px solid var(--border);
      background: var(--bg); color: var(--muted); font-size: 12.5px; font-weight: 600; cursor: pointer;
    }
    .auth-tab.active {
      background: var(--accent-soft); border-color: var(--accent); color: #fff;
    }
    .az-help {
      grid-column: 1 / -1; margin-top: 0; padding: 8px 12px; border-radius: 8px;
      background: rgba(11, 16, 32, 0.78); border: 1px solid var(--border); font-size: 12px;
    }
    .az-help > summary {
      font-weight: 600; color: var(--accent); cursor: pointer; user-select: none;
    }
    .az-help-body { margin-top: 8px; }
    .cmd-row {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      background: #070b15; border: 1px solid var(--border); border-radius: 6px;
      padding: 6px 8px; margin-top: 5px;
    }
    .cmd-row code {
      font-family: Consolas, monospace; font-size: 11.5px; color: #dbe9ff;
      white-space: pre-wrap; word-break: break-all; flex: 1;
    }
    .btn.xs { padding: 3px 8px; font-size: 11.5px; white-space: nowrap; }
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
        <button class="btn live-cta" id="btnTopLetMeTest">🎙 Let me test</button>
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
          <button class="fpill active" data-filter="all" id="fpAll">全部</button>
          <button class="fpill" data-filter="human" id="fpHuman">Human</button>
          <button class="fpill" data-filter="dual" id="fpDual">Dual</button>
        </div>
        <div class="filter-pills">
          <button class="fpill active" data-dir="all">全部方向</button>
          <button class="fpill" data-dir="outbound">呼出 Outbound</button>
          <button class="fpill" data-dir="inbound">呼入 Inbound</button>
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
    let dirFilter = "all";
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

    function renderStarsHtml(stars, size) {
      const s = Math.max(0, Math.min(3, Math.round(Number(stars || 0) * 2) / 2));
      const sz = size || 14;
      const fullPath = "M12 2.2l2.92 5.91 6.53.95-4.72 4.6 1.11 6.5L12 17.1l-5.84 3.06 1.11-6.5-4.72-4.6 6.53-.95L12 2.2z";
      const halfPath = "M12 2.2L9.08 8.11 2.55 9.06 7.27 13.66 6.16 20.16 12 17.1V2.2z";
      let svgs = "";
      for (let i = 1; i <= 3; i++) {
        if (s >= i) {
          svgs += '<svg width="' + sz + '" height="' + sz + '" viewBox="0 0 24 24" aria-hidden="true"><path d="' + fullPath + '" fill="#f5b942"/></svg>';
        } else if (s >= i - 0.5) {
          svgs += '<svg width="' + sz + '" height="' + sz + '" viewBox="0 0 24 24" aria-hidden="true"><path d="' + fullPath + '" fill="#334366"/><path d="' + halfPath + '" fill="#f5b942"/></svg>';
        } else {
          svgs += '<svg width="' + sz + '" height="' + sz + '" viewBox="0 0 24 24" aria-hidden="true"><path d="' + fullPath + '" fill="#334366"/></svg>';
        }
      }
      return '<span class="star-wrap" title="' + s.toFixed(1) + ' / 3 星" aria-label="' + s.toFixed(1) + ' / 3 星"><span class="star-icons">' + svgs + '</span></span>';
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
      const ss = suite.starSummary || { stars: 0, rawAverage: 0 };
      const pbd = suite.pricingByDirection || null;
      const outS = pbd && pbd.outbound && pbd.outbound.totalMeasuredRuns > 0 ? pbd.outbound : null;
      const inS = pbd && pbd.inbound && pbd.inbound.totalMeasuredRuns > 0 ? pbd.inbound : null;

      document.getElementById("suiteTag").textContent =
        (suite.id === "human" ? "Suite: Human Recording" : "Suite: Dual Voice Live") +
        " (" + suite.totalMeasuredRuns + " calls)";
      document.getElementById("btnMdReport").href =
        "https://github.com/shawnq-msft/test-voice-agent-callcenter/blob/main/" + suite.reportUrl;

      const chips = [
        '<span class="kpi-chip" title="套件全部通话均分 ' + Number(ss.rawAverage || 0).toFixed(2) + ' / 3，四舍五入取整到 0.5">' + renderStarsHtml(ss.stars, 14) + '</span>',
      ];
      if (outS) {
        chips.push(
          '<span class="kpi-chip hi" title="呼出 Outbound：' + outS.totalMeasuredRuns + ' 通 / ' + Number(outS.totalConversationMinutes).toFixed(1) + ' min，总价 ' + fmtUsd(outS.agentPricing.totalUsd) + '">' +
            '呼出 <strong>' + fmtUsd(outS.agentPricing.weightedUsdPerMin) + '/m</strong> (' + fmtUsd(outS.agentPricing.totalUsd, 2) + ')' +
          '</span>'
        );
      }
      if (inS) {
        chips.push(
          '<span class="kpi-chip hi" title="呼入 Inbound：' + inS.totalMeasuredRuns + ' 通 / ' + Number(inS.totalConversationMinutes).toFixed(1) + ' min，总价 ' + fmtUsd(inS.agentPricing.totalUsd) + '">' +
            '呼入 <strong>' + fmtUsd(inS.agentPricing.weightedUsdPerMin) + '/m</strong> (' + fmtUsd(inS.agentPricing.totalUsd, 2) + ')' +
          '</span>'
        );
      }
      if (!outS && !inS) {
        chips.push('<span class="kpi-chip hi">Agent <strong>' + fmtUsd(ap.weightedUsdPerMin) + '/m</strong> (' + fmtUsd(ap.totalUsd) + ')</span>');
      }
      chips.push('<span class="kpi-chip">首包 <strong>' + (lat.median ?? "N/A") + ' ms</strong></span>');
      document.getElementById("kpiStrip").innerHTML = chips.join("");
    }

    function renderSidebar() {
      const q = searchQuery.trim().toLowerCase();
      const match = (c) => {
        if (dirFilter !== "all" && (c.direction || "outbound") !== dirFilter) return false;
        if (!q) return true;
        return (
          c.id.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          c.mountedTools.some((t) => t.toLowerCase().includes(q))
        );
      };

      // HR suite strictly on top, Dual suite below; each split cleanly into Outbound & Inbound
      const groups = [];
      if (listFilter === "all" || listFilter === "human") {
        groups.push({ suiteId: "human", label: "Human Recording · 呼出 (Outbound)", cases: DATA.suites.human.cases.filter((c) => (c.direction || "outbound") === "outbound" && match(c)) });
        groups.push({ suiteId: "human", label: "Human Recording · 呼入 (Inbound)", cases: DATA.suites.human.cases.filter((c) => c.direction === "inbound" && match(c)) });
      }
      if (listFilter === "all" || listFilter === "dual") {
        groups.push({ suiteId: "dual", label: "Dual Voice Live · 呼出 (Outbound)", cases: DATA.suites.dual.cases.filter((c) => (c.direction || "outbound") === "outbound" && match(c)) });
        groups.push({ suiteId: "dual", label: "Dual Voice Live · 呼入 (Inbound)", cases: DATA.suites.dual.cases.filter((c) => c.direction === "inbound" && match(c)) });
      }

      let html = "";
      for (const g of groups) {
        if (!g.cases.length) continue;
        html += '<div class="group-label"><span>' + esc(g.label) + '</span><span>' + g.cases.length + '</span></div>';
        for (const c of g.cases) {
          const isActive = c.id === activeCaseId && g.suiteId === activeSuiteId;
          const cs = c.summary && c.summary.starSummary;
          html +=
            '<button class="case-row ' + (isActive ? "active" : "") + '" data-suite="' + g.suiteId + '" data-case="' + esc(c.id) + '">' +
              '<div class="case-row-top">' +
                '<span class="case-row-id">' + esc(c.id) + '</span>' +
                (cs ? renderStarsHtml(cs.stars, 13) : '') +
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
      const caseStar = s.starSummary || { stars: 0, rawAverage: 0, repeatStars: [] };
      const repStar = rep.starRating || { stars: 0, passedCount: 0, totalCount: 0, checkpoints: [] };

      let html =
        '<div class="detail-header">' +
          '<div>' +
            '<h2 class="detail-title">' + esc(tc.id) + ' · ' + esc(shortTitle(tc.title)) + '</h2>' +
            '<div class="detail-sub">' +
              '<span class="pill amber" title="多次实测平均星级 ' + Number(caseStar.rawAverage || 0).toFixed(2) + ' / 3（逐通：' + (caseStar.repeatStars || []).map((x) => Number(x).toFixed(1) + '★').join(' / ') + '），四舍五入取整到 0.5">' +
                renderStarsHtml(caseStar.stars, 14) +
              '</span>' +
              '<span class="pill ' + (tc.direction === "inbound" ? "green" : "blue") + '">' + (tc.direction === "inbound" ? "呼入 Inbound" : "呼出 Outbound") + '</span>' +
              '<span class="pill ' + (tc.origin === "derived" ? "amber" : "blue") + '">' + esc(tc.origin) + '</span>' +
              '<span class="pill">' + esc(tc.promptLabel) + '</span>' +
              '<span>3通合计 <strong>' + Number(s.conversationMinutesTotal || 0).toFixed(2) + ' min</strong></span>' +
              '<span>Agent <strong>' + fmtUsd(s.agentTotalUsd) + '</strong> (' + fmtUsd(s.agentWeightedUsdPerMin) + '/min)</span>' +
              '<span>首包延迟 <strong>' + esc(latMed) + '</strong></span>' +
              (bargeMed ? '<span class="pill green">强打断 ' + esc(bargeMed) + '</span>' : '') +
            '</div>' +
          '</div>' +
          '<div>' + tc.mountedTools.map((t) => '<button class="tool-chip" data-tool="' + esc(t) + '" title="点击查看工具定义">🔧 ' + esc(t) + '</button>').join("") + '</div>' +
        '</div>' +
        '<div class="let-me-test-bar">' +
          '<div class="let-me-test-copy">' +
            '<strong>用你的麦克风实时体验 ' + esc(tc.id) + '（与评测配置完全一致）</strong>' +
            '支持 API Key 或 Entra ID Access Token（<code>az</code> CLI 获取）直连 Azure Voice Live，支持自然打断与本地 Mock Tools 回调（凭证仅留存在当前标签页，仓库不含任何密钥）。' +
          '</div>' +
          '<button class="btn live-hero" id="btnLetMeTest">🎙 Let me test</button>' +
        '</div>';

      // Focused Single Audio Player Card with r1/r2/r3 selector & per-call star checkpoints
      const calledToolBadges = rep.toolCalls.length
        ? rep.toolCalls.map((x) => '<span class="tool-chip" data-tool="' + esc(x.name) + '">' + esc(x.name) + '</span>').join("")
        : '<span class="muted">本通未触发工具</span>';

      const checkpointChips = (repStar.checkpoints || []).map((cp) =>
        '<span class="cp-chip ' + (cp.passed ? 'pass' : 'fail') + '">' +
          (cp.passed ? '✓ ' : '✕ ') + esc(cp.label) +
        '</span>'
      ).join("");

      html +=
        '<div class="player-card" id="' + esc(rep.id) + '">' +
          '<div class="player-top">' +
            '<div class="repeat-pills">' +
              tc.repeats.map((r) => {
                const rs = r.starRating ? r.starRating.stars : 0;
                return '<button class="rpill ' + (r.repeatIndex === rep.repeatIndex ? "active" : "") + '" data-rep="' + r.repeatIndex + '">' +
                  'Repeat #' + r.repeatIndex + ' ' + renderStarsHtml(rs, 13) + ' <span class="muted">(' + r.durationSec + 's)</span>' +
                '</button>';
              }).join("") +
            '</div>' +
            '<div class="player-stats">' +
              '<span>Agent: <strong>' + fmtUsd(rep.agentTotalUsd) + '</strong> (' + fmtUsd(rep.agentUsdPerMin) + '/min)</span>' +
              (rep.customerTotalUsd !== null ? '<span>客户模拟: ' + fmtUsd(rep.customerTotalUsd) + '</span>' : '') +
              '<a class="btn" href="' + esc(rep.audioUrl) + '" download="' + esc(rep.id) + '.wav">⬇ 下载 WAV</a>' +
            '</div>' +
          '</div>' +
          '<audio controls preload="none" src="' + esc(rep.audioUrl) + '"></audio>' +
          '<div class="cp-strip">' +
            '<span class="cp-title">' + renderStarsHtml(repStar.stars, 14) + ' 测试点 (' + repStar.passedCount + '/' + repStar.totalCount + ')：</span>' +
            checkpointChips +
          '</div>' +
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

    /* ============== Direct Browser BYOK "Let me test" Engine ============== */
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
      startedAtMs: 0,
      greetingPending: true,
      activeResponseInFlight: false,
      pendingToolResponseCreate: false,
      userCurrentlySpeaking: false,
      usage: null,
      authMode: "key",
    };

    const BROWSER_VEHICLE_CATALOG = [
      {
        brand: "宝马", series: "X5", trim: "宝马X5 30尊享型M运动曜夜套装", positioning: "高性价比主推版本",
        fullPaymentRefPriceW: "49万-50万", financeRefPriceW: "46万-47万",
        highlights: ["30尊享配置齐全", "M运动曜夜外观套件", "可安排到店试驾"],
        stockPolicy: "实时现车与颜色库存须由专属销售在系统实时核实，电话中不保证现车。",
        promoNotes: "线上仅提供公开参考报价，具体成交价及置换方案需到店详谈。",
      },
      {
        brand: "宝马", series: "530", trim: "宝马530Li 尊享型豪华M运动套装", positioning: "操控与舒适兼顾主推配置",
        fullPaymentRefPriceW: "33万-34万", financeRefPriceW: "31万-32万",
        highlights: ["操控好开", "豪华氛围灯", "前排座椅通风与加热", "可安排深度试驾"],
        financePlans: [{ name: "宝马悦选明天金融方案", summary: "主打低首付、低月供，三年期满后尾款支持续贷、结清或置换灵活处理。" }],
        subsidyPolicy: "可叠加静安区购车区补与店内当期优惠（具体叠加细则由金牌销售整理后到店核对）。",
        stockPolicy: "实时车源与颜色须由专属销售核实。",
      },
      {
        brand: "宝马", series: "525", trim: "宝马525Li M运动套装", positioning: "预算更友好的入门版本",
        fullPaymentRefPriceW: "29万-30万", financeRefPriceW: "27万-28万",
        highlights: ["预算门槛更低", "基础舒适配置"],
        financePlans: [{ name: "宝马悦选明天金融方案", summary: "低首付、低月供，三年期满尾款灵活处理。" }],
        subsidyPolicy: "可叠加静安区购车区补。",
      },
    ];

    function executeBrowserMockTool(name, args) {
      const a = args || {};
      if (name === "query_vehicle_catalog") {
        const series = String(a.series || "").toLowerCase();
        const pref = String(a.preference || "").toLowerCase();
        const matches = BROWSER_VEHICLE_CATALOG.filter((item) => {
          if (series && (item.series.toLowerCase().includes(series) || item.trim.toLowerCase().includes(series))) return true;
          if (pref && (item.highlights.some((h) => h.toLowerCase().includes(pref)) || item.positioning.toLowerCase().includes(pref))) return true;
          return !series && !pref;
        });
        return {
          store: "宝马静安授权店（上海市静安区康宁路930号，靠近场中路）",
          hasLifetimeFreeMaintenance: false,
          crossStorePolicyConfirmation: "无权确认或承诺其他门店（如浦东店等）的优惠政策。",
          matches: matches.length > 0 ? matches : BROWSER_VEHICLE_CATALOG,
        };
      }
      if (name === "check_appointment_slot") {
        const dateStr = String(a.date || "");
        const slotStr = String(a.timeSlot || "");
        if (slotStr.includes("下午") || slotStr.includes("14") || slotStr.includes("2点") || slotStr.includes("两点")) {
          return { available: true, confirmedDate: "10月11日（周日）", confirmedTime: "14:00", remainingQuota: 2, note: "10月11日周日下午14:00有空位，可直接预留。" };
        }
        return {
          available: true,
          suggestedDate: dateStr.includes("20") ? "10月20日（周二）" : "10月11日（周日）",
          suggestedSlots: ["10:00", "14:00"], defaultSlot: "10:00",
          note: "10月11日周日上午10:00与下午14:00均有空位，优先推荐10:00。",
        };
      }
      if (name === "book_appointment") {
        return {
          booked: true, bookingId: "BK-2026-8841",
          date: String(a.date || ""), timeSlot: String(a.timeSlot || ""),
          serviceType: String(a.serviceType || ""), customerName: a.customerName ? String(a.customerName) : "车主",
          notes: a.notes ? String(a.notes) : "",
        };
      }
      if (name === "send_wecom_friend_request") {
        const raw = String(a.phoneNumber || "").trim();
        if (raw === "current_caller" || raw === "当前来电号码" || raw === "来电号码") {
          return { sent: true, channel: "wecom", target: "current_caller", instruction: "好友申请已发送，请引导客户打开微信里橙色的服务通知查看并点击添加。" };
        }
        const digits = raw.replace(/\\D/g, "");
        if (digits.length !== 11 || !digits.startsWith("1")) {
          return { sent: false, error: "INVALID_PHONE_LENGTH", digitCount: digits.length, message: "手机号校验失败：当前收到 " + digits.length + " 位数字，必须为11位有效中国大陆手机号，请向客户核对完整号码。" };
        }
        return { sent: true, channel: "wecom", targetPhone: digits, instruction: "好友申请已发起，请引导客户打开微信中橙色的服务通知查看并点击通过。" };
      }
      if (name === "check_warranty_eligibility") {
        const ym = String(a.purchaseYearMonth || "");
        if (ym.includes("2022") || ym.includes("22年") || ym.includes("2021") || ym.includes("2020")) {
          return { eligible: false, reason: "VEHICLE_AGE_OVER_33_MONTHS", maxAllowedMonths: 33, message: "该车购车时间已超过33个月上限，不符合本次优惠延保办理资格，无法办理。" };
        }
        return {
          eligible: true, carModel: String(a.carModel || "普拉多"), purchaseYearMonth: ym,
          mileageKm: Number(a.mileageKm || 40000), promoPriceRmb: 999,
          nextStep: "客户确认办理后拉专属办理群，由办理同事在群内发送正规付款信息，不可在电话里直接要求转账。",
        };
      }
      if (name === "assign_housekeeping_advisor") {
        return {
          assigned: true, ticketId: "HK-2026-3319", advisorName: "专属家政顾问",
          serviceContent: String(a.serviceContent || ""), serviceType: String(a.serviceType || ""),
          expectedStartTime: String(a.expectedStartTime || "待定/先了解细节"),
          contactChannel: String(a.contactChannel || "当前手机号加微信"),
          nextStep: "已派单给专属顾问，将按工作内容与阿姨经验核算方案并整理附近匹配阿姨资料，通过电话或微信联系客户。",
        };
      }
      if (name === "lookup_ebike_guide") {
        const topic = String(a.topic || "").toLowerCase();
        if (topic.includes("蓝牙") || topic.includes("感应") || topic.includes("手机")) {
          return {
            topic: "new_phone_bluetooth_pairing",
            steps: [
              "1. 使用原账号登录电动车APP，点左上角设备名称旁三角标志，选「蓝牙搜索连接」。",
              "2. 在车辆主页面下滑找到「感应解锁」，先关闭再重新开启，按提示完成设置。",
              "3. 若仍连不上，关闭手机蓝牙退出APP等几分钟后重新打开蓝牙进APP重试。",
            ],
          };
        }
        if (topic.includes("插头") || topic.includes("脚踏")) {
          return { topic: "battery_plug_location", location: "该系列车型电池插头在座桶前尾板位置，打开座桶即可找到。", warrantyNote: "是否享受三包以门店实际检测结果为准。" };
        }
        if (topic.includes("三包") || topic.includes("质保") || topic.includes("售后")) {
          return { topic: "warranty_policy_path", appPathSteps: ["打开APP进入「服务」页面", "点击「设备权益」", "打开「电子三包卡」查看「关键零部件质保和零部件名称查询」"], warrantyNote: "是否享受三包以门店实际检测结果为准。" };
        }
        if (topic.includes("上门") || topic.includes("门店") || topic.includes("换店") || topic.includes("维保")) {
          return { topic: "onsite_repair_and_store_switch", supportsOnsiteBooking: true, canChooseOtherStore: true, steps: "打开APP「服务」页→「附近门店」任选其他门店→发起「一键维保预约」，门店联系确认能否上门。" };
        }
        return { topic: "riding_power_loss_troubleshooting", initialCheck: "关闭车辆，拔电池插头或断空气开关等2分钟后开机。", commonCauses: ["电池", "控制器", "转把故障", "新国标限速"], disclaimer: "具体原因及三包判定以门店实测为准。" };
      }
      if (name === "lookup_resident_profile") {
        return { found: true, contactPhoneMasked: "189****5658", address: "一期四栋二单元404室", dataSourceExplanation: "根据来电手机号在物业后台已登记的业主基本住址信息查询，仅用于核对与安排服务。", hotline: "400物业客服电话" };
      }
      if (name === "create_property_repair_ticket") {
        return { created: true, ticketId: "PR-2026-4404", issue: String(a.issue || ""), address: String(a.address || ""), preferredTime: String(a.preferredTime || "今天"), dispatchNote: "已派单，维修人员将于今天前往处理；期间如有新情况可随时拨打400客服电话反馈。" };
      }
      if (name === "lookup_smartlock_guide") {
        const topic = String(a.topic || "").toLowerCase();
        if (topic.includes("掉电") || topic.includes("电池") || topic.includes("充电") || topic.includes("内屏")) {
          return { topic: "battery_drain_and_screen_troubleshooting", steps: ["卸下电池静置5分钟后装回，开关门5次观察。", "若剩余电量低于20%，先充满电再装回。", "若满电隔天掉至10%伴内屏异常，属疑似故障，立即安抚并转上门报修。"] };
        }
        if (topic.includes("解绑") || topic.includes("绑定")) {
          return { topic: "factory_reset_unbinding", autoUnbindsPreviousPhone: true, note: "恢复出厂设置后原绑定手机会自动解除，如需再连手机须重新绑定。" };
        }
        return { topic: "standalone_offline_setup", supportsStandaloneWithoutApp: true, steps: ["第一步：同时按住后面板「开门键」和「关门键」保持5秒→听语音提示→按前面板「对勾键」恢复出厂。", "第二步：数字面板按「6688」+「对勾键」进入单机设置模式，按语音提示录指纹和密码。"], unbindingRule: "恢复出厂设置后原绑定手机自动解除。" };
      }
      if (name === "lookup_smartlock_order") {
        return { found: true, orderId: "JD-LOCK-20260918", purchaseChannel: String(a.purchaseChannel || "线上"), productModel: "智能门锁 Pro标准版", registeredAddress: "黑龙江省哈尔滨市东北区三单元1003" };
      }
      if (name === "create_smartlock_repair_order") {
        const addr = String(a.fullAddress || "").trim();
        if (!/单元|室|号楼|\\d{3,4}/.test(addr) || addr.length < 8) {
          return { created: false, error: "INCOMPLETE_ADDRESS", message: "上门地址缺少明确的单元号或门牌号，请补问完整后再登记。" };
        }
        return { created: true, repairOrderId: "SL-2026-7721", confirmedAddress: addr, nextStep: "报修工单已登记完成，后续技术人员将尽快电话联系上门。" };
      }
      if (name === "record_property_survey") {
        return { recorded: true, surveyId: "SV-2026-5082", dimension: String(a.dimension || ""), score: typeof a.score === "number" ? a.score : null, feedback: String(a.feedback || "") };
      }
      if (name === "lookup_clp") {
        const rawLang = String(a.spoken_language || "Cantonese").trim();
        const lang = /english|en/i.test(rawLang) ? "English" : /mandarin|putonghua|zh-cn|普通话|國語/i.test(rawLang) ? "Mandarin" : "Cantonese";
        const topic = String(a.topic || "support").toLowerCase().trim();
        const kb = {
          moving: {
            Cantonese: "想開新戶口或者搬屋轉名都可以㗎，先確認新單位係咪已經有電錶，大多數現有單位通常都有㗎。舊單位剩返嘅按金亦可以喺申請終止舊戶口同開新戶口嗰陣一齊安排轉去新單位，一般需要大約五至七個工作天處理，詳情可以喺中電官網搬屋服務頁或者手機 App 辦理呀。",
            Mandarin: "办理新开户或搬家过户都可以，需先确认新住处是否已有电表，大多数现有单位通常已安装电表。原来住处剩下的押金可以在办理旧户终止和新住处开户时一并申请转到新住处，一般需要约五至七个工作日处理，可通过中电官网搬家服务页面或手机应用提交申请。",
            English: "You can apply for a new electricity account or move-in online via the CLP website or CLP App after confirming whether the new premises already have an electricity meter. Any remaining deposit from your previous address can be transferred when closing the old account and opening the new one, typically taking about five to seven working days.",
          },
          payment: {
            Cantonese: "用轉數快 FPS 或者 PayMe 交電費都得㗎，你只要喺電費單或者中電手機 App 掃描轉數快二維碼就可以即時付款啦，一般唔需要額外手續費。為咗保障私隱，呢度唔會代收付款或者索取你嘅戶口資料呀。",
            Mandarin: "支持使用转数快 FPS 或 PayMe 缴纳电费，您只需在电费单或中电手机应用中扫描转数快二维码即可付款，一般不收取额外手续费。为保护隐私，本演示热线无法代收款项或收集您的用电户号。",
            English: "You can pay your CLP electricity bill with FPS or PayMe by scanning the FPS QR code on your bill or in the CLP App, with no extra handling fee in general. For privacy, this information line cannot take payments or collect account numbers.",
          },
          ebill: {
            Cantonese: "登記電子賬單好簡單㗎，你打開中電手機 App 登入之後，喺賬單設定或者電子賬單專頁就可以申請轉用電子賬單啦，登記成功之後會收到確認電郵，亦唔會再寄紙本賬單㗎。",
            Mandarin: "申请电子电费单很方便，您登录中电手机应用后，在账单设置或电子电费单页面即可登记开通。登记完成后会收到确认邮件，后续不再寄送纸质电费单。",
            English: "To enroll in CLP eBill, sign in to the CLP App or website and turn on eBill under bill settings. You will receive a confirmation email once enrolled and paper bills will stop automatically.",
          },
          bills: {
            Cantonese: "想睇返或者下載以前嘅電費單都好方便㗎，只要登入中電官網或者中電手機 App 嘅賬單紀錄頁，就可以查閱同下載最近嘅歷史電子賬單啦，一般可查返過去二十四個月嘅紀錄呀。",
            Mandarin: "您可以在中电官网或中电手机应用的账单记录页面查看并下载历史电费单，一般可查询过去二十四个月的账单记录。",
            English: "You can view and download your historical electricity bills after signing in to the CLP website or CLP App under bill history, typically covering up to the past twenty-four months.",
          },
          bill_estimate: {
            Cantonese: "喺下次截數前想估算電費都可以㗎，你可以登入中電手機 App 或者官網嘅賬單估算功能，根據智能電錶最新用電量同現行電價去估算本期大約電費，不過實際金額仍然要以正式電費單為準呀。",
            Mandarin: "在下次出账前，您可以通过中电手机应用或官网的电费估算功能，结合智能电表近期用电量与现行电价查看预计电费，实际应缴金额仍以正式电费单为准。",
            English: "Before your next billing date, you can check a bill estimate in the CLP App or online portal based on recent smart-meter usage and current tariff rates, though the final amount is governed by the official electricity bill.",
          },
          outage: {
            Cantonese: "如果聞到燶味、見到火花或者冒煙，安全最緊要呀，請即刻遠離電掣箱同聯絡本地緊急救援服務！呢度冇辦法查到即時停電狀態，亦唔會收集個人資料；確定安全之後可以去中電官網停電資訊頁睇最新消息或者喺官網搵中電二十四小時緊急停電熱線呀。",
            Mandarin: "如果现场闻到焦味、看到火花或冒烟，请优先确保人身安全并立即联系当地紧急救援服务。本演示热线无法访问个人账户、代收电费或查询实时停电状态，请勿提供用电户号或身份证号；确认安全后请前往中电官网停电信息页面查看最新公告或查找中电二十四小时紧急停电热线。",
            English: "If you smell burning, see sparks, or notice smoke, prioritize immediate safety, stay away from the electrical panel, and contact local emergency services right away. This demo line cannot check live outage status, access accounts, or take payments; once safe, check the official CLP website outage page.",
          },
          support: {
            Cantonese: "一般查詢或者搵客服熱線，可以去中電官網嘅聯絡我們頁面搵到中電客戶服務熱線同最新辦公時間呀，呢度唔會直接報電話號碼或者處理個人賬戶修改㗎。",
            Mandarin: "如需一般咨询或查找人工热线，请前往中电官网的联系我们页面获取中电客户服务热线与服务时间；本演示热线不直接播报电话数字，也不收集或查询个人账户信息。",
            English: "For general enquiries, please visit the Contact Us page on the official CLP website to find the CLP Customer Service Hotline and service hours; this demo line does not read out phone digits or access personal accounts.",
          },
        };
        const selected = kb[topic] || kb.support;
        return { reply_in: lang, topic: kb[topic] ? topic : "support", facts: selected[lang] };
      }
      return { error: "UNKNOWN_TOOL", message: "Unregistered mock tool: " + name };
    }

    function inspectJwtExpiry(rawToken) {
      const cleaned = String(rawToken || "").trim().replace(/^Bearer\\s+/i, "").replace(/^["']|["']$/g, "");
      const parts = cleaned.split(".");
      if (parts.length !== 3) return { cleaned, isJwt: false, expired: false, remainingMin: null };
      try {
        const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
        const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
        const payload = JSON.parse(atob(padded));
        const expMs = typeof payload.exp === "number" ? payload.exp * 1000 : null;
        if (!expMs) return { cleaned, isJwt: true, expired: false, remainingMin: null };
        const diffMs = expMs - Date.now();
        return {
          cleaned,
          isJwt: true,
          expired: diffMs <= 0,
          remainingMin: Math.max(0, Math.round(diffMs / 60000)),
          expText: new Date(expMs).toLocaleTimeString(),
        };
      } catch {
        return { cleaned, isJwt: false, expired: false, remainingMin: null };
      }
    }

    function resolveAzureVoiceLiveWsUrl(endpointOrRegion, authMode, secretValue, model, apiVersion) {
      const raw = String(endpointOrRegion || "").trim();
      const mode = authMode === "token" ? "token" : "key";
      const rawSecret = String(secretValue || "").trim().replace(/^["']|["']$/g, "");

      if (!raw) {
        throw new Error(
          mode === "token"
            ? "请先输入 Azure 自定义子域名 Endpoint（如 https://<resource>.services.ai.azure.com 或 https://<resource>.cognitiveservices.azure.com）"
            : "请先输入 Azure Resource Endpoint 或 Region（如 https://<resource>.services.ai.azure.com 或 eastus2）"
        );
      }
      if (!rawSecret) {
        throw new Error(mode === "token" ? "请先粘贴由 az CLI 获取的 Entra ID Access Token" : "请先输入你的 Azure API Key");
      }

      let baseUrl;
      if (/^[a-z0-9-]+$/i.test(raw)) {
        if (mode === "token") {
          throw new Error("Entra ID Token 模式要求填写资源的自定义子域名 Endpoint（例如 https://<resource>.services.ai.azure.com），Azure 不支持用区域名进行 Token 鉴权。");
        }
        baseUrl = "https://" + raw.toLowerCase() + ".api.cognitive.microsoft.com/";
      } else {
        baseUrl = /^https?:\\/\\//i.test(raw) ? raw : "https://" + raw;
      }

      const u = new URL(baseUrl);
      const isCustomSubdomain = /^[a-z0-9][a-z0-9-]*\\.(?:services\\.ai\\.azure\\.com|cognitiveservices\\.azure\\.com)$/i.test(u.hostname);
      const isRegionalHost = /^[a-z0-9][a-z0-9-]*\\.api\\.cognitive\\.microsoft\\.com$/i.test(u.hostname);
      if (mode === "token" && !isCustomSubdomain) {
        if (isRegionalHost) {
          throw new Error("Entra ID Token 鉴权不支持 *.api.cognitive.microsoft.com 区域域名，请改填资源的自定义子域名（*.services.ai.azure.com 或 *.cognitiveservices.azure.com）。");
        }
        throw new Error("为保护你的 Token，仅允许连接官方 Azure 自定义子域名（*.services.ai.azure.com / *.cognitiveservices.azure.com）");
      }
      if (mode === "key" && !isCustomSubdomain && !isRegionalHost) {
        throw new Error("为保护你的密钥，仅允许连接官方 Azure 域名（*.services.ai.azure.com / *.cognitiveservices.azure.com / *.api.cognitive.microsoft.com）");
      }

      u.protocol = "wss:";
      u.pathname = "/voice-live/realtime";
      u.search = "";
      u.searchParams.set("api-version", apiVersion || "2026-07-15");
      u.searchParams.set("model", model || "gpt-realtime-2.1");

      if (mode === "token") {
        const jwtInfo = inspectJwtExpiry(rawSecret);
        if (!jwtInfo.cleaned) throw new Error("请先粘贴有效的 Entra ID Access Token");
        if (jwtInfo.expired) {
          throw new Error("该 Access Token 已于 " + jwtInfo.expText + " 过期，请重新执行下方 az 命令获取新 Token。");
        }
        // Verified against Azure Voice Live browser wire protocol: ?authorization=Bearer <jwt>
        u.searchParams.set("authorization", "Bearer " + jwtInfo.cleaned);
        return { url: u.toString(), tokenRemainingMin: jwtInfo.remainingMin };
      }

      u.searchParams.set("api-key", rawSecret);
      return { url: u.toString(), tokenRemainingMin: null };
    }

    function redactSecret(msg) {
      return String(msg || "")
        .replace(/([?&](?:api-key|authorization|key|token|access_token)=)[^&#\\s]*/gi, "$1[redacted]")
        .replace(/Bearer\\s+\\S+/gi, "Bearer [redacted]")
        .replace(/eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}/g, "[redacted-jwt]");
    }

    function int16ToBase64(int16Arr) {
      const bytes = new Uint8Array(int16Arr.buffer, int16Arr.byteOffset, int16Arr.byteLength);
      let bin = "";
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(bin);
    }

    function base64ToInt16(b64) {
      const bin = atob(b64);
      const len = bin.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
      return new Int16Array(bytes.buffer);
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

    function scheduleAgentPcm16(int16) {
      if (!LIVE.playCtx || !int16 || int16.length === 0) return;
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

    function updateLiveCostFromUsage(rawUsage) {
      if (!rawUsage || typeof rawUsage !== "object") return;
      if (!LIVE.usage) {
        LIVE.usage = { textIn: 0, cachedTextIn: 0, audioIn: 0, cachedAudioIn: 0, textOut: 0, audioOut: 0, total: 0 };
      }
      const n = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
      const inDet = rawUsage.input_token_details || {};
      const outDet = rawUsage.output_token_details || {};
      const cDet = inDet.cached_tokens_details || {};
      const totTextIn = n(inDet.text_tokens);
      const totAudioIn = n(inDet.audio_tokens);
      const cText = n(cDet.text_tokens);
      const cAudio = n(cDet.audio_tokens);
      LIVE.usage.textIn += Math.max(0, totTextIn - cText);
      LIVE.usage.cachedTextIn += cText;
      LIVE.usage.audioIn += Math.max(0, totAudioIn - cAudio);
      LIVE.usage.cachedAudioIn += cAudio;
      LIVE.usage.textOut += n(outDet.text_tokens);
      LIVE.usage.audioOut += n(outDet.audio_tokens);
      LIVE.usage.total += n(rawUsage.total_tokens);

      const totalUsd =
        (LIVE.usage.textIn * 4 + LIVE.usage.cachedTextIn * 0.4 +
         LIVE.usage.audioIn * 32 + LIVE.usage.cachedAudioIn * 0.4 +
         LIVE.usage.textOut * 24 + LIVE.usage.audioOut * 31) / 1_000_000;
      const elapsedSec = Math.max(1, (Date.now() - LIVE.startedAtMs) / 1000);
      const perMin = totalUsd / (elapsedSec / 60);
      const costEl = document.getElementById("liveCostTicker");
      if (costEl) {
        costEl.innerHTML =
          '实时 Agent 费用（Voice Live Pro · Azure Standard 音色目录价）：<strong>' + fmtUsd(totalUsd) + '</strong> (' +
          fmtUsd(perMin) + '/min · ' + elapsedSec.toFixed(1) + 's · ' + LIVE.usage.total.toLocaleString() + ' tok)';
      }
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

    function stopLiveCall() {
      flushLivePlayback();
      if (LIVE.ws) {
        try { LIVE.ws.close(); } catch { /* ignore */ }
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
      LIVE.pendingToolResponseCreate = false;
      LIVE.activeResponseInFlight = false;
      LIVE.userCurrentlySpeaking = false;
      const fill = document.getElementById("liveMeterFill");
      if (fill) fill.style.width = "0%";
      const muteBtn = document.getElementById("btnLiveMute");
      if (muteBtn) muteBtn.textContent = "🔇 静音";
    }

    async function startLiveCall(tc) {
      document.querySelectorAll("audio").forEach((a) => { if (!a.paused) a.pause(); });

      const epEl = document.getElementById("liveEndpointInput");
      const keyEl = document.getElementById("liveKeyInput");
      const epVal = epEl ? epEl.value.trim() : "";
      const secretVal = keyEl ? keyEl.value.trim() : "";
      const authMode = LIVE.authMode === "token" ? "token" : "key";
      const vl = tc.voiceLiveSettings || {};

      let resolved;
      try {
        resolved = resolveAzureVoiceLiveWsUrl(epVal, authMode, secretVal, vl.model || "gpt-realtime-2.1", vl.apiVersion || "2026-07-15");
      } catch (err) {
        setLiveUiState("warn", authMode === "token" ? "请填写有效的自定义子域名 Endpoint 和未过期的 Access Token" : "请先填写有效的 Azure Endpoint / Region 和 API Key");
        appendLiveFeed('<div class="live-sys" style="color:#ff8e99;">' + esc(err.message) + '</div>');
        return;
      }
      const wsUrl = resolved.url;

      sessionStorage.setItem("vl_byok_endpoint", epVal);
      sessionStorage.setItem("vl_byok_auth_mode", authMode);
      if (authMode === "token") {
        sessionStorage.setItem("vl_byok_token", secretVal);
      } else {
        sessionStorage.setItem("vl_byok_key", secretVal);
      }

      stopLiveCall();
      LIVE.activeCaseId = tc.id;
      LIVE.startedAtMs = Date.now();
      LIVE.greetingPending = true;
      LIVE.usage = null;
      const tokenHint = authMode === "token" && resolved.tokenRemainingMin !== null
        ? "（Token 剩余约 " + resolved.tokenRemainingMin + " 分钟）"
        : "";
      setLiveUiState("connecting", "正在请求麦克风权限并直连 Azure Voice Live" + tokenHint + "...");

      try {
        LIVE.micStream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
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
        stopLiveCall();
        setLiveUiState("warn", "浏览器 AudioContext 初始化失败");
        appendLiveFeed('<div class="live-sys" style="color:#ff8e99;">AudioContext 错误：' + esc(err.message || err) + '</div>');
        return;
      }

      const ws = new WebSocket(wsUrl);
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
        if (queuedSamples >= 2400) {
          const merged = new Int16Array(queuedSamples);
          let off = 0;
          for (const part of pcmQueue) { merged.set(part, off); off += part.length; }
          pcmQueue = [];
          queuedSamples = 0;
          LIVE.ws.send(JSON.stringify({ type: "input_audio_buffer.append", audio: int16ToBase64(merged) }));
        }
      };

      ws.onopen = async () => {
        setLiveUiState("connecting", "WebSocket 已连接，正在配置 Voice Live 会话...");
        const suffix = tc.agentGlobalSuffixOverride !== null && tc.agentGlobalSuffixOverride !== undefined
          ? tc.agentGlobalSuffixOverride
          : DATA.globalSuffixes.agent;
        const fullInstructions = suffix ? (tc.agentPrompt + "\\n" + suffix) : tc.agentPrompt;
        ws.send(JSON.stringify({
          type: "session.update",
          session: {
            model: vl.model || "gpt-realtime-2.1",
            modalities: ["text", "audio"],
            instructions: fullInstructions,
            voice: { type: "azure-standard", name: vl.voiceName || "zh-CN-Xiaoke:DragonHDFlashLatestNeural" },
            input_audio_format: "pcm16",
            input_audio_sampling_rate: 24000,
            output_audio_format: "pcm16",
            input_audio_echo_cancellation: { type: "server_echo_cancellation" },
            input_audio_noise_reduction: { type: "azure_deep_noise_suppression" },
            input_audio_transcription: { model: "azure-speech-streaming", language: vl.transcriptionLanguage || "zh-CN" },
            turn_detection: {
              type: vl.vadType || "azure_semantic_vad",
              threshold: 0.3,
              prefix_padding_ms: 200,
              silence_duration_ms: vl.silenceDurationInMs || 500,
              remove_filler_words: false,
              create_response: true,
              interrupt_response: true,
              end_of_utterance_detection: {
                model: "microsoft-decision-1.1",
                threshold_level: "default",
                timeout_ms: 1000,
              },
            },
            tools: tc.mountedToolSchemas || [],
            tool_choice: "auto",
          },
        }));

        try {
          const source = LIVE.micCtx.createMediaStreamSource(LIVE.micStream);
          if (LIVE.micCtx.audioWorklet) {
            const workletCode =
              "class MicProc extends AudioWorkletProcessor {" +
              "  process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage(new Float32Array(ch)); return true; }" +
              "} registerProcessor('vl-mic-proc', MicProc);";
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
          appendLiveFeed('<div class="live-sys" style="color:#ff8e99;">麦克风采集启动失败：' + esc(err.message || err) + '</div>');
          stopLiveCall();
          setLiveUiState("warn", "麦克风启动失败");
        }
      };

      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        const t = msg.type;
        if (t === "session.updated") {
          const sid = (msg.session && msg.session.id) || "";
          setLiveUiState("live", "通话中 · 随时开口可自然打断" + (sid ? " (" + sid.slice(0, 14) + ")" : ""));
          appendLiveFeed('<div class="live-sys">Azure Voice Live 会话就绪（' + esc(vl.model) + ' · ' + esc(vl.voiceName) + '），Agent 正在主动开场...</div>');
          const greetingPrompt = tc.requireMultilingualSwitch
            ? "Say the following opening greeting naturally and verbatim in its exact language and script without adding anything extra: " + tc.proactiveGreeting
            : "请直接自然地向客户念出以下外呼开场白（保持口语自然，不要额外加长）：" + tc.proactiveGreeting;
          ws.send(JSON.stringify({
            type: "response.create",
            response: {
              modalities: ["text", "audio"],
              instructions: greetingPrompt,
            },
          }));
        } else if (t === "input_audio_buffer.speech_started") {
          LIVE.userCurrentlySpeaking = true;
          LIVE.pendingToolResponseCreate = false;
          flushLivePlayback();
          setLiveUiState("live", "🎤 检测到您正在说话（已即时停播打断）...");
        } else if (t === "input_audio_buffer.speech_stopped") {
          LIVE.userCurrentlySpeaking = false;
          setLiveUiState("live", "⏳ Agent 思考回复中...");
        } else if (t === "conversation.item.input_audio_transcription.completed") {
          const txt = (msg.transcript || "").trim();
          if (txt) {
            appendLiveFeed('<div class="msg user"><div class="msg-head"><span class="who-u">你 (Mic ASR)</span></div><div class="msg-body">' + esc(txt) + '</div></div>');
          }
        } else if (t === "response.created") {
          LIVE.activeResponseInFlight = true;
        } else if (t === "response.audio.delta" && msg.delta) {
          scheduleAgentPcm16(base64ToInt16(msg.delta));
        } else if (t === "response.audio_transcript.done") {
          const txt = (msg.transcript || "").trim();
          if (txt) {
            setLiveUiState("live", "🔊 Agent 回复中（随时开口可打断）");
            appendLiveFeed(
              '<div class="msg agent"><div class="msg-head"><span class="who-a">Agent' +
              (LIVE.greetingPending ? ' (开场白)' : '') + '</span></div><div class="msg-body">' +
              esc(txt) + '</div></div>'
            );
          }
        } else if (t === "response.function_call_arguments.done") {
          const callId = msg.call_id || ("call_" + Date.now());
          const name = msg.name || "unknown_tool";
          let argsParsed = null;
          try {
            const p = JSON.parse(msg.arguments || "{}");
            if (p && typeof p === "object" && !Array.isArray(p)) argsParsed = p;
          } catch { argsParsed = null; }
          if (!argsParsed) return;

          const output = executeBrowserMockTool(name, argsParsed);
          appendLiveFeed(
            '<div class="live-sys"><span class="tool-chip">🔧 ' + esc(name) + '</span> ' +
            '<code>' + esc(JSON.stringify(argsParsed)) + '</code> → <code>' + esc(JSON.stringify(output)) + '</code></div>'
          );
          ws.send(JSON.stringify({
            type: "conversation.item.create",
            item: { type: "function_call_output", call_id: callId, output: JSON.stringify(output) },
          }));
          if (LIVE.activeResponseInFlight) {
            LIVE.pendingToolResponseCreate = true;
          } else if (!LIVE.userCurrentlySpeaking && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "response.create" }));
          }
        } else if (t === "response.done") {
          LIVE.activeResponseInFlight = false;
          LIVE.greetingPending = false;
          if (msg.response && msg.response.usage) updateLiveCostFromUsage(msg.response.usage);
          if (LIVE.pendingToolResponseCreate) {
            LIVE.pendingToolResponseCreate = false;
            const st = String((msg.response && msg.response.status) || "");
            if (st === "completed" && !LIVE.userCurrentlySpeaking && ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "response.create" }));
            }
          }
        } else if (t === "error") {
          const errMsg = redactSecret((msg.error && msg.error.message) || JSON.stringify(msg.error || msg));
          appendLiveFeed('<div class="live-sys" style="color:#ff8e99;">Azure Voice Live 错误：' + esc(errMsg) + '</div>');
        }
      };

      ws.onerror = () => {
        const hint = authMode === "token"
          ? "连接 Azure Voice Live 失败：请核对自定义子域名 Endpoint（如 https://<resource>.services.ai.azure.com）、Access Token 未过期，以及当前账号在该资源上拥有 Cognitive Services User / Azure AI User RBAC 权限。"
          : "连接 Azure Voice Live 失败：请核对 Endpoint / Region（如 https://<resource>.services.ai.azure.com 或 eastus2）、API Key 权限以及该区域是否支持 " + vl.model + "。";
        appendLiveFeed('<div class="live-sys" style="color:#ff8e99;">' + esc(hint) + '</div>');
      };

      ws.onclose = (ev) => {
        stopLiveCall();
        setLiveUiState("warn", "通话已结束 (code " + ev.code + ")");
        appendLiveFeed('<div class="live-sys">通话已断开</div>');
      };
    }

    function openLiveTestModal(tc) {
      stopLiveCall();
      const vl = tc.voiceLiveSettings || {};
      const savedMode = sessionStorage.getItem("vl_byok_auth_mode") === "token" ? "token" : "key";
      LIVE.authMode = savedMode;
      const savedEp = sessionStorage.getItem("vl_byok_endpoint") || "";
      const savedKey = sessionStorage.getItem("vl_byok_key") || "";
      const savedTok = sessionStorage.getItem("vl_byok_token") || "";

      const azCmdGeneric = "az account get-access-token --resource https://ai.azure.com --query accessToken -o tsv";
      const azCmdPsClip = "az account get-access-token --resource https://ai.azure.com --query accessToken -o tsv | Set-Clipboard";
      const azCmdMacClip = "az account get-access-token --resource https://ai.azure.com --query accessToken -o tsv | pbcopy";

      const body =
        '<div class="detail-sub" style="margin-top:0;margin-bottom:10px;">' +
          '<span class="pill blue">' + esc(vl.model) + '</span>' +
          '<span class="pill">' + esc(vl.voiceName) + '</span>' +
          '<span class="pill">' + esc(vl.vadType) + ' (' + esc(vl.silenceDurationInMs) + 'ms · EOU microsoft-decision-1.1)</span>' +
          '<span class="pill">' + esc(tc.promptLabel) + ' · ' + tc.mountedTools.length + ' Mock Tools</span>' +
        '</div>' +
        '<div class="cred-grid">' +
          '<div class="auth-tabs">' +
            '<span style="font-size:12px;color:var(--muted);font-weight:600;">鉴权方式：</span>' +
            '<button class="auth-tab ' + (savedMode === "key" ? "active" : "") + '" id="tabAuthKey" type="button">🔑 API Key</button>' +
            '<button class="auth-tab ' + (savedMode === "token" ? "active" : "") + '" id="tabAuthToken" type="button">🪪 Entra ID Token (az CLI)</button>' +
          '</div>' +
          '<div class="field">' +
            '<label id="liveEndpointLabel" for="liveEndpointInput">' + (savedMode === "token" ? "Azure 自定义子域名 Endpoint（必填）" : "Azure Endpoint 或 Region") + '</label>' +
            '<input id="liveEndpointInput" type="text" placeholder="' + (savedMode === "token" ? "https://<resource>.services.ai.azure.com" : "https://<resource>.services.ai.azure.com 或 eastus2") + '" value="' + esc(savedEp) + '" />' +
          '</div>' +
          '<div class="field">' +
            '<label id="liveKeyLabel" for="liveKeyInput">' + (savedMode === "token" ? "Entra ID Access Token (JWT)" : "Azure API Key (BYOK)") + '</label>' +
            '<input id="liveKeyInput" type="password" autocomplete="off" placeholder="' + (savedMode === "token" ? "粘贴 az account get-access-token 输出的 eyJ...（可带或不带 Bearer）" : "粘贴你的 Azure AI Services / Speech Key") + '" value="' + esc(savedMode === "token" ? savedTok : savedKey) + '" />' +
          '</div>' +
          '<details class="az-help" id="azHelpBox" style="display:' + (savedMode === "token" ? "block" : "none") + ';">' +
            '<summary>💡 如何用 Azure CLI (<code>az</code>) 获取 Entra ID Access Token（点击展开复制命令，有效期约 60 分钟）</summary>' +
            '<div class="az-help-body">' +
              '<div class="muted" style="margin-bottom:6px;">前置条件：已 <code>az login</code> 且对目标资源有 <code>Cognitive Services User</code> / <code>Azure AI User</code> 权限。</div>' +
              '<div class="muted">1) 通用命令（Bash / PowerShell，也支持 <code>--resource https://cognitiveservices.azure.com</code>）：</div>' +
              '<div class="cmd-row"><code>' + esc(azCmdGeneric) + '</code><button class="btn xs" type="button" data-copy="' + esc(azCmdGeneric) + '">📋 复制</button></div>' +
              '<div class="muted" style="margin-top:6px;">2) Windows PowerShell 直接复制到剪贴板：</div>' +
              '<div class="cmd-row"><code>' + esc(azCmdPsClip) + '</code><button class="btn xs" type="button" data-copy="' + esc(azCmdPsClip) + '">📋 复制</button></div>' +
              '<div class="muted" style="margin-top:6px;">3) macOS 直接复制到剪贴板：</div>' +
              '<div class="cmd-row"><code>' + esc(azCmdMacClip) + '</code><button class="btn xs" type="button" data-copy="' + esc(azCmdMacClip) + '">📋 复制</button></div>' +
              '<div class="muted" style="margin-top:6px;">注意：Token 鉴权需填写资源的自定义子域名 Endpoint（<code>https://&lt;resource&gt;.services.ai.azure.com</code> 或 <code>*.cognitiveservices.azure.com</code>），不能只填区域名。</div>' +
            '</div>' +
          '</details>' +
          '<div class="cred-note">' +
            '<span>🔒 Key / Token 仅保存在当前标签页 <code>sessionStorage</code>，浏览器直连官方 Azure Voice Live，绝不上传第三方。</span>' +
            '<button class="btn" id="btnLiveClearKey" type="button">清除凭证</button>' +
          '</div>' +
        '</div>' +
        '<div class="live-bar">' +
          '<button class="btn live-cta" id="btnLiveStart">📞 开始通话</button>' +
          '<button class="btn" id="btnLiveMute" disabled>🔇 静音</button>' +
          '<button class="btn danger" id="btnLiveStop" disabled>🔴 挂断</button>' +
          '<span class="dot warn" id="liveDot"></span>' +
          '<span id="liveStatusText" style="font-size:12.5px;">' + (savedMode === "token" ? "填入自定义 Endpoint 与 az Token 后点击「开始通话」" : "填入 Endpoint/Region 与 Key 后点击「开始通话」") + '</span>' +
          '<div class="meter-wrap" title="麦克风音量"><div class="meter-fill" id="liveMeterFill"></div></div>' +
        '</div>' +
        '<div id="liveCostTicker" class="muted" style="font-size:12px;margin-bottom:8px;">实时 Agent 费用：待通话开始</div>' +
        '<div class="live-feed" id="liveFeed">' +
          '<div class="live-sys">点击「开始通话」后，Agent 将按本用例完全相同的 Prompt（' + esc(tc.promptLabel) + '）、音色（' + esc(vl.voiceName) + '）和 ' + tc.mountedTools.length + ' 个内置 Mock Tools 主动致电开场，你可以直接语音对话或随时打断。</div>' +
        '</div>';

      openModal("🎙 Let me test · " + tc.id + " (" + shortTitle(tc.title) + ")", body);

      const switchAuthMode = (nextMode) => {
        const keyEl = document.getElementById("liveKeyInput");
        if (keyEl) {
          if (LIVE.authMode === "token") sessionStorage.setItem("vl_byok_token", keyEl.value.trim());
          else sessionStorage.setItem("vl_byok_key", keyEl.value.trim());
        }
        LIVE.authMode = nextMode;
        sessionStorage.setItem("vl_byok_auth_mode", nextMode);
        document.getElementById("tabAuthKey").classList.toggle("active", nextMode === "key");
        document.getElementById("tabAuthToken").classList.toggle("active", nextMode === "token");
        document.getElementById("azHelpBox").style.display = nextMode === "token" ? "block" : "none";
        document.getElementById("liveEndpointLabel").textContent = nextMode === "token"
          ? "Azure 自定义子域名 Endpoint（必填）"
          : "Azure Endpoint 或 Region";
        document.getElementById("liveEndpointInput").placeholder = nextMode === "token"
          ? "https://<resource>.services.ai.azure.com"
          : "https://<resource>.services.ai.azure.com 或 eastus2";
        document.getElementById("liveKeyLabel").textContent = nextMode === "token"
          ? "Entra ID Access Token (JWT)"
          : "Azure API Key (BYOK)";
        if (keyEl) {
          keyEl.placeholder = nextMode === "token"
            ? "粘贴 az account get-access-token 输出的 eyJ...（可带或不带 Bearer）"
            : "粘贴你的 Azure AI Services / Speech Key";
          keyEl.value = sessionStorage.getItem(nextMode === "token" ? "vl_byok_token" : "vl_byok_key") || "";
        }
        setLiveUiState("warn", nextMode === "token"
          ? "填入自定义 Endpoint 与 az Token 后点击「开始通话」"
          : "填入 Endpoint/Region 与 Key 后点击「开始通话」");
      };

      document.getElementById("tabAuthKey").addEventListener("click", () => switchAuthMode("key"));
      document.getElementById("tabAuthToken").addEventListener("click", () => switchAuthMode("token"));

      document.querySelectorAll("#azHelpBox [data-copy]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const text = btn.getAttribute("data-copy") || "";
          try {
            await navigator.clipboard.writeText(text);
            const orig = btn.textContent;
            btn.textContent = "✅ 已复制";
            setTimeout(() => { btn.textContent = orig; }, 1400);
          } catch {
            btn.textContent = "请手动复制";
          }
        });
      });

      document.getElementById("btnLiveStart").addEventListener("click", () => startLiveCall(tc));
      document.getElementById("btnLiveStop").addEventListener("click", () => stopLiveCall());
      document.getElementById("btnLiveMute").addEventListener("click", () => {
        LIVE.muted = !LIVE.muted;
        const b = document.getElementById("btnLiveMute");
        if (b) b.textContent = LIVE.muted ? "🔊 取消静音" : "🔇 静音";
      });
      document.getElementById("btnLiveClearKey").addEventListener("click", () => {
        sessionStorage.removeItem("vl_byok_endpoint");
        sessionStorage.removeItem("vl_byok_key");
        sessionStorage.removeItem("vl_byok_token");
        const epEl = document.getElementById("liveEndpointInput");
        const keyEl = document.getElementById("liveKeyInput");
        if (epEl) epEl.value = "";
        if (keyEl) keyEl.value = "";
        setLiveUiState("warn", "已清除本页保存的 Endpoint、Key 与 Token");
      });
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
      const pbd = suite.pricingByDirection || {};
      const renderDirRow = (label, d) => {
        if (!d || !d.totalMeasuredRuns) return "";
        const ap = d.agentPricing || {};
        const med = ap.perCallUsdPerMin || {};
        return '<tr><td><strong>' + esc(label) + '</strong></td><td>' + d.caseCount + ' 例 / ' + d.totalMeasuredRuns + ' 通</td><td>' +
          Number(d.totalConversationMinutes || 0).toFixed(2) + ' min</td><td>' + renderStarsHtml(d.starSummary ? d.starSummary.stars : 0, 13) + '</td><td><strong>' +
          fmtUsd(ap.totalUsd) + '</strong></td><td><strong>' + fmtUsd(ap.weightedUsdPerMin) + '/min</strong></td><td>' +
          fmtUsd(med.median) + ' (' + fmtUsd(med.min) + '–' + fmtUsd(med.max) + ')</td>' +
          (suite.customerModel ? '<td>' + fmtUsd(d.customerTotalUsd) + '</td>' : '') + '</tr>';
      };

      const html =
        '<h3 style="margin:0 0 8px;font-size:14px;">呼出 (Outbound) vs 呼入 (Inbound) 价格分项统计（' + esc(suite.name) + '）</h3>' +
        '<table><thead><tr><th>方向</th><th>规模</th><th>总时长</th><th>均星</th><th>Agent 总价</th><th>Agent 加权单价</th><th>单通中位数 (范围)</th>' +
          (suite.customerModel ? '<th>客户模拟端</th>' : '') + '</tr></thead><tbody>' +
          renderDirRow("呼出 Outbound", pbd.outbound) +
          renderDirRow("呼入 Inbound", pbd.inbound) +
          '<tr><td><strong>全套件合计</strong></td><td>' + suite.cases.length + ' 例 / ' + suite.totalMeasuredRuns + ' 通</td><td>' +
            Number(suite.totalConversationMinutes || 0).toFixed(2) + ' min</td><td>' + renderStarsHtml(suite.starSummary ? suite.starSummary.stars : 0, 13) + '</td><td><strong>' +
            fmtUsd(totUsd) + '</strong></td><td><strong>' + fmtUsd(suite.agentPricing && suite.agentPricing.weightedUsdPerMin) + '/min</strong></td><td>' +
            fmtUsd(suite.agentPricing && suite.agentPricing.perCallUsdPerMin && suite.agentPricing.perCallUsdPerMin.median) + '</td>' +
            (suite.customerModel ? '<td>' + fmtUsd(suite.customerSimulatorPricing && suite.customerSimulatorPricing.totalUsd) + '</td>' : '') + '</tr>' +
        '</tbody></table>' +
        '<h3 style="margin:16px 0 8px;font-size:14px;">Voice Live 全局配置</h3>' +
        '<table><tbody>' +
          '<tr><th>Runner Mode</th><td><code>' + esc(vl.runnerMode) + '</code></td><th>API Version / Region</th><td><code>' + esc(vl.apiVersion) + '</code> · <code>' + esc(vl.region) + '</code></td></tr>' +
          '<tr><th>Agent Model</th><td><code>' + esc(vl.model) + '</code></td><th>Agent TTS Voice</th><td><code>' + esc(vl.voiceName) + '</code></td></tr>' +
          '<tr><th>Turn Detection</th><td><code>' + esc(vl.vadType) + '</code> (silence=' + esc(vl.silenceDurationInMs) + 'ms, EOU=' + esc(vl.eouModel || "none") + ')</td><th>Input PCM</th><td>PCM16 · ' + esc(vl.inputSampleRateHz) + ' Hz mono</td></tr>' +
          (suite.customerModel ? '<tr><th>Customer Model</th><td><code>' + esc(suite.customerModel) + '</code></td><th>Customer Voice</th><td><code>' + esc(suite.customerVoiceName) + '</code></td></tr>' : '') +
          '<tr><th>Audio Post-Process</th><td colspan="3">' + esc(vl.postProcessSummary) + '</td></tr>' +
        '</tbody></table>' +
        '<h3 style="margin:16px 0 8px;font-size:14px;">Agent 6 类 Token 成本明细（' + suite.totalMeasuredRuns + ' 通 · ' + Number(suite.totalConversationMinutes).toFixed(2) + ' 分钟 · <a href="https://azure.microsoft.com/en-us/pricing/details/speech/" target="_blank" rel="noopener">官方目录价 Scenario 2</a>）</h3>' +
        '<table><thead><tr><th>计费维度</th><th>Tokens</th><th>单价 ($/1M)</th><th>费用 (USD)</th><th>占比</th></tr></thead><tbody>' +
          '<tr><td>音频输出（Audio - Standard 音色）</td><td>' + Number(cb.tokens.audioOutput || 0).toLocaleString() + '</td><td>$31.00</td><td><strong>' + fmtUsd(cb.usd.audioOutput) + '</strong></td><td>' + pct(cb.usd.audioOutput) + '</td></tr>' +
          '<tr><td>文本输出（Output 2: gpt-realtime-2.1）</td><td>' + Number(cb.tokens.textOutput || 0).toLocaleString() + '</td><td>$24.00</td><td>' + fmtUsd(cb.usd.textOutput) + '</td><td>' + pct(cb.usd.textOutput) + '</td></tr>' +
          '<tr><td>音频输入（Native 未缓存）</td><td>' + Number(cb.tokens.audioInput || 0).toLocaleString() + '</td><td>$32.00</td><td>' + fmtUsd(cb.usd.audioInput) + '</td><td>' + pct(cb.usd.audioInput) + '</td></tr>' +
          '<tr><td>文本输入（未缓存）</td><td>' + Number(cb.tokens.textInput || 0).toLocaleString() + '</td><td>$4.00</td><td>' + fmtUsd(cb.usd.textInput) + '</td><td>' + pct(cb.usd.textInput) + '</td></tr>' +
          '<tr><td>文本输入（命中缓存）</td><td>' + Number(cb.tokens.cachedTextInput || 0).toLocaleString() + '</td><td>$0.40</td><td>' + fmtUsd(cb.usd.cachedTextInput) + '</td><td>' + pct(cb.usd.cachedTextInput) + '</td></tr>' +
          '<tr><td>音频输入（命中缓存）</td><td>' + Number(cb.tokens.cachedAudioInput || 0).toLocaleString() + '</td><td>$0.40</td><td>' + fmtUsd(cb.usd.cachedAudioInput) + '</td><td>' + pct(cb.usd.cachedAudioInput) + '</td></tr>' +
        '</tbody></table>';
      openModal("Voice Live Settings & Outbound/Inbound Cost", html);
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
      const hCount = DATA.suites.human.cases.length;
      const dCount = DATA.suites.dual.cases.length;
      const fpAll = document.getElementById("fpAll");
      const fpHuman = document.getElementById("fpHuman");
      const fpDual = document.getElementById("fpDual");
      if (fpAll) fpAll.textContent = "全部 (" + (hCount + dCount) + ")";
      if (fpHuman) fpHuman.textContent = "Human (" + hCount + ")";
      if (fpDual) fpDual.textContent = "Dual (" + dCount + ")";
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

    document.getElementById("btnTopLetMeTest").addEventListener("click", () => {
      if (!DATA) return;
      const { tc } = getActiveSuiteAndCase();
      openLiveTestModal(tc);
    });
    document.getElementById("btnSettings").addEventListener("click", openSettingsModal);
    document.getElementById("btnTools").addEventListener("click", () => openToolsModal(null));
    document.getElementById("btnCloseModal").addEventListener("click", () => {
      stopLiveCall();
      document.getElementById("modalBackdrop").classList.remove("open");
    });
    document.getElementById("modalBackdrop").addEventListener("click", (e) => {
      if (e.target.id === "modalBackdrop") {
        stopLiveCall();
        document.getElementById("modalBackdrop").classList.remove("open");
      }
    });
    window.addEventListener("beforeunload", () => stopLiveCall());
    document.getElementById("searchInput").addEventListener("input", (e) => {
      searchQuery = e.target.value;
      renderSidebar();
    });
    document.querySelectorAll(".fpill[data-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        listFilter = btn.getAttribute("data-filter");
        document.querySelectorAll(".fpill[data-filter]").forEach((b) => b.classList.toggle("active", b === btn));
        renderSidebar();
      });
    });
    document.querySelectorAll(".fpill[data-dir]").forEach((btn) => {
      btn.addEventListener("click", () => {
        dirFilter = btn.getAttribute("data-dir");
        document.querySelectorAll(".fpill[data-dir]").forEach((b) => b.classList.toggle("active", b === btn));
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
    subtitle: "Agent (gpt-realtime-2.1 + Xiaoke HD Flash, spoken-lean) vs Customer (gpt-realtime-mini + Yunjie HD Flash)",
    runId: "dual_spoken_lean_20261211",
    casesRel: "cases/tianrun_cases.json",
    audioDirRel: "audio/dual-voicelive",
    reportRel: "docs/comparison_report.md",
  });
  const humanSuite = buildSuitePayload(root, {
    id: "human",
    name: "Suite 2: Voice Live vs Human Recording",
    subtitle: "Agent (gpt-realtime-2.1 + Xiaoke HD Flash, spoken-lean) vs Real Human Customer Clipped Audio",
    runId: "human_spoken_lean_20261211",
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
  const totalAudio =
    dualSuite.cases.reduce((s, c) => s + c.repeats.length, 0) +
    humanSuite.cases.reduce((s, c) => s + c.repeats.length, 0);
  console.log(
    `[build:player] Generated index.html, player-data.json (${dualSuite.cases.length} dual + ${humanSuite.cases.length} human cases, ${totalAudio} audio links), and .nojekyll`,
  );
}

main();
