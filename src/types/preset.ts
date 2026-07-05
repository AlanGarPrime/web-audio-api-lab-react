/**
 * The preset is the central artifact of this app: every knob in the UI edits
 * one of these fields, and the whole object can be exported as JSON and reused
 * in other projects (e.g. capture settings for a voice recorder that feeds a
 * speech-to-text service).
 */

export interface CaptureSettings {
  /** "default" lets the browser pick; otherwise a MediaDeviceInfo.deviceId. */
  deviceId: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  /** Chrome-only constraint; silently ignored where unsupported. */
  voiceIsolation: boolean;
  channelCount: 1 | 2;
  /** null = let the browser/device decide. */
  sampleRate: number | null;
  /** Bits per sample hint (e.g. 16). null = default. */
  sampleSize: number | null;
  /** Requested capture latency in seconds. null = default. */
  latency: number | null;
}

export interface RecorderSettings {
  /** A concrete mime type ("audio/webm;codecs=opus") or "auto" for browser default. */
  mimeType: string;
  /** Target encoder bitrate in bits per second. null = browser default. */
  audioBitsPerSecond: number | null;
  /** If set, MediaRecorder emits a chunk every N ms; null = single blob on stop. */
  timesliceMs: number | null;
  /** "raw" records the mic stream as-is; "processed" records the output of the effect graph. */
  source: "raw" | "processed";
}

export type LatencyHintChoice = "interactive" | "balanced" | "playback" | "custom";

export interface ContextSettings {
  /** null = device default sample rate. */
  sampleRate: number | null;
  latencyHint: LatencyHintChoice;
  /** Used only when latencyHint === "custom" (seconds). */
  customLatencySeconds: number;
}

export interface GainSettings {
  enabled: boolean;
  /** Linear gain, 0..4. */
  gain: number;
}

export interface BiquadSettings {
  enabled: boolean;
  type: BiquadFilterType;
  /** Hz */
  frequency: number;
  q: number;
  /** dB — only used by lowshelf/highshelf/peaking. */
  gain: number;
  /** Cents */
  detune: number;
}

export interface CompressorSettings {
  enabled: boolean;
  /** dB */
  threshold: number;
  /** dB */
  knee: number;
  ratio: number;
  /** seconds */
  attack: number;
  /** seconds */
  release: number;
}

export interface PannerSettings {
  enabled: boolean;
  /** -1 (left) .. 1 (right) */
  pan: number;
}

export interface DelaySettings {
  enabled: boolean;
  /** seconds, 0..5 */
  delayTime: number;
  /** 0..0.95 */
  feedback: number;
  /** wet/dry mix, 0..1 */
  mix: number;
}

export interface DistortionSettings {
  enabled: boolean;
  /** Curve steepness, 0..100. */
  amount: number;
  oversample: OverSampleType;
}

export interface AnalyserSettings {
  /** Power of two, 32..32768. */
  fftSize: number;
  /** 0..1 */
  smoothingTimeConstant: number;
  /** dB */
  minDecibels: number;
  /** dB */
  maxDecibels: number;
}

/**
 * Effect chain — fixed processing order:
 * source → gain → biquad → compressor → distortion → delay → panner → analyser → output
 */
export interface GraphSettings {
  gain: GainSettings;
  biquad: BiquadSettings;
  compressor: CompressorSettings;
  distortion: DistortionSettings;
  delay: DelaySettings;
  panner: PannerSettings;
  analyser: AnalyserSettings;
}

export type ExportFormat = "wav" | "mp3";
export type WavBitDepth = 16 | 24 | 32;

export interface ConversionSettings {
  format: ExportFormat;
  /** Target sample rate in Hz (resampled via OfflineAudioContext). */
  sampleRate: number;
  channels: 1 | 2;
  /** 32 means IEEE float32; 16/24 are integer PCM. Only used for WAV. */
  wavBitDepth: WavBitDepth;
  /** Only used for MP3. Valid range depends on sample rate (MPEG version). */
  mp3BitrateKbps: number;
}

export interface AudioPreset {
  name: string;
  version: 1;
  /** ISO timestamp, stamped on export. */
  createdAt?: string;
  notes?: string;
  capture: CaptureSettings;
  recorder: RecorderSettings;
  context: ContextSettings;
  graph: GraphSettings;
  conversion: ConversionSettings;
}

export const SAMPLE_RATE_CHOICES = [8000, 11025, 16000, 22050, 24000, 32000, 44100, 48000] as const;

export const FFT_SIZE_CHOICES = [32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768] as const;

export const BIQUAD_TYPES: BiquadFilterType[] = [
  "lowpass",
  "highpass",
  "bandpass",
  "lowshelf",
  "highshelf",
  "peaking",
  "notch",
  "allpass",
];

/** MP3 bitrates valid for a given target sample rate (constrained by MPEG version). */
export function mp3BitratesFor(sampleRate: number): number[] {
  if (sampleRate >= 32000) {
    // MPEG-1 Layer III
    return [64, 96, 128, 160, 192, 224, 256, 320];
  }
  if (sampleRate >= 16000) {
    // MPEG-2 Layer III
    return [32, 48, 64, 96, 128, 160];
  }
  // MPEG-2.5 Layer III (8000 / 11025 / 12000 Hz)
  return [16, 24, 32, 48, 64];
}

export function makeDefaultPreset(): AudioPreset {
  return {
    name: "Untitled preset",
    version: 1,
    capture: {
      deviceId: "default",
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      voiceIsolation: false,
      channelCount: 1,
      sampleRate: null,
      sampleSize: null,
      latency: null,
    },
    recorder: {
      mimeType: "auto",
      audioBitsPerSecond: null,
      timesliceMs: null,
      source: "raw",
    },
    context: {
      sampleRate: null,
      latencyHint: "interactive",
      customLatencySeconds: 0.02,
    },
    graph: {
      gain: { enabled: false, gain: 1 },
      biquad: { enabled: false, type: "lowpass", frequency: 2000, q: 1, gain: 0, detune: 0 },
      compressor: { enabled: false, threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 },
      distortion: { enabled: false, amount: 20, oversample: "4x" },
      delay: { enabled: false, delayTime: 0.25, feedback: 0.3, mix: 0.5 },
      panner: { enabled: false, pan: 0 },
      analyser: { fftSize: 2048, smoothingTimeConstant: 0.8, minDecibels: -90, maxDecibels: -10 },
    },
    conversion: {
      format: "wav",
      sampleRate: 16000,
      channels: 1,
      wavBitDepth: 16,
      mp3BitrateKbps: 128,
    },
  };
}

export interface BuiltinPreset {
  id: string;
  description: string;
  preset: AudioPreset;
}

export const BUILTIN_PRESETS: BuiltinPreset[] = [
  {
    id: "azure-speech-16k",
    description: "Speech-to-text pipelines (Azure Speech, Whisper): cleaned-up mono capture converted to 16 kHz 16-bit PCM WAV.",
    preset: {
      ...makeDefaultPreset(),
      name: "Azure Speech — 16 kHz mono WAV",
      capture: {
        deviceId: "default",
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        voiceIsolation: false,
        channelCount: 1,
        sampleRate: 16000,
        sampleSize: 16,
        latency: null,
      },
      conversion: { format: "wav", sampleRate: 16000, channels: 1, wavBitDepth: 16, mp3BitrateKbps: 64 },
    },
  },
  {
    id: "speech-opus-chunks",
    description: "Streaming speech recorder: compact Opus chunks every second, later stitched and converted to WAV for analysis.",
    preset: {
      ...makeDefaultPreset(),
      name: "Streaming speech — Opus 32 kbps chunks",
      recorder: {
        mimeType: "audio/webm;codecs=opus",
        audioBitsPerSecond: 32000,
        timesliceMs: 1000,
        source: "raw",
      },
      conversion: { format: "wav", sampleRate: 16000, channels: 1, wavBitDepth: 16, mp3BitrateKbps: 64 },
    },
  },
  {
    id: "hifi-48k",
    description: "Untouched hi-fi capture: all browser processing off, 48 kHz stereo, exported as 24-bit WAV.",
    preset: {
      ...makeDefaultPreset(),
      name: "Hi-Fi capture — 48 kHz stereo",
      capture: {
        deviceId: "default",
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        voiceIsolation: false,
        channelCount: 2,
        sampleRate: 48000,
        sampleSize: null,
        latency: null,
      },
      context: { sampleRate: 48000, latencyHint: "playback", customLatencySeconds: 0.02 },
      conversion: { format: "wav", sampleRate: 48000, channels: 2, wavBitDepth: 24, mp3BitrateKbps: 320 },
    },
  },
  {
    id: "podcast-mp3",
    description: "Voice-first podcast: denoised mono capture with a gentle compressor, exported as 44.1 kHz MP3.",
    preset: (() => {
      const p = makeDefaultPreset();
      return {
        ...p,
        name: "Podcast voice — MP3 128 kbps",
        graph: {
          ...p.graph,
          compressor: { enabled: true, threshold: -28, knee: 24, ratio: 4, attack: 0.005, release: 0.2 },
        },
        conversion: { format: "mp3" as const, sampleRate: 44100, channels: 1 as const, wavBitDepth: 16 as const, mp3BitrateKbps: 128 },
      };
    })(),
  },
];
