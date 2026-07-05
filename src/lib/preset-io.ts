import type { AudioPreset } from "@/types/preset";
import {
  BIQUAD_TYPES,
  FFT_SIZE_CHOICES,
  SAMPLE_RATE_CHOICES,
  makeDefaultPreset,
  mp3BitratesFor,
} from "@/types/preset";

/**
 * Preset import/export. Exported files are plain JSON so they can be consumed
 * by other projects (or handed to a backend). Import is forgiving: unknown
 * fields are dropped, missing fields fall back to defaults, and every applied
 * fallback is reported as a warning.
 */

export function serializePreset(preset: AudioPreset): string {
  const stamped: AudioPreset = { ...preset, createdAt: new Date().toISOString() };
  return JSON.stringify(stamped, null, 2);
}

export interface ParseResult {
  ok: boolean;
  preset: AudioPreset | null;
  warnings: string[];
  error?: string;
}

export function parsePresetJson(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return {
      ok: false,
      preset: null,
      warnings: [],
      error: `Not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, preset: null, warnings: [], error: "Preset must be a JSON object." };
  }

  const source = raw as Record<string, unknown>;
  const warnings: string[] = [];
  const defaults = makeDefaultPreset();

  const version = source["version"];
  if (version !== undefined && version !== 1) {
    warnings.push(`Unknown preset version ${JSON.stringify(version)} — parsed as version 1.`);
  }

  const preset: AudioPreset = {
    name: typeof source["name"] === "string" && source["name"].trim() ? (source["name"] as string) : defaults.name,
    version: 1,
    notes: typeof source["notes"] === "string" ? (source["notes"] as string) : undefined,
    createdAt: typeof source["createdAt"] === "string" ? (source["createdAt"] as string) : undefined,
    capture: mergeSection("capture", source["capture"], defaults.capture, warnings),
    recorder: mergeSection("recorder", source["recorder"], defaults.recorder, warnings),
    context: mergeSection("context", source["context"], defaults.context, warnings),
    graph: {
      gain: mergeSection("graph.gain", pick(source, "graph", "gain"), defaults.graph.gain, warnings),
      biquad: mergeSection("graph.biquad", pick(source, "graph", "biquad"), defaults.graph.biquad, warnings),
      compressor: mergeSection("graph.compressor", pick(source, "graph", "compressor"), defaults.graph.compressor, warnings),
      distortion: mergeSection("graph.distortion", pick(source, "graph", "distortion"), defaults.graph.distortion, warnings),
      delay: mergeSection("graph.delay", pick(source, "graph", "delay"), defaults.graph.delay, warnings),
      panner: mergeSection("graph.panner", pick(source, "graph", "panner"), defaults.graph.panner, warnings),
      analyser: mergeSection("graph.analyser", pick(source, "graph", "analyser"), defaults.graph.analyser, warnings),
    },
    conversion: mergeSection("conversion", source["conversion"], defaults.conversion, warnings),
  };

  // mergeSection only checks primitive types; choice/enum fields also need to
  // be one of the values the app (and the underlying Web Audio / MPEG specs)
  // actually supports, otherwise imports can break the engine or the encoders.
  preset.capture.channelCount = coerceChoice("capture.channelCount", preset.capture.channelCount, [1, 2], defaults.capture.channelCount, warnings);
  preset.recorder.source = coerceChoice("recorder.source", preset.recorder.source, ["raw", "processed"], defaults.recorder.source, warnings);
  preset.context.latencyHint = coerceChoice("context.latencyHint", preset.context.latencyHint, ["interactive", "balanced", "playback", "custom"], defaults.context.latencyHint, warnings);
  if (preset.context.sampleRate !== null && !(SAMPLE_RATE_CHOICES as readonly number[]).includes(preset.context.sampleRate)) {
    warnings.push(`"context.sampleRate" value ${JSON.stringify(preset.context.sampleRate)} is not supported — default kept.`);
    preset.context.sampleRate = defaults.context.sampleRate;
  }
  preset.graph.biquad.type = coerceChoice("graph.biquad.type", preset.graph.biquad.type, BIQUAD_TYPES, defaults.graph.biquad.type, warnings);
  preset.graph.distortion.oversample = coerceChoice("graph.distortion.oversample", preset.graph.distortion.oversample, ["none", "2x", "4x"], defaults.graph.distortion.oversample, warnings);
  preset.graph.analyser.fftSize = coerceChoice("graph.analyser.fftSize", preset.graph.analyser.fftSize, FFT_SIZE_CHOICES as readonly number[], defaults.graph.analyser.fftSize, warnings);
  preset.conversion.format = coerceChoice("conversion.format", preset.conversion.format, ["wav", "mp3"], defaults.conversion.format, warnings);
  preset.conversion.channels = coerceChoice("conversion.channels", preset.conversion.channels, [1, 2], defaults.conversion.channels, warnings);
  preset.conversion.wavBitDepth = coerceChoice("conversion.wavBitDepth", preset.conversion.wavBitDepth, [16, 24, 32], defaults.conversion.wavBitDepth, warnings);
  if (!(SAMPLE_RATE_CHOICES as readonly number[]).includes(preset.conversion.sampleRate)) {
    const nearest = nearestIn(SAMPLE_RATE_CHOICES as readonly number[], preset.conversion.sampleRate);
    warnings.push(`"conversion.sampleRate" value ${JSON.stringify(preset.conversion.sampleRate)} is not supported — ${nearest} used.`);
    preset.conversion.sampleRate = nearest;
  }
  const bitrates = mp3BitratesFor(preset.conversion.sampleRate);
  if (!bitrates.includes(preset.conversion.mp3BitrateKbps)) {
    const nearest = nearestIn(bitrates, preset.conversion.mp3BitrateKbps);
    warnings.push(`"conversion.mp3BitrateKbps" value ${JSON.stringify(preset.conversion.mp3BitrateKbps)} is invalid at ${preset.conversion.sampleRate} Hz — ${nearest} used.`);
    preset.conversion.mp3BitrateKbps = nearest;
  }

  return { ok: true, preset, warnings };
}

/** Keep `value` only when it is one of the app's supported choices. */
function coerceChoice<T>(label: string, value: T, allowed: readonly T[], fallback: T, warnings: string[]): T {
  if (allowed.includes(value)) return value;
  warnings.push(`"${label}" value ${JSON.stringify(value)} is not supported — default kept.`);
  return fallback;
}

function nearestIn(allowed: readonly number[], value: number): number {
  return allowed.reduce((best, v) => (Math.abs(v - value) < Math.abs(best - value) ? v : best));
}

function pick(source: Record<string, unknown>, ...path: string[]): unknown {
  let current: unknown = source;
  for (const key of path) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/**
 * Copy known keys from `raw` over `defaults`, keeping a value only when its
 * type matches the default's type (null-able fields accept number|null).
 */
function mergeSection<T extends object>(
  label: string,
  raw: unknown,
  defaults: T,
  warnings: string[],
): T {
  const result = { ...defaults };
  if (raw === undefined) {
    warnings.push(`Section "${label}" missing — defaults applied.`);
    return result;
  }
  if (typeof raw !== "object" || raw === null) {
    warnings.push(`Section "${label}" is not an object — defaults applied.`);
    return result;
  }
  const rec = raw as Record<string, unknown>;
  for (const key of Object.keys(defaults) as Array<keyof T>) {
    const incoming = rec[key as string];
    if (incoming === undefined) continue;
    const defaultValue = result[key];
    const accepts =
      incoming === null
        ? defaultValue === null // only null-able fields (which all default to null) accept null
        : defaultValue === null
          ? typeof incoming === "number"
          : typeof incoming === typeof defaultValue;
    if (accepts) {
      result[key] = incoming as T[keyof T];
    } else {
      warnings.push(`"${label}.${String(key)}" has unexpected type — default kept.`);
    }
  }
  return result;
}
