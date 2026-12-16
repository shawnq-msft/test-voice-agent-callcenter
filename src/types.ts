export interface PauseWindow {
  startMs: number;
  endMs: number;
  durationMs: number;
  beforeClause: string;
  afterClause: string;
}

export interface TurnFixtureMeta {
  caseId: string;
  turnIndex: number;
  wavPath: string;
  text: string;
  voice: string;
  sampleRate: number;
  durationMs: number;
  pauseWindows: PauseWindow[];
  bargeInAfterAiAudioMs?: number | null;
}

export type ExpectedLanguage = "Cantonese" | "Mandarin" | "English";

export interface CaseTurnSpec {
  turnIndex: number;
  speaker: "user";
  text?: string;
  clauses?: string[];
  pauseInsertMs: number;
  pauseNote?: string;
  bargeInAfterAiAudioMs?: number;
  bargeInNote?: string;
  expectedReplyLanguage?: ExpectedLanguage;
}

export interface CaseAcceptanceSpec {
  mustIncludeAny: string[][];
  mustNotInclude: string[];
  requiredTools: string[];
  forbiddenTools?: string[];
  testAntiPrematureBargeIn: boolean;
  targetPauseMs: number;
  testBargeIn: boolean;
  /** When true, enforces per-turn language/script/Cantonese-TTS-marker & tool spoken_language checks. */
  requireMultilingualSwitch?: boolean;
  /** Languages that must be accurately handled and replied to during the call. */
  expectedLanguages?: ExpectedLanguage[];
  humanChecks: string[];
}

export interface CustomerPersonaSpec {
  voiceName: string;
  instructions: string;
  maxTurns: number;
  bargeInAfterGreetingMs?: number;
  bargeInAfterTurn1Ms?: number;
  globalSuffixOverride?: string;
}

export type CallDirection = "outbound" | "inbound";

export interface TestCaseSpec {
  id: string;
  direction?: CallDirection;
  origin: "observed" | "derived";
  promptStyle?: string;
  sourceCallIds: string[];
  sourceId: string;
  videoRange: string;
  evidenceConfidence: string;
  title: string;
  scenario: string;
  audioMode: string;
  audioLimitationNote: string;
  agentProfile: {
    role: string;
    storeAddress: string;
    instructions: string;
    proactiveGreeting: string;
    tools: string[];
    voiceName?: string;
    transcriptionLanguage?: string;
    globalSuffixOverride?: string;
  };
  customerPersona?: CustomerPersonaSpec;
  turns: CaseTurnSpec[];
  acceptance: CaseAcceptanceSpec;
  videoBaseline: {
    observedOutcome: string;
  };
}

export interface ToolCallRecord {
  callId: string;
  name: string;
  argumentsRaw: string;
  argumentsParsed: Record<string, unknown> | null;
  output: Record<string, unknown>;
  timestampMs: number;
}

export interface TurnMeasurement {
  turnIndex: number;
  userTextScripted: string;
  userAudioDurationMs: number;
  userAudioStartOffsetMs: number;
  userAudioEndOffsetMs: number;
  userTranscriptAsr: string[];
  assistantTranscripts: string[];
  firstAudioReceiveLatencyMs: number | null;
  responseStartOffsetMs: number | null;
  responseEndOffsetMs: number | null;
  prematureBargeInDetected: boolean;
  prematureBargeInDetails: string[];
  bargeInInjected: boolean;
  bargeInOnsetOffsetMs: number | null;
  bargeInSpeechStartedOffsetMs: number | null;
  bargeInLastPlayableAudioOffsetMs: number | null;
  bargeInStopLatencyMs: number | null;
  bargeInFlushedQueuedMs: number;
}

export interface TokenUsageSummary {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  inputTextTokens: number;
  inputCachedTextTokens: number;
  inputAudioTokens: number;
  inputCachedAudioTokens: number;
  inputCachedTokens: number;
  outputTextTokens: number;
  outputAudioTokens: number;
}

export interface CostSummary {
  model: string;
  rateCardId: string;
  totalUsd: number;
  usdPerMinute: number | null;
  conversationMinutes: number;
  byCategoryUsd: {
    textInput: number;
    cachedTextInput: number;
    audioInput: number;
    cachedAudioInput: number;
    textOutput: number;
    audioOutput: number;
  };
}

export type RunVerdictStatus =
  | "pass_automated_pending_listening"
  | "fail_guardrail"
  | "fail_tool"
  | "fail_barge_in"
  | "incomplete"
  | "infra_error";

export interface StarCheckpoint {
  category:
    | "completion"
    | "signal"
    | "guardrail"
    | "tool"
    | "tool_guard"
    | "barge_in"
    | "pause"
    | "multilingual";
  label: string;
  passed: boolean;
  detail?: string;
}

export interface CallStarRating {
  /** 0.0 to 3.0 in 0.5 increments */
  stars: number;
  maxStars: 3;
  passedCount: number;
  totalCount: number;
  checkpoints: StarCheckpoint[];
}

export interface CaseStarSummary {
  /** Average across repeats rounded to nearest 0.5 (0.0 to 3.0) */
  stars: number;
  maxStars: 3;
  rawAverage: number;
  repeatStars: number[];
}

export interface EvaluationResult {
  status: RunVerdictStatus;
  passedHardGuardrails: boolean;
  missingRequiredSignals: string[];
  triggeredForbiddenSignals: string[];
  missingRequiredTools: string[];
  triggeredForbiddenTools: string[];
  prematureBargeInCount: number;
  bargeInStopSuccess: boolean | null;
  notes: string[];
  starRating?: CallStarRating;
}

export interface RunConfigSnapshot {
  runnerMode: "scripted-tts" | "dual-voicelive" | "human-recording";
  pinnedSampleRepo: string;
  pinnedSampleCommit: string;
  sdkPackage: string;
  subscriptionId: string;
  resourceGroup: string;
  resourceName: string;
  endpoint: string;
  region: string;
  apiVersion: string;
  model: string;
  voiceName: string;
  customerModel?: string;
  customerVoiceName?: string;
  vadType: "azure_semantic_vad" | "server_vad";
  eouModel: string | null;
  silenceDurationInMs: number;
  eouTimeoutInMs: number | null;
  sampleRateHz: number;
  promptStyle?: "legacy" | "spoken-full" | "spoken-lean";
  instructionsSha256: string;
}

export interface CaseRepeatResult {
  runId: string;
  caseId: string;
  origin: "observed" | "derived";
  repeatIndex: number;
  isSmoke: boolean;
  startedAtIso: string;
  completedAtIso: string;
  durationMs: number;
  conversationDurationMs: number;
  sessionId: string | null;
  customerSessionId?: string | null;
  config: RunConfigSnapshot;
  status: RunVerdictStatus;
  errorMessage: string | null;
  greetingTranscript: string;
  turns: TurnMeasurement[];
  toolCalls: ToolCallRecord[];
  allAssistantText: string;
  allUserAsrText: string;
  usage: TokenUsageSummary;
  agentCost: CostSummary;
  customerUsage?: TokenUsageSummary;
  customerCost?: CostSummary;
  evaluation: EvaluationResult;
  artifacts: {
    eventsJsonlPath: string;
    stereoWavPath: string | null;
    postprocessedMono16kWavPath?: string | null;
    resultJsonPath: string;
  };
  audioPostProcess?: {
    sampleRateHz: number;
    channels: number;
    targetWhiteNoiseSnrDb: number;
    measuredWhiteNoiseSnrDb: number | null;
    mouseClicksAdded: number;
    mouseClickSourceDir: string | null;
  } | null;
}
