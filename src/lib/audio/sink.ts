import { supportsSetSinkId } from "./support";

/**
 * Route an <audio>/<video> element to the given output device.
 * Returns an error message, or null on success (or when deviceId is "default").
 */
export async function applySinkId(el: HTMLMediaElement, deviceId: string): Promise<string | null> {
  if (!deviceId || deviceId === "default") return null;
  if (!supportsSetSinkId()) {
    return "Output device selection (setSinkId) is not supported in this browser.";
  }
  try {
    await (el as HTMLMediaElement & { setSinkId(id: string): Promise<void> }).setSinkId(deviceId);
    return null;
  } catch (err) {
    if (err instanceof DOMException && err.name === "NotAllowedError") {
      return "The browser blocked switching the output device (needs permission).";
    }
    return err instanceof Error ? err.message : String(err);
  }
}
