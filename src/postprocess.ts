import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readPcm16FromWav } from "./audio.js";

export interface PostProcessOptions {
  /** Target comfort noise SNR in dB relative to active speech RMS (default: 38 dB). */
  whiteNoiseSnrDb?: number;
  /** Directory containing 16kHz mono PCM16 mouse click WAV files. */
  mouseClickDir?: string;
  /** Target output sample rate in Hz (default: 16000). */
  targetSampleRateHz?: number;
  /** Deterministic seed string for reproducible noise and click placement. */
  seed?: string;
  /** Trim long pre-call connection/auth silence before the first spoken word (default: true). */
  trimLeadingSilence?: boolean;
  /** Natural silence pad kept before the first active speech frame when trimming (default: 300 ms). */
  leadingPadMs?: number;
}

export const DEFAULT_COMFORT_NOISE_SNR_DB = 38;
export const DEFAULT_LEADING_PAD_MS = 300;

export interface PostProcessMetadata {
  outputPath: string;
  sampleRateHz: number;
  channels: 1;
  durationSec: number;
  trimmedLeadingSilenceMs: number;
  targetWhiteNoiseSnrDb: number;
  activeSpeechRms: number;
  whiteNoiseRms: number;
  measuredWhiteNoiseSnrDb: number | null;
  mouseClicksAdded: number;
  mouseClickSourceDir: string | null;
}

/** Deterministic Mulberry32 PRNG */
function createPrng(seedText: string): () => number {
  const hash = createHash("sha256").update(seedText).digest();
  let state = hash.readUInt32LE(0);
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nextGaussian(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

export function writeMonoPcm16Wav(outPath: string, samples: Int16Array, sampleRateHz: number): void {
  const dataBytes = samples.length * 2;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRateHz, 24);
  header.writeUInt32LE(sampleRateHz * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataBytes, 40);

  const body = Buffer.allocUnsafe(dataBytes);
  for (let i = 0; i < samples.length; i++) {
    body.writeInt16LE(samples[i]!, i * 2);
  }
  writeFileSync(outPath, Buffer.concat([header, body]));
}

/**
 * Remixes stereo PCM16 (or mono PCM16) into peak-safe mono float64 samples in [-32768, 32767].
 */
export function remixStereoToMonoFloat(pcm: Buffer, channels: number): Float64Array {
  const frameCount = Math.floor(pcm.length / (2 * channels));
  const mono = new Float64Array(frameCount);
  let maxAbs = 0;

  if (channels === 1) {
    for (let i = 0; i < frameCount; i++) {
      const v = pcm.readInt16LE(i * 2);
      mono[i] = v;
      if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
    }
    return mono;
  }

  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let c = 0; c < channels; c++) {
      sum += pcm.readInt16LE((i * channels + c) * 2);
    }
    mono[i] = sum;
    if (Math.abs(sum) > maxAbs) maxAbs = Math.abs(sum);
  }

  // Scale down only if summed L+R exceeds 90% full scale (avoids halving single-speaker loudness)
  const ceiling = 0.9 * 32767;
  if (maxAbs > ceiling) {
    const scale = ceiling / maxAbs;
    for (let i = 0; i < frameCount; i++) {
      mono[i] = mono[i]! * scale;
    }
  }
  return mono;
}

/**
 * High-quality anti-aliased resample using ffmpeg when available, with pure-TS fallback.
 */
function resampleMono(samples: Float64Array, srcRate: number, dstRate: number): Float64Array {
  if (srcRate === dstRate) return samples;

  const srcInt16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    srcInt16[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i]!)));
  }

  const stamp = `${process.pid}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const tmpIn = join(tmpdir(), `vl_pp_in_${stamp}.wav`);
  const tmpOut = join(tmpdir(), `vl_pp_out_${stamp}.wav`);
  try {
    writeMonoPcm16Wav(tmpIn, srcInt16, srcRate);
    execFileSync(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-i", tmpIn,
        "-ac", "1",
        "-ar", String(dstRate),
        "-c:a", "pcm_s16le",
        tmpOut,
      ],
      { stdio: "ignore", timeout: 60_000 },
    );
    const { pcm } = readPcm16FromWav(tmpOut);
    const out = new Float64Array(Math.floor(pcm.length / 2));
    for (let i = 0; i < out.length; i++) {
      out[i] = pcm.readInt16LE(i * 2);
    }
    return out;
  } catch {
    // Pure-TS linear interpolation fallback
    const outLen = Math.max(1, Math.round((samples.length * dstRate) / srcRate));
    const out = new Float64Array(outLen);
    const ratio = srcRate / dstRate;
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = samples[Math.min(samples.length - 1, idx)] ?? 0;
      const b = samples[Math.min(samples.length - 1, idx + 1)] ?? a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  } finally {
    try { unlinkSync(tmpIn); } catch { /* ignore */ }
    try { unlinkSync(tmpOut); } catch { /* ignore */ }
  }
}

/** Computes active speech RMS over 20ms frames exceeding threshold so silence does not distort SNR. */
export function computeActiveSpeechRms(samples: Float64Array, sampleRateHz: number, frameThreshold = 300): number {
  const frameLen = Math.max(1, Math.floor(sampleRateHz * 0.02));
  const frameCount = Math.floor(samples.length / frameLen);
  let activeEnergy = 0;
  let activeSamples = 0;
  let totalEnergy = 0;

  for (let f = 0; f < frameCount; f++) {
    let e = 0;
    const base = f * frameLen;
    for (let j = 0; j < frameLen; j++) {
      const v = samples[base + j]!;
      e += v * v;
    }
    totalEnergy += e;
    const rms = Math.sqrt(e / frameLen);
    if (rms >= frameThreshold) {
      activeEnergy += e;
      activeSamples += frameLen;
    }
  }

  if (activeSamples > 0) {
    return Math.sqrt(activeEnergy / activeSamples);
  }
  return samples.length > 0 ? Math.sqrt(totalEnergy / samples.length) : 0;
}

interface BiquadState {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
  z1: number;
  z2: number;
}

function createButterworthBiquad(type: "lowpass" | "highpass", cutoffHz: number, sampleRateHz: number): BiquadState {
  const fc = Math.max(1e-3, Math.min(cutoffHz, sampleRateHz * 0.49));
  const w0 = (2 * Math.PI * fc) / sampleRateHz;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / Math.SQRT2; // Q = 1/sqrt(2) for maximally flat Butterworth response
  const a0 = 1 + alpha;

  if (type === "lowpass") {
    const b1 = 1 - cosW0;
    const b0 = b1 / 2;
    return {
      b0: b0 / a0,
      b1: b1 / a0,
      b2: b0 / a0,
      a1: (-2 * cosW0) / a0,
      a2: (1 - alpha) / a0,
      z1: 0,
      z2: 0,
    };
  }

  const b1 = -(1 + cosW0);
  const b0 = (1 + cosW0) / 2;
  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b0 / a0,
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
    z1: 0,
    z2: 0,
  };
}

function stepBiquad(st: BiquadState, x: number): number {
  const y = st.b0 * x + st.z1;
  st.z1 = st.b1 * x - st.a1 * y + st.z2;
  st.z2 = st.b2 * x - st.a2 * y;
  return y;
}

function applyBiquadArray(samples: Float64Array, type: "lowpass" | "highpass", cutoffHz: number, sampleRateHz: number): Float64Array {
  const st = createButterworthBiquad(type, cutoffHz, sampleRateHz);
  const out = new Float64Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = stepBiquad(st, samples[i]!);
  }
  return out;
}

/**
 * Generates non-periodic telephony-band (280-3400 Hz) pink comfort noise with subtle organic
 * CNG envelope drift (~ +/-1.2 dB), normalized to unit RMS.
 */
function generateTelephonePinkComfortNoise(length: number, sampleRateHz: number, rng: () => number): Float64Array {
  const out = new Float64Array(length);
  if (length === 0) return out;

  // Paul Kellet's 7-stage IIR pink noise filter (-3 dB/octave)
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  const hp280 = createButterworthBiquad("highpass", 280, sampleRateHz);
  const lp3400 = createButterworthBiquad("lowpass", 3400, sampleRateHz);

  const nextBandPink = (): number => {
    const white = nextGaussian(rng);
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    b6 = white * 0.115926;
    return stepBiquad(lp3400, stepBiquad(hp280, pink));
  };

  // Warm up IIR states (250ms) so t=0 has zero startup transient
  const warmup = Math.floor(sampleRateHz * 0.25);
  for (let i = 0; i < warmup; i++) {
    nextBandPink();
  }

  // Smooth non-periodic slow CNG envelope drift (~0.25 Hz 2-pole smoother, +/-1.2 dB)
  const driftRateHz = 0.25;
  const alphaDrift = 1 - Math.exp((-2 * Math.PI * driftRateHz) / sampleRateHz);
  let d1 = 0;
  let d2 = 0;
  const driftWarmup = Math.floor(sampleRateHz * 4);
  for (let i = 0; i < driftWarmup; i++) {
    const g = nextGaussian(rng);
    d1 += alphaDrift * (g - d1);
    d2 += alphaDrift * (d1 - d2);
  }

  const envBuf = new Float64Array(length);
  let envSum = 0;
  let envSq = 0;
  for (let i = 0; i < length; i++) {
    const g = nextGaussian(rng);
    d1 += alphaDrift * (g - d1);
    d2 += alphaDrift * (d1 - d2);
    envBuf[i] = d2;
    envSum += d2;
    envSq += d2 * d2;
  }
  const envMean = envSum / length;
  const envStd = Math.sqrt(Math.max(1e-12, envSq / length - envMean * envMean));

  let energy = 0;
  for (let i = 0; i < length; i++) {
    const z = (envBuf[i]! - envMean) / envStd;
    const db = Math.max(-1.5, Math.min(1.5, z * 0.6));
    const gain = Math.pow(10, db / 20);
    const s = nextBandPink() * gain;
    out[i] = s;
    energy += s * s;
  }

  const rms = Math.sqrt(energy / length);
  if (rms > 0) {
    for (let i = 0; i < length; i++) {
      out[i] = out[i]! / rms;
    }
  }
  return out;
}

function loadMouseClicks(clickDir: string, targetRate: number): Float64Array[] {
  if (!existsSync(clickDir)) return [];
  const wavFiles = readdirSync(clickDir)
    .filter((f) => f.toLowerCase().endsWith(".wav"))
    .sort();
  const clips: Float64Array[] = [];
  for (const fn of wavFiles) {
    try {
      const { pcm, sampleRate, channels } = readPcm16FromWav(join(clickDir, fn));
      let mono = remixStereoToMonoFloat(pcm, channels);
      if (sampleRate !== targetRate) {
        mono = resampleMono(mono, sampleRate, targetRate);
      }
      if (mono.length > 0) {
        // Gently shape clicks into telephony acoustics (200-4500 Hz) so they sit naturally in-call
        mono = applyBiquadArray(mono, "highpass", 200, targetRate);
        mono = applyBiquadArray(mono, "lowpass", 4500, targetRate);
        clips.push(mono);
      }
    } catch {
      // skip unreadable clip
    }
  }
  return clips;
}

export function trimLeadingSilenceFloat(
  samples: Float64Array,
  sampleRateHz: number,
  leadingPadMs = DEFAULT_LEADING_PAD_MS,
  frameThreshold = 250,
): { samples: Float64Array; trimmedMs: number } {
  const frameLen = Math.max(1, Math.floor(sampleRateHz * 0.02));
  const frameCount = Math.floor(samples.length / frameLen);
  let firstActiveSample = -1;
  for (let f = 0; f < frameCount; f++) {
    const base = f * frameLen;
    let e = 0;
    for (let j = 0; j < frameLen; j++) {
      const v = samples[base + j]!;
      e += v * v;
    }
    if (Math.sqrt(e / frameLen) >= frameThreshold) {
      firstActiveSample = base;
      break;
    }
  }
  if (firstActiveSample <= 0) {
    return { samples, trimmedMs: 0 };
  }
  const padSamples = Math.max(0, Math.floor((leadingPadMs / 1000) * sampleRateHz));
  const trimStart = Math.max(0, firstActiveSample - padSamples);
  if (trimStart <= 0) {
    return { samples, trimmedMs: 0 };
  }
  return {
    samples: samples.subarray(trimStart),
    trimmedMs: Math.round((trimStart / sampleRateHz) * 1000),
  };
}

/**
 * Full audio post-processing pipeline:
 * 1) Stereo remix into single channel (mono)
 * 2) Anti-aliased downsample to 16 kHz & trim pre-call connect/auth silence (keep 300ms pad)
 * 3) Add telephony-band (280-3400 Hz) pink comfort noise with subtle non-periodic CNG drift
 *    calibrated to target SNR (default 38 dB) vs active speech
 * 4) Overlay sparse telephony-shaped real mouse-click impulses from the noise set
 * 5) Write final 16 kHz mono PCM16 WAV
 */
export function postprocessStereoToMono16k(
  inputStereoWavPath: string,
  outputMono16kWavPath: string,
  options: PostProcessOptions = {},
): PostProcessMetadata {
  const targetRate = options.targetSampleRateHz ?? 16_000;
  const targetSnrDb = options.whiteNoiseSnrDb ?? DEFAULT_COMFORT_NOISE_SNR_DB;
  const clickDir = options.mouseClickDir ?? resolve(process.cwd(), "fixtures/noise/mouse_click");
  const shouldTrim = options.trimLeadingSilence ?? true;
  const leadingPadMs = options.leadingPadMs ?? DEFAULT_LEADING_PAD_MS;
  const rng = createPrng(options.seed ?? inputStereoWavPath);

  // 1. Read & remix stereo to single mono channel
  const { pcm, sampleRate, channels } = readPcm16FromWav(inputStereoWavPath);
  const monoSrc = remixStereoToMonoFloat(pcm, channels);

  // 2. Downsample to 16 kHz mono with anti-aliasing & trim pre-call leading silence
  const raw16k = resampleMono(monoSrc, sampleRate, targetRate);
  const { samples: speech16k, trimmedMs: trimmedLeadingSilenceMs } = shouldTrim
    ? trimLeadingSilenceFloat(raw16k, targetRate, leadingPadMs)
    : { samples: raw16k, trimmedMs: 0 };

  // 3. Calibrate & add telephony-band (280-3400 Hz) pink comfort noise with non-periodic slow drift
  const activeSpeechRms = computeActiveSpeechRms(speech16k, targetRate);
  const targetNoiseRms = activeSpeechRms > 0 ? activeSpeechRms / Math.pow(10, targetSnrDb / 20) : 0;

  const unitNoise = generateTelephonePinkComfortNoise(speech16k.length, targetRate, rng);
  const mixed = new Float64Array(speech16k.length);
  let noiseEnergy = 0;
  for (let i = 0; i < speech16k.length; i++) {
    const n = unitNoise[i]! * targetNoiseRms;
    noiseEnergy += n * n;
    mixed[i] = speech16k[i]! + n;
  }
  const actualNoiseRms = speech16k.length > 0 ? Math.sqrt(noiseEnergy / speech16k.length) : 0;
  const measuredSnrDb =
    activeSpeechRms > 0 && actualNoiseRms > 0
      ? Math.round(20 * Math.log10(activeSpeechRms / actualNoiseRms) * 100) / 100
      : null;

  // 4. Overlay sparse telephony-shaped mouse clicks from the noise set
  const clickClips = loadMouseClicks(clickDir, targetRate);
  let mouseClicksAdded = 0;
  if (clickClips.length > 0 && mixed.length > targetRate * 2) {
    // Place clicks every ~4.0s to 9.5s with occasional natural double-clicks
    let cursorSample = Math.floor((1.8 + rng() * 3.0) * targetRate);
    while (cursorSample < mixed.length - Math.floor(0.6 * targetRate)) {
      const burstCount = rng() < 0.22 ? 2 : 1;
      for (let b = 0; b < burstCount; b++) {
        const clip = clickClips[Math.floor(rng() * clickClips.length)]!;
        let clipPeak = 0;
        for (let j = 0; j < clip.length; j++) {
          const a = Math.abs(clip[j]!);
          if (a > clipPeak) clipPeak = a;
        }
        const desiredPeak = Math.max(900, activeSpeechRms * (0.4 + rng() * 0.4));
        const gain = clipPeak > 0 ? desiredPeak / clipPeak : 0;
        for (let j = 0; j < clip.length && cursorSample + j < mixed.length; j++) {
          mixed[cursorSample + j] = mixed[cursorSample + j]! + clip[j]! * gain;
        }
        mouseClicksAdded++;
        if (b === 0 && burstCount === 2) {
          cursorSample += Math.floor((0.15 + rng() * 0.08) * targetRate);
        }
      }
      cursorSample += Math.floor((4.0 + rng() * 5.5) * targetRate);
    }
  }

  // 5. Peak-safe PCM16 quantization and write 16 kHz mono WAV
  const outInt16 = new Int16Array(mixed.length);
  for (let i = 0; i < mixed.length; i++) {
    const v = mixed[i]!;
    outInt16[i] = v >= 32767 ? 32767 : v <= -32768 ? -32768 : Math.round(v);
  }
  writeMonoPcm16Wav(outputMono16kWavPath, outInt16, targetRate);

  return {
    outputPath: outputMono16kWavPath,
    sampleRateHz: targetRate,
    channels: 1,
    durationSec: Math.round((outInt16.length / targetRate) * 100) / 100,
    trimmedLeadingSilenceMs,
    targetWhiteNoiseSnrDb: targetSnrDb,
    activeSpeechRms: Math.round(activeSpeechRms * 10) / 10,
    whiteNoiseRms: Math.round(actualNoiseRms * 10) / 10,
    measuredWhiteNoiseSnrDb: measuredSnrDb,
    mouseClicksAdded,
    mouseClickSourceDir: clickClips.length > 0 ? clickDir : null,
  };
}
