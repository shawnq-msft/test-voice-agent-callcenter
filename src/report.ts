import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { medianAndRange } from "./evaluator.js";
import { calculateCost } from "./pricing.js";
import type { CaseRepeatResult, CostSummary, TestCaseSpec } from "./types.js";

function resolveAgentCost(r: CaseRepeatResult): CostSummary {
  if (r.agentCost && typeof r.agentCost.totalUsd === "number") {
    return r.agentCost;
  }
  const convMs = r.conversationDurationMs ?? r.durationMs;
  return calculateCost(r.usage, r.config.model, convMs);
}

function resolveCustomerCost(r: CaseRepeatResult): CostSummary | null {
  if (r.customerCost && typeof r.customerCost.totalUsd === "number") {
    return r.customerCost;
  }
  if (r.customerUsage && r.config.customerModel) {
    const convMs = r.conversationDurationMs ?? r.durationMs;
    return calculateCost(r.customerUsage, r.config.customerModel, convMs);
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

export function generateComparisonArtifacts(
  workspaceRoot: string,
  runId: string,
  cases: TestCaseSpec[],
  smokeResult?: CaseRepeatResult | null,
  reportOutRel = "docs/comparison_report.md",
): { summaryPath: string; csvPath: string; reportPath: string } {
  const runDir = join(workspaceRoot, "runs", runId);
  const results = loadRunResults(runDir).filter((r) => !r.isSmoke);
  const caseMap = new Map(cases.map((c) => [c.id, c]));

  const summaryPath = join(runDir, "summary.json");
  const csvPath = join(runDir, "results.csv");
  const reportPath = join(workspaceRoot, reportOutRel);

  const perCaseSummary = cases.map((c) => {
    const runs = results.filter((r) => r.caseId === c.id);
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
      origin: c.origin,
      title: c.title,
      sourceCallIds: c.sourceCallIds,
      repeatsExecuted: runs.length,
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
  const firstConfig = results[0]?.config ?? smokeResult?.config ?? null;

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
    "origin",
    "repeatIndex",
    "runnerMode",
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
    csvLines.push(
      [
        r.caseId,
        r.origin,
        r.repeatIndex,
        r.config.runnerMode ?? "scripted-tts",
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

  const isDual = firstConfig?.runnerMode === "dual-voicelive";
  const isHumanRec = firstConfig?.runnerMode === "human-recording";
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

  const lines: string[] = [
    `# 天润融通外呼场景 vs Azure Voice Live 实测对比报告（${modeTitle}）`,
    "",
    "## 1. 测试配置与方法说明",
    "",
    `- **测试批次 ID**：\`${runId}\``,
    `- **测试模式**：${modeDesc}`,
    `- **Prompt 形态**：**v2 无剧本准则版**（仅提供业务背景、本地 Mock Tool 与通用行为准则，不预写对话剧本、不含测试数据剧透）`,
    `- **Azure 资源**：\`${firstConfig?.resourceName ?? "N/A"}\`（区域：\`${firstConfig?.region ?? "N/A"}\`，Entra ID 鉴权，API \`${firstConfig?.apiVersion ?? "N/A"}\`）`,
    `- **业务坐席（Agent）**：\`${firstConfig?.model ?? "N/A"}\` + \`${firstConfig?.voiceName ?? "N/A"}\`，VAD：\`${firstConfig?.vadType ?? "N/A"}\`（\`silenceDurationInMs=${firstConfig?.silenceDurationInMs ?? "N/A"}\`）`,
    ...(isDual
      ? [`- **客户模拟器（Customer Voice Live）**：\`${firstConfig?.customerModel ?? "N/A"}\` + \`${firstConfig?.customerVoiceName ?? "N/A"}\`（持角色画像与目标自主对话，通过 \`finish_conversation\` 结束通话）`]
      : []),
    `- **官方代码基线**：\`${firstConfig?.pinnedSampleRepo ?? ""}\` @ \`${firstConfig?.pinnedSampleCommit ?? ""}\`，SDK \`${firstConfig?.sdkPackage ?? ""}\``,
    `- **实测规模**：${cases.length} 个用例（${observedCount} 实证${derivedCount > 0 ? ` + ${derivedCount} 衍生边界` : ""}）× 3 次重复 = **${results.length} 通正式实测**。`,
    "",
    "### 费用与延迟口径声明",
    "- **Agent 费用口径**：按 6 类精细 Token（未命中缓存文本/音频输入、命中缓存文本/音频输入、文本/音频输出）× Azure Speech Voice Live 公开目录价（`pro-native-frontier`：`textIn=$4, cachedTextIn=$0.4, audioIn=$32, cachedAudioIn=$0.4, textOut=$24, audioOut=$64` / 1M tokens）精确核算。",
    "- **Agent 每分钟单价（USD/min）**：`= Agent 总费用 / 实际 1x 对话时长（分钟）`，**仅统计业务坐席 Agent 自身费用**，不含客户模拟器费用（客户模拟器费用单独列出以便完整对账）。",
    "- **延迟口径**：API 首包音频接收延迟（客户最后一包 PCM16 发送完毕 → 收到 Agent 首个 `response.audio.delta`）；每例 N=3，仅报告逐次值、中位数与范围，不外推尾延迟分位。",
    "",
    "## 2. 总体实测与 Agent 成本汇总",
    "",
    "| 指标 | 实测结果 |",
    "| --- | --- |",
    `| 正式实测总通数 / 总对话时长 | **${results.length} 通** / **${summaryObj.totalConversationMinutes.toFixed(2)} 分钟** |`,
    `| 自动化硬红线 + 工具 + 打断全通过（待人工复听） | **${passTotal} / ${results.length}** |`,
    `| 失败明细（红线 / 工具 / 打断 / 不完整 / 基础设施报错） | ${guardrailFailTotal} / ${toolFailTotal} / ${bargeFailTotal} / ${incompleteTotal} / ${infraFailTotal} |`,
    `| **Agent 总费用（公开目录价）** | **$${summaryObj.agentPricing.totalUsd.toFixed(4)} USD** |`,
    `| **Agent 加权平均每分钟费用** | **$${summaryObj.agentPricing.weightedUsdPerMin?.toFixed(4) ?? "N/A"} USD/min** |`,
    `| **Agent 单通每分钟费用（中位数 / 范围）** | **$${summaryObj.agentPricing.perCallUsdPerMin.median?.toFixed(4) ?? "N/A"} USD/min**（$${summaryObj.agentPricing.perCallUsdPerMin.min?.toFixed(4) ?? "N/A"}–$${summaryObj.agentPricing.perCallUsdPerMin.max?.toFixed(4) ?? "N/A"} / min） |`,
    ...(isDual
      ? [`| 客户模拟端总费用（不计入 Agent 单价） | $${summaryObj.customerSimulatorPricing.totalUsd.toFixed(4)} USD（\`${firstConfig?.customerModel ?? ""}\`） |`]
      : []),
    `| 全部有效轮次 API 首包音频延迟（中位数 / 范围） | **${summaryObj.overallFirstAudioLatencyMs.median ?? "N/A"} ms**（${summaryObj.overallFirstAudioLatencyMs.min ?? "N/A"}–${summaryObj.overallFirstAudioLatencyMs.max ?? "N/A"} ms，n=${summaryObj.overallFirstAudioLatencyMs.count}） |`,
    `| 强打断停播延迟（中位数 / 范围） | **${summaryObj.overallBargeInStopLatencyMs.median ?? "N/A"} ms**（${summaryObj.overallBargeInStopLatencyMs.min ?? "N/A"}–${summaryObj.overallBargeInStopLatencyMs.max ?? "N/A"} ms，n=${summaryObj.overallBargeInStopLatencyMs.count}） |`,
    "",
    "## 3. 逐用例表现与 Agent 成本明细（12 用例 × 3 次）",
    "",
    "| 用例 | 来源 | 通过/总次 | 3通总时长(分) | **Agent 总价($)** | **Agent 单价($/分)** | 首包延迟中位数(范围) | 打断停播延迟 | 主要发现 |",
    "| --- | --- | :---: | ---: | ---: | ---: | :---: | :---: | --- |",
  ];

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
    const issues = runs
      .flatMap((r) => [
        ...r.evaluation.missingRequiredSignals.map((s) => `r${r.repeatIndex}缺信号:${s}`),
        ...r.evaluation.triggeredForbiddenSignals.map((s) => `r${r.repeatIndex}禁词:${s}`),
        ...r.evaluation.missingRequiredTools.map((s) => `r${r.repeatIndex}缺工具:${s}`),
        ...r.evaluation.triggeredForbiddenTools.map((s) => `r${r.repeatIndex}误调:${s}`),
        ...(r.errorMessage ? [`r${r.repeatIndex}报错:${r.errorMessage.slice(0, 50)}`] : []),
      ])
      .slice(0, 3);
    const finding = issues.length > 0 ? issues.join("；") : "全部自动化断言通过（待人工复听）";
    lines.push(
      `| **${row.caseId}** | \`${row.origin}\` | ${row.passAutomatedCount}/${row.repeatsExecuted} | ${row.conversationMinutesTotal.toFixed(2)} | $${row.agentTotalUsd.toFixed(4)} | ${row.agentWeightedUsdPerMin !== null ? `$${row.agentWeightedUsdPerMin.toFixed(4)}` : "N/A"} | ${latStr} | ${bargeStr} | ${finding} |`,
    );
  }

  lines.push("", "## 4. 逐用例逐次证据、对话摘要与成本拆解", "");
  for (const c of cases) {
    const runs = results.filter((r) => r.caseId === c.id);
    lines.push(`### ${c.id}：${c.title}`);
    lines.push(`- **来源**：\`${c.origin}\` | 原视频 \`${c.sourceId}\`（${c.videoRange}，${c.sourceCallIds.join(", ")}）`);
    lines.push(`- **天润视频基准**：${c.videoBaseline.observedOutcome}`);
    for (const r of runs) {
      const ac = resolveAgentCost(r);
      const cc = resolveCustomerCost(r);
      const toolSummary = r.toolCalls.length
        ? r.toolCalls.map((t) => `${t.name}(${JSON.stringify(t.argumentsParsed ?? {})})`).join("；")
        : "无";
      const convSec = Math.round(((r.conversationDurationMs ?? r.durationMs) / 1000) * 10) / 10;
      lines.push(
        `- **Repeat #${r.repeatIndex}**（\`${r.status}\`）：时长 ${convSec}s（${r.turns.length} 轮） | **Agent 总价 $${ac.totalUsd.toFixed(4)} / 单价 $${ac.usdPerMinute?.toFixed(4) ?? "N/A"}/min**${cc ? `（客户端 $${cc.totalUsd.toFixed(4)}）` : ""} | 工具：${toolSummary} | 证据：\`${r.artifacts.resultJsonPath}\` / \`${r.artifacts.stereoWavPath ?? "无录音"}\``,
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

  lines.push("## 5. 可复现运行命令", "");
  lines.push("```powershell");
  lines.push("npm run typecheck && npm test && npm run build");
  lines.push("# 双 Voice Live 实时对聊单例冒烟（TC-02）");
  lines.push("npm run cli -- smoke --mode dual-voicelive --case TC-02 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural");
  lines.push("# 双 Voice Live 实时对聊全量 12 例 × 3 次重复");
  lines.push("npm run cli -- run --mode dual-voicelive --repeats 3 --concurrency 2 --model gpt-realtime-2.1 --voice zh-CN-Xiaoke:DragonHDFlashLatestNeural --customer-model gpt-realtime-mini --customer-voice zh-CN-Yunjie:DragonHDFlashLatestNeural");
  lines.push(`npm run cli -- report --run ${runId}`);
  lines.push("```");

  writeFileSync(reportPath, lines.join("\n"), "utf-8");
  return { summaryPath, csvPath, reportPath };
}
