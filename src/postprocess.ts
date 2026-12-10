import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readPcm16FromWav } from "./audio.js";

export interface PostProcessOptions {
  /** Target white noise SNR in dB relative to active speech RMS (default: 30 dB). */
  whiteNoiseSnrDb?: number;
  /** Directory containing 16kHz mono PCM16 mouse click WAV files. */
  mouseClickDir?: string;
  /** Target output sample rate in Hz (default: 16000). */
  targetSampleRateHz?: number;
  /** Deterministic seed string for reproducible noise and click placement. */
  seed?: string;
}

export interface PostProcessMetadata {
  outputPath: string;
  sampleRateHz: number;
  channels: 1;
  durationSec: number;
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
        clips.push(mono);
      }
    } catch {
      // skip unreadable clip
    }
  }
  return clips;
}

/**
 * Full audio post-processing pipeline:
 * 1) Stereo remix into single channel (mono)
 * 2) Anti-aliased downsample to 16 kHz
 * 3) Add soft low-passed comfort white noise calibrated to target SNR (default 42 dB) vs active speech
 * 4) Overlay random real mouse-click impulses from the noise set
 * 5) Write final 16 kHz mono PCM16 WAV
 */
export function postprocessStereoToMono16k(
  inputStereoWavPath: string,
  outputMono16kWavPath: string,
  options: PostProcessOptions = {},
): PostProcessMetadata {
  const targetRate = options.targetSampleRateHz ?? 16_000;
  const targetSnrDb = options.whiteNoiseSnrDb ?? 42;
  const clickDir = options.mouseClickDir ?? resolve(process.cwd(), "fixtures/noise/mouse_click");
  const rng = createPrng(options.seed ?? inputStereoWavPath);

  // 1. Read & remix stereo to single mono channel
  const { pcm, sampleRate, channels } = readPcm16FromWav(inputStereoWavPath);
  const monoSrc = remixStereoToMonoFloat(pcm, channels);

  // 2. Downsample to 16 kHz mono with anti-aliasing
  const speech16k = resampleMono(monoSrc, sampleRate, targetRate);

  // 3. Calibrate & add exact targetSnrDb soft-filtered white noise (removes harsh >3.4 kHz hiss)
  const activeSpeechRms = computeActiveSpeechRms(speech16k, targetRate);
  const targetNoiseRms = activeSpeechRms > 0 ? activeSpeechRms / Math.pow(10, targetSnrDb / 20) : 0;

  const rawNoise = new Float64Array(speech16k.length);
  const alpha = 0.55; // Gentle 1-pole low-pass (~3.4 kHz at 16 kHz) for natural line comfort noise
  let lp = 0;
  let rawEnergy = 0;
  for (let i = 0; i < speech16k.length; i++) {
    lp = alpha * nextGaussian(rng) + (1 - alpha) * lp;
    rawNoise[i] = lp;
    rawEnergy += lp * lp;
  }
  const rawRms = speech16k.length > 0 ? Math.sqrt(rawEnergy / speech16k.length) : 0;
  const noiseScale = rawRms > 0 ? targetNoiseRms / rawRms : 0;

  const mixed = new Float64Array(speech16k.length);
  let noiseEnergy = 0;
  for (let i = 0; i < speech16k.length; i++) {
    const n = rawNoise[i]! * noiseScale;
    noiseEnergy += n * n;
    mixed[i] = speech16k[i]! + n;
  }
  const actualNoiseRms = speech16k.length > 0 ? Math.sqrt(noiseEnergy / speech16k.length) : 0;
  const measuredSnrDb =
    activeSpeechRms > 0 && actualNoiseRms > 0
      ? Math.round(20 * Math.log10(activeSpeechRms / actualNoiseRms) * 100) / 100
      : null;

  // 4. Overlay random mouse clicks from the noise set (realistic call-center desk clicking)
  const clickClips = loadMouseClicks(clickDir, targetRate);
  let mouseClicksAdded = 0;
  if (clickClips.length > 0 && mixed.length > targetRate * 2) {
    // Place clicks every ~3.5s to 8.5s with occasional natural double-clicks
    let cursorSample = Math.floor((1.5 + rng() * 3.0) * targetRate);
    while (cursorSample < mixed.length - Math.floor(0.5 * targetRate)) {
      const burstCount = rng() < 0.25 ? 2 : 1;
      for (let b = 0; b < burstCount; b++) {
        const clip = clickClips[Math.floor(rng() * clickClips.length)]!;
        // Normalize clip peak to a realistic office-click level (~0.55 to 1.05 of activeSpeechRms)
        let clipPeak = 0;
        for (let j = 0; j < clip.length; j++) {
          const a = Math.abs(clip[j]!);
          if (a > clipPeak) clipPeak = a;
        }
        const desiredPeak = Math.max(1200, activeSpeechRms * (0.55 + rng() * 0.5));
        const gain = clipPeak > 0 ? desiredPeak / clipPeak : 0;
        for (let j = 0; j < clip.length && cursorSample + j < mixed.length; j++) {
          mixed[cursorSample + j] = mixed[cursorSample + j]! + clip[j]! * gain;
        }
        mouseClicksAdded++;
        if (b === 0 && burstCount === 2) {
          cursorSample += Math.floor((0.15 + rng() * 0.08) * targetRate);
        }
      }
      cursorSample += Math.floor((3.5 + rng() * 5.0) * targetRate);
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
    targetWhiteNoiseSnrDb: targetSnrDb,
    activeSpeechRms: Math.round(activeSpeechRms * 10) / 10,
    whiteNoiseRms: Math.round(actualNoiseRms * 10) / 10,
    measuredWhiteNoiseSnrDb: measuredSnrDb,
    mouseClicksAdded,
    mouseClickSourceDir: clickClips.length > 0 ? clickDir : null,
  };
}
