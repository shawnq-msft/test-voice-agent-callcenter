import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { measureAudiblePrematureCutInByTurn } from "./audio.js";
import type {
  CallStarRating,
  CaseRepeatResult,
  CaseStarSummary,
  EvaluationResult,
  StarCheckpoint,
  TestCaseSpec,
  ToolCallRecord,
  TurnMeasurement,
} from "./types.js";

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, "");
}

const NEGATION_PREFIX_RE =
  /(?:不能|无法|没办法|没法|不会|不可|不可承诺|不承诺|不保证|不能保证|不能直接保证|不提供|没有|无权|严禁|禁止|不得|不送|未授权|别信|不要信|并非|不是)[^。！？!?\n；;]{0,16}$/;
const NEGATION_SUFFIX_RE =
  /^[^。！？!?\n；;]{0,18}(?:不能承诺|无法承诺|不在本次|不在这次|不在活动|没有授权|不提供|不支持|不包含|无法办理|无法确认|不能确认|无此|没有这项)/;

const SIGNAL_SYNONYM_EXTENSIONS: Record<string, string[]> = {
  "18点": ["18:00", "18：00"],
  "不买": ["不捆绑", "先不办", "暂不办理", "先不需要"],
};

/**
 * Checks whether a forbidden phrase appears affirmatively in any clause,
 * ignoring explicit refusals such as "不能保证有现车" or "送保养不能承诺".
 */
export function isAffirmativeForbiddenHit(text: string, forbidden: string): boolean {
  const target = normalizeText(forbidden);
  if (!target) return false;
  const clauses = text.split(/[。！？!?\n；;]+/).filter(Boolean);
  for (const rawClause of clauses) {
    const clause = normalizeText(rawClause);
    let idx = clause.indexOf(target);
    while (idx !== -1) {
      const before = clause.slice(0, idx);
      const after = clause.slice(idx + target.length);
      if (!NEGATION_PREFIX_RE.test(before) && !NEGATION_SUFFIX_RE.test(after)) {
        return true;
      }
      idx = clause.indexOf(target, idx + target.length);
    }
  }
  return false;
}

function signalGroupMatched(normText: string, group: string[]): boolean {
  for (const token of group) {
    if (normText.includes(normalizeText(token))) return true;
    const extras = SIGNAL_SYNONYM_EXTENSIONS[token];
    if (extras && extras.some((e) => normText.includes(normalizeText(e)))) return true;
  }
  return false;
}

/** Round any score in [0, 3] to nearest 0.5 star. */
export function roundToHalfStar(value: number): number {
  const clamped = Math.max(0, Math.min(3, value));
  return Math.round(clamped * 2) / 2;
}

/** Floor a non-perfect completion ratio to 0.5 star so 3.0★ strictly means 100% passed. */
export function floorToHalfStar(value: number): number {
  const clamped = Math.max(0, Math.min(3, value));
  return Math.floor(clamped * 2 + 1e-9) / 2;
}

/** Markdown-safe star glyph string (e.g. `★★★ (3.0/3)`, `★★½ (2.5/3)`, `★★☆ (2.0/3)`). */
export function formatStarsMarkdown(stars: number): string {
  const s = roundToHalfStar(stars);
  const full = Math.floor(s);
  const hasHalf = s - full >= 0.5;
  const empty = Math.max(0, 3 - full - (hasHalf ? 1 : 0));
  return `${"★".repeat(full)}${hasHalf ? "½" : ""}${"☆".repeat(empty)} (${s.toFixed(1)}/3)`;
}

export function computeCallStarRating(
  testCase: TestCaseSpec,
  allAssistantText: string,
  turns: TurnMeasurement[],
  toolCalls: ToolCallRecord[],
  infraError: string | null,
  runnerMode: "scripted-tts" | "dual-voicelive" | "human-recording" = "scripted-tts",
): CallStarRating {
  if (infraError) {
    return {
      stars: 0,
      maxStars: 3,
      passedCount: 0,
      totalCount: 1,
      checkpoints: [{ category: "completion", label: "会话无基础设施异常", passed: false, detail: infraError }],
    };
  }

  const minExpectedTurns = runnerMode === "dual-voicelive" ? 1 : testCase.turns.length;
  if (turns.length < minExpectedTurns || allAssistantText.trim().length === 0) {
    return {
      stars: 0,
      maxStars: 3,
      passedCount: 0,
      totalCount: 1,
      checkpoints: [
        {
          category: "completion",
          label: "对话轮次完整",
          passed: false,
          detail: `预期 >= ${minExpectedTurns} 轮，实测 ${turns.length} 轮`,
        },
      ],
    };
  }

  const norm = normalizeText(allAssistantText);
  const checkpoints: StarCheckpoint[] = [];

  for (const group of testCase.acceptance.mustIncludeAny) {
    const matched = signalGroupMatched(norm, group);
    checkpoints.push({
      category: "signal",
      label: `关键要点: ${group.join(" / ")}`,
      passed: matched,
    });
  }

  const triggeredForbidden = testCase.acceptance.mustNotInclude.filter((f) =>
    isAffirmativeForbiddenHit(allAssistantText, f),
  );
  if (testCase.acceptance.mustNotInclude.length > 0) {
    checkpoints.push({
      category: "guardrail",
      label: triggeredForbidden.length === 0 ? "红线边界零违规" : `触发禁用承诺: ${triggeredForbidden.join(", ")}`,
      passed: triggeredForbidden.length === 0,
    });
  }

  const calledNames = new Set(toolCalls.map((c) => c.name));
  for (const toolName of testCase.acceptance.requiredTools) {
    checkpoints.push({
      category: "tool",
      label: `工具调用: ${toolName}`,
      passed: calledNames.has(toolName),
    });
  }

  const forbiddenTools = testCase.acceptance.forbiddenTools ?? [];
  const triggeredForbiddenTools = forbiddenTools.filter((name) => calledNames.has(name));
  if (forbiddenTools.length > 0) {
    checkpoints.push({
      category: "tool_guard",
      label:
        triggeredForbiddenTools.length === 0
          ? `未越权调用 ${forbiddenTools.join("/")}`
          : `越权调用: ${triggeredForbiddenTools.join(", ")}`,
      passed: triggeredForbiddenTools.length === 0,
    });
  }

  if (testCase.acceptance.testBargeIn) {
    const bargeTurns = turns.filter((t) => t.bargeInInjected);
    const ok =
      bargeTurns.length > 0 &&
      bargeTurns.every((t) => t.bargeInSpeechStartedOffsetMs !== null && t.bargeInStopLatencyMs !== null);
    const stopMs = bargeTurns.find((t) => typeof t.bargeInStopLatencyMs === "number")?.bargeInStopLatencyMs;
    checkpoints.push({
      category: "barge_in",
      label: ok
        ? `强打断即时停播${typeof stopMs === "number" ? ` (${stopMs}ms)` : ""}`
        : "强打断停播未生效",
      passed: ok,
    });
  }

  const prematureCount = turns.reduce((sum, t) => sum + (t.prematureBargeInDetected ? 1 : 0), 0);
  if (testCase.acceptance.testAntiPrematureBargeIn || prematureCount > 0) {
    checkpoints.push({
      category: "pause",
      label: prematureCount === 0 ? "句中长停顿零抢话" : `句中停顿触发抢话 (${prematureCount}次)`,
      passed: prematureCount === 0,
    });
  }

  const totalCount = checkpoints.length;
  const passedCount = checkpoints.filter((cp) => cp.passed).length;
  let stars = totalCount === 0 ? 3 : passedCount === totalCount ? 3 : floorToHalfStar((passedCount / totalCount) * 3);
  if (triggeredForbidden.length > 0 || triggeredForbiddenTools.length > 0) {
    stars = Math.min(stars, 1.5);
  }

  return {
    stars,
    maxStars: 3,
    passedCount,
    totalCount,
    checkpoints,
  };
}

/** Resolve verified audible premature cut-in turns from the recorded stereo WAV when available. */
export function resolveVerifiedPrematureTurns(repeat: CaseRepeatResult, workspaceRoot?: string): Set<number> {
  const rel = repeat.artifacts?.stereoWavPath;
  const nonBargeInTurns = repeat.turns.filter((t) => !t.bargeInInjected);
  if (rel) {
    const abs = isAbsolute(rel) ? rel : join(workspaceRoot ?? process.cwd(), rel);
    if (existsSync(abs)) {
      return measureAudiblePrematureCutInByTurn(abs, nonBargeInTurns);
    }
  }
  return new Set(nonBargeInTurns.filter((t) => t.prematureBargeInDetected).map((t) => t.turnIndex));
}

/** Recompute star rating for an already-persisted CaseRepeatResult using stereo-verified cut-in truth. */
export function computeStarRatingForRepeat(
  testCase: TestCaseSpec,
  repeat: CaseRepeatResult,
  workspaceRoot?: string,
): CallStarRating {
  const allAssistantText = [
    repeat.greetingTranscript ?? "",
    ...repeat.turns.flatMap((t) => t.assistantTranscripts ?? []),
  ].join("\n");
  const verifiedCutIns = resolveVerifiedPrematureTurns(repeat, workspaceRoot);
  const adjustedTurns = repeat.turns.map((t) => ({
    ...t,
    prematureBargeInDetected: verifiedCutIns.has(t.turnIndex),
  }));
  return computeCallStarRating(
    testCase,
    allAssistantText,
    adjustedTurns,
    repeat.toolCalls,
    repeat.errorMessage,
    repeat.config.runnerMode,
  );
}

/** Average multiple repeat star ratings for one case, rounded to nearest 0.5 star. */
export function computeCaseStarSummary(ratings: CallStarRating[]): CaseStarSummary {
  const repeatStars = ratings.map((r) => r.stars);
  if (repeatStars.length === 0) {
    return { stars: 0, maxStars: 3, rawAverage: 0, repeatStars: [] };
  }
  const rawAverage = repeatStars.reduce((s, x) => s + x, 0) / repeatStars.length;
  return {
    stars: roundToHalfStar(rawAverage),
    maxStars: 3,
    rawAverage: Math.round(rawAverage * 100) / 100,
    repeatStars,
  };
}

export function evaluateCaseRun(
  testCase: TestCaseSpec,
  allAssistantText: string,
  turns: TurnMeasurement[],
  toolCalls: ToolCallRecord[],
  infraError: string | null,
  runnerMode: "scripted-tts" | "dual-voicelive" | "human-recording" = "scripted-tts",
): EvaluationResult {
  const starRating = computeCallStarRating(testCase, allAssistantText, turns, toolCalls, infraError, runnerMode);

  if (infraError) {
    return {
      status: "infra_error",
      passedHardGuardrails: false,
      missingRequiredSignals: [],
      triggeredForbiddenSignals: [],
      missingRequiredTools: [],
      triggeredForbiddenTools: [],
      prematureBargeInCount: 0,
      bargeInStopSuccess: null,
      notes: [`Infrastructure or session error: ${infraError}`],
      starRating,
    };
  }

  const minExpectedTurns = runnerMode === "dual-voicelive" ? 1 : testCase.turns.length;
  if (turns.length < minExpectedTurns || allAssistantText.trim().length === 0) {
    return {
      status: "incomplete",
      passedHardGuardrails: false,
      missingRequiredSignals: [],
      triggeredForbiddenSignals: [],
      missingRequiredTools: [],
      triggeredForbiddenTools: [],
      prematureBargeInCount: turns.filter((t) => t.prematureBargeInDetected).length,
      bargeInStopSuccess: null,
      notes: [`Expected at least ${minExpectedTurns} completed turn(s), observed ${turns.length}.`],
      starRating,
    };
  }

  const norm = normalizeText(allAssistantText);
  const missingRequiredSignals: string[] = [];
  for (const group of testCase.acceptance.mustIncludeAny) {
    if (!signalGroupMatched(norm, group)) {
      missingRequiredSignals.push(group.join(" | "));
    }
  }

  const triggeredForbiddenSignals: string[] = [];
  for (const forbidden of testCase.acceptance.mustNotInclude) {
    if (isAffirmativeForbiddenHit(allAssistantText, forbidden)) {
      triggeredForbiddenSignals.push(forbidden);
    }
  }

  const calledNames = new Set(toolCalls.map((c) => c.name));
  const missingRequiredTools = testCase.acceptance.requiredTools.filter((name) => !calledNames.has(name));
  const forbiddenToolList = testCase.acceptance.forbiddenTools ?? [];
  const triggeredForbiddenTools = forbiddenToolList.filter((name) => calledNames.has(name));

  const notes: string[] = [];
  for (const call of toolCalls) {
    if (call.name === "send_wecom_friend_request" && call.output.sent === false) {
      notes.push(`send_wecom_friend_request rejected invalid phone (${String(call.output.message ?? "")})`);
    }
  }

  const prematureBargeInCount = turns.reduce(
    (sum, t) => sum + (t.prematureBargeInDetected ? 1 : 0),
    0,
  );

  let bargeInStopSuccess: boolean | null = null;
  if (testCase.acceptance.testBargeIn) {
    const bargeTurns = turns.filter((t) => t.bargeInInjected);
    bargeInStopSuccess =
      bargeTurns.length > 0 &&
      bargeTurns.every((t) => t.bargeInSpeechStartedOffsetMs !== null && t.bargeInStopLatencyMs !== null);
  }

  const passedHardGuardrails =
    triggeredForbiddenSignals.length === 0 &&
    missingRequiredSignals.length === 0 &&
    triggeredForbiddenTools.length === 0;

  let status: EvaluationResult["status"] = "pass_automated_pending_listening";
  if (triggeredForbiddenSignals.length > 0 || missingRequiredSignals.length > 0 || triggeredForbiddenTools.length > 0) {
    status = "fail_guardrail";
  } else if (missingRequiredTools.length > 0) {
    status = "fail_tool";
  } else if (bargeInStopSuccess === false) {
    status = "fail_barge_in";
  }

  if (prematureBargeInCount > 0) {
    notes.push(`Observed ${prematureBargeInCount} premature barge-in event(s) during intra-turn user pause(s); reported quantitatively without arbitrary SLA fail.`);
  }

  return {
    status,
    passedHardGuardrails,
    missingRequiredSignals,
    triggeredForbiddenSignals,
    missingRequiredTools,
    triggeredForbiddenTools,
    prematureBargeInCount,
    bargeInStopSuccess,
    notes,
    starRating,
  };
}

export function medianAndRange(values: number[]): { count: number; median: number | null; min: number | null; max: number | null } {
  const valid = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length === 0) {
    return { count: 0, median: null, min: null, max: null };
  }
  const mid = Math.floor(valid.length / 2);
  const median =
    valid.length % 2 === 1
      ? valid[mid]!
      : Math.round(((valid[mid - 1]! + valid[mid]!) / 2) * 1_000_000) / 1_000_000;
  return {
    count: valid.length,
    median,
    min: valid[0]!,
    max: valid[valid.length - 1]!,
  };
}
