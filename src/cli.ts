import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runDualVoiceLiveCaseRepeat } from "./dual-runner.js";
import { postprocessStereoToMono16k } from "./postprocess.js";
import { resolvePromptStyle } from "./prompt-styles.js";
import { generateComparisonArtifacts, loadRunResults } from "./report.js";
import type { CaseRepeatResult, TestCaseSpec, TurnFixtureMeta } from "./types.js";
import { runSingleCaseRepeat, type RunnerOptions } from "./voicelive-runner.js";

const DEFAULT_SUBSCRIPTION = "73cfc417-cf4e-4be8-8fd4-abb22b1fbdf1";
const DEFAULT_RG = "rg-qiliao-9160_ai";
const DEFAULT_RESOURCE = "ai-build101-1831";
const DEFAULT_ENDPOINT = "https://ai-build101-1831.cognitiveservices.azure.com/";
const DEFAULT_REGION = "eastus2";
const DEFAULT_API_VERSION = "2026-07-15";
const DEFAULT_MODEL = "gpt-realtime-2.1";
const DEFAULT_VOICE = "zh-CN-Xiaoke:DragonHDFlashLatestNeural";
const DEFAULT_CUSTOMER_MODEL = "gpt-realtime-mini";
const DEFAULT_CUSTOMER_VOICE = "zh-CN-Yunjie:DragonHDFlashLatestNeural";

function parseArgs(argv: string[]): { command: string; flags: Record<string, string> } {
  const command = argv[0] ?? "help";
  const flags: Record<string, string> = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const val = argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[++i]! : "true";
      flags[key] = val;
    }
  }
  return { command, flags };
}

function loadCasesAndFixtures(
  workspaceRoot: string,
  casesFileRel = "cases/tianrun_cases.json",
  fixturesManifestRel = "fixtures/audio/manifest.json",
): {
  cases: TestCaseSpec[];
  fixtures: Record<string, TurnFixtureMeta[]>;
} {
  const cases = JSON.parse(
    readFileSync(resolve(workspaceRoot, casesFileRel), "utf-8"),
  ) as TestCaseSpec[];
  const manifest = JSON.parse(
    readFileSync(resolve(workspaceRoot, fixturesManifestRel), "utf-8"),
  ) as { cases: Record<string, TurnFixtureMeta[]> };
  return { cases, fixtures: manifest.cases };
}

async function main() {
  const workspaceRoot = process.cwd();
  const { command, flags } = parseArgs(process.argv.slice(2));
  const mode = (
    flags.mode === "human-recording"
      ? "human-recording"
      : flags.mode === "scripted-tts"
        ? "scripted-tts"
        : "dual-voicelive"
  ) as "dual-voicelive" | "scripted-tts" | "human-recording";

  const defaultCasesFile =
    mode === "human-recording" ? "cases/human_recording_cases.json" : "cases/tianrun_cases.json";
  const defaultFixturesManifest =
    mode === "human-recording" ? "fixtures/human_audio/manifest.json" : "fixtures/audio/manifest.json";
  const defaultReportOut =
    mode === "human-recording" ? "docs/human_recording_report.md" : "docs/comparison_report.md";

  const { cases, fixtures } = loadCasesAndFixtures(
    workspaceRoot,
    flags["cases-file"] ?? defaultCasesFile,
    flags["fixtures-manifest"] ?? defaultFixturesManifest,
  );
  const reportOutRel = flags["report-out"] ?? defaultReportOut;

  const runId = flags.run ?? `run_${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`;
  const vadType = (flags.vad === "server_vad" ? "server_vad" : "azure_semantic_vad") as
    | "azure_semantic_vad"
    | "server_vad";
  const rawEou = flags["eou-model"] ?? "microsoft-decision-1.1";
  const eouModel =
    vadType === "azure_semantic_vad" && rawEou !== "none"
      ? (rawEou as
          | "microsoft-decision-1.1"
          | "microsoft-decision-1"
          | "semantic_detection_v1_multilingual"
          | "semantic_detection_v1")
      : null;

  const promptStyle = resolvePromptStyle(flags["prompt-style"]).id;

  const baseOptions: RunnerOptions = {
    workspaceRoot,
    runId,
    subscriptionId: flags.subscription ?? DEFAULT_SUBSCRIPTION,
    resourceGroup: flags.rg ?? DEFAULT_RG,
    resourceName: flags.resource ?? DEFAULT_RESOURCE,
    endpoint: flags.endpoint ?? DEFAULT_ENDPOINT,
    region: flags.region ?? DEFAULT_REGION,
    apiVersion: flags["api-version"] ?? DEFAULT_API_VERSION,
    model: flags.model ?? DEFAULT_MODEL,
    voiceName: flags.voice ?? DEFAULT_VOICE,
    vadType,
    eouModel,
    silenceDurationInMs: Number(flags["silence-ms"] ?? 500),
    eouTimeoutInMs: eouModel ? Number(flags["eou-timeout-ms"] ?? 1000) : null,
    promptStyle,
    isSmoke: command === "smoke",
  };
  const customerModel = flags["customer-model"] ?? DEFAULT_CUSTOMER_MODEL;
  const customerVoiceName = flags["customer-voice"] ?? DEFAULT_CUSTOMER_VOICE;

  const executeOne = async (tc: TestCaseSpec, repeatIndex: number, opts: RunnerOptions): Promise<CaseRepeatResult> => {
    if (mode === "dual-voicelive") {
      return runDualVoiceLiveCaseRepeat(tc, repeatIndex, {
        ...opts,
        customerModel,
        customerVoiceName,
        maxConversationSeconds: Number(flags["max-duration-sec"] ?? 180),
      });
    }
    const fx = fixtures[tc.id];
    if (!fx) throw new Error(`Missing fixtures for ${tc.id}`);
    return runSingleCaseRepeat(tc, fx, repeatIndex, {
      ...opts,
      runnerMode: mode === "human-recording" ? "human-recording" : "scripted-tts",
    });
  };

  if (command === "smoke") {
    const caseId = flags.case ?? "TC-02";
    const tc = cases.find((c) => c.id === caseId);
    if (!tc) throw new Error(`Unknown case ID: ${caseId}`);
    console.log(
      `[smoke] mode=${mode} case=${tc.id} agent=${baseOptions.model}/${baseOptions.voiceName}${mode === "dual-voicelive" ? ` customer=${customerModel}/${customerVoiceName}` : ""} vad=${baseOptions.vadType}`,
    );
    const res = await executeOne(tc, 0, { ...baseOptions, runId: `smoke_${runId}`, isSmoke: true });
    console.log(
      `[smoke] status=${res.status} turns=${res.turns.length} convSec=${(res.conversationDurationMs / 1000).toFixed(1)}s agentUsd=$${res.agentCost.totalUsd.toFixed(4)} ($${res.agentCost.usdPerMinute?.toFixed(4) ?? "N/A"}/min)${res.customerCost ? ` custUsd=$${res.customerCost.totalUsd.toFixed(4)}` : ""}`,
    );
    if (res.errorMessage) {
      console.error(`[smoke] Error: ${res.errorMessage}`);
      process.exitCode = 1;
    }
    return;
  }

  if (command === "run") {
    const repeats = Number(flags.repeats ?? 3);
    const filterIds = flags.cases ? new Set(flags.cases.split(",").map((s) => s.trim())) : null;
    const selected = filterIds ? cases.filter((c) => filterIds.has(c.id)) : cases;
    const concurrency = Math.max(1, Math.min(3, Number(flags.concurrency ?? 2)));
    console.log(
      `[run] runId=${runId} mode=${mode} cases=${selected.length} repeats=${repeats} concurrency=${concurrency} agent=${baseOptions.model}/${baseOptions.voiceName}${mode === "dual-voicelive" ? ` customer=${customerModel}/${customerVoiceName}` : ""}`,
    );

    const queue: Array<{ tc: TestCaseSpec; repeat: number }> = [];
    for (const tc of selected) {
      for (let r = 1; r <= repeats; r++) {
        queue.push({ tc, repeat: r });
      }
    }

    let consecutiveInfraErrors = 0;
    let aborted = false;
    let cursor = 0;

    const worker = async () => {
      while (true) {
        if (aborted) break;
        const idx = cursor++;
        if (idx >= queue.length) break;
        const item = queue[idx]!;
        console.log(`[run] Starting ${item.tc.id} repeat #${item.repeat} (${idx + 1}/${queue.length})...`);
        const res = await executeOne(item.tc, item.repeat, { ...baseOptions, isSmoke: false });
        console.log(
          `[run] Done ${item.tc.id} r${item.repeat}: status=${res.status} turns=${res.turns.length} convSec=${(res.conversationDurationMs / 1000).toFixed(1)}s agentUsd=$${res.agentCost.totalUsd.toFixed(4)} ($${res.agentCost.usdPerMinute?.toFixed(4) ?? "N/A"}/min) tools=${res.toolCalls.length}${res.errorMessage ? ` err=${res.errorMessage.slice(0, 70)}` : ""}`,
        );
        if (res.status === "infra_error") {
          consecutiveInfraErrors++;
          if (consecutiveInfraErrors >= 3) {
            aborted = true;
            console.error("[run] Aborting early due to 3 consecutive infrastructure errors.");
          }
        } else {
          consecutiveInfraErrors = 0;
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));

    let smokeRes: CaseRepeatResult | null = null;
    if (flags["smoke-run"]) {
      const loaded = loadRunResults(resolve(workspaceRoot, "runs", flags["smoke-run"]));
      smokeRes = loaded[0] ?? null;
    }

    const out = generateComparisonArtifacts(workspaceRoot, runId, cases, smokeRes, reportOutRel);
    console.log(`[run] Saved report=${out.reportPath}, summary=${out.summaryPath}, csv=${out.csvPath}`);
    return;
  }

  if (command === "postprocess") {
    if (!flags.run) throw new Error("Provide --run <runId>");
    const runDir = resolve(workspaceRoot, "runs", flags.run);
    const snrDb = Number(flags["snr-db"] ?? 38);
    const rate = Number(flags.rate ?? 16_000);
    const clickDir = resolve(workspaceRoot, flags["click-dir"] ?? "fixtures/noise/mouse_click");
    const subdirs = readdirSync(runDir, { withFileTypes: true }).filter((d) => d.isDirectory()).sort((a, b) => a.name.localeCompare(b.name));
    let processed = 0;
    for (const d of subdirs) {
      const stereoPath = join(runDir, d.name, "recording_stereo.wav");
      if (!existsSync(stereoPath)) continue;
      const outPath = join(runDir, d.name, "recording_16k_mono_post.wav");
      const meta = postprocessStereoToMono16k(stereoPath, outPath, {
        whiteNoiseSnrDb: snrDb,
        targetSampleRateHz: rate,
        mouseClickDir: clickDir,
        seed: `${flags.run}:${d.name}`,
      });
      const resPath = join(runDir, d.name, "result.json");
      if (existsSync(resPath)) {
        const resObj = JSON.parse(readFileSync(resPath, "utf-8")) as CaseRepeatResult;
        resObj.artifacts.postprocessedMono16kWavPath = outPath;
        resObj.audioPostProcess = {
          sampleRateHz: meta.sampleRateHz,
          channels: meta.channels,
          targetWhiteNoiseSnrDb: meta.targetWhiteNoiseSnrDb,
          measuredWhiteNoiseSnrDb: meta.measuredWhiteNoiseSnrDb,
          mouseClicksAdded: meta.mouseClicksAdded,
          mouseClickSourceDir: meta.mouseClickSourceDir,
        };
        writeFileSync(resPath, JSON.stringify(resObj, null, 2), "utf-8");
      }
      processed++;
      console.log(
        `[postprocess] ${d.name}: ${meta.sampleRateHz}Hz mono (${meta.durationSec}s), whiteNoiseSNR=${meta.measuredWhiteNoiseSnrDb}dB, clicks=${meta.mouseClicksAdded}`,
      );
    }
    console.log(`[postprocess] Completed ${processed} recordings in ${runDir}`);
    return;
  }

  if (command === "report") {
    if (!flags.run) throw new Error("Provide --run <runId>");
    let smokeRes: CaseRepeatResult | null = null;
    if (flags["smoke-run"]) {
      const loaded = loadRunResults(resolve(workspaceRoot, "runs", flags["smoke-run"]));
      smokeRes = loaded[0] ?? null;
    }
    const out = generateComparisonArtifacts(workspaceRoot, flags.run, cases, smokeRes, reportOutRel);
    console.log(`[report] Generated ${out.reportPath}, ${out.summaryPath}, ${out.csvPath}`);
    return;
  }

  console.log("Usage: npm run cli -- <smoke|run|report> [--mode dual-voicelive|scripted-tts] [--run <id>] [--repeats 3] [--model ...] [--voice ...] [--customer-model ...] [--customer-voice ...]");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
