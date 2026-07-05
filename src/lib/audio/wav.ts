import type { WavBitDepth } from "@/types/preset";

/**
 * Encode an AudioBuffer into a RIFF/WAVE blob.
 * 16/24-bit produce integer PCM (format tag 1), 32-bit produces IEEE float
 * (format tag 3) — the layout Azure/ffmpeg/sox all understand.
 */
export function encodeWav(buffer: AudioBuffer, bitDepth: WavBitDepth): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const isFloat = bitDepth === 32;

  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, isFloat ? 3 : 1, true); // 1 = PCM, 3 = IEEE float
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true); // byte rate
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  for (let frame = 0; frame < numFrames; frame++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = clamp(channels[ch][frame], -1, 1);
      switch (bitDepth) {
        case 16:
          view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
          break;
        case 24: {
          const int = Math.round(sample < 0 ? sample * 0x800000 : sample * 0x7fffff);
          view.setUint8(offset, int & 0xff);
          view.setUint8(offset + 1, (int >> 8) & 0xff);
          view.setUint8(offset + 2, (int >> 16) & 0xff);
          break;
        }
        case 32:
          view.setFloat32(offset, sample, true);
          break;
      }
      offset += bytesPerSample;
    }
  }

  return new Blob([arrayBuffer], { type: "audio/wav" });
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
