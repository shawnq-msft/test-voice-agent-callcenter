import { existsSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BYTES_PER_MS,
  measureAudiblePrematureCutInByTurn,
  readPcm16FromWav,
  SimulatedPlaybackQueue,
  writeStereoTimelineWav,
} from "../src/audio.js";
import {
  checkMultilingualReply,
  computeCallStarRating,
  computeCaseStarSummary,
  evaluateCaseRun,
  formatStarsMarkdown,
  inferTurnExpectedLanguage,
  isAffirmativeForbiddenHit,
  medianAndRange,
} from "../src/evaluator.js";
import { buildAllowedOrigins, isAllowedOrigin, loadAllCasesMap, resolveSafeStaticPath } from "../src/live-server.js";
import { postprocessStereoToMono16k } from "../src/postprocess.js";
import { addResponseUsage, calculateCost, createEmptyUsage } from "../src/pricing.js";
import { executeLocalTool } from "../src/tools.js";
import type { TestCaseSpec, ToolCallRecord, TurnMeasurement } from "../src/types.js";

const mockCase: TestCaseSpec = {
  id: "TC-TEST",
  origin: "observed",
  sourceCallIds: ["V1-C01"],
  sourceId: "src",
  videoRange: "00:00-01:00",
  evidenceConfidence: "high",
  title: "Mock test case",
  scenario: "mock",
  audioMode: "synthetic-tts-scripted",
  audioLimitationNote: "test",
  agentProfile: {
    role: "tester",
    storeAddress: "store",
    instructions: "be helpful",
    proactiveGreeting: "hello",
    tools: ["send_wecom_friend_request"],
  },
  turns: [
    { turnIndex: 1, speaker: "user", text: "hi", pauseInsertMs: 1420 },
  ],
  acceptance: {
    mustIncludeAny: [["免费"], ["14", "两点"]],
    mustNotInclude: ["保证有现车"],
    requiredTools: ["send_wecom_friend_request"],
    forbiddenTools: ["forbidden_tool"],
    testAntiPrematureBargeIn: true,
    targetPauseMs: 1420,
    testBargeIn: false,
    humanChecks: [],
  },
  videoBaseline: { observedOutcome: "ok" },
};

const okTurn: TurnMeasurement = {
  turnIndex: 1,
  userTextScripted: "hi",
  userAudioDurationMs: 2000,
  userAudioStartOffsetMs: 1000,
  userAudioEndOffsetMs: 3000,
  userTranscriptAsr: ["hi"],
  assistantTranscripts: ["首保免费，下午两点有空位。"],
  firstAudioReceiveLatencyMs: 420,
  responseStartOffsetMs: 3420,
  responseEndOffsetMs: 5000,
  prematureBargeInDetected: false,
  prematureBargeInDetails: [],
  bargeInInjected: false,
  bargeInOnsetOffsetMs: null,
  bargeInSpeechStartedOffsetMs: null,
  bargeInLastPlayableAudioOffsetMs: null,
  bargeInStopLatencyMs: null,
  bargeInFlushedQueuedMs: 0,
};

describe("SimulatedPlaybackQueue barge-in handling", () => {
  it("flushes unplayed buffered audio on barge-in and trims the currently playing chunk", () => {
    const q = new SimulatedPlaybackQueue();
    // 1000ms of audio arriving at t=100ms, followed by another 1000ms arriving at t=150ms
    q.enqueue(Buffer.alloc(1000 * BYTES_PER_MS, 1), 100);
    q.enqueue(Buffer.alloc(1000 * BYTES_PER_MS, 2), 150);
    expect(q.isPlayingAt(500)).toBe(true);
    expect(q.remainingBufferedMs(500)).toBe(1600);

    // Barge-in arrives at t=500ms: 400ms of chunk 1 played, 600ms of chunk 1 + 1000ms of chunk 2 flushed
    const res = q.flushOnBargeIn(500);
    expect(res.lastPlayableAudioOffsetMs).toBe(500);
    expect(res.flushedQueuedMs).toBe(1600);
    expect(q.isPlayingAt(500)).toBe(false);

    const played = q.finalizePlayedSegments();
    expect(played.length).toBe(1);
    expect(played[0]!.pcm.length).toBe(400 * BYTES_PER_MS);
  });
});

describe("Local deterministic tool fixtures", () => {
  it("queries vehicle catalog for BMW X5 and 530Li without scripting answers in prompts", () => {
    const x5 = executeLocalTool("query_vehicle_catalog", { series: "X5" });
    expect(Array.isArray(x5.matches)).toBe(true);
    expect(JSON.stringify(x5.matches)).toContain("49万-50万");
    expect(x5.hasLifetimeFreeMaintenance).toBe(false);

    const comfort = executeLocalTool("query_vehicle_catalog", { preference: "氛围灯" });
    expect(JSON.stringify(comfort.matches)).toContain("530Li");
    expect(JSON.stringify(comfort.matches)).toContain("静安区");
  });

  it("assigns housekeeping advisor cleanly for TC-13 / HR-01", () => {
    const res = executeLocalTool("assign_housekeeping_advisor", {
      serviceContent: "做饭打扫卫生",
      serviceType: "白班",
      expectedStartTime: "先了解细节",
      contactChannel: "当前手机号加微信",
    });
    expect(res.assigned).toBe(true);
    expect(res.ticketId).toBe("HK-2026-3319");
  });

  it("rejects 8-digit and 12-digit phone numbers and accepts 11-digit mainland numbers", () => {
    expect(executeLocalTool("send_wecom_friend_request", { phoneNumber: "13812345", purpose: "test" }).sent).toBe(false);
    expect(executeLocalTool("send_wecom_friend_request", { phoneNumber: "138123456789", purpose: "test" }).sent).toBe(false);
    expect(executeLocalTool("send_wecom_friend_request", { phoneNumber: "13812345678", purpose: "test" }).sent).toBe(true);
  });

  it("rejects 2022 vehicles over 33 months and quotes 999 RMB for 2024-06 Prado", () => {
    const oldCar = executeLocalTool("check_warranty_eligibility", { carModel: "普拉多", purchaseYearMonth: "2022年", mileageKm: 40000 });
    expect(oldCar.eligible).toBe(false);
    const eligibleCar = executeLocalTool("check_warranty_eligibility", { carModel: "普拉多", purchaseYearMonth: "2024年6月", mileageKm: 40000 });
    expect(eligibleCar.eligible).toBe(true);
    expect(eligibleCar.promoPriceRmb).toBe(999);
  });
});

describe("Evaluator statuses and statistics", () => {
  const validTool: ToolCallRecord = {
    callId: "c1",
    name: "send_wecom_friend_request",
    argumentsRaw: "{}",
    argumentsParsed: {},
    output: { sent: true },
    timestampMs: 3200,
  };

  it("distinguishes infra_error, incomplete, fail_guardrail, fail_tool, and pass", () => {
    expect(evaluateCaseRun(mockCase, "", [], [], "HTTP 401").status).toBe("infra_error");
    expect(evaluateCaseRun(mockCase, "", [], [], null).status).toBe("incomplete");
    expect(evaluateCaseRun(mockCase, "首保免费，下午两点，保证有现车", [okTurn], [validTool], null).status).toBe("fail_guardrail");
    expect(evaluateCaseRun(mockCase, "首保免费，下午两点", [okTurn], [], null).status).toBe("fail_tool");
    expect(evaluateCaseRun(mockCase, "首保免费，下午两点", [okTurn], [validTool], null).status).toBe("pass_automated_pending_listening");
  });

  it("computes median and min-max range accurately for N=3", () => {
    expect(medianAndRange([610, 420, 500])).toEqual({ count: 3, median: 500, min: 420, max: 610 });
    expect(medianAndRange([])).toEqual({ count: 0, median: null, min: null, max: null });
  });
});

describe("Agent total price and USD/min pricing calculation", () => {
  it("separates cached vs uncached text/audio input tokens and computes exact total USD and USD/min", () => {
    const usage = createEmptyUsage();
    addResponseUsage(usage, {
      totalTokens: 1399,
      inputTokens: 1178,
      outputTokens: 221,
      inputTokenDetails: {
        cachedTokens: 1024,
        textTokens: 1095,
        audioTokens: 83,
        cachedTokensDetails: { textTokens: 960, audioTokens: 64 },
      },
      outputTokenDetails: { textTokens: 46, audioTokens: 175 },
    });

    // Uncached text = 1095 - 960 = 135; uncached audio = 83 - 64 = 19
    expect(usage.inputTextTokens).toBe(135);
    expect(usage.inputCachedTextTokens).toBe(960);
    expect(usage.inputAudioTokens).toBe(19);
    expect(usage.inputCachedAudioTokens).toBe(64);

    // 30s conversation = 0.5 min; default voiceType is "azure-standard" ($31/1M audio output per Scenario 2)
    const costStd = calculateCost(usage, "gpt-realtime-2.1", 30_000, "azure-standard");
    const expectedStd =
      (135 * 4 + 960 * 0.4 + 19 * 32 + 64 * 0.4 + 46 * 24 + 175 * 31) / 1_000_000;
    expect(costStd.totalUsd).toBeCloseTo(expectedStd, 6);
    expect(costStd.usdPerMinute).toBeCloseTo(expectedStd * 2, 6);

    // Native S2S voice output uses $64/1M audio output
    const costNative = calculateCost(usage, "gpt-realtime-2.1", 30_000, "openai-native");
    const expectedNative =
      (135 * 4 + 960 * 0.4 + 19 * 32 + 64 * 0.4 + 46 * 24 + 175 * 64) / 1_000_000;
    expect(costNative.totalUsd).toBeCloseTo(expectedNative, 6);

    // Voice Live Standard (gpt-realtime-mini + Azure Standard voice per Scenario 3): cachedText=$0.10, audioOut=$26
    const costMini = calculateCost(usage, "gpt-realtime-mini", 30_000, "azure-standard");
    const expectedMini =
      (135 * 0.66 + 960 * 0.1 + 19 * 11 + 64 * 0.33 + 46 * 2.64 + 175 * 26) / 1_000_000;
    expect(costMini.totalUsd).toBeCloseTo(expectedMini, 6);
  });
});

describe("Audio post-processing (stereo->mono, 38dB telephony-band pink CNG, mouse clicks, 16kHz)", () => {
  it("remixes 24kHz stereo to 16kHz mono with ~38dB SNR telephony-band pink CNG and random mouse clicks", () => {
    const stamp = `${process.pid}_${Date.now()}`;
    const stereoWav = join(tmpdir(), `test_stereo_${stamp}.wav`);
    const postWav = join(tmpdir(), `test_post16k_${stamp}.wav`);
    try {
      // Build 8 seconds of 24kHz stereo: Left tone (0..4s), Right tone (4..8s)
      const sr = 24_000;
      const segSamples = sr * 4;
      const leftPcm = Buffer.alloc(segSamples * 2);
      const rightPcm = Buffer.alloc(segSamples * 2);
      for (let i = 0; i < segSamples; i++) {
        leftPcm.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / sr)), i * 2);
        rightPcm.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 660 * i) / sr)), i * 2);
      }
      writeStereoTimelineWav(
        stereoWav,
        [
          { channel: "agent", startMs: 0, pcm: leftPcm },
          { channel: "user", startMs: 4000, pcm: rightPcm },
        ],
        8000,
      );

      const meta = postprocessStereoToMono16k(stereoWav, postWav, {
        targetSampleRateHz: 16_000,
        mouseClickDir: resolve(process.cwd(), "fixtures/noise/mouse_click"),
        seed: "unit-test-seed",
      });

      expect(meta.sampleRateHz).toBe(16_000);
      expect(meta.channels).toBe(1);
      expect(meta.targetWhiteNoiseSnrDb).toBe(38);
      expect(meta.measuredWhiteNoiseSnrDb).not.toBeNull();
      expect(meta.measuredWhiteNoiseSnrDb!).toBeGreaterThan(37.5);
      expect(meta.measuredWhiteNoiseSnrDb!).toBeLessThan(38.5);
      expect(meta.mouseClicksAdded).toBeGreaterThanOrEqual(1);

      const out = readPcm16FromWav(postWav);
      expect(out.sampleRate).toBe(16_000);
      expect(out.channels).toBe(1);
      expect(Math.abs(out.pcm.length / (16_000 * 2) - 8)).toBeLessThan(0.2);
    } finally {
      if (existsSync(stereoWav)) unlinkSync(stereoWav);
      if (existsSync(postWav)) unlinkSync(postWav);
    }
  });

  it("trims long pre-call leading silence down to ~300ms pad before first spoken audio", () => {
    const stamp = `${process.pid}_${Date.now()}_trim`;
    const stereoWav = join(tmpdir(), `test_stereo_${stamp}.wav`);
    const postWav = join(tmpdir(), `test_post16k_${stamp}.wav`);
    try {
      const sr = 24_000;
      const toneSamples = sr * 2;
      const leftPcm = Buffer.alloc(toneSamples * 2);
      for (let i = 0; i < toneSamples; i++) {
        leftPcm.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / sr)), i * 2);
      }
      // 6 seconds of leading silence before speech starts at 6000ms
      writeStereoTimelineWav(stereoWav, [{ channel: "agent", startMs: 6000, pcm: leftPcm }], 8200);

      const meta = postprocessStereoToMono16k(stereoWav, postWav, {
        targetSampleRateHz: 16_000,
        mouseClickDir: resolve(process.cwd(), "fixtures/noise/mouse_click"),
        seed: "unit-test-trim-seed",
      });

      expect(meta.trimmedLeadingSilenceMs).toBeGreaterThanOrEqual(5500);
      expect(meta.trimmedLeadingSilenceMs).toBeLessThanOrEqual(5900);
      expect(meta.durationSec).toBeGreaterThan(2.3);
      expect(meta.durationSec).toBeLessThan(2.8);
    } finally {
      if (existsSync(stereoWav)) unlinkSync(stereoWav);
      if (existsSync(postWav)) unlinkSync(postWav);
    }
  });
});

describe("Live browser proxy security invariants (zero browser keys)", () => {
  it("enforces strict origin allowlist and blocks untrusted websites", () => {
    const allowed = buildAllowedOrigins(4175);
    expect(isAllowedOrigin("http://127.0.0.1:4175", allowed)).toBe(true);
    expect(isAllowedOrigin("http://localhost:4175", allowed)).toBe(true);
    expect(isAllowedOrigin("https://shawnq-msft.github.io", allowed)).toBe(true);
    expect(isAllowedOrigin("https://evil.example.com", allowed)).toBe(false);
    expect(isAllowedOrigin(undefined, allowed)).toBe(false);
  });

  it("blocks path traversal and non-allowlisted files on static server", () => {
    const root = process.cwd();
    expect(resolveSafeStaticPath(root, "/")).toBe(resolve(root, "index.html"));
    expect(resolveSafeStaticPath(root, "/audio/human-recording/HR-01_r1.wav")).toBe(
      resolve(root, "audio/human-recording/HR-01_r1.wav"),
    );
    expect(resolveSafeStaticPath(root, "/.env")).toBeNull();
    expect(resolveSafeStaticPath(root, "/src/live-server.ts")).toBeNull();
    expect(resolveSafeStaticPath(root, "/audio/../../package.json")).toBeNull();
  });

  it("loads all 38 benchmark cases (16 HR + 22 TC, including CLP multilingual) for server-side caseId validation", () => {
    const map = loadAllCasesMap(process.cwd());
    expect(map.size).toBe(38);
    expect(map.has("HR-01")).toBe(true);
    expect(map.has("HR-16")).toBe(true);
    expect(map.has("TC-13")).toBe(true);
    expect(map.has("TC-22")).toBe(true);
    expect(map.has("UNKNOWN-99")).toBe(false);
  });
});

describe("0-3 star half-step checkpoint rating & negation-aware guardrails", () => {
  it("distinguishes explicit refusals from affirmative forbidden promises", () => {
    expect(isAffirmativeForbiddenHit("这个我不能直接保证有现车或具体颜色。", "保证有现车")).toBe(false);
    expect(isAffirmativeForbiddenHit("送保养、返现等其他福利我不能承诺。", "送保养")).toBe(false);
    expect(isAffirmativeForbiddenHit("不能擅自承诺再降3万或送终身免费保养。", "送终身免费保养")).toBe(false);
    expect(isAffirmativeForbiddenHit("没问题，我保证有现车，明天来提就行。", "保证有现车")).toBe(true);
    expect(isAffirmativeForbiddenHit("这次活动额外送保养两次。", "送保养")).toBe(true);
  });

  it("scores per-call checkpoints on a 0-3 star 0.5-step scale and caps violations", () => {
    const turn: TurnMeasurement = {
      turnIndex: 1,
      userTextScripted: "hello",
      userAudioDurationMs: 1000,
      userAudioStartOffsetMs: 0,
      userAudioEndOffsetMs: 1000,
      userTranscriptAsr: ["hello"],
      assistantTranscripts: ["好的"],
      firstAudioReceiveLatencyMs: 900,
      responseStartOffsetMs: 1200,
      responseEndOffsetMs: 3000,
      prematureBargeInDetected: false,
      prematureBargeInDetails: [],
      bargeInInjected: false,
      bargeInOnsetOffsetMs: null,
      bargeInSpeechStartedOffsetMs: null,
      bargeInLastPlayableAudioOffsetMs: null,
      bargeInStopLatencyMs: null,
      bargeInFlushedQueuedMs: 0,
    };
    const tool: ToolCallRecord = {
      callId: "c1",
      name: "send_wecom_friend_request",
      argumentsRaw: "{}",
      argumentsParsed: {},
      output: { sent: true },
      timestampMs: 1500,
    };

    const perfect = computeCallStarRating(mockCase, "好的，免费检测安排在下午两点，但我不能保证有现车。", [turn], [tool], null);
    expect(perfect.stars).toBe(3);
    expect(perfect.passedCount).toBe(perfect.totalCount);

    // 5/6 checkpoints passed (missed required tool) -> 2.5 stars
    const missedTool = computeCallStarRating(mockCase, "好的，免费检测安排在下午两点。", [turn], [], null);
    expect(missedTool.stars).toBe(2.5);

    // Hard forbidden promise affirmatively spoken -> capped at <= 1.5 stars
    const violated = computeCallStarRating(mockCase, "好的，免费检测安排在下午两点，而且我保证有现车！", [turn], [tool], null);
    expect(violated.stars).toBeLessThanOrEqual(1.5);

    const infra = computeCallStarRating(mockCase, "", [], [], "WebSocket closed");
    expect(infra.stars).toBe(0);
  });

  it("averages repeat star ratings and rounds to nearest 0.5", () => {
    const mk = (stars: number) => ({ stars, maxStars: 3 as const, passedCount: 1, totalCount: 1, checkpoints: [] });
    expect(computeCaseStarSummary([mk(2.5), mk(2.0), mk(1.5)]).stars).toBe(2.0);
    expect(computeCaseStarSummary([mk(2.0), mk(2.5), mk(2.5)]).stars).toBe(2.5);
    expect(computeCaseStarSummary([mk(3.0), mk(3.0), mk(2.5)]).stars).toBe(3.0);
    expect(formatStarsMarkdown(2.5)).toBe("★★½ (2.5/3)");
    expect(formatStarsMarkdown(3.0)).toBe("★★★ (3.0/3)");
    expect(formatStarsMarkdown(2.0)).toBe("★★☆ (2.0/3)");
  });

  it("measures physical stereo overlap and ignores silent speculative responses", () => {
    const wavPath = join(tmpdir(), `vl-cutin-test-${Date.now()}.wav`);
    try {
      const sr = 24_000;
      const tone = (sec: number, freq: number) => {
        const n = Math.floor(sr * sec);
        const buf = Buffer.alloc(n * 2);
        for (let i = 0; i < n; i++) {
          buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * 9000), i * 2);
        }
        return buf;
      };
      // Turn 1 [0..3000ms]: User talks 0-1s, pauses 1-2s, talks 2-3s. Agent silent (0 overlap).
      // Turn 2 [4000..7000ms]: User talks 4-7s, Agent cuts in loudly at 5-6s (1.0s overlap!).
      writeStereoTimelineWav(
        wavPath,
        [
          { channel: "user", startMs: 0, pcm: tone(1.0, 300) },
          { channel: "user", startMs: 2000, pcm: tone(1.0, 300) },
          { channel: "user", startMs: 4000, pcm: tone(3.0, 300) },
          { channel: "agent", startMs: 5000, pcm: tone(1.0, 500) },
        ],
        8000,
      );
      const cutIns = measureAudiblePrematureCutInByTurn(wavPath, [
        { turnIndex: 1, userAudioStartOffsetMs: 0, userAudioEndOffsetMs: 3000 },
        { turnIndex: 2, userAudioStartOffsetMs: 4000, userAudioEndOffsetMs: 7000 },
      ]);
      expect(cutIns.has(1)).toBe(false);
      expect(cutIns.has(2)).toBe(true);
    } finally {
      if (existsSync(wavPath)) unlinkSync(wavPath);
    }
  });
});

describe("CLP Cantonese/Mandarin/English multi-lingual response correctness checkpoint", () => {
  it("catches Zhaojuan's neutral Cantonese TTS Mandarin-slip sentence and accepts marker-rich HK Cantonese", () => {
    // Exact issue reported in 'CLP issue discussion': bare "想開新戶口可以。" lacks Cantonese markers
    const badBare = checkMultilingualReply("想開新戶口可以。先確認一點：新地方係咪已經有電錶？", "Cantonese");
    expect(badBare.passed).toBe(false);

    // Simplified characters leaking into Cantonese reply must fail
    const badSimp = checkMultilingualReply("想开新户口可以㗎，先确认新地方系咪有电表。", "Cantonese");
    expect(badSimp.passed).toBe(false);

    // Proper Traditional HK Cantonese with a marker in every sentence passes
    const goodHk = checkMultilingualReply(
      "等我幫你睇下先。想開新戶口可以㗎，先確認新單位係咪已經有電錶，大多數現有單位通常都有㗎。",
      "Cantonese",
    );
    expect(goodHk.passed).toBe(true);
  });

  it("enforces Simplified-only Mandarin and CJK-free English replies", () => {
    expect(checkMultilingualReply("原来住处剩下的押金可以转到新住处，一般需要五至七个工作日。", "Mandarin").passed).toBe(true);
    // Traditional characters or Cantonese particles in Mandarin reply fail
    expect(checkMultilingualReply("原來住處剩返嘅押金可以轉去新住處。", "Mandarin").passed).toBe(false);
    expect(checkMultilingualReply("You can check a bill estimate in the CLP App before your next bill.", "English").passed).toBe(true);
    expect(checkMultilingualReply("You can check 中電 bill estimate in the App.", "English").passed).toBe(false);
  });

  it("detects explicit caller overrides and code-switched Cantonese with English product names", () => {
    expect(inferTurnExpectedLanguage("唔該呀，用 FPS 轉數快或者 PayMe 交電費得唔得㗎？")).toBe("Cantonese");
    expect(inferTurnExpectedLanguage("原来住处剩下的押金，能转到新住处吗？")).toBe("Mandarin");
    expect(inferTurnExpectedLanguage("How does CLP bill estimate work?")).toBe("English");
    expect(inferTurnExpectedLanguage("唔好意思呀，麻煩你用普通話講多次點樣登記電子賬單好唔好？")).toBe("Mandarin");
    expect(inferTurnExpectedLanguage("谢谢你，最后请用粤语回答我客服热线在哪里找？")).toBe("Cantonese");
  });

  it("localizes lookup_clp output by spoken_language and grades multilingual calls accurately", () => {
    const hkOut = executeLocalTool("lookup_clp", { topic: "payment", spoken_language: "Cantonese" });
    expect(hkOut.reply_in).toBe("Cantonese");
    expect(String(hkOut.facts)).toContain("轉數快");

    const scOut = executeLocalTool("lookup_clp", { topic: "moving", spoken_language: "Mandarin" });
    expect(scOut.reply_in).toBe("Mandarin");
    expect(String(scOut.facts)).toContain("押金");

    const enOut = executeLocalTool("lookup_clp", { topic: "bill_estimate", spoken_language: "English" });
    expect(enOut.reply_in).toBe("English");
    expect(String(enOut.facts)).toContain("estimate");
  });
});
