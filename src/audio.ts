import { readFileSync, writeFileSync } from "node:fs";

export const SAMPLE_RATE_HZ = 24_000;
export const BYTES_PER_SAMPLE = 2;
export const BYTES_PER_MS = (SAMPLE_RATE_HZ * BYTES_PER_SAMPLE) / 1000; // 48 bytes/ms

export function readPcm16FromWav(wavPath: string): { pcm: Buffer; sampleRate: number; channels: number } {
  const buf = readFileSync(wavPath);
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error(`Invalid WAV header in ${wavPath}`);
  }
  let offset = 12;
  let sampleRate = SAMPLE_RATE_HZ;
  let channels = 1;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (chunkId === "fmt ") {
      channels = buf.readUInt16LE(offset + 10);
      sampleRate = buf.readUInt32LE(offset + 12);
      bitsPerSample = buf.readUInt16LE(offset + 22);
    } else if (chunkId === "data") {
      dataStart = offset + 8;
      dataSize = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (dataStart < 0 || bitsPerSample !== 16) {
    throw new Error(`Unsupported WAV format in ${wavPath} (bits=${bitsPerSample})`);
  }
  return {
    pcm: buf.subarray(dataStart, Math.min(buf.length, dataStart + dataSize)),
    sampleRate,
    channels,
  };
}

export interface TimelineSegment {
  channel: "agent" | "user";
  startMs: number;
  pcm: Buffer;
}

/**
 * Renders a stereo 24kHz PCM16 WAV: Left channel = Agent audible output, Right channel = User input.
 */
export function writeStereoTimelineWav(outPath: string, segments: TimelineSegment[], totalDurationMs: number): void {
  const totalSamples = Math.max(1, Math.ceil((totalDurationMs / 1000) * SAMPLE_RATE_HZ));
  const left = new Int32Array(totalSamples);
  const right = new Int32Array(totalSamples);

  for (const seg of segments) {
    const startSample = Math.max(0, Math.floor((seg.startMs / 1000) * SAMPLE_RATE_HZ));
    const segSamples = Math.floor(seg.pcm.length / 2);
    const target = seg.channel === "agent" ? left : right;
    for (let i = 0; i < segSamples && startSample + i < totalSamples; i++) {
      target[startSample + i] = (target[startSample + i] ?? 0) + seg.pcm.readInt16LE(i * 2);
    }
  }

  const dataBytes = totalSamples * 4;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(SAMPLE_RATE_HZ, 24);
  header.writeUInt32LE(SAMPLE_RATE_HZ * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataBytes, 40);

  const body = Buffer.allocUnsafe(dataBytes);
  for (let i = 0; i < totalSamples; i++) {
    const l = Math.max(-32768, Math.min(32767, left[i] ?? 0));
    const r = Math.max(-32768, Math.min(32767, right[i] ?? 0));
    body.writeInt16LE(l, i * 4);
    body.writeInt16LE(r, i * 4 + 2);
  }
  writeFileSync(outPath, Buffer.concat([header, body]));
}

/**
 * Models real-time speaker playback buffering at 24kHz PCM16 so barge-in stop latency
 * accounts for queued audio that would still play unless flushed on speech_started.
 */
export class SimulatedPlaybackQueue {
  private playbackCursorMs = 0;
  private playedSegments: TimelineSegment[] = [];
  private queuedChunks: Array<{ startMs: number; endMs: number; pcm: Buffer }> = [];

  enqueue(pcm: Buffer, nowMs: number): void {
    const durationMs = pcm.length / BYTES_PER_MS;
    const startMs = Math.max(nowMs, this.playbackCursorMs);
    const endMs = startMs + durationMs;
    this.queuedChunks.push({ startMs, endMs, pcm });
    this.playbackCursorMs = endMs;
  }

  flushOnBargeIn(nowMs: number): { lastPlayableAudioOffsetMs: number; flushedQueuedMs: number } {
    let flushedQueuedMs = 0;
    let lastPlayableMs = nowMs;

    for (const chunk of this.queuedChunks) {
      if (chunk.endMs <= nowMs) {
        this.playedSegments.push({ channel: "agent", startMs: chunk.startMs, pcm: chunk.pcm });
        lastPlayableMs = Math.max(lastPlayableMs, chunk.endMs);
      } else if (chunk.startMs < nowMs) {
        const playedMs = nowMs - chunk.startMs;
        const keepBytes = Math.min(chunk.pcm.length, Math.floor(playedMs * BYTES_PER_MS) & ~1);
        if (keepBytes > 0) {
          this.playedSegments.push({
            channel: "agent",
            startMs: chunk.startMs,
            pcm: chunk.pcm.subarray(0, keepBytes),
          });
        }
        flushedQueuedMs += chunk.endMs - nowMs;
        lastPlayableMs = nowMs;
      } else {
        flushedQueuedMs += chunk.endMs - chunk.startMs;
      }
    }

    this.queuedChunks = [];
    this.playbackCursorMs = nowMs;
    return {
      lastPlayableAudioOffsetMs: Math.round(lastPlayableMs),
      flushedQueuedMs: Math.round(flushedQueuedMs),
    };
  }

  isPlayingAt(nowMs: number): boolean {
    return this.playbackCursorMs > nowMs;
  }

  remainingBufferedMs(nowMs: number): number {
    return Math.max(0, Math.round(this.playbackCursorMs - nowMs));
  }

  finalizePlayedSegments(): TimelineSegment[] {
    for (const chunk of this.queuedChunks) {
      this.playedSegments.push({ channel: "agent", startMs: chunk.startMs, pcm: chunk.pcm });
    }
    this.queuedChunks = [];
    return this.playedSegments;
  }
}
