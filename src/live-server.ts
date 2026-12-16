import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { AzureCliCredential, DefaultAzureCredential } from "@azure/identity";
import { VoiceLiveClient } from "@azure/ai-voicelive";
import type { FunctionCallOutputItem, RequestSession } from "@azure/ai-voicelive";
import { WebSocketServer, type WebSocket } from "ws";
import { SAMPLE_RATE_HZ } from "./audio.js";
import { addResponseUsage, calculateCost, createEmptyUsage } from "./pricing.js";
import { PROMPT_STYLES } from "./prompt-styles.js";
import { executeLocalTool, getToolsForCase } from "./tools.js";
import type { TestCaseSpec } from "./types.js";
import { sanitizeError, sendRawSessionUpdate } from "./voicelive-runner.js";

const DEFAULT_HOST = process.env.HOST ?? "127.0.0.1";
const DEFAULT_PORT = Number(process.env.PORT ?? 4175);
const DEFAULT_SUBSCRIPTION = process.env.AZURE_SUBSCRIPTION_ID ?? "73cfc417-cf4e-4be8-8fd4-abb22b1fbdf1";
const DEFAULT_ENDPOINT =
  process.env.AZURE_VOICELIVE_ENDPOINT ?? "https://ai-build101-1831.cognitiveservices.azure.com/";
const DEFAULT_API_VERSION = process.env.AZURE_VOICELIVE_API_VERSION ?? "2026-07-15";
const DEFAULT_MODEL = process.env.AZURE_VOICELIVE_MODEL ?? "gpt-realtime-2.1";
const DEFAULT_VOICE = process.env.AZURE_VOICELIVE_VOICE ?? "zh-CN-Xiaoke:DragonHDFlashLatestNeural";
const DEFAULT_SILENCE_MS = Number(process.env.AZURE_VOICELIVE_SILENCE_MS ?? 500);
const MAX_SESSION_MS = 5 * 60 * 1000;

const AGENT_GLOBAL_SUFFIX = PROMPT_STYLES["spoken-lean"].agentSuffix;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wav": "audio/wav",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

const STATIC_ALLOWED_PREFIXES = ["index.html", "player-data.json", "audio", "fixtures", "docs", "cases"];

export function buildAllowedOrigins(port: number, extraEnv = process.env.ALLOWED_ORIGINS ?? ""): Set<string> {
  const allowed = new Set<string>([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    "https://shawnq-msft.github.io",
  ]);
  for (const item of extraEnv.split(",")) {
    const trimmed = item.trim().replace(/\/+$/, "");
    if (trimmed) allowed.add(trimmed);
  }
  return allowed;
}

export function isAllowedOrigin(origin: string | undefined, allowed: Set<string>): boolean {
  if (!origin) return false;
  const normalized = origin.trim().replace(/\/+$/, "");
  return allowed.has(normalized);
}

export function resolveSafeStaticPath(workspaceRoot: string, rawPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  const cleanRel = (decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "")).replace(/\\/g, "/");
  if (!cleanRel || cleanRel.includes("..") || cleanRel.includes("\0")) return null;
  const firstSegment = cleanRel.split("/")[0] ?? "";
  if (!STATIC_ALLOWED_PREFIXES.includes(firstSegment)) return null;

  const rootAbs = resolve(workspaceRoot);
  const fullAbs = resolve(rootAbs, cleanRel);
  if (fullAbs !== rootAbs && !fullAbs.startsWith(rootAbs + sep)) return null;
  return fullAbs;
}

export function loadAllCasesMap(workspaceRoot: string): Map<string, TestCaseSpec> {
  const map = new Map<string, TestCaseSpec>();
  for (const rel of ["cases/human_recording_cases.json", "cases/tianrun_cases.json"]) {
    const p = resolve(workspaceRoot, rel);
    if (!existsSync(p)) continue;
    const list = JSON.parse(readFileSync(p, "utf-8")) as TestCaseSpec[];
    for (const c of list) {
      map.set(c.id, c);
    }
  }
  return map;
}

function serveStaticFile(req: IncomingMessage, res: ServerResponse, filePath: string): void {
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }
  const stat = statSync(filePath);
  const mime = MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
  const range = req.headers.range;

  if (range && range.startsWith("bytes=")) {
    const [startStr, endStr] = range.slice(6).split("-");
    const start = Math.max(0, Number(startStr || 0));
    const end = endStr ? Math.min(stat.size - 1, Number(endStr)) : stat.size - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      "Content-Type": mime,
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-cache",
    });
    createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    "Content-Type": mime,
    "Content-Length": String(stat.size),
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
  });
  createReadStream(filePath).pipe(res);
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function handleLiveVoiceSession(ws: WebSocket, testCase: TestCaseSpec): Promise<void> {
  const credential =
    process.env.USE_DEFAULT_AZURE_CREDENTIAL === "true"
      ? new DefaultAzureCredential()
      : new AzureCliCredential({ subscription: DEFAULT_SUBSCRIPTION });

  const client = new VoiceLiveClient(DEFAULT_ENDPOINT, credential, {
    apiVersion: DEFAULT_API_VERSION,
  });
  const session = client.createSession({ model: DEFAULT_MODEL });

  const fullInstructions = `${testCase.agentProfile.instructions}\n${AGENT_GLOBAL_SUFFIX}`;
  const usage = createEmptyUsage();
  const startedAtMs = Date.now();

  let sessionId: string | null = null;
  let greetingPending = true;
  let activeResponseInFlight = false;
  let pendingToolResponseCreate = false;
  let userCurrentlySpeaking = false;
  let closed = false;

  const cleanup = async () => {
    if (closed) return;
    closed = true;
    clearTimeout(maxTimer);
    try { await sub.close(); } catch { /* ignore */ }
    try { await session.disconnect(); } catch { /* ignore */ }
    try { await session.dispose(); } catch { /* ignore */ }
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
      ws.close();
    }
  };

  const maxTimer = setTimeout(() => {
    sendJson(ws, { type: "error", message: "Reached 5-minute safety session limit; closing call." });
    void cleanup();
  }, MAX_SESSION_MS);

  const sub = session.subscribe({
    onSessionUpdated: async (event, context) => {
      sessionId = context.sessionId ?? event.session?.id ?? sessionId;
      sendJson(ws, {
        type: "ready",
        sessionId,
        caseId: testCase.id,
        model: DEFAULT_MODEL,
        voiceName: DEFAULT_VOICE,
        vadType: "azure_semantic_vad",
        silenceDurationInMs: DEFAULT_SILENCE_MS,
      });

      // Trigger the exact case proactive outbound greeting
      try {
        await session.sendEvent({
          type: "response.create",
          response: {
            modalities: ["text", "audio"],
            instructions: `请直接自然地向客户念出以下外呼开场白（保持口语自然，不要额外加长）：${testCase.agentProfile.proactiveGreeting}`,
          },
        });
      } catch (err) {
        sendJson(ws, { type: "error", message: sanitizeError(err) });
      }
    },

    onInputAudioBufferSpeechStarted: async () => {
      userCurrentlySpeaking = true;
      if (pendingToolResponseCreate) {
        pendingToolResponseCreate = false;
      }
      sendJson(ws, { type: "speech_started" });
    },

    onInputAudioBufferSpeechStopped: async () => {
      userCurrentlySpeaking = false;
      sendJson(ws, { type: "speech_stopped" });
    },

    onConversationItemInputAudioTranscriptionCompleted: async (event) => {
      const text = (event.transcript ?? "").trim();
      if (text) {
        sendJson(ws, { type: "user_transcript", text });
      }
    },

    onResponseCreated: async () => {
      activeResponseInFlight = true;
    },

    onResponseAudioDelta: async (event) => {
      if (event.delta && ws.readyState === ws.OPEN) {
        ws.send(Buffer.from(event.delta), { binary: true });
      }
    },

    onResponseAudioTranscriptDone: async (event) => {
      const text = (event.transcript ?? "").trim();
      if (text) {
        sendJson(ws, { type: "assistant_transcript", text, isGreeting: greetingPending });
      }
    },

    onResponseFunctionCallArgumentsDone: async (event) => {
      const callId = event.callId ?? `call_${Date.now()}`;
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
      if (!argsParsed) return;

      const output = executeLocalTool(name, argsParsed);
      sendJson(ws, { type: "tool_call", name, args: argsParsed, output });

      try {
        const item: FunctionCallOutputItem = {
          type: "function_call_output",
          callId,
          output: JSON.stringify(output),
        };
        await session.addConversationItem(item);
        if (activeResponseInFlight) {
          pendingToolResponseCreate = true;
        } else if (session.isConnected && !userCurrentlySpeaking) {
          await session.sendEvent({ type: "response.create" });
        }
      } catch (err) {
        sendJson(ws, { type: "error", message: sanitizeError(err) });
      }
    },

    onResponseDone: async (event) => {
      activeResponseInFlight = false;
      greetingPending = false;
      const resp = event.response as Record<string, unknown> | undefined;
      if (resp?.usage) {
        addResponseUsage(usage, resp.usage);
        const elapsedMs = Math.max(1000, Date.now() - startedAtMs);
        const cost = calculateCost(usage, DEFAULT_MODEL, elapsedMs);
        sendJson(ws, {
          type: "usage",
          totalUsd: cost.totalUsd,
          usdPerMinute: cost.usdPerMinute,
          conversationSec: Math.round(elapsedMs / 100) / 10,
          totalTokens: usage.totalTokens,
        });
      }

      if (pendingToolResponseCreate) {
        pendingToolResponseCreate = false;
        const status = String(resp?.status ?? "");
        if (status === "completed" && !userCurrentlySpeaking && session.isConnected) {
          try {
            await session.sendEvent({ type: "response.create" });
          } catch (err) {
            sendJson(ws, { type: "error", message: sanitizeError(err) });
          }
        }
      }
    },

    onServerError: async (event) => {
      sendJson(ws, {
        type: "error",
        message: sanitizeError(event.error?.message ?? JSON.stringify(event.error ?? {})),
      });
    },

    onError: async (args) => {
      sendJson(ws, { type: "error", message: sanitizeError(args.error) });
    },
  });

  ws.on("message", (data, isBinary) => {
    if (closed) return;
    if (isBinary) {
      const buf = Buffer.isBuffer(data) ? data : Buffer.concat(data as Buffer[]);
      if (session.isConnected && buf.length > 0) {
        session.sendAudio(buf).catch(() => undefined);
      }
      return;
    }
    try {
      const msg = JSON.parse(data.toString("utf-8")) as { type?: string };
      if (msg.type === "stop") {
        void cleanup();
      }
    } catch {
      // ignore malformed control message
    }
  });

  ws.on("close", () => {
    void cleanup();
  });

  try {
    sendJson(ws, { type: "connecting", caseId: testCase.id });
    await session.connect();

    const effectiveVoice = testCase.agentProfile.voiceName ?? DEFAULT_VOICE;
    const effectiveTranscriptionLang = testCase.agentProfile.transcriptionLanguage ?? "zh-CN";
    const effectiveFullInstructions =
      testCase.agentProfile.globalSuffixOverride !== undefined
        ? testCase.agentProfile.globalSuffixOverride
          ? `${testCase.agentProfile.instructions}\n${testCase.agentProfile.globalSuffixOverride}`
          : testCase.agentProfile.instructions
        : fullInstructions;

    await sendRawSessionUpdate(session, {
      model: DEFAULT_MODEL,
      modalities: ["text", "audio"],
      instructions: effectiveFullInstructions,
      voice: { type: "azure-standard", name: effectiveVoice },
      input_audio_format: "pcm16",
      input_audio_sampling_rate: SAMPLE_RATE_HZ,
      output_audio_format: "pcm16",
      input_audio_echo_cancellation: { type: "server_echo_cancellation" },
      input_audio_noise_reduction: { type: "azure_deep_noise_suppression" },
      input_audio_transcription: { model: "azure-speech-streaming", language: effectiveTranscriptionLang },
      turn_detection: {
        type: "azure_semantic_vad",
        threshold: 0.3,
        prefix_padding_ms: 200,
        silence_duration_ms: DEFAULT_SILENCE_MS,
        remove_filler_words: false,
        create_response: true,
        interrupt_response: true,
        end_of_utterance_detection: {
          model: "microsoft-decision-1.1",
          threshold_level: "default",
          timeout_ms: 1000,
        },
      },
      tools: getToolsForCase(testCase.agentProfile.tools),
      tool_choice: "auto",
    });
  } catch (err) {
    sendJson(ws, { type: "error", message: sanitizeError(err) });
    await cleanup();
  }
}

export function startLiveServer(workspaceRoot = process.cwd(), port = DEFAULT_PORT, host = DEFAULT_HOST) {
  const allowedOrigins = buildAllowedOrigins(port);
  const casesMap = loadAllCasesMap(workspaceRoot);

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", `http://${host}:${port}`);
    const origin = req.headers.origin;

    if (reqUrl.pathname === "/api/health") {
      if (origin && isAllowedOrigin(origin, allowedOrigins)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
      }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          ok: true,
          authMode:
            process.env.USE_DEFAULT_AZURE_CREDENTIAL === "true"
              ? "DefaultAzureCredential (server-side, zero browser key)"
              : "AzureCliCredential (server-side Entra ID, zero browser key)",
          model: DEFAULT_MODEL,
          voiceName: DEFAULT_VOICE,
          vadType: "azure_semantic_vad",
          silenceDurationInMs: DEFAULT_SILENCE_MS,
          caseCount: casesMap.size,
        }),
      );
      return;
    }

    const staticPath = resolveSafeStaticPath(workspaceRoot, reqUrl.pathname);
    if (!staticPath) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    serveStaticFile(req, res, staticPath);
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (req, socket, head) => {
    const reqUrl = new URL(req.url ?? "/", `http://${host}:${port}`);
    const origin = req.headers.origin;
    if (reqUrl.pathname !== "/api/voicelive") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!isAllowedOrigin(origin, allowedOrigins)) {
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    const caseId = reqUrl.searchParams.get("caseId") ?? "";
    const testCase = casesMap.get(caseId);
    if (!testCase) {
      socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      console.log(`[live-proxy] Browser connected for ${testCase.id} (origin=${origin})`);
      void handleLiveVoiceSession(ws, testCase);
    });
  });

  server.listen(port, host, () => {
    console.log(`[live-proxy] Listening on http://${host}:${port}/ (zero browser keys, Entra ID server auth)`);
    console.log(`[live-proxy] Model=${DEFAULT_MODEL} | Voice=${DEFAULT_VOICE} | Cases=${casesMap.size}`);
    console.log(`[live-proxy] Allowed browser origins: ${[...allowedOrigins].join(", ")}`);
  });

  return { server, wss };
}

const isEntry =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  startLiveServer();
}
