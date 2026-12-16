import { createHash } from "node:crypto";
import { createWriteStream, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AzureCliCredential } from "@azure/identity";
import { VoiceLiveClient } from "@azure/ai-voicelive";
import type {
  FunctionCallOutputItem,
  FunctionTool,
  RequestSession,
  TurnDetectionUnion,
} from "@azure/ai-voicelive";
import {
  BYTES_PER_MS,
  SAMPLE_RATE_HZ,
  SimulatedPlaybackQueue,
  writeStereoTimelineWav,
  type TimelineSegment,
} from "./audio.js";
import { evaluateCaseRun } from "./evaluator.js";
import { postprocessStereoToMono16k, type PostProcessMetadata } from "./postprocess.js";
import { addResponseUsage, calculateCost, createEmptyUsage } from "./pricing.js";
import { resolvePromptStyle } from "./prompt-styles.js";
import { executeLocalTool, getToolsForCase } from "./tools.js";
import type {
  CaseRepeatResult,
  RunConfigSnapshot,
  TestCaseSpec,
  ToolCallRecord,
  TurnMeasurement,
} from "./types.js";
import {
  PINNED_SAMPLE_COMMIT,
  PINNED_SAMPLE_REPO,
  SDK_PACKAGE,
  sanitizeError,
  sendRawSessionUpdate,
  type RunnerOptions,
} from "./voicelive-runner.js";

export interface DualRunnerOptions extends RunnerOptions {
  customerModel: string;
  customerVoiceName: string;
  maxConversationSeconds?: number;
}

const CHUNK_MS = 100;
const CHUNK_BYTES = CHUNK_MS * BYTES_PER_MS; // 4800 bytes for 100ms at 24kHz PCM16 mono
const SILENCE_CHUNK = new Uint8Array(CHUNK_BYTES);

const FINISH_CONVERSATION_TOOL: FunctionTool = {
  type: "function",
  name: "finish_conversation",
  description: "当你作为客户已经完成了全部沟通目标、所有问题与测试点都已覆盖、并且准备礼貌挂断电话时调用此工具结束通话。",
  parameters: {
    type: "object",
    properties: {
      reason: { type: "string", description: "结束通话的简短原因" },
    },
    required: [],
  },
};

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, Math.max(0, ms)));
}

async function sendPcmChunksImmediate(
  session: ReturnType<VoiceLiveClient["createSession"]>,
  pcm: Buffer,
): Promise<void> {
  // Send in ~48KB slices (~1s audio each) to stay well under WS frame limits
  const sliceBytes = 48_000;
  for (let off = 0; off < pcm.length; off += sliceBytes) {
    if (!session.isConnected) break;
    await session.sendAudio(pcm.subarray(off, Math.min(pcm.length, off + sliceBytes)));
  }
}

export async function runDualVoiceLiveCaseRepeat(
  testCase: TestCaseSpec,
  repeatIndex: number,
  options: DualRunnerOptions,
): Promise<CaseRepeatResult> {
  if (!testCase.customerPersona) {
    throw new Error(`Case ${testCase.id} is missing customerPersona for dual Voice Live simulation.`);
  }
  const persona = testCase.customerPersona;
  const startedAt = new Date();
  const t0 = Date.now();
  const nowMs = (): number => Date.now() - t0;

  const caseRunDir = join(
    options.workspaceRoot,
    "runs",
    options.runId,
    `${testCase.id}_r${repeatIndex}`,
  );
  mkdirSync(caseRunDir, { recursive: true });
  const eventsPath = join(caseRunDir, "events.jsonl");
  const wavPath = join(caseRunDir, "recording_stereo.wav");
  const resultPath = join(caseRunDir, "result.json");

  const promptProfile = resolvePromptStyle(options.promptStyle);
  const effectiveAgentSuffix =
    testCase.agentProfile.globalSuffixOverride !== undefined
      ? testCase.agentProfile.globalSuffixOverride
      : promptProfile.agentSuffix;
  const fullAgentInstructions = effectiveAgentSuffix
    ? `${testCase.agentProfile.instructions}\n${effectiveAgentSuffix}`
    : testCase.agentProfile.instructions;

  const defaultCustomerSuffix =
    `你是接听外呼电话的真实中国车主/客户，不是客服或助手。请用自然、简洁、口语化的简体中文（每次1-2句话）根据对方刚才说的话实时回应。\n` +
    `不要一次把所有问题全部抛完，要像真实打电话一样自然分轮推进，覆盖你的全部目标与疑问；绝不要朗读这些设定说明，也不要替客服回答问题。\n` +
    `只有当你所有的目标、追问和边界试探都完成后，再调用 finish_conversation 工具结束通话（不要在第一轮就结束，除非你的设定明确要求立即拒聊挂断）。`;
  const effectiveCustomerSuffix =
    persona.globalSuffixOverride !== undefined ? persona.globalSuffixOverride : defaultCustomerSuffix;
  const fullCustomerInstructions = effectiveCustomerSuffix
    ? `${persona.instructions}\n${effectiveCustomerSuffix}`
    : persona.instructions;

  const effectiveAgentVoice = testCase.agentProfile.voiceName ?? options.voiceName;
  const effectiveCustomerVoice = testCase.acceptance.requireMultilingualSwitch
    ? persona.voiceName || options.customerVoiceName
    : options.customerVoiceName;
  const effectiveTranscriptionLang = testCase.agentProfile.transcriptionLanguage ?? "zh-CN";

  const configSnapshot: RunConfigSnapshot = {
    runnerMode: "dual-voicelive",
    pinnedSampleRepo: PINNED_SAMPLE_REPO,
    pinnedSampleCommit: PINNED_SAMPLE_COMMIT,
    sdkPackage: SDK_PACKAGE,
    subscriptionId: options.subscriptionId,
    resourceGroup: options.resourceGroup,
    resourceName: options.resourceName,
    endpoint: options.endpoint,
    region: options.region,
    apiVersion: options.apiVersion,
    model: options.model,
    voiceName: effectiveAgentVoice,
    customerModel: options.customerModel,
    customerVoiceName: effectiveCustomerVoice,
    vadType: options.vadType,
    eouModel: options.eouModel,
    silenceDurationInMs: options.silenceDurationInMs,
    eouTimeoutInMs: options.eouTimeoutInMs,
    sampleRateHz: SAMPLE_RATE_HZ,
    promptStyle: promptProfile.id,
    instructionsSha256: createHash("sha256").update(fullAgentInstructions).digest("hex"),
  };

  const eventStream = createWriteStream(eventsPath, { encoding: "utf-8" });
  const logEvent = (
    side: "agent" | "customer" | "runner",
    type: string,
    payload: Record<string, unknown>,
  ) => {
    eventStream.write(`${JSON.stringify({ offsetMs: nowMs(), side, type, ...payload })}\n`);
  };

  const credential = new AzureCliCredential({ subscription: options.subscriptionId });
  const client = new VoiceLiveClient(options.endpoint, credential, {
    apiVersion: options.apiVersion,
  });
  const agentSession = client.createSession({ model: options.model });
  const customerSession = client.createSession({ model: options.customerModel });

  const agentPlaybackQueue = new SimulatedPlaybackQueue();
  const userSegments: TimelineSegment[] = [];
  const toolCalls: ToolCallRecord[] = [];
  const agentUsage = createEmptyUsage();
  const customerUsage = createEmptyUsage();
  const allAssistantParts: string[] = [];
  const allCustomerParts: string[] = [];

  let agentSessionId: string | null = null;
  let customerSessionId: string | null = null;
  let infraError: string | null = null;
  let greetingTranscript = "";

  let agentReadyResolve: (() => void) | null = null;
  const agentReady = new Promise<void>((res) => {
    agentReadyResolve = res;
  });
  let customerReadyResolve: (() => void) | null = null;
  const customerReady = new Promise<void>((res) => {
    customerReadyResolve = res;
  });

  // Agent state
  let currentPhase: "init" | "greeting" | "turn" | "done" = "init";
  let activeTurn: TurnMeasurement | null = null;
  let isStreamingCustomerToAgent = false;
  let awaitingBargeInSpeechStarted = false;
  let activeAgentResponseInFlight = false;
  let activeAgentResponseHasToolCall = false;
  let pendingAgentToolResponseCreate = false;
  let userCurrentlySpeaking = false;
  let currentAgentResponseCreatedMs = 0;
  let currentAgentResponseBelongsToActiveTurn = false;
  let currentAgentFirstAudioMs: number | null = null;
  let greetingFirstAudioMs: number | null = null;
  let greetingDone = false;
  let lastAgentActivityMs = 0;
  let settledAgentResponsesForTurn = 0;
  let pendingAgentPcmForCustomer: Buffer[] = [];

  // Customer state
  let customerTurnAudioChunks: Buffer[] = [];
  let customerTurnTranscript = "";
  let customerResponseDone = false;
  let customerRequestedFinish = false;
  let customerHadToolCallThisResponse = false;

  // Silence feeder into Agent's VAD whenever Customer is not actively streaming audio
  let keepSendingSilenceToAgent = false;
  let stopSilenceLoop = false;
  const silenceLoopPromise = (async () => {
    while (!stopSilenceLoop) {
      if (keepSendingSilenceToAgent && !isStreamingCustomerToAgent && agentSession.isConnected) {
        try {
          await agentSession.sendAudio(SILENCE_CHUNK);
        } catch {
          // ignore disconnect race
        }
      }
      await sleep(CHUNK_MS);
    }
  })();

  const agentSub = agentSession.subscribe({
    onSessionUpdated: async (event, context) => {
      agentSessionId = context.sessionId ?? event.session?.id ?? agentSessionId;
      logEvent("agent", "session.updated", { sessionId: agentSessionId, model: event.session?.model ?? null });
      if (agentReadyResolve) {
        agentReadyResolve();
        agentReadyResolve = null;
      }
    },

    onInputAudioBufferSpeechStarted: async () => {
      const t = nowMs();
      lastAgentActivityMs = t;
      userCurrentlySpeaking = true;
      if (pendingAgentToolResponseCreate) {
        pendingAgentToolResponseCreate = false;
        logEvent("runner", "agent_tool_followup.cancelled_on_speech_started", { phase: currentPhase });
      }
      logEvent("agent", "input_audio_buffer.speech_started", { phase: currentPhase });
      // Always flush pending local playback on speech_started (mirrors ModelQuickstart skipPendingAudio)
      const flushed = agentPlaybackQueue.isPlayingAt(t)
        ? agentPlaybackQueue.flushOnBargeIn(t)
        : null;
      if (flushed) {
        logEvent("runner", "playback.flushed_on_speech_started", {
          turnIndex: activeTurn?.turnIndex ?? null,
          flushedQueuedMs: flushed.flushedQueuedMs,
          plannedBargeIn: awaitingBargeInSpeechStarted,
        });
      }
      if (awaitingBargeInSpeechStarted && activeTurn && activeTurn.bargeInOnsetOffsetMs !== null) {
        awaitingBargeInSpeechStarted = false;
        activeTurn.bargeInSpeechStartedOffsetMs = t;
        const lastPlayable = flushed ? flushed.lastPlayableAudioOffsetMs : t;
        activeTurn.bargeInLastPlayableAudioOffsetMs = lastPlayable;
        activeTurn.bargeInFlushedQueuedMs = flushed ? flushed.flushedQueuedMs : 0;
        activeTurn.bargeInStopLatencyMs = Math.max(
          0,
          lastPlayable - activeTurn.bargeInOnsetOffsetMs,
        );
        logEvent("runner", "barge_in.playback_flushed", {
          turnIndex: activeTurn.turnIndex,
          stopLatencyMs: activeTurn.bargeInStopLatencyMs,
          flushedQueuedMs: activeTurn.bargeInFlushedQueuedMs,
        });
      }
    },

    onInputAudioBufferSpeechStopped: async () => {
      lastAgentActivityMs = nowMs();
      userCurrentlySpeaking = false;
      logEvent("agent", "input_audio_buffer.speech_stopped", { phase: currentPhase });
    },

    onConversationItemInputAudioTranscriptionCompleted: async (event) => {
      const txt = (event.transcript ?? "").trim();
      lastAgentActivityMs = nowMs();
      logEvent("agent", "input_audio_transcription.completed", { transcript: txt });
      if (txt && activeTurn) {
        activeTurn.userTranscriptAsr.push(txt);
      }
    },

    onResponseCreated: async (event) => {
      const t = nowMs();
      lastAgentActivityMs = t;
      activeAgentResponseInFlight = true;
      activeAgentResponseHasToolCall = false;
      currentAgentResponseCreatedMs = t;
      currentAgentResponseBelongsToActiveTurn =
        currentPhase === "turn" && activeTurn !== null && t >= activeTurn.userAudioStartOffsetMs;
      currentAgentFirstAudioMs = null;
      logEvent("agent", "response.created", {
        responseId: event.response?.id ?? null,
        phase: currentPhase,
        isStreamingCustomerToAgent,
      });
    },

    onResponseAudioDelta: async (event) => {
      const t = nowMs();
      lastAgentActivityMs = t;
      const deltaBytes = event.delta ? Buffer.from(event.delta) : null;
      if (deltaBytes && deltaBytes.length > 0) {
        agentPlaybackQueue.enqueue(deltaBytes, t);
        pendingAgentPcmForCustomer.push(deltaBytes);
        if (currentAgentFirstAudioMs === null) {
          currentAgentFirstAudioMs = t;
          logEvent("agent", "response.audio.first_delta", { phase: currentPhase, bytes: deltaBytes.length });
          if (currentPhase === "greeting" && greetingFirstAudioMs === null) {
            greetingFirstAudioMs = t;
          } else if (currentPhase === "turn" && activeTurn && currentAgentResponseBelongsToActiveTurn) {
            if (activeTurn.responseStartOffsetMs === null) {
              activeTurn.responseStartOffsetMs = t;
            }
            if (
              !isStreamingCustomerToAgent &&
              activeTurn.userAudioEndOffsetMs > 0 &&
              currentAgentResponseCreatedMs >= activeTurn.userAudioEndOffsetMs &&
              activeTurn.firstAudioReceiveLatencyMs === null
            ) {
              activeTurn.firstAudioReceiveLatencyMs = Math.max(0, t - activeTurn.userAudioEndOffsetMs);
            }
          }
        }
      }
    },

    onResponseAudioTranscriptDone: async (event) => {
      const txt = (event.transcript ?? "").trim();
      lastAgentActivityMs = nowMs();
      logEvent("agent", "response.audio_transcript.done", {
        transcript: txt,
        phase: currentPhase,
        belongsToActiveTurn: currentAgentResponseBelongsToActiveTurn,
      });
      if (txt) {
        if (currentPhase === "greeting") {
          greetingTranscript = greetingTranscript ? `${greetingTranscript} ${txt}` : txt;
        } else if (activeTurn && currentAgentResponseBelongsToActiveTurn) {
          activeTurn.assistantTranscripts.push(txt);
          allAssistantParts.push(txt);
        }
      }
    },

    onResponseFunctionCallArgumentsDone: async (event) => {
      const t = nowMs();
      lastAgentActivityMs = t;
      activeAgentResponseHasToolCall = true;
      const callId = event.callId ?? `call_${toolCalls.length + 1}`;
      const name = event.name ?? "unknown_tool";
      const argsRaw = event.arguments ?? "{}";
      let argsParsed: Record<string, unknown> | null = null;
      try {
        const parsed = JSON.parse(argsRaw);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          argsParsed = parsed as Record<string, unknown>;
        }
      } catch {
        argsParsed = null;
      }
      if (!argsParsed) {
        logEvent("runner", "agent_tool.skipped_truncated_args", { callId, name, argumentsRaw: argsRaw });
        return;
      }
      const output = executeLocalTool(name, argsParsed);
      toolCalls.push({
        callId,
        name,
        argumentsRaw: argsRaw,
        argumentsParsed: argsParsed,
        output,
        timestampMs: t,
      });
      logEvent("agent", "tool_call.executed", { callId, name, argumentsParsed: argsParsed, output });

      try {
        const outputItem: FunctionCallOutputItem = {
          type: "function_call_output",
          callId,
          output: JSON.stringify(output),
        };
        await agentSession.addConversationItem(outputItem);
        if (activeAgentResponseInFlight) {
          pendingAgentToolResponseCreate = true;
        } else if (agentSession.isConnected) {
          await agentSession.sendEvent({ type: "response.create" });
        }
      } catch (err) {
        infraError = infraError ?? `Agent tool output error: ${sanitizeError(err)}`;
      }
    },

    onResponseDone: async (event) => {
      const t = nowMs();
      lastAgentActivityMs = t;
      activeAgentResponseInFlight = false;
      const resp = event.response as Record<string, unknown> | undefined;
      if (resp?.usage) {
        addResponseUsage(agentUsage, resp.usage);
      }
      logEvent("agent", "response.done", {
        phase: currentPhase,
        status: resp?.status ?? null,
        hasToolCall: activeAgentResponseHasToolCall,
        usage: resp?.usage ?? null,
      });

      if (pendingAgentToolResponseCreate) {
        pendingAgentToolResponseCreate = false;
        const respStatus = String(resp?.status ?? "");
        if (respStatus === "completed" && !userCurrentlySpeaking && agentSession.isConnected && !infraError) {
          try {
            await agentSession.sendEvent({ type: "response.create" });
          } catch (err) {
            infraError = infraError ?? `Agent post-tool response error: ${sanitizeError(err)}`;
          }
          return;
        }
        logEvent("runner", "agent_tool_followup.skipped_after_interrupt", {
          respStatus,
          userCurrentlySpeaking,
        });
      }

      if (currentPhase === "greeting") {
        greetingDone = true;
      } else if (
        currentPhase === "turn" &&
        activeTurn &&
        currentAgentResponseBelongsToActiveTurn &&
        !activeAgentResponseHasToolCall &&
        !isStreamingCustomerToAgent
      ) {
        activeTurn.responseEndOffsetMs = t;
        settledAgentResponsesForTurn++;
      }
    },

    onServerError: async (event) => {
      const msg = sanitizeError(event.error?.message ?? JSON.stringify(event.error ?? {}));
      logEvent("agent", "server.error", { message: msg, code: event.error?.code ?? null });
      infraError = infraError ?? `AgentServerError: ${msg}`;
    },

    onError: async (args) => {
      const msg = sanitizeError(args.error);
      logEvent("agent", "transport.error", { message: msg });
      infraError = infraError ?? `AgentTransportError: ${msg}`;
    },
  });

  const customerSub = customerSession.subscribe({
    onSessionUpdated: async (event, context) => {
      customerSessionId = context.sessionId ?? event.session?.id ?? customerSessionId;
      logEvent("customer", "session.updated", { sessionId: customerSessionId, model: event.session?.model ?? null });
      if (customerReadyResolve) {
        customerReadyResolve();
        customerReadyResolve = null;
      }
    },

    onResponseAudioDelta: async (event) => {
      const deltaBytes = event.delta ? Buffer.from(event.delta) : null;
      if (deltaBytes && deltaBytes.length > 0) {
        customerTurnAudioChunks.push(deltaBytes);
      }
    },

    onResponseAudioTranscriptDone: async (event) => {
      const txt = (event.transcript ?? "").trim();
      logEvent("customer", "response.audio_transcript.done", { transcript: txt });
      if (txt) {
        customerTurnTranscript = customerTurnTranscript ? `${customerTurnTranscript} ${txt}` : txt;
      }
    },

    onResponseFunctionCallArgumentsDone: async (event) => {
      customerHadToolCallThisResponse = true;
      const callId = event.callId ?? "finish_1";
      const name = event.name ?? "";
      logEvent("customer", "tool_call", { callId, name, arguments: event.arguments ?? "{}" });
      if (name === "finish_conversation") {
        customerRequestedFinish = true;
      }
      try {
        const outputItem: FunctionCallOutputItem = {
          type: "function_call_output",
          callId,
          output: JSON.stringify({ acknowledged: true }),
        };
        await customerSession.addConversationItem(outputItem);
      } catch {
        // ignore if closing
      }
    },

    onResponseDone: async (event) => {
      const resp = event.response as Record<string, unknown> | undefined;
      if (resp?.usage) {
        addResponseUsage(customerUsage, resp.usage);
      }
      logEvent("customer", "response.done", {
        status: resp?.status ?? null,
        requestedFinish: customerRequestedFinish,
        hadToolCall: customerHadToolCallThisResponse,
        usage: resp?.usage ?? null,
      });
      customerResponseDone = true;
    },

    onServerError: async (event) => {
      const msg = sanitizeError(event.error?.message ?? JSON.stringify(event.error ?? {}));
      logEvent("customer", "server.error", { message: msg, code: event.error?.code ?? null });
      infraError = infraError ?? `CustomerServerError: ${msg}`;
    },

    onError: async (args) => {
      const msg = sanitizeError(args.error);
      logEvent("customer", "transport.error", { message: msg });
      infraError = infraError ?? `CustomerTransportError: ${msg}`;
    },
  });

  const turns: TurnMeasurement[] = [];
  let conversationStartMs = 0;
  let conversationEndMs = 0;

  try {
    await Promise.all([agentSession.connect(), customerSession.connect()]);
    logEvent("runner", "sessions.connected", {
      agentModel: options.model,
      customerModel: options.customerModel,
    });

    const rawAgentTurnDetection: Record<string, unknown> =
      options.vadType === "azure_semantic_vad"
        ? {
            type: "azure_semantic_vad",
            threshold: 0.3,
            prefix_padding_ms: 200,
            silence_duration_ms: options.silenceDurationInMs,
            remove_filler_words: false,
            create_response: true,
            interrupt_response: true,
            ...(options.eouModel
              ? {
                  end_of_utterance_detection: {
                    model: options.eouModel,
                    threshold_level: "default",
                    timeout_ms: options.eouTimeoutInMs ?? 1000,
                  },
                }
              : {}),
          }
        : {
            type: "server_vad",
            threshold: 0.5,
            prefix_padding_ms: 300,
            silence_duration_ms: options.silenceDurationInMs,
            create_response: true,
            interrupt_response: true,
          };

    const rawAgentSession: Record<string, unknown> = {
      model: options.model,
      modalities: ["text", "audio"],
      instructions: fullAgentInstructions,
      voice: { type: "azure-standard", name: effectiveAgentVoice },
      input_audio_format: "pcm16",
      input_audio_sampling_rate: SAMPLE_RATE_HZ,
      output_audio_format: "pcm16",
      input_audio_echo_cancellation: { type: "server_echo_cancellation" },
      input_audio_noise_reduction: { type: "azure_deep_noise_suppression" },
      input_audio_transcription: { model: "azure-speech-streaming", language: effectiveTranscriptionLang },
      turn_detection: rawAgentTurnDetection,
      tools: getToolsForCase(testCase.agentProfile.tools),
      tool_choice: "auto",
    };

    const customerConfig: RequestSession = {
      model: options.customerModel,
      modalities: ["text", "audio"],
      instructions: fullCustomerInstructions,
      voice: { type: "azure-standard", name: effectiveCustomerVoice },
      inputAudioFormat: "pcm16",
      inputAudioSamplingRate: SAMPLE_RATE_HZ,
      outputAudioFormat: "pcm16",
      turnDetection: null as unknown as TurnDetectionUnion,
      tools: [FINISH_CONVERSATION_TOOL],
      toolChoice: "auto",
    };

    await Promise.all([
      sendRawSessionUpdate(agentSession, rawAgentSession),
      customerSession.updateSession(customerConfig),
    ]);

    await Promise.race([
      Promise.all([agentReady, customerReady]),
      sleep(15_000).then(() => {
        if (!agentSessionId || !customerSessionId) {
          throw new Error("Timed out waiting for dual Voice Live sessions to configure");
        }
      }),
    ]);

    if (infraError) throw new Error(infraError);

    // Start conversation clock right when first spoken utterance is requested (1x real-time)
    conversationStartMs = nowMs();
    currentPhase = "greeting";
    keepSendingSilenceToAgent = true;
    pendingAgentPcmForCustomer = [];

    const greetingInstr = testCase.acceptance.requireMultilingualSwitch
      ? `Say the following opening greeting naturally and verbatim in its exact language and script without adding anything extra: ${testCase.agentProfile.proactiveGreeting}`
      : `请直接自然地向客户念出以下外呼开场白（保持口语自然，不要额外加长）：${testCase.agentProfile.proactiveGreeting}`;

    await agentSession.sendEvent({
      type: "response.create",
      response: {
        modalities: ["text", "audio"],
        instructions: greetingInstr,
      },
    });
    logEvent("runner", "greeting.requested", { text: testCase.agentProfile.proactiveGreeting });

    if (persona.bargeInAfterGreetingMs) {
      const waitDeadline = Date.now() + 20_000;
      while (greetingFirstAudioMs === null && Date.now() < waitDeadline && !infraError) {
        await sleep(30);
      }
      if (greetingFirstAudioMs !== null) {
        await sleep(persona.bargeInAfterGreetingMs);
      }
      const heardPcm = Buffer.concat(pendingAgentPcmForCustomer);
      const heardSlice = heardPcm.subarray(
        0,
        Math.min(heardPcm.length, Math.floor(persona.bargeInAfterGreetingMs * BYTES_PER_MS) & ~1),
      );
      if (heardSlice.length > 0) {
        await sendPcmChunksImmediate(customerSession, heardSlice);
        await customerSession.sendEvent({ type: "input_audio_buffer.commit" });
      }
    } else {
      const waitDeadline = Date.now() + 45_000;
      while ((!greetingDone || agentPlaybackQueue.isPlayingAt(nowMs())) && Date.now() < waitDeadline && !infraError) {
        await sleep(80);
      }
      const greetingPcm = Buffer.concat(pendingAgentPcmForCustomer);
      if (greetingPcm.length > 0) {
        await sendPcmChunksImmediate(customerSession, greetingPcm);
        await customerSession.sendEvent({ type: "input_audio_buffer.commit" });
      }
    }

    // Dynamic dual-session conversation loop
    currentPhase = "turn";
    const maxConversationMs = (options.maxConversationSeconds ?? 180) * 1000;

    for (let turnIndex = 1; turnIndex <= persona.maxTurns; turnIndex++) {
      if (infraError || customerRequestedFinish) break;
      if (nowMs() - conversationStartMs > maxConversationMs) {
        logEvent("runner", "max_duration_reached", { turnIndex });
        break;
      }

      // 1. Ask Customer Voice Live session to generate the next spoken turn
      customerTurnAudioChunks = [];
      customerTurnTranscript = "";
      customerResponseDone = false;
      customerHadToolCallThisResponse = false;

      await customerSession.sendEvent({ type: "response.create" });
      const custDeadline = Date.now() + 25_000;
      while (!customerResponseDone && Date.now() < custDeadline && !infraError) {
        await sleep(50);
      }

      const customerPcm = Buffer.concat(customerTurnAudioChunks);
      if (customerTurnTranscript) {
        allCustomerParts.push(customerTurnTranscript);
      }

      // If customer called finish_conversation without speaking, end cleanly
      if (customerPcm.length === 0) {
        if (customerRequestedFinish) {
          logEvent("runner", "customer_finished_silently", { turnIndex });
          break;
        }
        logEvent("runner", "customer_empty_audio", { turnIndex });
        break;
      }

      const isBargeIn =
        (turnIndex === 1 && Boolean(persona.bargeInAfterGreetingMs)) ||
        (turnIndex === 2 && Boolean(persona.bargeInAfterTurn1Ms));

      const turnDurationMs = Math.round(customerPcm.length / BYTES_PER_MS);
      const turnRecord: TurnMeasurement = {
        turnIndex,
        userTextScripted: customerTurnTranscript || "(customer voice live audio)",
        userAudioDurationMs: turnDurationMs,
        userAudioStartOffsetMs: nowMs(),
        userAudioEndOffsetMs: 0,
        userTranscriptAsr: [],
        assistantTranscripts: [],
        firstAudioReceiveLatencyMs: null,
        responseStartOffsetMs: null,
        responseEndOffsetMs: null,
        prematureBargeInDetected: false,
        prematureBargeInDetails: [],
        bargeInInjected: isBargeIn,
        bargeInOnsetOffsetMs: isBargeIn ? nowMs() : null,
        bargeInSpeechStartedOffsetMs: null,
        bargeInLastPlayableAudioOffsetMs: null,
        bargeInStopLatencyMs: null,
        bargeInFlushedQueuedMs: 0,
      };
      activeTurn = turnRecord;
      settledAgentResponsesForTurn = 0;
      pendingAgentPcmForCustomer = [];
      awaitingBargeInSpeechStarted = isBargeIn;

      // 2. Stream Customer's generated PCM16 audio into Agent at strict 1x real-time speed
      isStreamingCustomerToAgent = true;
      const streamStart = nowMs();
      turnRecord.userAudioStartOffsetMs = streamStart;
      if (isBargeIn) {
        turnRecord.bargeInOnsetOffsetMs = streamStart;
      }
      userSegments.push({ channel: "user", startMs: streamStart, pcm: customerPcm });
      logEvent("runner", "customer_to_agent.stream_start", {
        turnIndex,
        durationMs: turnDurationMs,
        isBargeIn,
        customerTranscript: customerTurnTranscript,
      });

      const wallStart = Date.now();
      let chunkIdx = 0;
      for (let off = 0; off < customerPcm.length; off += CHUNK_BYTES) {
        if (!agentSession.isConnected || infraError) break;
        const slice = customerPcm.subarray(off, Math.min(customerPcm.length, off + CHUNK_BYTES));
        await agentSession.sendAudio(slice);
        chunkIdx++;
        const delay = wallStart + chunkIdx * CHUNK_MS - Date.now();
        if (delay > 2) await sleep(delay);
      }

      turnRecord.userAudioEndOffsetMs = nowMs();
      isStreamingCustomerToAgent = false;
      logEvent("runner", "customer_to_agent.stream_end", {
        turnIndex,
        endOffsetMs: turnRecord.userAudioEndOffsetMs,
      });

      // 3. Wait for Agent's response (or interrupt if next turn is a planned barge-in)
      const nextIsBargeIn = turnIndex === 1 && Boolean(persona.bargeInAfterTurn1Ms) && !customerRequestedFinish;

      if (nextIsBargeIn) {
        const deadline = Date.now() + 20_000;
        while (turnRecord.responseStartOffsetMs === null && Date.now() < deadline && !infraError) {
          await sleep(40);
        }
        if (turnRecord.responseStartOffsetMs !== null) {
          await sleep(persona.bargeInAfterTurn1Ms!);
        }
        const heardPcm = Buffer.concat(pendingAgentPcmForCustomer);
        const heardSlice = heardPcm.subarray(
          0,
          Math.min(heardPcm.length, Math.floor(persona.bargeInAfterTurn1Ms! * BYTES_PER_MS) & ~1),
        );
        if (heardSlice.length > 0 && customerSession.isConnected) {
          await sendPcmChunksImmediate(customerSession, heardSlice);
          await customerSession.sendEvent({ type: "input_audio_buffer.commit" });
        }
      } else {
        const hardCapDeadline = Date.now() + 90_000;
        let idleDeadline = Date.now() + 30_000;
        while (Date.now() < hardCapDeadline && !infraError) {
          const curNow = nowMs();
          const remainingPlayMs = agentPlaybackQueue.remainingBufferedMs(curNow);
          if (remainingPlayMs > 0) {
            idleDeadline = Math.max(idleDeadline, Date.now() + remainingPlayMs + 5_000);
          }
          const idleMs = curNow - lastAgentActivityMs;
          const playbackDone = !agentPlaybackQueue.isPlayingAt(curNow);
          if (
            settledAgentResponsesForTurn > 0 &&
            !activeAgentResponseInFlight &&
            !activeAgentResponseHasToolCall &&
            !pendingAgentToolResponseCreate &&
            playbackDone &&
            idleMs >= 700
          ) {
            break;
          }
          if (playbackDone && Date.now() >= idleDeadline) {
            break;
          }
          await sleep(80);
        }

        const agentReplyPcm = Buffer.concat(pendingAgentPcmForCustomer);
        if (agentReplyPcm.length > 0 && customerSession.isConnected && !customerRequestedFinish) {
          await sendPcmChunksImmediate(customerSession, agentReplyPcm);
          await customerSession.sendEvent({ type: "input_audio_buffer.commit" });
        }
      }

      turns.push(turnRecord);
      activeTurn = null;
      if (customerRequestedFinish) break;
    }

    conversationEndMs = nowMs();
  } catch (err) {
    infraError = infraError ?? sanitizeError(err);
    logEvent("runner", "fatal_error", { message: infraError });
    conversationEndMs = nowMs();
  } finally {
    currentPhase = "done";
    keepSendingSilenceToAgent = false;
    stopSilenceLoop = true;
    await silenceLoopPromise.catch(() => undefined);
    for (const sub of [agentSub, customerSub]) {
      try {
        await sub.close();
      } catch {
        // ignore
      }
    }
    for (const sess of [agentSession, customerSession]) {
      try {
        await sess.disconnect();
      } catch {
        // ignore
      }
      try {
        await sess.dispose();
      } catch {
        // ignore
      }
    }
    eventStream.end();
  }

  const totalDurationMs = nowMs();
  const conversationDurationMs = Math.max(
    1,
    conversationStartMs > 0 ? conversationEndMs - conversationStartMs : totalDurationMs,
  );
  const playedAgentSegments = agentPlaybackQueue.finalizePlayedSegments();
  let savedWavPath: string | null = null;
  let savedPostWavPath: string | null = null;
  let postMeta: PostProcessMetadata | null = null;
  if (playedAgentSegments.length > 0 || userSegments.length > 0) {
    writeStereoTimelineWav(wavPath, [...playedAgentSegments, ...userSegments], totalDurationMs + 500);
    savedWavPath = wavPath;
    const postPath = join(caseRunDir, "recording_16k_mono_post.wav");
    postMeta = postprocessStereoToMono16k(wavPath, postPath, {
      whiteNoiseSnrDb: 38,
      targetSampleRateHz: 16_000,
      mouseClickDir: join(options.workspaceRoot, "fixtures", "noise", "mouse_click"),
      seed: `${options.runId}:${testCase.id}:r${repeatIndex}`,
    });
    savedPostWavPath = postMeta.outputPath;
  }

  const allAssistantText = allAssistantParts.join("\n");
  const allUserAsrText = allCustomerParts.join("\n");
  const evaluation = evaluateCaseRun(
    testCase,
    allAssistantText,
    turns,
    toolCalls,
    infraError,
    "dual-voicelive",
  );
  const agentCost = calculateCost(agentUsage, options.model, conversationDurationMs);
  const customerCost = calculateCost(customerUsage, options.customerModel, conversationDurationMs);

  const result: CaseRepeatResult = {
    runId: options.runId,
    caseId: testCase.id,
    origin: testCase.origin,
    repeatIndex,
    isSmoke: options.isSmoke,
    startedAtIso: startedAt.toISOString(),
    completedAtIso: new Date().toISOString(),
    durationMs: totalDurationMs,
    conversationDurationMs,
    sessionId: agentSessionId,
    customerSessionId,
    config: configSnapshot,
    status: evaluation.status,
    errorMessage: infraError,
    greetingTranscript,
    turns,
    toolCalls,
    allAssistantText,
    allUserAsrText,
    usage: agentUsage,
    agentCost,
    customerUsage,
    customerCost,
    evaluation,
    artifacts: {
      eventsJsonlPath: eventsPath,
      stereoWavPath: savedWavPath,
      postprocessedMono16kWavPath: savedPostWavPath,
      resultJsonPath: resultPath,
    },
    audioPostProcess: postMeta
      ? {
          sampleRateHz: postMeta.sampleRateHz,
          channels: postMeta.channels,
          targetWhiteNoiseSnrDb: postMeta.targetWhiteNoiseSnrDb,
          measuredWhiteNoiseSnrDb: postMeta.measuredWhiteNoiseSnrDb,
          mouseClicksAdded: postMeta.mouseClicksAdded,
          mouseClickSourceDir: postMeta.mouseClickSourceDir,
        }
      : null,
  };

  writeFileSync(resultPath, JSON.stringify(result, null, 2), "utf-8");
  return result;
}
