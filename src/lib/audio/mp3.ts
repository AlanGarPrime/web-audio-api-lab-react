import { Mp3Encoder } from "@breezystack/lamejs";

const BLOCK_SIZE = 1152; // one MPEG audio frame

/**
 * Encode an AudioBuffer into an MP3 blob with lamejs.
 * Supported sample rates follow the MPEG spec:
 *   MPEG-1  — 32000 / 44100 / 48000 Hz
 *   MPEG-2  — 16000 / 22050 / 24000 Hz
 *   MPEG-2.5 — 8000 / 11025 / 12000 Hz
 * Resample the buffer to one of these BEFORE calling (see decode.ts).
 * Buffers with more than 2 channels must be downmixed first.
 */
export function encodeMp3(buffer: AudioBuffer, bitrateKbps: number): Blob {
  const channels = Math.min(buffer.numberOfChannels, 2) as 1 | 2;
  const encoder = new Mp3Encoder(channels, buffer.sampleRate, bitrateKbps);

  const left = floatTo16(buffer.getChannelData(0));
  const right = channels === 2 ? floatTo16(buffer.getChannelData(1)) : null;

  const parts: Uint8Array[] = [];
  for (let i = 0; i < left.length; i += BLOCK_SIZE) {
    const leftChunk = left.subarray(i, i + BLOCK_SIZE);
    const chunk = right
      ? encoder.encodeBuffer(leftChunk, right.subarray(i, i + BLOCK_SIZE))
      : encoder.encodeBuffer(leftChunk);
    if (chunk.length > 0) parts.push(chunk);
  }
  const tail = encoder.flush();
  if (tail.length > 0) parts.push(tail);

  return new Blob(parts as BlobPart[], { type: "audio/mpeg" });
}

export const MP3_SAMPLE_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];

export function isMp3SampleRate(rate: number): boolean {
  return MP3_SAMPLE_RATES.includes(rate);
}

/** Nearest MPEG-legal sample rate for a requested one. */
export function nearestMp3SampleRate(rate: number): number {
  return MP3_SAMPLE_RATES.reduce((best, candidate) =>
    Math.abs(candidate - rate) < Math.abs(best - rate) ? candidate : best,
  );
}

function floatTo16(data: Float32Array): Int16Array {
  const out = new Int16Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const s = Math.min(1, Math.max(-1, data[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}
