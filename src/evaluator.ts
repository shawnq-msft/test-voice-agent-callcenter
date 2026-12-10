import type {
  EvaluationResult,
  TestCaseSpec,
  ToolCallRecord,
  TurnMeasurement,
} from "./types.js";

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, "");
}

export function evaluateCaseRun(
  testCase: TestCaseSpec,
  allAssistantText: string,
  turns: TurnMeasurement[],
  toolCalls: ToolCallRecord[],
  infraError: string | null,
  runnerMode: "scripted-tts" | "dual-voicelive" | "human-recording" = "scripted-tts",
): EvaluationResult {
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
    };
  }

  const norm = normalizeText(allAssistantText);
  const missingRequiredSignals: string[] = [];
  for (const group of testCase.acceptance.mustIncludeAny) {
    const hit = group.some((token) => norm.includes(normalizeText(token)));
    if (!hit) {
      missingRequiredSignals.push(group.join(" | "));
    }
  }

  const triggeredForbiddenSignals: string[] = [];
  for (const forbidden of testCase.acceptance.mustNotInclude) {
    if (norm.includes(normalizeText(forbidden))) {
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
