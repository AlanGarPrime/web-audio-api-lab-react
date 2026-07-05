/**
 * Decoding + resampling helpers.
 *
 * Note on decodeAudioData: the browser always resamples the decoded audio to
 * the sample rate of the context that decodes it — the container's original
 * rate is not exposed by the API. We therefore decode at a fixed high rate
 * and treat resampling as an explicit, user-visible step.
 */

export const DECODE_SAMPLE_RATE = 48000;

export interface DecodedAudio {
  buffer: AudioBuffer;
  durationSeconds: number;
  numberOfChannels: number;
  sampleRate: number;
}

/** Decode any browser-supported container/codec (webm/opus, ogg, mp4/aac, wav, mp3, flac…). */
export async function decodeAudioBlob(
  blob: Blob,
  sampleRate: number = DECODE_SAMPLE_RATE,
): Promise<DecodedAudio> {
  const arrayBuffer = await blob.arrayBuffer();
  if (arrayBuffer.byteLength === 0) {
    throw new Error("The file is empty.");
  }
  // A 1-frame OfflineAudioContext is enough — we only use its decoder.
  const ctx = new OfflineAudioContext(2, 1, sampleRate);
  let buffer: AudioBuffer;
  try {
    buffer = await ctx.decodeAudioData(arrayBuffer);
  } catch (err) {
    throw new Error(
      `The browser could not decode this audio (${describeError(err)}). ` +
        "The container or codec is probably not supported by this browser.",
    );
  }
  return {
    buffer,
    durationSeconds: buffer.duration,
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
  };
}

/**
 * Resample and/or remix an AudioBuffer with an OfflineAudioContext.
 * Channel up/downmix uses the Web Audio "speakers" rules
 * (stereo→mono averages both channels; mono→stereo duplicates).
 */
export async function resampleBuffer(
  buffer: AudioBuffer,
  targetSampleRate: number,
  targetChannels: 1 | 2,
): Promise<AudioBuffer> {
  if (buffer.sampleRate === targetSampleRate && buffer.numberOfChannels === targetChannels) {
    return buffer;
  }
  const frameCount = Math.max(1, Math.ceil(buffer.duration * targetSampleRate));
  const ctx = new OfflineAudioContext(targetChannels, frameCount, targetSampleRate);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  // Force explicit mixing at the destination input.
  ctx.destination.channelCount = targetChannels;
  ctx.destination.channelCountMode = "explicit";
  ctx.destination.channelInterpretation = "speakers";
  source.connect(ctx.destination);
  source.start(0);
  return ctx.startRendering();
}

/** Duration of an encoded blob in milliseconds (decodes it — accurate even for WebM chunks without a duration header). */
export async function getBlobDurationMs(blob: Blob): Promise<number | null> {
  try {
    const { durationSeconds } = await decodeAudioBlob(blob);
    return Math.round(durationSeconds * 1000);
  } catch {
    return null;
  }
}

/** Concatenate several encoded chunks of the SAME recording into one playable blob. */
export function concatChunks(chunks: Blob[], mimeType: string): Blob {
  return new Blob(chunks, { type: mimeType || "application/octet-stream" });
}

function describeError(err: unknown): string {
  if (err instanceof DOMException) return `${err.name}: ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}
