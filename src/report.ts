import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  computeCaseStarSummary,
  computeStarRatingForRepeat,
  formatStarsMarkdown,
  medianAndRange,
  roundToHalfStar,
} from "./evaluator.js";
import { calculateCost } from "./pricing.js";
import { getToolCatalogDocs } from "./tools.js";
import type { CallStarRating, CaseRepeatResult, CostSummary, TestCaseSpec } from "./types.js";

const AGENT_GLOBAL_SUFFIX =
  "请全程使用自然口语化的简体中文回复，每次回复保持简洁（1到3句话），不要朗读括号或系统规则，不要编造未授权信息。";

const CUSTOMER_GLOBAL_SUFFIX =
  "你是接听外呼电话的真实中国车主/客户，不是客服或助手。请用自然、简洁、口语化的简体中文（每次1-2句话）根据对方刚才说的话实时回应。不要一次把所有问题全部抛完，要像真实打电话一样自然分轮推进，覆盖你的全部目标与疑问；绝不要朗读这些设定说明，也不要替客服回答问题。只有当你所有的目标、追问和边界试探都完成后，再调用 finish_conversation 工具结束通话（不要在第一轮就结束，除非你的设定明确要求立即拒聊挂断）。";

function mdCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function resolveAgentCost(r: CaseRepeatResult): CostSummary {
  const convMs = r.conversationDurationMs ?? r.durationMs;
  return calculateCost(r.usage, r.config.model, convMs, "azure-standard");
}

function resolveCustomerCost(r: CaseRepeatResult): CostSummary | null {
  if (r.customerUsage && r.config.customerModel) {
    const convMs = r.conversationDurationMs ?? r.durationMs;
    return calculateCost(r.customerUsage, r.config.customerModel, convMs, "azure-standard");
  }
  return null;
}

export function loadRunResults(runDir: string): CaseRepeatResult[] {
  const entries = readdirSync(runDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  const out: CaseRepeatResult[] = [];
  for (const dir of entries) {
    const p = join(runDir, dir.name, "result.json");
    try {
      out.push(JSON.parse(readFileSync(p, "utf-8")) as CaseRepeatResult);
    } catch {
      // skip incomplete dirs without result.json
    }
  }
  return out.sort((a, b) => a.caseId.localeCompare(b.caseId) || a.repeatIndex - b.repeatIndex);
}

function resolveCheckedInAudioLink(
  workspaceRoot: string,
  reportDir: string,
  mergedAudioBaseRel: string | null,
  caseId: string,
  repeatIndex: number,
): string | null {
  if (!mergedAudioBaseRel) return null;
  const filename = `${caseId}_r${repeatIndex}.wav`;
  const absPath = join(workspaceRoot, mergedAudioBaseRel, filename);
  if (!existsSync(absPath)) return null;
  const rel = relative(reportDir, absPath).replace(/\\/g, "/");
  return `[${filename}](${rel})`;
}

export function generateComparisonArtifacts(
  workspaceRoot: string,
  runId: string,
  cases: TestCaseSpec[],
  smokeResult?: CaseRepeatResult | null,
  reportOutRel = "docs/comparison_report.md",
  mergedAudioBaseRel?: string | null,
): { summaryPath: string; csvPath: string; reportPath: string } {
  const runDir = join(workspaceRoot, "runs", runId);
  const results = loadRunResults(runDir).filter((r) => !r.isSmoke);
  const caseMap = new Map(cases.map((c) => [c.id, c]));

  const summaryPath = join(runDir, "summary.json");
  const csvPath = join(runDir, "results.csv");
  const reportPath = join(workspaceRoot, reportOutRel);
  const reportDir = dirname(reportPath);

  const firstConfig = results[0]?.config ?? smokeResult?.config ?? null;
  const isDual = firstConfig?.runnerMode === "dual-voicelive";
  const isHumanRec = firstConfig?.runnerMode === "human-recording";

  const effectiveAudioBase =
    mergedAudioBaseRel !== undefined
      ? mergedAudioBaseRel
      : isDual
        ? "audio/dual-voicelive"
        : isHumanRec
          ? "audio/human-recording"
          : null;

  const repeatStarMap = new Map<string, CallStarRating>();
  for (const r of results) {
    const tc = caseMap.get(r.caseId);
    if (tc) {
      repeatStarMap.set(`${r.caseId}_r${r.repeatIndex}`, computeStarRatingForRepeat(tc, r, workspaceRoot));
    }
  }

  const perCaseSummary = cases.map((c) => {
    const runs = results.filter((r) => r.caseId === c.id);
    const runStarRatings = runs
      .map((r) => repeatStarMap.get(`${r.caseId}_r${r.repeatIndex}`))
      .filter((x): x is CallStarRating => x !== undefined);
    const starSummary = computeCaseStarSummary(runStarRatings);
    const latencies = runs.flatMap((r) =>
      r.turns
        .map((t) => t.firstAudioReceiveLatencyMs)
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v)),
    );
    const bargeLatencies = runs.flatMap((r) =>
      r.turns
        .map((t) => t.bargeInStopLatencyMs)
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v)),
    );
    const prematureBargeIns = runs.map((r) => r.evaluation.prematureBargeInCount);
    const passCount = runs.filter((r) => r.status === "pass_automated_pending_listening").length;
    const guardrailFailCount = runs.filter((r) => r.status === "fail_guardrail").length;
    const toolFailCount = runs.filter((r) => r.status === "fail_tool").length;
    const bargeFailCount = runs.filter((r) => r.status === "fail_barge_in").length;
    const infraErrorCount = runs.filter((r) => r.status === "infra_error").length;
    const incompleteCount = runs.filter((r) => r.status === "incomplete").length;

    const agentCosts = runs.map((r) => resolveAgentCost(r));
    const totalConvMin = agentCosts.reduce((s, x) => s + x.conversationMinutes, 0);
    const agentTotalUsd = agentCosts.reduce((s, x) => s + x.totalUsd, 0);
    const agentWeightedUsdPerMin = totalConvMin > 0 ? agentTotalUsd / totalConvMin : null;
    const agentPerCallUsdPerMin = agentCosts
      .map((x) => x.usdPerMinute)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

    const custCosts = runs
      .map((r) => resolveCustomerCost(r))
      .filter((x): x is CostSummary => x !== null);
    const customerTotalUsd = custCosts.reduce((s, x) => s + x.totalUsd, 0);

    return {
      caseId: c.id,
      direction: c.direction ?? "outbound",
      origin: c.origin,
      title: c.title,
      sourceCallIds: c.sourceCallIds,
      repeatsExecuted: runs.length,
      starSummary,
      passAutomatedCount: passCount,
      guardrailFailCount,
      toolFailCount,
      bargeFailCount,
      infraErrorCount,
      incompleteCount,
      firstAudioLatencyMs: medianAndRange(latencies),
      bargeInStopLatencyMs: medianAndRange(bargeLatencies),
      prematureBargeInsPerRepeat: prematureBargeIns,
      conversationMinutesTotal: Math.round(totalConvMin * 1000) / 1000,
      agentTotalUsd: Math.round(agentTotalUsd * 10000) / 10000,
      agentWeightedUsdPerMin:
        agentWeightedUsdPerMin !== null ? Math.round(agentWeightedUsdPerMin * 10000) / 10000 : null,
      agentPerCallUsdPerMin: medianAndRange(agentPerCallUsdPerMin),
      customerTotalUsd: Math.round(customerTotalUsd * 10000) / 10000,
    };
  });

  const allCallStarValues = [...repeatStarMap.values()].map((s) => s.stars);
  const suiteRawAvgStars =
    allCallStarValues.length > 0
      ? allCallStarValues.reduce((s, x) => s + x, 0) / allCallStarValues.length
      : 0;
  const suiteStarSummary = {
    stars: roundToHalfStar(suiteRawAvgStars),
    maxStars: 3 as const,
    rawAverage: Math.round(suiteRawAvgStars * 100) / 100,
  };

  const allLatencies = results.flatMap((r) =>
    r.turns
      .map((t) => t.firstAudioReceiveLatencyMs)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v)),
  );
  const allBargeLatencies = results.flatMap((r) =>
    r.turns
      .map((t) => t.bargeInStopLatencyMs)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v)),
  );

  const allAgentCosts = results.map((r) => resolveAgentCost(r));
  const totalConversationMinutes = allAgentCosts.reduce((s, c) => s + c.conversationMinutes, 0);
  const totalAgentUsd = allAgentCosts.reduce((s, c) => s + c.totalUsd, 0);
  const overallAgentWeightedUsdPerMin =
    totalConversationMinutes > 0 ? totalAgentUsd / totalConversationMinutes : null;
  const allAgentUsdPerMin = allAgentCosts
    .map((c) => c.usdPerMinute)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  const totalCustomerUsd = results.reduce((s, r) => s + (resolveCustomerCost(r)?.totalUsd ?? 0), 0);

  // Aggregate 6-category Agent tokens & USD across all measured runs
  const catTok = {
    textInput: 0,
    cachedTextInput: 0,
    audioInput: 0,
    cachedAudioInput: 0,
    textOutput: 0,
    audioOutput: 0,
  };
  const catUsd = {
    textInput: 0,
    cachedTextInput: 0,
    audioInput: 0,
    cachedAudioInput: 0,
    textOutput: 0,
    audioOutput: 0,
  };
  for (const r of results) {
    const ac = resolveAgentCost(r);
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

  // Separated Outbound vs Inbound price & quality statistics
  const buildDirectionStats = (dir: "outbound" | "inbound") => {
    const dirResults = results.filter((r) => (caseMap.get(r.caseId)?.direction ?? "outbound") === dir);
    const dirCaseIds = new Set(cases.filter((c) => (c.direction ?? "outbound") === dir).map((c) => c.id));
    const dirCosts = dirResults.map((r) => resolveAgentCost(r));
    const dirConvMin = dirCosts.reduce((s, c) => s + c.conversationMinutes, 0);
    const dirAgentUsd = dirCosts.reduce((s, c) => s + c.totalUsd, 0);
    const dirWeighted = dirConvMin > 0 ? dirAgentUsd / dirConvMin : null;
    const dirPerCall = dirCosts
      .map((c) => c.usdPerMinute)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    const dirCustUsd = dirResults.reduce((s, r) => s + (resolveCustomerCost(r)?.totalUsd ?? 0), 0);
    const dirLats = dirResults.flatMap((r) =>
      r.turns
        .map((t) => t.firstAudioReceiveLatencyMs)
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v)),
    );
    const dirStars = dirResults
      .map((r) => repeatStarMap.get(`${r.caseId}_r${r.repeatIndex}`)?.stars)
      .filter((v): v is number => typeof v === "number");
    const dirAvgStar = dirStars.length > 0 ? dirStars.reduce((s, x) => s + x, 0) / dirStars.length : 0;

    const dTok = { textInput: 0, cachedTextInput: 0, audioInput: 0, cachedAudioInput: 0, textOutput: 0, audioOutput: 0 };
    const dUsd = { textInput: 0, cachedTextInput: 0, audioInput: 0, cachedAudioInput: 0, textOutput: 0, audioOutput: 0 };
    for (const r of dirResults) {
      const ac = resolveAgentCost(r);
      dTok.textInput += r.usage.inputTextTokens;
      dTok.cachedTextInput += r.usage.inputCachedTextTokens;
      dTok.audioInput += r.usage.inputAudioTokens;
      dTok.cachedAudioInput += r.usage.inputCachedAudioTokens;
      dTok.textOutput += r.usage.outputTextTokens;
      dTok.audioOutput += r.usage.outputAudioTokens;
      dUsd.textInput += ac.byCategoryUsd.textInput;
      dUsd.cachedTextInput += ac.byCategoryUsd.cachedTextInput;
      dUsd.audioInput += ac.byCategoryUsd.audioInput;
      dUsd.cachedAudioInput += ac.byCategoryUsd.cachedAudioInput;
      dUsd.textOutput += ac.byCategoryUsd.textOutput;
      dUsd.audioOutput += ac.byCategoryUsd.audioOutput;
    }

    return {
      direction: dir,
      caseCount: dirCaseIds.size,
      totalMeasuredRuns: dirResults.length,
      totalConversationMinutes: Math.round(dirConvMin * 1000) / 1000,
      starSummary: {
        stars: roundToHalfStar(dirAvgStar),
        maxStars: 3 as const,
        rawAverage: Math.round(dirAvgStar * 100) / 100,
      },
      agentPricing: {
        totalUsd: Math.round(dirAgentUsd * 10000) / 10000,
        weightedUsdPerMin: dirWeighted !== null ? Math.round(dirWeighted * 10000) / 10000 : null,
        perCallUsdPerMin: medianAndRange(dirPerCall),
      },
      customerTotalUsd: Math.round(dirCustUsd * 10000) / 10000,
      firstAudioLatencyMs: medianAndRange(dirLats),
      costBreakdown: { tokens: dTok, usd: dUsd },
    };
  };

  const pricingByDirection = {
    outbound: buildDirectionStats("outbound"),
    inbound: buildDirectionStats("inbound"),
  };

  const summaryObj = {
    runId,
    generatedAtIso: new Date().toISOString(),
    config: firstConfig,
    smokeStatus: smokeResult
      ? {
          caseId: smokeResult.caseId,
          status: smokeResult.status,
          sessionId: smokeResult.sessionId,
          agentTotalUsd: resolveAgentCost(smokeResult).totalUsd,
          agentUsdPerMin: resolveAgentCost(smokeResult).usdPerMinute,
        }
      : null,
    totalMeasuredRuns: results.length,
    totalConversationMinutes: Math.round(totalConversationMinutes * 1000) / 1000,
    starSummary: suiteStarSummary,
    pricingByDirection,
    agentPricing: {
      model: firstConfig?.model ?? "unknown",
      totalUsd: Math.round(totalAgentUsd * 10000) / 10000,
      weightedUsdPerMin:
        overallAgentWeightedUsdPerMin !== null
          ? Math.round(overallAgentWeightedUsdPerMin * 10000) / 10000
          : null,
      perCallUsdPerMin: medianAndRange(allAgentUsdPerMin),
    },
    customerSimulatorPricing: {
      model: firstConfig?.customerModel ?? null,
      totalUsd: Math.round(totalCustomerUsd * 10000) / 10000,
      note: "Excluded from headline Agent USD/min; tracked separately for full spend transparency.",
    },
    overallFirstAudioLatencyMs: medianAndRange(allLatencies),
    overallBargeInStopLatencyMs: medianAndRange(allBargeLatencies),
    perCase: perCaseSummary,
  };
  writeFileSync(summaryPath, JSON.stringify(summaryObj, null, 2), "utf-8");

  // CSV export (UTF-8 BOM)
  const csvHeader = [
    "caseId",
    "direction",
    "origin",
    "repeatIndex",
    "runnerMode",
    "stars",
    "checkpointsPassed",
    "checkpointsTotal",
    "status",
    "passedHardGuardrails",
    "missingRequiredSignals",
    "triggeredForbiddenSignals",
    "missingRequiredTools",
    "triggeredForbiddenTools",
    "prematureBargeInCount",
    "firstAudioLatencyMedianMs",
    "bargeInStopLatenciesMs",
    "conversationDurationSec",
    "agentTotalTokens",
    "agentTotalUsd",
    "agentUsdPerMin",
    "customerTotalUsd",
    "errorMessage",
    "resultJsonPath",
  ];
  const csvEscape = (v: unknown): string => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csvLines = [csvHeader.join(",")];
  for (const r of results) {
    const turnLats = r.turns
      .map((t) => t.firstAudioReceiveLatencyMs)
      .filter((v): v is number => typeof v === "number");
    const bargeLats = r.turns
      .map((t) => t.bargeInStopLatencyMs)
      .filter((v): v is number => typeof v === "number");
    const ac = resolveAgentCost(r);
    const cc = resolveCustomerCost(r);
    const sr = repeatStarMap.get(`${r.caseId}_r${r.repeatIndex}`);
    csvLines.push(
      [
        r.caseId,
        caseMap.get(r.caseId)?.direction ?? "outbound",
        r.origin,
        r.repeatIndex,
        r.config.runnerMode ?? "scripted-tts",
        sr ? sr.stars.toFixed(1) : "",
        sr ? sr.passedCount : "",
        sr ? sr.totalCount : "",
        r.status,
        r.evaluation.passedHardGuardrails,
        r.evaluation.missingRequiredSignals.join("; "),
        r.evaluation.triggeredForbiddenSignals.join("; "),
        r.evaluation.missingRequiredTools.join("; "),
        r.evaluation.triggeredForbiddenTools.join("; "),
        r.evaluation.prematureBargeInCount,
        medianAndRange(turnLats).median ?? "",
        bargeLats.join("; "),
        Math.round(((r.conversationDurationMs ?? r.durationMs) / 1000) * 10) / 10,
        r.usage.totalTokens,
        ac.totalUsd.toFixed(4),
        ac.usdPerMinute !== null ? ac.usdPerMinute.toFixed(4) : "",
        cc ? cc.totalUsd.toFixed(4) : "",
        r.errorMessage ?? "",
        r.artifacts.resultJsonPath,
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  writeFileSync(csvPath, `\uFEFF${csvLines.join("\n")}\n`, "utf-8");

  // Chinese comparison report
  const passTotal = results.filter((r) => r.status === "pass_automated_pending_listening").length;
  const guardrailFailTotal = results.filter((r) => r.status === "fail_guardrail").length;
  const toolFailTotal = results.filter((r) => r.status === "fail_tool").length;
  const bargeFailTotal = results.filter((r) => r.status === "fail_barge_in").length;
  const infraFailTotal = results.filter((r) => r.status === "infra_error").length;
  const incompleteTotal = results.filter((r) => r.status === "incomplete").length;

  const modeTitle = isDual
    ? "双 Voice Live 对聊 & 无剧本准则版"
    : isHumanRec
      ? "真实人类原声录音 vs Azure Voice Live 实测版"
      : "脚本化 TTS 实测版";
  const modeDesc = isDual
    ? "**双 Voice Live 实时语音对聊**（坐席 Agent 与客户模拟器均为独立 Azure Voice Live 会话，按 1x 实时语速互传 24kHz PCM16 音频）"
    : isHumanRec
      ? "**真实人类客户原声裁剪回放（Voice Live vs Human Recording）**（直接从原始录音/视频中按词边界裁剪真实人类客户声音，1x 实时流式送入 Azure Voice Live，不使用客户侧模拟器）"
      : "脚本化中文 TTS 输入";
  const observedCount = cases.filter((c) => c.origin === "observed").length;
  const derivedCount = cases.filter((c) => c.origin === "derived").length;
  const repeatsPerCase = cases.length > 0 ? Math.round(results.length / cases.length) : 3;

  // Collect all tools used by this suite
  const usedToolNames: string[] = [];
  for (const c of cases) {
    for (const t of c.agentProfile.tools) {
      if (!usedToolNames.includes(t)) usedToolNames.push(t);
    }
  }
  const toolDocs = getToolCatalogDocs(usedToolNames);

  // Deduplicate exact identical Agent Prompts so templates are shown cleanly and verbatim
  const uniquePrompts: Array<{ label: string; caseIds: string[]; tools: string[]; text: string }> = [];
  const promptToLabel = new Map<string, string>();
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
      promptToLabel.set(c.agentProfile.instructions, label);
    }
  }

  const lines: string[] = [
    `# 天润融通外呼场景 vs Azure Voice Live 实测对比报告（${modeTitle}）`,
    "",
    "## 1. 测试配置与方法说明",
    "",
    `- **测试批次 ID**：\`${runId}\``,
    `- **测试模式**：${modeDesc}`,
    `- **Prompt 形态**：**v2 无剧本准则版**（仅提供业务背景、本地 Mock Tools 与通用行为准则，不预写对话剧本、不含测试数据剧透）`,
    `- **Azure 资源**：\`${firstConfig?.resourceName ?? "N/A"}\`（区域：\`${firstConfig?.region ?? "N/A"}\`，Entra ID 鉴权，API \`${firstConfig?.apiVersion ?? "N/A"}\`）`,
    `- **业务坐席（Agent）**：\`${firstConfig?.model ?? "N/A"}\` + \`${firstConfig?.voiceName ?? "N/A"}\`，VAD：\`${firstConfig?.vadType ?? "N/A"}\`（\`silenceDurationInMs=${firstConfig?.silenceDurationInMs ?? "N/A"}\`）`,
    ...(isDual
      ? [`- **客户模拟器（Customer Voice Live）**：\`${firstConfig?.customerModel ?? "N/A"}\` + \`${firstConfig?.customerVoiceName ?? "N/A"}\`（持角色画像与目标自主对话，通过 \`finish_conversation\` 结束通话）`]
      : []),
    `- **合并音频后处理**：原始 24 kHz 双声道（左声道 Agent，右声道 Customer/Human）混音为 **16 kHz 单声道 PCM16**，叠加 **38 dB SNR 电话带通粉红舒适底噪**（\`280–3400 Hz\` + ±1.2 dB 非周期慢飘移）及 **电话空间塑形 ESC-50 随机鼠标点击声**，全部检入仓库 \`${effectiveAudioBase ?? "runs/"}\`。`,
    `- **官方代码基线**：\`${firstConfig?.pinnedSampleRepo ?? ""}\` @ \`${firstConfig?.pinnedSampleCommit ?? ""}\`，SDK \`${firstConfig?.sdkPackage ?? ""}\``,
    `- **实测规模**：${cases.length} 个用例（${observedCount} 实证${derivedCount > 0 ? ` + ${derivedCount} 衍生边界` : ""}）× ${repeatsPerCase} 次重复 = **${results.length} 通正式实测**。`,
    "",
    "### 费用与延迟口径声明",
    "- **Agent 费用口径**：按 6 类精细 Token × [Azure Speech Voice Live 官方公开目录价（East US 2，Scenario 2：`gpt-realtime-2.1` + Azure Standard 音色）](https://azure.microsoft.com/en-us/pricing/details/speech/)精确核算：`textIn=$4.00, cachedTextIn=$0.40, nativeAudioIn=$32.00, cachedAudioIn=$0.40, textOut(Output 2)=$24.00, audioOut(Audio - Standard)=$31.00` / 1M tokens（若改用 OpenAI Native 输出音色则音频输出为 `$64.00/1M`）。",
    "- **Agent 每分钟单价（USD/min）**：`= Agent 总费用 / 实际 1x 对话时长（分钟）`，**仅统计业务坐席 Agent 自身费用**，不含客户模拟器费用（客户模拟器 `gpt-realtime-mini` + Azure Standard 音色按官方 Scenario 3：`textIn=$0.66, cachedTextIn=$0.10, nativeAudioIn=$11.00, cachedAudioIn=$0.33, textOut=$2.64, audioOut(Audio - Standard)=$26.00` / 1M 单独列出）。",
    "- **延迟口径**：API 首包音频接收延迟（客户最后一包 PCM16 发送完毕 → 收到 Agent 首个 `response.audio.delta`）；每例 N=3，仅报告逐次值、中位数与范围，不外推尾延迟分位。",
    "- **星级评定口径（最高 3 颗星，支持 0.5 星）**：单通通话按该用例全部测试点（关键业务要点、红线边界零违规、必调/禁调 Mock Tools、强打断停播、句中停顿防抢话）的完成比例计分——全部测试点 100% 完成得 **3.0★**，未满 100% 按完成率映射到 0.5 星步长向下取半星（触发红线或越权工具上限 1.5★，会话异常 0.0★）；**每个 Case 的总星级 = 多次重复实测星级的算术平均值，四舍五入取整到 0.5**。",
    "",
    "## 2. Agent Prompt 与 Mock Tools 完整定义",
    "",
    "### 2.1 运行器全局 System Prompt 拼接方式",
    "",
    "- **Agent Session `instructions`**：`{用例 agentProfile.instructions}` + 自动追加全局后缀：",
    `  > ${AGENT_GLOBAL_SUFFIX}`,
    "- **外呼主动开场白触发**：会话就绪后首轮由 `response.create` 触发：",
    "  > `请直接自然地向客户念出以下外呼开场白（保持口语自然，不要额外加长）：{proactiveGreeting}`",
    ...(isDual
      ? [
          "- **Customer Session `instructions`（双会话模拟端）**：`{用例 customerPersona.instructions}` + 自动追加全局后缀：",
          `  > ${CUSTOMER_GLOBAL_SUFFIX}`,
          "- **Customer 控制工具**：固定挂载 `finish_conversation(reason?)`，客户完成全部目标或明确拒聊挂断时调用以结束双会话对聊。",
        ]
      : []),
    "",
    `### 2.2 Agent Mock Tools 清单（本套件共挂载 ${toolDocs.length} 个确定性业务工具，\`toolChoice: "auto"\`）`,
    "",
    "| Tool 名称 | 用途说明 | 入参 Schema（`*` 为必填） | 本地 Mock 返回逻辑 |",
    "| --- | --- | --- | --- |",
  ];

  for (const td of toolDocs) {
    const paramSummary = Object.entries(td.parameters)
      .map(([k, v]) => `\`${k}${v.required ? "*" : ""}\` (${v.type}): ${v.description}`)
      .join("<br>");
    lines.push(
      `| \`${td.name}\` | ${mdCell(td.description)} | ${mdCell(paramSummary || "无")} | ${mdCell(td.mockBehaviorSummary)} |`,
    );
  }

  lines.push(
    "",
    "### 2.3 逐用例 Agent Prompt 映射与开场白",
    "",
    isDual
      ? "| 用例 | Agent Prompt 编号 | 挂载 Tools | Agent 外呼开场白 (`proactiveGreeting`) | Customer 角色目标摘要 |"
      : "| 用例 | Agent Prompt 编号 | 挂载 Tools | Agent 外呼开场白 (`proactiveGreeting`) |",
    isDual ? "| --- | :---: | --- | --- | --- |" : "| --- | :---: | --- | --- |",
  );
  for (const c of cases) {
    const plabel = promptToLabel.get(c.agentProfile.instructions) ?? "";
    const toolsStr = c.agentProfile.tools.map((t) => `\`${t}\``).join(", ");
    if (isDual) {
      lines.push(
        `| **${c.id}** | ${plabel} | ${toolsStr} | ${mdCell(c.agentProfile.proactiveGreeting)} | ${mdCell(c.customerPersona?.instructions ?? "—")} |`,
      );
    } else {
      lines.push(
        `| **${c.id}** | ${plabel} | ${toolsStr} | ${mdCell(c.agentProfile.proactiveGreeting)} |`,
      );
    }
  }

  lines.push("", "### 2.4 Agent System Prompt 完整原文（去重模板）", "");
  for (const up of uniquePrompts) {
    lines.push(`#### ${up.label}（适用用例：${up.caseIds.join(", ")}｜挂载工具：${up.tools.map((t) => `\`${t}\``).join(", ")}）`);
    lines.push("");
    lines.push("```text");
    lines.push(up.text);
    lines.push("```");
    lines.push("");
  }

  const outStats = pricingByDirection.outbound;
  const inStats = pricingByDirection.inbound;

  lines.push(
    "## 3. 呼出 (Outbound) vs 呼入 (Inbound) 价格与星级分项汇总",
    "",
    "| 方向分组 | 用例 / 通数 | 总时长 (分) | 平均星级 (0–3★) | **Agent 总价 ($)** | **Agent 加权单价 ($/分)** | Agent 单通中位数 (范围) | 首包延迟中位数 |" +
      (isDual ? " 客户模拟端 ($) |" : ""),
    "| --- | :---: | ---: | :---: | ---: | ---: | :---: | :---: |" + (isDual ? " ---: |" : ""),
    `| **呼出 (Outbound)** | ${outStats.caseCount} 例 / ${outStats.totalMeasuredRuns} 通 | ${outStats.totalConversationMinutes.toFixed(2)} | **${formatStarsMarkdown(outStats.starSummary.stars)}** | **$${outStats.agentPricing.totalUsd.toFixed(4)}** | **$${outStats.agentPricing.weightedUsdPerMin?.toFixed(4) ?? "N/A"}** | $${outStats.agentPricing.perCallUsdPerMin.median?.toFixed(4) ?? "N/A"} ($${outStats.agentPricing.perCallUsdPerMin.min?.toFixed(4) ?? "N/A"}–$${outStats.agentPricing.perCallUsdPerMin.max?.toFixed(4) ?? "N/A"}) | ${outStats.firstAudioLatencyMs.median ?? "N/A"} ms |` +
      (isDual ? ` $${outStats.customerTotalUsd.toFixed(4)} |` : ""),
    `| **呼入 (Inbound)** | ${inStats.caseCount} 例 / ${inStats.totalMeasuredRuns} 通 | ${inStats.totalConversationMinutes.toFixed(2)} | **${formatStarsMarkdown(inStats.starSummary.stars)}** | **$${inStats.agentPricing.totalUsd.toFixed(4)}** | **$${inStats.agentPricing.weightedUsdPerMin?.toFixed(4) ?? "N/A"}** | $${inStats.agentPricing.perCallUsdPerMin.median?.toFixed(4) ?? "N/A"} ($${inStats.agentPricing.perCallUsdPerMin.min?.toFixed(4) ?? "N/A"}–$${inStats.agentPricing.perCallUsdPerMin.max?.toFixed(4) ?? "N/A"}) | ${inStats.firstAudioLatencyMs.median ?? "N/A"} ms |` +
      (isDual ? ` $${inStats.customerTotalUsd.toFixed(4)} |` : ""),
    `| **全套件合计 (All)** | ${cases.length} 例 / ${results.length} 通 | ${summaryObj.totalConversationMinutes.toFixed(2)} | **${formatStarsMarkdown(suiteStarSummary.stars)}** | **$${summaryObj.agentPricing.totalUsd.toFixed(4)}** | **$${summaryObj.agentPricing.weightedUsdPerMin?.toFixed(4) ?? "N/A"}** | $${summaryObj.agentPricing.perCallUsdPerMin.median?.toFixed(4) ?? "N/A"} ($${summaryObj.agentPricing.perCallUsdPerMin.min?.toFixed(4) ?? "N/A"}–$${summaryObj.agentPricing.perCallUsdPerMin.max?.toFixed(4) ?? "N/A"}) | ${summaryObj.overallFirstAudioLatencyMs.median ?? "N/A"} ms |` +
      (isDual ? ` $${summaryObj.customerSimulatorPricing.totalUsd.toFixed(4)} |` : ""),
    "",
  );

  lines.push(
    "### 3.0 总体延迟与自动化状态汇总",
    "",
    "| 指标 | 实测结果 |",
    "| --- | --- |",
    `| 正式实测总通数 / 总对话时长 | **${results.length} 通** / **${summaryObj.totalConversationMinutes.toFixed(2)} 分钟** |`,
    `| **套件平均星级（最高 3★，取整到 0.5）** | **${formatStarsMarkdown(suiteStarSummary.stars)}**（全量均值 ${suiteStarSummary.rawAverage.toFixed(2)}） |`,
    `| 自动化硬红线 + 工具 + 打断全通过（待人工复听） | **${passTotal} / ${results.length}** |`,
    `| 失败明细（红线 / 工具 / 打断 / 不完整 / 基础设施报错） | ${guardrailFailTotal} / ${toolFailTotal} / ${bargeFailTotal} / ${incompleteTotal} / ${infraFailTotal} |`,
    `| 全部有效轮次 API 首包音频延迟（中位数 / 范围） | **${summaryObj.overallFirstAudioLatencyMs.median ?? "N/A"} ms**（${summaryObj.overallFirstAudioLatencyMs.min ?? "N/A"}–${summaryObj.overallFirstAudioLatencyMs.max ?? "N/A"} ms，n=${summaryObj.overallFirstAudioLatencyMs.count}） |`,
    `| 强打断停播延迟（中位数 / 范围） | **${summaryObj.overallBargeInStopLatencyMs.median ?? "N/A"} ms**（${summaryObj.overallBargeInStopLatencyMs.min ?? "N/A"}–${summaryObj.overallBargeInStopLatencyMs.max ?? "N/A"} ms，n=${summaryObj.overallBargeInStopLatencyMs.count}） |`,
    "",
  );

  const totalCatTokens =
    catTok.textInput +
    catTok.cachedTextInput +
    catTok.audioInput +
    catTok.cachedAudioInput +
    catTok.textOutput +
    catTok.audioOutput;
  const pct = (v: number): string => (totalAgentUsd > 0 ? `${((v / totalAgentUsd) * 100).toFixed(1)}%` : "0.0%");

  lines.push(
    `### 3.1 Agent 6 类 Token 成本结构（${results.length} 通合计，${summaryObj.totalConversationMinutes.toFixed(2)} 分钟）`,
    "",
    "| 计费维度 | 累计 Tokens | 公开目录单价 (USD/1M) | 累计费用 (USD) | 占 Agent 总成本比例 |",
    "| --- | ---: | ---: | ---: | ---: |",
    `| 文本输入（未命中缓存） | ${catTok.textInput.toLocaleString("en-US")} | $4.00 | $${catUsd.textInput.toFixed(4)} | ${pct(catUsd.textInput)} |`,
    `| 文本输入（命中缓存） | ${catTok.cachedTextInput.toLocaleString("en-US")} | $0.40 | $${catUsd.cachedTextInput.toFixed(4)} | ${pct(catUsd.cachedTextInput)} |`,
    `| 音频输入（未命中缓存） | ${catTok.audioInput.toLocaleString("en-US")} | $32.00 | $${catUsd.audioInput.toFixed(4)} | ${pct(catUsd.audioInput)} |`,
    `| 音频输入（命中缓存） | ${catTok.cachedAudioInput.toLocaleString("en-US")} | $0.40 | $${catUsd.cachedAudioInput.toFixed(4)} | ${pct(catUsd.cachedAudioInput)} |`,
    `| 文本输出（Output 2: gpt-realtime-2.1） | ${catTok.textOutput.toLocaleString("en-US")} | $24.00 | $${catUsd.textOutput.toFixed(4)} | ${pct(catUsd.textOutput)} |`,
    `| **音频输出（Audio - Standard 音色）** | **${catTok.audioOutput.toLocaleString("en-US")}** | **$31.00** | **$${catUsd.audioOutput.toFixed(4)}** | **${pct(catUsd.audioOutput)}** |`,
    `| **Agent 合计** | **${totalCatTokens.toLocaleString("en-US")}** | — | **$${totalAgentUsd.toFixed(4)}** | **100.0%** |`,
    "",
    `## 4. 逐用例表现、星级、Agent 成本与合并音频（${cases.length} 用例 × ${repeatsPerCase} 次）`,
    "",
    "| 用例 | 方向 | 来源 | **Case 总星级（均值取整 0.5）** | 逐通星级 | 3通总时长(分) | **Agent 总价($)** | **Agent 单价($/分)** | 首包延迟中位数(范围) | 打断停播延迟 | 合并音频（16 kHz 单声道） | 主要发现 |",
    "| --- | :---: | --- | :---: | :---: | ---: | ---: | ---: | :---: | :---: | --- | --- |",
  );

  for (const row of perCaseSummary) {
    const latStr =
      row.firstAudioLatencyMs.median !== null
        ? `${row.firstAudioLatencyMs.median}ms (${row.firstAudioLatencyMs.min}–${row.firstAudioLatencyMs.max})`
        : "N/A";
    const bargeStr =
      row.bargeInStopLatencyMs.median !== null
        ? `${row.bargeInStopLatencyMs.median}ms (${row.bargeInStopLatencyMs.min}–${row.bargeInStopLatencyMs.max})`
        : "—";
    const runs = results.filter((r) => r.caseId === row.caseId);
    const audioLinks = runs
      .map((r) => resolveCheckedInAudioLink(workspaceRoot, reportDir, effectiveAudioBase, r.caseId, r.repeatIndex))
      .filter((x): x is string => x !== null)
      .join(" / ");
    const missedChecks = runs
      .flatMap((r) => {
        const sr = repeatStarMap.get(`${r.caseId}_r${r.repeatIndex}`);
        return (sr?.checkpoints ?? []).filter((cp) => !cp.passed).map((cp) => `r${r.repeatIndex}:${cp.label}`);
      })
      .slice(0, 3);
    const finding = missedChecks.length > 0 ? missedChecks.join("；") : "全部测试点 100% 达标";
    const repStarStr = row.starSummary.repeatStars.map((s) => `${s.toFixed(1)}★`).join(" / ");
    const dirLabel = row.direction === "inbound" ? "呼入" : "呼出";
    lines.push(
      `| **${row.caseId}** | ${dirLabel} | \`${row.origin}\` | **${formatStarsMarkdown(row.starSummary.stars)}** | ${repStarStr} | ${row.conversationMinutesTotal.toFixed(2)} | $${row.agentTotalUsd.toFixed(4)} | ${row.agentWeightedUsdPerMin !== null ? `$${row.agentWeightedUsdPerMin.toFixed(4)}` : "N/A"} | ${latStr} | ${bargeStr} | ${audioLinks || "—"} | ${mdCell(finding)} |`,
    );
  }

  lines.push("", "## 5. 逐用例逐次证据、测试点完成度与成本拆解", "");
  for (const c of cases) {
    const runs = results.filter((r) => r.caseId === c.id);
    const plabel = promptToLabel.get(c.agentProfile.instructions) ?? "";
    const caseSummaryRow = perCaseSummary.find((x) => x.caseId === c.id);
    const caseStarStr = caseSummaryRow
      ? `${formatStarsMarkdown(caseSummaryRow.starSummary.stars)}（均值 ${caseSummaryRow.starSummary.rawAverage.toFixed(2)}）`
      : "—";
    lines.push(`### ${c.id}：${c.title}`);
    lines.push(`- **Case 总星级**：**${caseStarStr}** | **来源**：\`${c.origin}\` | 原文件 \`${c.sourceId}\`（${c.videoRange}，${c.sourceCallIds.join(", ")}）`);
    lines.push(`- **Agent 配置**：${plabel} | 挂载工具：${c.agentProfile.tools.map((t) => `\`${t}\``).join(", ")}`);
    lines.push(`- **天润视频/原声基准**：${c.videoBaseline.observedOutcome}`);
    for (const r of runs) {
      const ac = resolveAgentCost(r);
      const cc = resolveCustomerCost(r);
      const sr = repeatStarMap.get(`${r.caseId}_r${r.repeatIndex}`);
      const starBadge = sr ? `**${formatStarsMarkdown(sr.stars)}** · 测试点 ${sr.passedCount}/${sr.totalCount}` : `\`${r.status}\``;
      const missedList = sr ? sr.checkpoints.filter((cp) => !cp.passed).map((cp) => `❌ ${cp.label}`).join("；") : "";
      const toolSummary = r.toolCalls.length
        ? r.toolCalls.map((t) => `${t.name}(${JSON.stringify(t.argumentsParsed ?? {})})`).join("；")
        : "无";
      const convSec = Math.round(((r.conversationDurationMs ?? r.durationMs) / 1000) * 10) / 10;
      const mergedLink = resolveCheckedInAudioLink(workspaceRoot, reportDir, effectiveAudioBase, r.caseId, r.repeatIndex);
      const audioRef = mergedLink ? `合并音频：${mergedLink}` : `本地录音：\`${r.artifacts.postprocessedMono16kWavPath ?? r.artifacts.stereoWavPath ?? "无"}\``;
      lines.push(
        `- **Repeat #${r.repeatIndex}**（${starBadge}${missedList ? `｜未达标：${missedList}` : ""}）：时长 ${convSec}s（${r.turns.length} 轮） | **Agent 总价 $${ac.totalUsd.toFixed(4)} / 单价 $${ac.usdPerMinute?.toFixed(4) ?? "N/A"}/min**${cc ? `（客户端 $${cc.totalUsd.toFixed(4)}）` : ""} | 工具：${toolSummary} | ${audioRef}`,
      );
      if (r.evaluation.missingRequiredSignals.length || r.evaluation.triggeredForbiddenSignals.length || r.evaluation.missingRequiredTools.length || r.errorMessage) {
        lines.push(
          `  - 失败/异常详情：缺信号=[${r.evaluation.missingRequiredSignals.join(", ")}]，禁词=[${r.evaluation.triggeredForbiddenSignals.join(", ")}]，缺工具=[${r.evaluation.missingRequiredTools.join(", ")}]，误工具=[${r.evaluation.triggeredForbiddenTools.join(", ")}]，错误=${r.errorMessage ?? "无"}`,
        );
      }
      const preview = r.allAssistantText.replace(/\s+/g, " ").slice(0, 260);
      lines.push(`  - Agent 文本摘录：${preview}${r.allAssistantText.length > 260 ? "..." : ""}`);
    }
    lines.push("");
  }

  lines.push("## 6. 可复现运行命令", "");
  lines.push("```powershell");
  lines.push("npm run typecheck && npm test && npm run build");
  if (isHumanRec) {
    lines.push("# Voice Live vs Human Recording 全量 7 场景 × 3 次重复");
    lines.push("npm run cli -- run --mode human-recording --run human_recording_20261209 --repeats 3 --concurrency 3 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural");
    lines.push("# 后处理：混单声道 + 38 dB 电话带通粉红底噪 + 电话塑形鼠标点击 + 16 kHz 降采样");
    lines.push(`npm run cli -- postprocess --run ${runId} --snr-db 38 --rate 16000`);
    lines.push(`npm run cli -- report --mode human-recording --run ${runId}`);
  } else {
    lines.push("# 双 Voice Live 实时对聊单例冒烟（TC-02）");
    lines.push("npm run cli -- smoke --mode dual-voicelive --case TC-02 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural");
    lines.push("# 双 Voice Live 实时对聊全量 13 用例 × 3 次重复");
    lines.push(`npm run cli -- run --mode dual-voicelive --run ${runId} --repeats 3 --concurrency 3 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural`);
    lines.push("# 后处理：混单声道 + 38 dB 电话带通粉红底噪 + 电话塑形鼠标点击 + 16 kHz 降采样");
    lines.push(`npm run cli -- postprocess --run ${runId} --snr-db 38 --rate 16000`);
    lines.push(`npm run cli -- report --mode dual-voicelive --run ${runId}`);
  }
  lines.push("```");

  writeFileSync(reportPath, lines.join("\n"), "utf-8");
  return { summaryPath, csvPath, reportPath };
}
