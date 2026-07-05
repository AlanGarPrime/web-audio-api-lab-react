import { useCallback, useEffect, useState } from "react";

export interface DeviceEntry {
  deviceId: string;
  label: string;
  kind: MediaDeviceKind;
  groupId: string;
}

export interface DevicesState {
  inputs: DeviceEntry[];
  outputs: DeviceEntry[];
  /** Labels are empty until the user grants mic permission at least once. */
  hasLabels: boolean;
  permission: PermissionState | "unknown";
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  /** Ask for mic access once (then immediately stop the track) so labels appear. */
  requestPermission: () => Promise<void>;
}

export function useDevices(): DevicesState {
  const [inputs, setInputs] = useState<DeviceEntry[]>([]);
  const [outputs, setOutputs] = useState<DeviceEntry[]>([]);
  const [hasLabels, setHasLabels] = useState(false);
  const [permission, setPermission] = useState<PermissionState | "unknown">("unknown");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setError("enumerateDevices is not supported in this browser.");
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioIn: DeviceEntry[] = [];
      const audioOut: DeviceEntry[] = [];
      let labelled = false;
      devices.forEach((d, index) => {
        if (d.kind !== "audioinput" && d.kind !== "audiooutput") return;
        if (d.label) labelled = true;
        const entry: DeviceEntry = {
          deviceId: d.deviceId,
          label:
            d.label ||
            (d.kind === "audioinput" ? `Microphone ${index + 1}` : `Speaker ${index + 1}`),
          kind: d.kind,
          groupId: d.groupId,
        };
        (d.kind === "audioinput" ? audioIn : audioOut).push(entry);
      });
      setInputs(audioIn);
      setOutputs(audioOut);
      setHasLabels(labelled);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  const requestPermission = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) track.stop();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    await refresh();
  }, [refresh]);

  useEffect(() => {
    void refresh();
    const target = navigator.mediaDevices;
    if (!target) return;
    const onChange = () => void refresh();
    target.addEventListener("devicechange", onChange);
    return () => target.removeEventListener("devicechange", onChange);
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    let status: PermissionStatus | null = null;
    const onChange = () => {
      if (status && !cancelled) {
        setPermission(status.state);
        void refresh();
      }
    };
    navigator.permissions
      ?.query({ name: "microphone" as PermissionName })
      .then((s) => {
        if (cancelled) return;
        status = s;
        setPermission(s.state);
        s.addEventListener("change", onChange);
      })
      .catch(() => {
        // Permissions API may not know "microphone" (Firefox) — stay "unknown".
      });
    return () => {
      cancelled = true;
      status?.removeEventListener("change", onChange);
    };
  }, [refresh]);

  return { inputs, outputs, hasLabels, permission, loading, error, refresh, requestPermission };
}
