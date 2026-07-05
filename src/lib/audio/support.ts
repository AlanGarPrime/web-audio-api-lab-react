/** Feature/codec probing — everything the Support panel reports lives here. */

export interface MimeSupportEntry {
  mimeType: string;
  /** Human-readable container/codec description. */
  label: string;
  supported: boolean;
}

const CANDIDATES: Array<{ mimeType: string; label: string }> = [
  { mimeType: "audio/webm", label: "WebM (browser-default codec)" },
  { mimeType: "audio/webm;codecs=opus", label: "WebM / Opus" },
  { mimeType: "audio/webm;codecs=pcm", label: "WebM / PCM (raw)" },
  { mimeType: "audio/ogg", label: "Ogg (browser-default codec)" },
  { mimeType: "audio/ogg;codecs=opus", label: "Ogg / Opus" },
  { mimeType: "audio/ogg;codecs=vorbis", label: "Ogg / Vorbis" },
  { mimeType: "audio/mp4", label: "MP4 (browser-default codec)" },
  { mimeType: "audio/mp4;codecs=mp4a.40.2", label: "MP4 / AAC-LC" },
  { mimeType: "audio/mp4;codecs=opus", label: "MP4 / Opus" },
  { mimeType: "audio/mpeg", label: "MP3" },
  { mimeType: "audio/aac", label: "AAC (ADTS)" },
  { mimeType: "audio/wav", label: "WAV" },
  { mimeType: "audio/flac", label: "FLAC" },
  { mimeType: "audio/3gpp", label: "3GPP (AMR)" },
];

export function probeRecorderMimeTypes(): MimeSupportEntry[] {
  const hasRecorder = typeof MediaRecorder !== "undefined";
  return CANDIDATES.map(({ mimeType, label }) => ({
    mimeType,
    label,
    supported: hasRecorder && MediaRecorder.isTypeSupported(mimeType),
  }));
}

export function getSupportedRecorderMimeTypes(): MimeSupportEntry[] {
  return probeRecorderMimeTypes().filter((e) => e.supported);
}

/** The mime type the browser would pick for `new MediaRecorder(stream)` with no options. */
export function guessDefaultMimeType(): string | null {
  const preferred = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  for (const m of preferred) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) return m;
  }
  const any = getSupportedRecorderMimeTypes();
  return any.length > 0 ? any[0].mimeType : null;
}

export interface FeatureEntry {
  id: string;
  label: string;
  supported: boolean;
  detail?: string;
}

export function probeFeatures(): FeatureEntry[] {
  const secure = typeof window !== "undefined" && window.isSecureContext;
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const supportedConstraints = nav?.mediaDevices?.getSupportedConstraints?.() ?? {};

  const entries: FeatureEntry[] = [
    {
      id: "secure-context",
      label: "Secure context (required for mic access)",
      supported: !!secure,
      detail: secure ? undefined : "getUserMedia only works on https:// or localhost",
    },
    {
      id: "get-user-media",
      label: "navigator.mediaDevices.getUserMedia",
      supported: !!nav?.mediaDevices?.getUserMedia,
    },
    {
      id: "enumerate-devices",
      label: "navigator.mediaDevices.enumerateDevices",
      supported: !!nav?.mediaDevices?.enumerateDevices,
    },
    {
      id: "media-recorder",
      label: "MediaRecorder",
      supported: typeof MediaRecorder !== "undefined",
    },
    {
      id: "set-sink-id",
      label: "HTMLMediaElement.setSinkId (output device selection)",
      supported: typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype,
      detail: "Chromium & Firefox 116+; not in Safari",
    },
    {
      id: "audio-context-sample-rate",
      label: "AudioContext({ sampleRate }) option",
      supported: supportsContextSampleRate(),
    },
    {
      id: "audio-worklet",
      label: "AudioWorklet",
      supported: typeof AudioContext !== "undefined" && "audioWorklet" in AudioContext.prototype,
    },
    {
      id: "media-stream-track-processor",
      label: "MediaStreamTrackProcessor (raw PCM frames)",
      supported: typeof (globalThis as Record<string, unknown>)["MediaStreamTrackProcessor"] !== "undefined",
      detail: "Chromium-only",
    },
    {
      id: "web-codecs-audio",
      label: "WebCodecs AudioEncoder / AudioDecoder",
      supported:
        typeof (globalThis as Record<string, unknown>)["AudioEncoder"] !== "undefined" &&
        typeof (globalThis as Record<string, unknown>)["AudioDecoder"] !== "undefined",
    },
    {
      id: "offline-audio-context",
      label: "OfflineAudioContext (decode / resample)",
      supported: typeof OfflineAudioContext !== "undefined",
    },
  ];

  const constraintKeys: Array<{ key: string; label: string; detail?: string }> = [
    { key: "echoCancellation", label: "Constraint: echoCancellation" },
    { key: "noiseSuppression", label: "Constraint: noiseSuppression" },
    { key: "autoGainControl", label: "Constraint: autoGainControl" },
    { key: "voiceIsolation", label: "Constraint: voiceIsolation", detail: "Chromium-only, needs OS support" },
    { key: "sampleRate", label: "Constraint: sampleRate" },
    { key: "sampleSize", label: "Constraint: sampleSize" },
    { key: "channelCount", label: "Constraint: channelCount" },
    { key: "latency", label: "Constraint: latency" },
    { key: "deviceId", label: "Constraint: deviceId" },
  ];
  for (const { key, label, detail } of constraintKeys) {
    entries.push({
      id: `constraint-${key}`,
      label,
      supported: (supportedConstraints as Record<string, boolean>)[key] === true,
      detail,
    });
  }

  return entries;
}

function supportsContextSampleRate(): boolean {
  if (typeof OfflineAudioContext === "undefined") return false;
  try {
    // Cheap proxy: constructing an offline context at a non-default rate.
    void new OfflineAudioContext(1, 1, 8000);
    return true;
  } catch {
    return false;
  }
}

export function supportsSetSinkId(): boolean {
  return typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
}

export { supportsVoiceIsolation } from "./constraint-support";
