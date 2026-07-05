import type { CaptureSettings } from "@/types/preset";
import { supportsVoiceIsolation } from "./constraint-support";

/** Translate our serializable capture settings into real MediaTrackConstraints. */
export function buildAudioConstraints(c: CaptureSettings): MediaTrackConstraints {
  const constraints: MediaTrackConstraints & Record<string, unknown> = {
    echoCancellation: c.echoCancellation,
    noiseSuppression: c.noiseSuppression,
    autoGainControl: c.autoGainControl,
    channelCount: c.channelCount,
  };
  if (c.deviceId && c.deviceId !== "default") {
    constraints.deviceId = { exact: c.deviceId };
  }
  if (c.sampleRate != null) constraints.sampleRate = { ideal: c.sampleRate };
  if (c.sampleSize != null) constraints.sampleSize = { ideal: c.sampleSize };
  if (c.latency != null) constraints.latency = { ideal: c.latency };
  if (c.voiceIsolation && supportsVoiceIsolation()) {
    constraints["voiceIsolation"] = true;
  }
  return constraints;
}

export async function getMicStream(c: CaptureSettings): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      window.isSecureContext
        ? "getUserMedia is not supported in this browser."
        : "Microphone access requires a secure context (https:// or localhost).",
    );
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: buildAudioConstraints(c) });
  } catch (err) {
    throw new Error(describeGetUserMediaError(err));
  }
}

export interface TrackInfo {
  label: string;
  settings: MediaTrackSettings;
  capabilities: MediaTrackCapabilities | null;
  constraints: MediaTrackConstraints;
}

export function readTrackInfo(track: MediaStreamTrack): TrackInfo {
  return {
    label: track.label,
    settings: track.getSettings(),
    capabilities: typeof track.getCapabilities === "function" ? track.getCapabilities() : null,
    constraints: track.getConstraints(),
  };
}

/** Apply capture settings to an already-live track without re-acquiring it. */
export async function applyCaptureToTrack(
  track: MediaStreamTrack,
  c: CaptureSettings,
): Promise<void> {
  const constraints = buildAudioConstraints(c);
  // deviceId can't change on a live track — switching devices needs a new getUserMedia call.
  delete (constraints as Record<string, unknown>)["deviceId"];
  await track.applyConstraints(constraints);
}

function describeGetUserMediaError(err: unknown): string {
  if (err instanceof DOMException) {
    switch (err.name) {
      case "NotAllowedError":
        return "Microphone access was denied. Allow it in the browser's site permissions and try again.";
      case "NotFoundError":
        return "No microphone found. Plug one in or pick a different input device.";
      case "NotReadableError":
        return "The microphone is busy or unreadable (another app may be using it).";
      case "OverconstrainedError": {
        const c = (err as OverconstrainedError).constraint;
        return `The selected device cannot satisfy the requested constraints${c ? ` (failed on "${c}")` : ""}. Relax sample rate / channel count and retry.`;
      }
      case "SecurityError":
        return "Microphone access is blocked in this context (needs https:// or localhost).";
      default:
        return `${err.name}: ${err.message}`;
    }
  }
  return err instanceof Error ? err.message : String(err);
}
