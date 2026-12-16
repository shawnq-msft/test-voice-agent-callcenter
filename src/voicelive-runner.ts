import { createHash } from "node:crypto";
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { AzureCliCredential } from "@azure/identity";
import { VoiceLiveClient } from "@azure/ai-voicelive";
import type { FunctionCallOutputItem, RequestSession, ServerEventUnion, TurnDetectionUnion } from "@azure/ai-voicelive";
import {
  BYTES_PER_MS,
  SAMPLE_RATE_HZ,
  SimulatedPlaybackQueue,
  readPcm16FromWav,
  writeStereoTimelineWav,
  type TimelineSegment,
} from "./audio.js";
import { evaluateCaseRun } from "./evaluator.js";
import { postprocessStereoToMono16k, type PostProcessMetadata } from "./postprocess.js";
import { addResponseUsage, calculateCost, createEmptyUsage } from "./pricing.js";
import { resolvePromptStyle, type PromptStyleId } from "./prompt-styles.js";
import { executeLocalTool, getToolsForCase } from "./tools.js";
import type {
  CaseRepeatResult,
  RunConfigSnapshot,
  TestCaseSpec,
  ToolCallRecord,
  TurnFixtureMeta,
  TurnMeasurement,
} from "./types.js";

export const PINNED_SAMPLE_REPO = "microsoft-foundry/voicelive-samples";
export const PINNED_SAMPLE_COMMIT = "7c2c97702d4e9aa28ed229d5330d8a2f661ef896";
export const SDK_PACKAGE = "@azure/ai-voicelive@1.0.0-beta.4";

export type EouModelOption =
  | "microsoft-decision-1.1"
  | "microsoft-decision-1"
  | "semantic_detection_v1_multilingual"
  | "semantic_detection_v1"
  | null;

export interface RunnerOptions {
  workspaceRoot: string;
  runId: string;
  runnerMode?: "scripted-tts" | "human-recording";
  subscriptionId: string;
  resourceGroup: string;
  resourceName: string;
  endpoint: string;
  region: string;
  apiVersion: string;
  model: string;
  voiceName: string;
  vadType: "azure_semantic_vad" | "server_vad";
  eouModel: EouModelOption;
  silenceDurationInMs: number;
  eouTimeoutInMs: number | null;
  promptStyle?: PromptStyleId;
  isSmoke: boolean;
}

/**
 * Sends a verbatim `session.update` payload over the SDK WebSocket connection.
 * Necessary because `@azure/ai-voicelive@1.0.0-beta.4`'s `eouDetectionSerializer` drops
 * `threshold_level` and `timeout_ms` for `microsoft-decision-1`.
 */
export async function sendRawSessionUpdate(
  session: unknown,
  rawSession: Record<string, unknown>,
): Promise<void> {
  const cm = (session as { _connectionManager?: { isConnected?: boolean; send?: (data: string) => Promise<void> } })
    ._connectionManager;
  if (!cm?.isConnected || typeof cm.send !== "function") {
    throw new Error("VoiceLive session connection manager is not connected");
  }
  await cm.send(
    JSON.stringify({
      type: "session.update",
      event_id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      session: rawSession,
    }),
  );
}

const CHUNK_MS = 100;
const CHUNK_BYTES = CHUNK_MS * BYTES_PER_MS; // 4800 bytes for 100ms at 24kHz PCM16 mono
const SILENCE_CHUNK = new Uint8Array(CHUNK_BYTES);

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, Math.max(0, ms)));
}

export function sanitizeError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/([?&](?:api-key|access_token|authorization)=)[^&\s]*/gi, "$1[redacted]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[redacted token]")
    .slice(0, 1500);
}

export async function runSingleCaseRepeat(
  testCase: TestCaseSpec,
  fixtures: TurnFixtureMeta[],
  repeatIndex: number,
  options: RunnerOptions,
): Promise<CaseRepeatResult> {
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
  const effectiveSuffix =
    testCase.agentProfile.globalSuffixOverride !== undefined
      ? testCase.agentProfile.globalSuffixOverride
      : promptProfile.agentSuffix;
  const fullInstructions = effectiveSuffix
    ? `${testCase.agentProfile.instructions}\n${effectiveSuffix}`
    : testCase.agentProfile.instructions;
  const effectiveVoiceName = testCase.agentProfile.voiceName ?? options.voiceName;
  const effectiveTranscriptionLang = testCase.agentProfile.transcriptionLanguage ?? "zh-CN";
  const configSnapshot: RunConfigSnapshot = {
    runnerMode: options.runnerMode ?? "scripted-tts",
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
    voiceName: effectiveVoiceName,
    vadType: options.vadType,
    eouModel: options.eouModel,
    silenceDurationInMs: options.silenceDurationInMs,
    eouTimeoutInMs: options.eouTimeoutInMs,
    sampleRateHz: SAMPLE_RATE_HZ,
    promptStyle: promptProfile.id,
    instructionsSha256: createHash("sha256").update(fullInstructions).digest("hex"),
  };

  const eventStream = createWriteStream(eventsPath, { encoding: "utf-8" });
  const logEvent = (direction: "server" | "client" | "runner", type: string, payload: Record<string, unknown>) => {
    eventStream.write(
      `${JSON.stringify({ offsetMs: nowMs(), direction, type, ...payload })}\n`,
    );
  };

  const credential = new AzureCliCredential({ subscription: options.subscriptionId });
  const client = new VoiceLiveClient(options.endpoint, credential, {
    apiVersion: options.apiVersion,
  });
  const session = client.createSession({ model: options.model });

  const playbackQueue = new SimulatedPlaybackQueue();
  const userSegments: TimelineSegment[] = [];
  const toolCalls: ToolCallRecord[] = [];
  const usage = createEmptyUsage();
  const allAssistantParts: string[] = [];
  const allUserAsrParts: string[] = [];

  let sessionId: string | null = null;
  let infraError: string | null = null;
  let greetingTranscript = "";
  let sessionReadyResolve: (() => void) | null = null;
  const sessionReady = new Promise<void>((res) => {
    sessionReadyResolve = res;
  });

  // Active turn state machine
  let currentPhase: "init" | "greeting" | "turn" | "done" = "init";
  let activeTurn: TurnMeasurement | null = null;
  let isStreamingUserTurn = false;
  let activeUserStreamStartMs = 0;
  let activePauseWindows: TurnFixtureMeta["pauseWindows"] = [];
  let awaitingBargeInSpeechStarted = false;

  let activeResponseInFlight = false;
  let activeResponseHasToolCall = false;
  let pendingToolResponseCreate = false;
  let userCurrentlySpeaking = false;
  let currentResponseCreatedOffsetMs = 0;
  let currentResponseBelongsToActiveTurn = false;
  let currentResponseFirstAudioOffsetMs: number | null = null;
  let greetingFirstAudioOffsetMs: number | null = null;
  let greetingDone = false;
  let lastServerActivityMs = 0;
  let settledTurnResponsesCount = 0;

  let keepSendingSilence = false;
  let stopSilenceLoop = false;
  const silenceLoopPromise = (async () => {
    while (!stopSilenceLoop) {
      if (keepSendingSilence && !isStreamingUserTurn && session.isConnected) {
        try {
          await session.sendAudio(SILENCE_CHUNK);
        } catch {
          // ignore disconnect race
        }
      }
      await sleep(CHUNK_MS);
    }
  })();

  const subscription = session.subscribe({
    onSessionUpdated: async (event, context) => {
      sessionId = context.sessionId ?? event.session?.id ?? sessionId;
      logEvent("server", "session.updated", {
        sessionId,
        model: event.session?.model ?? null,
        turnDetection: event.session?.turnDetection ?? null,
      });
      if (sessionReadyResolve) {
        sessionReadyResolve();
        sessionReadyResolve = null;
      }
    },

    onInputAudioBufferSpeechStarted: async () => {
      const t = nowMs();
      lastServerActivityMs = t;
      userCurrentlySpeaking = true;
      // Drop any deferred tool follow-up response.create once the user resumes speaking
      if (pendingToolResponseCreate) {
        pendingToolResponseCreate = false;
        logEvent("runner", "tool_followup.cancelled_on_speech_started", { phase: currentPhase });
      }
      logEvent("server", "input_audio_buffer.speech_started", { phase: currentPhase });
      const flushed = playbackQueue.isPlayingAt(t) ? playbackQueue.flushOnBargeIn(t) : null;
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
      const t = nowMs();
      lastServerActivityMs = t;
      userCurrentlySpeaking = false;
      logEvent("server", "input_audio_buffer.speech_stopped", {
        phase: currentPhase,
        isStreamingUserTurn,
      });
    },

    onConversationItemInputAudioTranscriptionCompleted: async (event) => {
      const txt = (event.transcript ?? "").trim();
      lastServerActivityMs = nowMs();
      logEvent("server", "conversation.item.input_audio_transcription.completed", { transcript: txt });
      if (txt) {
        allUserAsrParts.push(txt);
        if (activeTurn) {
          activeTurn.userTranscriptAsr.push(txt);
        }
      }
    },

    onResponseCreated: async (event) => {
      const t = nowMs();
      lastServerActivityMs = t;
      activeResponseInFlight = true;
      activeResponseHasToolCall = false;
      currentResponseCreatedOffsetMs = t;
      currentResponseBelongsToActiveTurn = currentPhase === "turn" && activeTurn !== null && t >= activeTurn.userAudioStartOffsetMs;
      currentResponseFirstAudioOffsetMs = null;
      logEvent("server", "response.created", {
        responseId: event.response?.id ?? null,
        phase: currentPhase,
        isStreamingUserTurn,
      });

      // Log speculative response.created inside a pause window for diagnostics only;
      // do NOT mark prematureBargeInDetected here because Voice Live often cancels speculative
      // responses silently on speech_started before any audible audio is ever played.
      if (currentPhase === "turn" && activeTurn && isStreamingUserTurn) {
        const elapsedInTurn = t - activeUserStreamStartMs;
        for (const pw of activePauseWindows) {
          if (elapsedInTurn >= pw.startMs && elapsedInTurn <= pw.endMs + 250) {
            logEvent("runner", "speculative_response.in_pause_window", {
              turnIndex: activeTurn.turnIndex,
              elapsedInTurnMs: Math.round(elapsedInTurn),
              pauseWindow: pw,
            });
          }
        }
      }
    },

    onResponseAudioDelta: async (event) => {
      const t = nowMs();
      lastServerActivityMs = t;
      const deltaBytes = event.delta ? Buffer.from(event.delta) : null;
      if (deltaBytes && deltaBytes.length > 0) {
        playbackQueue.enqueue(deltaBytes, t);
        if (currentResponseFirstAudioOffsetMs === null) {
          currentResponseFirstAudioOffsetMs = t;
          logEvent("server", "response.audio.first_delta", {
            phase: currentPhase,
            bytes: deltaBytes.length,
          });
          if (currentPhase === "greeting" && greetingFirstAudioOffsetMs === null) {
            greetingFirstAudioOffsetMs = t;
          } else if (currentPhase === "turn" && activeTurn && currentResponseBelongsToActiveTurn) {
            if (activeTurn.responseStartOffsetMs === null) {
              activeTurn.responseStartOffsetMs = t;
            }
            if (
              !isStreamingUserTurn &&
              activeTurn.userAudioEndOffsetMs > 0 &&
              currentResponseCreatedOffsetMs >= activeTurn.userAudioEndOffsetMs &&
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
      lastServerActivityMs = nowMs();
      logEvent("server", "response.audio_transcript.done", { transcript: txt, phase: currentPhase, belongsToActiveTurn: currentResponseBelongsToActiveTurn });
      if (txt) {
        if (currentPhase === "greeting") {
          greetingTranscript = greetingTranscript ? `${greetingTranscript} ${txt}` : txt;
        } else if (activeTurn && currentResponseBelongsToActiveTurn) {
          activeTurn.assistantTranscripts.push(txt);
          allAssistantParts.push(txt);
        }
      }
    },

    onResponseFunctionCallArgumentsDone: async (event) => {
      const t = nowMs();
      lastServerActivityMs = t;
      activeResponseHasToolCall = true;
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
        logEvent("runner", "tool_call.skipped_truncated_args", { callId, name, argumentsRaw: argsRaw });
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
      logEvent("server", "response.function_call_arguments.done", {
        callId,
        name,
        argumentsParsed: argsParsed,
        output,
      });

      try {
        const outputItem: FunctionCallOutputItem = {
          type: "function_call_output",
          callId,
          output: JSON.stringify(output),
        };
        await session.addConversationItem(outputItem);
        logEvent("client", "function_call_output.submitted", { callId, name });
        if (activeResponseInFlight) {
          // Defer response.create until onResponseDone of this tool-calling response to avoid
          // "Conversation already has an active response" race conditions.
          pendingToolResponseCreate = true;
        } else if (session.isConnected) {
          await session.sendEvent({ type: "response.create" });
        }
      } catch (err) {
        infraError = infraError ?? `Failed submitting tool output: ${sanitizeError(err)}`;
      }
    },

    onResponseDone: async (event) => {
      const t = nowMs();
      lastServerActivityMs = t;
      activeResponseInFlight = false;
      const resp = event.response as Record<string, unknown> | undefined;
      if (resp?.usage) {
        addResponseUsage(usage, resp.usage);
      }
      logEvent("server", "response.done", {
        phase: currentPhase,
        status: resp?.status ?? null,
        hasToolCall: activeResponseHasToolCall,
        pendingToolResponseCreate,
        usage: resp?.usage ?? null,
      });

      if (pendingToolResponseCreate) {
        pendingToolResponseCreate = false;
        const respStatus = String(resp?.status ?? "");
        if (respStatus === "completed" && !userCurrentlySpeaking && session.isConnected && !infraError) {
          try {
            await session.sendEvent({ type: "response.create" });
            logEvent("client", "response.create.after_tool_done", { phase: currentPhase });
          } catch (err) {
            infraError = infraError ?? `Failed creating post-tool response: ${sanitizeError(err)}`;
          }
          return;
        }
        logEvent("runner", "tool_followup.skipped_after_interrupt", {
          respStatus,
          userCurrentlySpeaking,
        });
      }

      if (currentPhase === "greeting") {
        greetingDone = true;
      } else if (
        currentPhase === "turn" &&
        activeTurn &&
        currentResponseBelongsToActiveTurn &&
        !activeResponseHasToolCall &&
        !isStreamingUserTurn
      ) {
        activeTurn.responseEndOffsetMs = t;
        settledTurnResponsesCount++;
      }
    },

    onServerError: async (event) => {
      const msg = sanitizeError(event.error?.message ?? JSON.stringify(event.error ?? {}));
      logEvent("server", "error", { message: msg, code: event.error?.code ?? null });
      infraError = infraError ?? `ServerError: ${msg}`;
    },

    onError: async (args) => {
      const msg = sanitizeError(args.error);
      logEvent("server", "transport.error", { message: msg });
      infraError = infraError ?? `TransportError: ${msg}`;
    },

    onServerEvent: async (event: ServerEventUnion) => {
      if (
        event.type !== "response.audio.delta" &&
        event.type !== "response.audio_transcript.delta" &&
        event.type !== "response.text.delta" &&
        event.type !== "response.function_call_arguments.delta"
      ) {
        // Keep compact audit trail of non-delta control events
      }
    },
  });

  const turns: TurnMeasurement[] = [];
  let conversationStartMs = 0;
  let conversationEndMs = 0;

  try {
    await session.connect();
    logEvent("client", "session.connected", { endpoint: options.endpoint, model: options.model });

    const rawTurnDetection: Record<string, unknown> =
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

    await sendRawSessionUpdate(session, {
      model: options.model,
      modalities: ["text", "audio"],
      instructions: fullInstructions,
      voice: {
        type: "azure-standard",
        name: effectiveVoiceName,
      },
      input_audio_format: "pcm16",
      input_audio_sampling_rate: SAMPLE_RATE_HZ,
      output_audio_format: "pcm16",
      input_audio_echo_cancellation: { type: "server_echo_cancellation" },
      input_audio_noise_reduction: { type: "azure_deep_noise_suppression" },
      input_audio_transcription: {
        model: "azure-speech-streaming",
        language: effectiveTranscriptionLang,
      },
      turn_detection: rawTurnDetection,
      tools: getToolsForCase(testCase.agentProfile.tools),
      tool_choice: "auto",
    });
    await Promise.race([
      sessionReady,
      sleep(15_000).then(() => {
        if (!sessionId) throw new Error("Timed out waiting for session.updated");
      }),
    ]);

    if (infraError) throw new Error(infraError);

    // 1. Trigger deterministic proactive greeting matching the call opening
    conversationStartMs = nowMs();
    currentPhase = "greeting";
    keepSendingSilence = true;
    const greetingInstr = testCase.acceptance.requireMultilingualSwitch
      ? `Say the following opening greeting naturally and verbatim in its exact language and script without adding anything extra: ${testCase.agentProfile.proactiveGreeting}`
      : `请直接自然地向客户念出以下外呼开场白（保持口语自然，不要额外加长）：${testCase.agentProfile.proactiveGreeting}`;
    await session.sendEvent({
      type: "response.create",
      response: {
        modalities: ["text", "audio"],
        instructions: greetingInstr,
      },
    });
    logEvent("client", "greeting.requested", { text: testCase.agentProfile.proactiveGreeting });

    const firstTurnFixture = fixtures[0];
    if (firstTurnFixture?.bargeInAfterAiAudioMs) {
      // Wait for greeting audio to actually play for bargeInAfterAiAudioMs, then barge in!
      const waitDeadline = Date.now() + 20_000;
      while (greetingFirstAudioOffsetMs === null && Date.now() < waitDeadline && !infraError) {
        await sleep(30);
      }
      if (greetingFirstAudioOffsetMs !== null) {
        await sleep(firstTurnFixture.bargeInAfterAiAudioMs);
      }
    } else {
      // Wait for greeting response.done + playback drain
      const waitDeadline = Date.now() + 25_000;
      while ((!greetingDone || playbackQueue.isPlayingAt(nowMs())) && Date.now() < waitDeadline && !infraError) {
        await sleep(80);
      }
      await sleep(300);
    }

    // 2. Execute each scripted user turn in real time
    currentPhase = "turn";
    for (let i = 0; i < fixtures.length; i++) {
      if (infraError) break;
      const fx = fixtures[i]!;
      const nextFx = fixtures[i + 1];
      const wavFullPath = resolve(options.workspaceRoot, fx.wavPath);
      const { pcm } = readPcm16FromWav(wavFullPath);

      const isBargeIn = typeof fx.bargeInAfterAiAudioMs === "number" && fx.bargeInAfterAiAudioMs > 0;
      const turnRecord: TurnMeasurement = {
        turnIndex: fx.turnIndex,
        userTextScripted: fx.text,
        userAudioDurationMs: fx.durationMs,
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
      activePauseWindows = fx.pauseWindows ?? [];
      settledTurnResponsesCount = 0;
      awaitingBargeInSpeechStarted = isBargeIn;

      // Stream user PCM16 in strict real-time 100ms chunks
      isStreamingUserTurn = true;
      activeUserStreamStartMs = nowMs();
      turnRecord.userAudioStartOffsetMs = activeUserStreamStartMs;
      if (isBargeIn) {
        turnRecord.bargeInOnsetOffsetMs = activeUserStreamStartMs;
      }
      userSegments.push({ channel: "user", startMs: activeUserStreamStartMs, pcm });
      logEvent("client", "user_turn.stream_start", {
        turnIndex: fx.turnIndex,
        durationMs: fx.durationMs,
        isBargeIn,
        pauseWindows: fx.pauseWindows,
      });

      const streamWallStart = Date.now();
      let chunkIdx = 0;
      for (let off = 0; off < pcm.length; off += CHUNK_BYTES) {
        if (!session.isConnected || infraError) break;
        const slice = pcm.subarray(off, Math.min(pcm.length, off + CHUNK_BYTES));
        await session.sendAudio(slice);
        chunkIdx++;
        const targetWall = streamWallStart + chunkIdx * CHUNK_MS;
        const delay = targetWall - Date.now();
        if (delay > 2) await sleep(delay);
      }

      turnRecord.userAudioEndOffsetMs = nowMs();
      isStreamingUserTurn = false;
      logEvent("client", "user_turn.stream_end", {
        turnIndex: fx.turnIndex,
        endOffsetMs: turnRecord.userAudioEndOffsetMs,
      });

      // Wait for assistant response(s) + any tool calls to settle.
      // If the NEXT turn is a mid-response barge-in, wait only until this turn's AI audio has played for nextFx.bargeInAfterAiAudioMs!
      const nextIsBargeIn =
        nextFx && typeof nextFx.bargeInAfterAiAudioMs === "number" && nextFx.bargeInAfterAiAudioMs > 0;

      if (nextIsBargeIn) {
        const deadline = Date.now() + 20_000;
        while (turnRecord.responseStartOffsetMs === null && Date.now() < deadline && !infraError) {
          await sleep(40);
        }
        if (turnRecord.responseStartOffsetMs !== null) {
          await sleep(nextFx.bargeInAfterAiAudioMs!);
        }
      } else {
        const hardCapDeadline = Date.now() + 90_000;
        let idleDeadline = Date.now() + 30_000;
        let sawAnyResponse = false;
        while (Date.now() < hardCapDeadline && !infraError) {
          if (settledTurnResponsesCount > 0) sawAnyResponse = true;
          const curNow = nowMs();
          const remainingPlayMs = playbackQueue.remainingBufferedMs(curNow);
          if (remainingPlayMs > 0) {
            idleDeadline = Math.max(idleDeadline, Date.now() + remainingPlayMs + 5_000);
          }
          const idleMs = curNow - lastServerActivityMs;
          const playbackDone = !playbackQueue.isPlayingAt(curNow);
          if (sawAnyResponse && !activeResponseInFlight && !activeResponseHasToolCall && playbackDone && idleMs >= 900) {
            break;
          }
          if (
            turnRecord.assistantTranscripts.length > 0 &&
            !activeResponseInFlight &&
            !activeResponseHasToolCall &&
            playbackDone &&
            idleMs >= 2000
          ) {
            break;
          }
          if (playbackDone && Date.now() >= idleDeadline) {
            break;
          }
          await sleep(100);
        }
        await sleep(300);
      }

      turns.push(turnRecord);
      activeTurn = null;
    }
    conversationEndMs = nowMs();
  } catch (err) {
    infraError = infraError ?? sanitizeError(err);
    logEvent("runner", "fatal_error", { message: infraError });
    conversationEndMs = nowMs();
  } finally {
    currentPhase = "done";
    keepSendingSilence = false;
    stopSilenceLoop = true;
    await silenceLoopPromise.catch(() => undefined);
    try {
      await subscription.close();
    } catch {
      // ignore
    }
    try {
      await session.disconnect();
    } catch {
      // ignore
    }
    try {
      await session.dispose();
    } catch {
      // ignore
    }
    eventStream.end();
  }

  const totalDurationMs = nowMs();
  const conversationDurationMs = Math.max(
    1,
    conversationStartMs > 0 ? conversationEndMs - conversationStartMs : totalDurationMs,
  );
  const playedAgentSegments = playbackQueue.finalizePlayedSegments();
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
      mouseClickDir: resolve(options.workspaceRoot, "fixtures/noise/mouse_click"),
      seed: `${options.runId}:${testCase.id}:r${repeatIndex}`,
    });
    savedPostWavPath = postMeta.outputPath;
  }

  const allAssistantText = allAssistantParts.join("\n");
  const allUserAsrText = allUserAsrParts.join("\n");
  const evaluation = evaluateCaseRun(
    testCase,
    allAssistantText,
    turns,
    toolCalls,
    infraError,
    options.runnerMode === "human-recording" ? "human-recording" : "scripted-tts",
  );
  const agentCost = calculateCost(usage, options.model, conversationDurationMs);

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
    sessionId,
    config: configSnapshot,
    status: evaluation.status,
    errorMessage: infraError,
    greetingTranscript,
    turns,
    toolCalls,
    allAssistantText,
    allUserAsrText,
    usage,
    agentCost,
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
