/**
 * Devices panel — enumerate audio inputs/outputs, pick the capture device for
 * the preset, route playback to an output sink (setSinkId) and test outputs
 * with an offline-rendered beep.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Check, Info, Mic, RefreshCw, ShieldAlert, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/controls";
import { useDevices } from "@/hooks/useDevices";
import type { DeviceEntry } from "@/hooks/useDevices";
import { useAppStore } from "@/store/useAppStore";
import { applySinkId } from "@/lib/audio/sink";
import { supportsSetSinkId } from "@/lib/audio/support";
import { encodeWav } from "@/lib/audio/wav";
import { cn } from "@/lib/utils";

const BEEP_SECONDS = 0.4;
const BEEP_FREQUENCY = 660;
const BEEP_SAMPLE_RATE = 44100;

/** Render a short sine beep entirely offline and encode it as a WAV blob. */
async function renderBeepBlob(): Promise<Blob> {
  if (typeof OfflineAudioContext === "undefined") {
    throw new Error("OfflineAudioContext is not supported in this browser.");
  }
  const ctx = new OfflineAudioContext(1, Math.ceil(BEEP_SAMPLE_RATE * BEEP_SECONDS), BEEP_SAMPLE_RATE);
  const osc = ctx.createOscillator();
  osc.type = "sine";
  osc.frequency.value = BEEP_FREQUENCY;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, 0);
  gain.gain.linearRampToValueAtTime(0.4, 0.02);
  gain.gain.setValueAtTime(0.4, BEEP_SECONDS - 0.08);
  gain.gain.linearRampToValueAtTime(0.0001, BEEP_SECONDS - 0.005);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(0);
  osc.stop(BEEP_SECONDS);
  const rendered = await ctx.startRendering();
  return encodeWav(rendered, 16);
}

function shortDeviceId(deviceId: string): string {
  if (!deviceId) return "(empty id)";
  return deviceId.length > 12 ? `${deviceId.slice(0, 12)}…` : deviceId;
}

function isVirtualDefault(deviceId: string): boolean {
  return deviceId === "default" || deviceId === "communications";
}

/** Prepend a synthetic "default" entry when the browser does not expose one. */
function withDefaultChoice(devices: DeviceEntry[], kind: MediaDeviceKind): DeviceEntry[] {
  if (devices.some((d) => d.deviceId === "default")) return devices;
  return [
    {
      deviceId: "default",
      label: kind === "audioinput" ? "Browser default microphone" : "Browser default output",
      kind,
      groupId: "",
    },
    ...devices,
  ];
}

interface DeviceRowProps {
  entry: DeviceEntry;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  /** Rendered after the badges, outside the clickable area (e.g. a Test button). */
  trailing?: ReactNode;
}

function DeviceRow({ entry, selected, disabled, onSelect, trailing }: DeviceRowProps) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg border p-2 transition-colors",
        selected ? "border-primary/40 bg-muted/60" : "border-border",
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        disabled={disabled}
        aria-pressed={selected}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className="flex size-5 shrink-0 items-center justify-center">
          {selected ? (
            <Check className="size-4 text-primary" aria-hidden />
          ) : (
            <span className="size-1.5 rounded-full bg-border" aria-hidden />
          )}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm">{entry.label}</span>
          <span className="block font-mono text-xs text-muted-foreground">
            {shortDeviceId(entry.deviceId)}
          </span>
        </span>
      </button>
      {isVirtualDefault(entry.deviceId) ? (
        <Badge variant="secondary">{entry.deviceId === "communications" ? "Comms default" : "Default"}</Badge>
      ) : null}
      {trailing}
    </div>
  );
}

export function DevicesPanel() {
  const { inputs, outputs, hasLabels, permission, loading, error, refresh, requestPermission } =
    useDevices();

  const captureDeviceId = useAppStore((s) => s.preset.capture.deviceId);
  const updateCapture = useAppStore((s) => s.updateCapture);
  const outputDeviceId = useAppStore((s) => s.outputDeviceId);
  const setOutputDeviceId = useAppStore((s) => s.setOutputDeviceId);

  const sinkSupported = supportsSetSinkId();

  const [testingId, setTestingId] = useState<string | null>(null);
  /** Audio elements from in-flight test beeps → their object URLs (for unmount cleanup). */
  const activeTestsRef = useRef<Map<HTMLAudioElement, string>>(new Map());

  useEffect(() => {
    const map = activeTestsRef.current;
    return () => {
      for (const [audio, url] of map) {
        audio.pause();
        URL.revokeObjectURL(url);
      }
      map.clear();
    };
  }, []);

  const inputChoices = useMemo(() => withDefaultChoice(inputs, "audioinput"), [inputs]);
  const outputChoices = useMemo(() => withDefaultChoice(outputs, "audiooutput"), [outputs]);

  const testOutput = useCallback((entry: DeviceEntry) => {
    const { deviceId, label } = entry;
    setTestingId(deviceId);
    void (async () => {
      let url: string | null = null;
      let audio: HTMLAudioElement | null = null;
      try {
        const blob = await renderBeepBlob();
        url = URL.createObjectURL(blob);
        audio = new Audio(url);
        activeTestsRef.current.set(audio, url);
        const sinkError = await applySinkId(audio, deviceId);
        if (sinkError) throw new Error(sinkError);
        const cleanup = () => {
          if (!audio) return;
          const storedUrl = activeTestsRef.current.get(audio);
          if (storedUrl) {
            activeTestsRef.current.delete(audio);
            URL.revokeObjectURL(storedUrl);
          }
          setTestingId((prev) => (prev === deviceId ? null : prev));
        };
        audio.addEventListener("ended", cleanup, { once: true });
        audio.addEventListener("error", cleanup, { once: true });
        await audio.play();
      } catch (err) {
        if (audio) {
          activeTestsRef.current.delete(audio);
          audio.pause();
        }
        if (url) URL.revokeObjectURL(url);
        setTestingId((prev) => (prev === deviceId ? null : prev));
        toast.error(`Test beep failed for "${label}"`, {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    })();
  }, []);

  return (
    <div className="grid gap-4">
      {!hasLabels ? (
        <Alert>
          <ShieldAlert />
          <AlertTitle>Device labels are hidden</AlertTitle>
          <AlertDescription>
            Browsers hide device names (and often whole entries) until this origin has been granted
            microphone access at least once — a fingerprinting protection. Grant access to see real
            labels; the track is stopped immediately afterwards.
          </AlertDescription>
          <AlertAction>
            <Button size="sm" onClick={() => void requestPermission()}>
              Grant access
            </Button>
          </AlertAction>
        </Alert>
      ) : null}

      {error ? (
        <Alert variant="destructive">
          <ShieldAlert />
          <AlertTitle>Device enumeration problem</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={cn(loading && "animate-spin")} />
          Refresh
        </Button>
        <Badge variant="secondary">
          <Mic />
          {inputs.length} input{inputs.length === 1 ? "" : "s"}
        </Badge>
        <Badge variant="secondary">
          <Volume2 />
          {outputs.length} output{outputs.length === 1 ? "" : "s"}
        </Badge>
        <Badge variant="outline">permission: {permission}</Badge>
        <p className="text-xs text-muted-foreground">
          The list also refreshes automatically when devices are plugged in or removed
          (<span className="font-mono">devicechange</span>).
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard
          title="Inputs"
          description="Microphone used for capture. The choice is stored in the preset and applies the next time the mic is (re)started."
          contentClassName="gap-2"
        >
          {inputChoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No audio input devices found.</p>
          ) : (
            inputChoices.map((entry, index) => (
              <DeviceRow
                key={`${entry.deviceId}-${entry.groupId}-${index}`}
                entry={entry}
                selected={captureDeviceId === entry.deviceId}
                onSelect={() => updateCapture({ deviceId: entry.deviceId })}
              />
            ))
          )}
        </SectionCard>

        <SectionCard
          title="Outputs"
          description="Playback sink applied to <audio> elements across the app via setSinkId."
          contentClassName="gap-2"
        >
          {!sinkSupported ? (
            <Alert>
              <Info />
              <AlertTitle>Output switching unavailable</AlertTitle>
              <AlertDescription>
                This browser does not implement <span className="font-mono">setSinkId</span> (Safari
                does not), so playback always uses the system default output. Test beeps still play
                on the default device.
              </AlertDescription>
            </Alert>
          ) : null}
          {outputChoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No audio output devices listed. Some browsers only expose outputs after microphone
              permission is granted.
            </p>
          ) : (
            outputChoices.map((entry, index) => {
              const isDefault = entry.deviceId === "default";
              const rowDisabled = !sinkSupported && !isDefault;
              return (
                <DeviceRow
                  key={`${entry.deviceId}-${entry.groupId}-${index}`}
                  entry={entry}
                  selected={outputDeviceId === entry.deviceId}
                  disabled={rowDisabled}
                  onSelect={() => setOutputDeviceId(entry.deviceId)}
                  trailing={
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={rowDisabled || testingId !== null}
                      onClick={() => testOutput(entry)}
                    >
                      <Volume2 />
                      {testingId === entry.deviceId ? "Playing…" : "Test"}
                    </Button>
                  }
                />
              );
            })
          )}
          <p className="text-xs text-muted-foreground">
            “Test” renders a {BEEP_SECONDS * 1000} ms {BEEP_FREQUENCY} Hz sine offline
            (OfflineAudioContext → WAV) and plays it through the chosen sink.
          </p>
        </SectionCard>
      </div>

      <SectionCard
        title="About device ids"
        description="What enumerateDevices actually gives you."
        contentClassName="gap-2"
      >
        <ul className="grid list-disc gap-1.5 pl-5 text-sm text-muted-foreground">
          <li>
            <span className="font-mono text-xs">"default"</span> and{" "}
            <span className="font-mono text-xs">"communications"</span> (Windows/Chromium) are
            virtual ids that track the OS default and the OS communications device — they follow
            whatever the system settings point at, so they can change hardware without your code
            noticing.
          </li>
          <li>
            All other ids are random opaque strings generated per origin: the same physical
            microphone gets a different id on every website, and clearing site data re-randomizes
            them. Never hard-code them — persist them only as a per-user preference for your own
            origin.
          </li>
          <li>
            Labels (and in some browsers the full device list) stay empty until the user grants
            microphone permission, so sites cannot fingerprint your hardware setup silently.
          </li>
          <li>
            Devices sharing a <span className="font-mono text-xs">groupId</span> belong to the same
            physical unit (e.g. a headset's mic and speakers).
          </li>
        </ul>
      </SectionCard>
    </div>
  );
}
