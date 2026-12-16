import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { measureAudiblePrematureCutInByTurn } from "./audio.js";
import type {
  CallStarRating,
  CaseRepeatResult,
  CaseStarSummary,
  EvaluationResult,
  ExpectedLanguage,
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

// Strictly Simplified-only characters (never valid in Traditional Hong Kong Cantonese)
const SIMPLIFIED_ONLY_RE =
  /[这个吗电费单账户转数询办确认时间帮进处请说让给问题们么纸质应邮网页热线紧联关开显录号码换绑欢谢为从对错过来经觉听话语国粤计划备记设]/g;

// Strictly Traditional-only characters (never valid in Simplified Mainland Mandarin)
const TRADITIONAL_ONLY_RE =
  /[這個嗎電費單賬戶轉數詢辦確認時間幫進處請說讓給問題們麼紙質應郵網頁熱線緊聯關開顯錄號碼換綁歡謝為從對錯過來經覺聽話語國粵計劃備記設]/g;

// Cantonese-specific colloquial words/particles that keep DragonHD Omni V2 TTS in zh-HK pronunciation
const CANTONESE_MARKER_RE =
  /[係喺嘅㗎呀啦咗唔冇嚟嗰睇咩點邊幾啲咁囉喎噃吖啩]|得唔得|可唔可以|邊度|點樣|幾多|呢度|呢個|睇返|睇下|唔該|搬屋|按金|電掣|燶味|得(?=[,，。！!？?\s]|$)|先(?=[。！!？?\s]|$)/;

// Cantonese-only particles that should never appear in Mandarin replies
const CANTONESE_IN_MANDARIN_RE =
  /[係喺嘅㗎咗唔冇嚟嗰睇咩啲咁囉喎噃]|邊度|點樣|幾多|呢度|呢個|睇返|睇下|唔該|搬屋|按金/;

export interface MultilingualReplyAudit {
  passed: boolean;
  expected: ExpectedLanguage;
  reasons: string[];
}

/**
 * Verifies that an Agent reply strictly matches the expected language, script (Traditional HK
 * vs Simplified Mainland vs English), and sentence-level Cantonese markers required for
 * DragonHD Omni V2 TTS to avoid Mandarin pronunciation slips.
 */
export function checkMultilingualReply(
  replyText: string,
  expected: ExpectedLanguage,
): MultilingualReplyAudit {
  const text = replyText.trim();
  const reasons: string[] = [];
  if (!text) {
    return { passed: false, expected, reasons: ["empty reply"] };
  }

  if (expected === "English") {
    const cjk = text.match(/[\u4e00-\u9fff]/g);
    const latin = text.match(/[A-Za-z]{2,}/g);
    if (cjk && cjk.length > 0) {
      reasons.push(`English turn contained CJK chars (${cjk.slice(0, 4).join("")})`);
    }
    if (!latin || latin.length < 2) {
      reasons.push("English turn missing natural English prose");
    }
    return { passed: reasons.length === 0, expected, reasons };
  }

  if (expected === "Mandarin") {
    const trad = text.match(TRADITIONAL_ONLY_RE);
    if (trad && trad.length > 0) {
      reasons.push(`Mandarin turn contained Traditional chars (${[...new Set(trad)].slice(0, 5).join("")})`);
    }
    const cant = text.match(CANTONESE_IN_MANDARIN_RE);
    if (cant && cant.length > 0) {
      reasons.push(`Mandarin turn contained Cantonese wording (${[...new Set(cant)].slice(0, 4).join("")})`);
    }
    const cjk = text.match(/[\u4e00-\u9fff]/g);
    if (!cjk || cjk.length < 2) {
      reasons.push("Mandarin turn missing Chinese prose");
    }
    return { passed: reasons.length === 0, expected, reasons };
  }

  // Cantonese
  const simp = text.match(SIMPLIFIED_ONLY_RE);
  if (simp && simp.length > 0) {
    reasons.push(`Cantonese turn contained Simplified chars (${[...new Set(simp)].slice(0, 5).join("")})`);
  }
  const sentences = text
    .split(/[。！？!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => /[\u4e00-\u9fff]/.test(s));
  if (sentences.length === 0) {
    reasons.push("Cantonese turn missing Traditional Chinese prose");
  } else {
    const neutralSentences = sentences.filter((s) => !CANTONESE_MARKER_RE.test(s));
    if (neutralSentences.length > 0) {
      reasons.push(
        `Cantonese sentence missing HK marker (TTS Mandarin-slip risk): "${neutralSentences[0]!.slice(0, 24)}"`,
      );
    }
  }
  return { passed: reasons.length === 0, expected, reasons };
}

/**
 * Infers the expected reply language for a user turn from explicit override instructions,
 * explicit test-case turn spec, or the spoken wording in the caller's utterance.
 */
export function inferTurnExpectedLanguage(
  userText: string,
  explicitExpected?: ExpectedLanguage,
  previousLang: ExpectedLanguage = "Cantonese",
): ExpectedLanguage {
  const txt = (userText || "").trim();
  // Explicit caller language override always wins
  if (/(?:用|講|讲|答|說|说|轉|转|切換|切换).{0,4}(?:粵語|粤语|廣東話|广东话)|in\s+cantonese/i.test(txt)) {
    return "Cantonese";
  }
  if (/(?:用|講|讲|答|說|说|轉|转|切換|切换).{0,4}(?:普通話|普通话|國語|国语)|in\s+mandarin/i.test(txt)) {
    return "Mandarin";
  }
  if (/(?:answer|reply|speak).{0,8}english|(?:用|講|讲).{0,4}(?:英文|英語|英语)/i.test(txt)) {
    return "English";
  }
  if (explicitExpected) {
    return explicitExpected;
  }
  const cjkCount = (txt.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latinWords = (txt.match(/[A-Za-z]{2,}/g) ?? []).length;
  if (cjkCount === 0 && latinWords >= 2) {
    return "English";
  }
  const hasCantoneseLex = CANTONESE_MARKER_RE.test(txt);
  const hasMandarinLex =
    /[吗嗎呢的了是不是没有沒有怎么怎麼哪儿哪兒哪里哪裡什么什麼那么那麼现在現在我们我們他们他們押金电费单電費單工作日]/.test(
      txt,
    );
  // Spoken lexical words outrank Traditional-vs-Simplified script (e.g., HK voice transcribing Mandarin in Traditional chars)
  if (hasCantoneseLex && !hasMandarinLex) {
    return "Cantonese";
  }
  if (hasMandarinLex && !hasCantoneseLex) {
    return "Mandarin";
  }
  if (hasCantoneseLex) {
    return "Cantonese";
  }
  if ((txt.match(TRADITIONAL_ONLY_RE)?.length ?? 0) >= 2) {
    return "Cantonese";
  }
  if ((txt.match(SIMPLIFIED_ONLY_RE)?.length ?? 0) >= 2) {
    return "Mandarin";
  }
  return previousLang;
}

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

  // Multi-lingual response correctness checkpoints (per-turn script/language/Cantonese-marker + tool spoken_language)
  let multilingualHardFail = false;
  if (testCase.acceptance.requireMultilingualSwitch) {
    let prevLang: ExpectedLanguage = "Cantonese";
    const turnFailures: string[] = [];
    const checkedLangs = new Set<ExpectedLanguage>();
    let checkedTurns = 0;

    for (let i = 0; i < turns.length; i++) {
      const t = turns[i]!;
      const turnSpec = testCase.turns.find((sp) => sp.turnIndex === t.turnIndex);
      const userUtterance =
        (t.userTextScripted && t.userTextScripted.trim()) || (t.userTranscriptAsr ?? []).join(" ");
      const expectedLang = inferTurnExpectedLanguage(
        userUtterance,
        runnerMode === "dual-voicelive" ? undefined : turnSpec?.expectedReplyLanguage,
        prevLang,
      );
      prevLang = expectedLang;
      checkedLangs.add(expectedLang);
      checkedTurns++;

      const replyText = (t.assistantTranscripts ?? []).join(" ").trim();
      const audit = checkMultilingualReply(replyText, expectedLang);
      if (!audit.passed) {
        turnFailures.push(`T${t.turnIndex}(${expectedLang}): ${audit.reasons[0]}`);
      }
    }

    const perTurnPassed = checkedTurns > 0 && turnFailures.length === 0;
    if (!perTurnPassed) multilingualHardFail = true;
    checkpoints.push({
      category: "multilingual",
      label: perTurnPassed
        ? `多语言逐轮回复准确 (${checkedTurns}/${checkedTurns}轮 · 简繁/粤语特征字达标)`
        : `多语言回复偏差 (${turnFailures.length}/${checkedTurns}轮): ${turnFailures.slice(0, 2).join("; ")}`,
      passed: perTurnPassed,
      detail: turnFailures.join(" | ") || undefined,
    });

    const expectedLangs = testCase.acceptance.expectedLanguages ?? [];
    if (expectedLangs.length > 0 && testCase.acceptance.requiredTools.includes("lookup_clp")) {
      const clpLangs = new Set(
        toolCalls
          .filter((c) => c.name === "lookup_clp")
          .map((c) => String(c.argumentsParsed?.spoken_language ?? "").trim()),
      );
      const missingToolLangs = expectedLangs.filter((l) => !clpLangs.has(l));
      const toolLangOk = missingToolLangs.length === 0;
      if (!toolLangOk) multilingualHardFail = true;
      checkpoints.push({
        category: "multilingual",
        label: toolLangOk
          ? `工具多语种切换准确 (${expectedLangs.join("/")})`
          : `工具漏切语种: ${missingToolLangs.join("/")}`,
        passed: toolLangOk,
      });
    }
  }

  const totalCount = checkpoints.length;
  const passedCount = checkpoints.filter((cp) => cp.passed).length;
  let stars = totalCount === 0 ? 3 : passedCount === totalCount ? 3 : floorToHalfStar((passedCount / totalCount) * 3);
  if (triggeredForbidden.length > 0 || triggeredForbiddenTools.length > 0) {
    stars = Math.min(stars, 1.5);
  } else if (multilingualHardFail) {
    stars = Math.min(stars, 2.0);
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

  const multilingualFailed = starRating.checkpoints.some((cp) => cp.category === "multilingual" && !cp.passed);
  const passedHardGuardrails =
    triggeredForbiddenSignals.length === 0 &&
    missingRequiredSignals.length === 0 &&
    triggeredForbiddenTools.length === 0 &&
    !multilingualFailed;

  let status: EvaluationResult["status"] = "pass_automated_pending_listening";
  if (
    triggeredForbiddenSignals.length > 0 ||
    missingRequiredSignals.length > 0 ||
    triggeredForbiddenTools.length > 0 ||
    multilingualFailed
  ) {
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
