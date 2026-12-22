/**
 * RecorderPanel — capture constraints, live-track inspection, MediaRecorder
 * controls and the in-memory recordings library.
 */
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";

import { InfoRow, SectionCard, SelectRow, SwitchRow, type SelectOption } from "@/components/controls";
import { RecordControls, RecordingRow } from "@/components/recording";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollArea } from "@/components/ui/scroll-area";
import { LevelMeter } from "@/components/viz/LevelMeter";
import { Oscilloscope } from "@/components/viz/Oscilloscope";

import { useAppStore } from "@/store/useAppStore";
import { audioEngine } from "@/lib/audio/engine";
import { useRecordingSession } from "@/hooks/useRecordingSession";
import { readTrackInfo, type TrackInfo } from "@/lib/audio/constraints";
import {
  getSupportedRecorderMimeTypes,
  guessDefaultMimeType,
  supportsVoiceIsolation,
} from "@/lib/audio/support";
import { formatBytes, formatHz } from "@/lib/format";
import { SAMPLE_RATE_CHOICES } from "@/types/preset";

// ---------------------------------------------------------------------------
// Option lists
// ---------------------------------------------------------------------------

const CHANNEL_OPTIONS: SelectOption[] = [
  { value: "1", label: "1 — Mono" },
  { value: "2", label: "2 — Stereo" },
];

const SAMPLE_SIZE_CHOICES = [8, 16, 24, 32];
const LATENCY_CHOICES = [0.01, 0.02, 0.05, 0.1, 0.25];
const KBPS_CHOICES = [16, 24, 32, 48, 64, 96, 128, 192, 256];
const TIMESLICE_CHOICES = [100, 250, 500, 1000, 5000];

const SOURCE_OPTIONS: SelectOption[] = [
  { value: "raw", label: "Raw — mic stream exactly as captured" },
  { value: "processed", label: "Processed — output of the effect graph" },
];

/** Keep the current (possibly preset-loaded) value selectable even if it is not in our list. */
function withCurrent(options: SelectOption[], current: string): SelectOption[] {
  if (current === "auto" || options.some((o) => o.value === current)) return options;
  return [...options, { value: current, label: `${current} (custom)` }];
}

// ---------------------------------------------------------------------------
// Formatting helpers for track settings / capabilities
// ---------------------------------------------------------------------------

const SETTINGS_ORDER = [
  "sampleRate",
  "sampleSize",
  "channelCount",
  "echoCancellation",
  "noiseSuppression",
  "autoGainControl",
  "voiceIsolation",
  "latency",
  "deviceId",
  "groupId",
];

function settingsOrderIndex(key: string): number {
  const i = SETTINGS_ORDER.indexOf(key);
  return i === -1 ? SETTINGS_ORDER.length : i;
}

function formatPlainValue(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(4);
  return String(value);
}

function formatCapabilityValue(value: unknown): string {
  if (value == null) return "—";
  if (Array.isArray(value)) return value.map(String).join(", ");
  if (typeof value === "object") {
    const v = value as { min?: number; max?: number };
    if (v.min != null || v.max != null) {
      return `${v.min != null ? formatPlainValue(v.min) : "…"} – ${v.max != null ? formatPlainValue(v.max) : "…"}`;
    }
    return JSON.stringify(value);
  }
  return formatPlainValue(value);
}

function TruncatedValue({ text }: { text: string }) {
  return (
    <span className="block max-w-40 truncate sm:max-w-72" title={text}>
      {text}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Capture constraints card
// ---------------------------------------------------------------------------

function CaptureCard() {
  const capture = useAppStore((s) => s.preset.capture);
  const micStream = useAppStore((s) => s.micStream);
  const micBusy = useAppStore((s) => s.micBusy);
  const micError = useAppStore((s) => s.micError);
  const updateCapture = useAppStore((s) => s.updateCapture);
  const startMic = useAppStore((s) => s.startMic);
  const stopMic = useAppStore((s) => s.stopMic);
  const applyCaptureToLiveTrack = useAppStore((s) => s.applyCaptureToLiveTrack);

  const voiceIsolationOk = useMemo(() => supportsVoiceIsolation(), []);

  const sampleRateOptions = useMemo(
    () =>
      withCurrent(
        [
          { value: "auto", label: "Auto (device default)" },
          ...SAMPLE_RATE_CHOICES.map((r) => ({ value: String(r), label: formatHz(r) })),
        ],
        capture.sampleRate == null ? "auto" : String(capture.sampleRate),
      ),
    [capture.sampleRate],
  );

  const sampleSizeOptions = useMemo(
    () =>
      withCurrent(
        [
          { value: "auto", label: "Auto" },
          ...SAMPLE_SIZE_CHOICES.map((b) => ({ value: String(b), label: `${b}-bit` })),
        ],
        capture.sampleSize == null ? "auto" : String(capture.sampleSize),
      ),
    [capture.sampleSize],
  );

  const latencyOptions = useMemo(
    () =>
      withCurrent(
        [
          { value: "auto", label: "Auto" },
          ...LATENCY_CHOICES.map((s) => ({ value: String(s), label: `${Math.round(s * 1000)} ms` })),
        ],
        capture.latency == null ? "auto" : String(capture.latency),
      ),
    [capture.latency],
  );

  const handleApplyLive = async () => {
    const err = await applyCaptureToLiveTrack();
    if (err) {
      toast.error(err);
    } else {
      toast.success("Constraints applied to the live track — compare the Live track card readings.");
    }
  };

  return (
    <SectionCard
      title="Capture constraints"
      description="What we ask getUserMedia for. These are requests, not guarantees — the Live track card shows what the browser actually delivered."
    >
      <SwitchRow
        label="Echo cancellation"
        hint="Removes far-end echo (WebRTC AEC)."
        checked={capture.echoCancellation}
        onCheckedChange={(v) => updateCapture({ echoCancellation: v })}
      />
      <SwitchRow
        label="Noise suppression"
        hint="Suppresses steady background noise."
        checked={capture.noiseSuppression}
        onCheckedChange={(v) => updateCapture({ noiseSuppression: v })}
      />
      <SwitchRow
        label="Auto gain control"
        hint="Automatically levels the input volume."
        checked={capture.autoGainControl}
        onCheckedChange={(v) => updateCapture({ autoGainControl: v })}
      />
      <SwitchRow
        label="Voice isolation"
        hint={
          voiceIsolationOk
            ? "Isolates the primary voice (Chromium-only, needs OS support)."
            : "Not supported by this browser — the constraint would be silently ignored."
        }
        disabled={!voiceIsolationOk}
        checked={capture.voiceIsolation}
        onCheckedChange={(v) => updateCapture({ voiceIsolation: v })}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <SelectRow
          label="Channels"
          value={String(capture.channelCount)}
          options={CHANNEL_OPTIONS}
          onChange={(v) => updateCapture({ channelCount: v === "2" ? 2 : 1 })}
        />
        <SelectRow
          label="Sample rate"
          value={capture.sampleRate == null ? "auto" : String(capture.sampleRate)}
          options={sampleRateOptions}
          onChange={(v) => updateCapture({ sampleRate: v === "auto" ? null : Number(v) })}
        />
        <SelectRow
          label="Sample size"
          value={capture.sampleSize == null ? "auto" : String(capture.sampleSize)}
          options={sampleSizeOptions}
          onChange={(v) => updateCapture({ sampleSize: v === "auto" ? null : Number(v) })}
        />
        <SelectRow
          label="Latency"
          value={capture.latency == null ? "auto" : String(capture.latency)}
          options={latencyOptions}
          onChange={(v) => updateCapture({ latency: v === "auto" ? null : Number(v) })}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!micStream ? (
          <Button onClick={() => void startMic()} disabled={micBusy}>
            {micBusy ? <Loader2 className="animate-spin" /> : <Mic />} Start mic
          </Button>
        ) : (
          <>
            <Button variant="outline" onClick={stopMic}>
              <MicOff /> Stop mic
            </Button>
            <Button variant="outline" onClick={() => void startMic()} disabled={micBusy}>
              {micBusy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Re-acquire with these settings
            </Button>
            <Button variant="secondary" onClick={() => void handleApplyLive()}>
              <Check /> Apply to live track
            </Button>
          </>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        “Apply to live track” calls <code className="font-mono">track.applyConstraints()</code> on the
        running track — instant and prompt-free, but limited to what the current device can morph into.
        “Re-acquire” calls <code className="font-mono">getUserMedia()</code> again for a brand-new track
        (required for device changes and most format changes).
      </p>

      {micError ? (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>Microphone error</AlertTitle>
          <AlertDescription>{micError}</AlertDescription>
        </Alert>
      ) : null}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Live track card
// ---------------------------------------------------------------------------

function LiveTrackCard({ stream }: { stream: MediaStream }) {
  const [info, setInfo] = useState<TrackInfo | null>(null);

  useEffect(() => {
    const read = () => {
      const track = stream.getAudioTracks()[0];
      setInfo(track ? readTrackInfo(track) : null);
    };
    read();
    const id = window.setInterval(read, 1000);
    return () => window.clearInterval(id);
  }, [stream]);

  if (!info) return null;

  const settingEntries = Object.entries(info.settings as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort((a, b) => settingsOrderIndex(a[0]) - settingsOrderIndex(b[0]));

  const capabilityEntries = info.capabilities
    ? Object.entries(info.capabilities as Record<string, unknown>).filter(([, v]) => v !== undefined)
    : null;

  return (
    <SectionCard
      title="Live track"
      description="Ground truth: track.getSettings() reports what the browser ACTUALLY gave you, which can differ from the constraints requested above. Refreshes every second."
      contentClassName="gap-1"
    >
      <InfoRow label="label" value={<TruncatedValue text={info.label || "(unnamed device)"} />} />
      {settingEntries.map(([key, value]) => (
        <InfoRow key={key} label={key} value={<TruncatedValue text={formatPlainValue(value)} />} />
      ))}

      <Collapsible className="mt-2">
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" className="w-full justify-between px-2">
            getCapabilities() ranges
            <ChevronDown />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="grid gap-1 pt-2">
          {capabilityEntries ? (
            capabilityEntries.map(([key, value]) => (
              <InfoRow
                key={key}
                label={key}
                value={<TruncatedValue text={formatCapabilityValue(value)} />}
              />
            ))
          ) : (
            <p className="text-xs text-muted-foreground">
              track.getCapabilities() is not supported in this browser (e.g. Firefox).
            </p>
          )}
        </CollapsibleContent>
      </Collapsible>
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Recorder card
// ---------------------------------------------------------------------------

function RecorderCard() {
  const recorderSettings = useAppStore((s) => s.preset.recorder);
  const contextSettings = useAppStore((s) => s.preset.context);
  const micStream = useAppStore((s) => s.micStream);
  const micBusy = useAppStore((s) => s.micBusy);
  const updateRecorder = useAppStore((s) => s.updateRecorder);
  const startMic = useAppStore((s) => s.startMic);

  const { rec, busyElsewhere, begin, finish } = useRecordingSession("record");
  const recActive = rec.status === "recording" || rec.status === "paused";
  const hasMediaRecorder = typeof MediaRecorder !== "undefined";

  const mimeOptions = useMemo(() => {
    const def = guessDefaultMimeType();
    const opts: SelectOption[] = [
      { value: "auto", label: `Auto (browser default: ${def ?? "unknown"})` },
      ...getSupportedRecorderMimeTypes().map((e) => ({
        value: e.mimeType,
        label: (
          <span>
            {e.label}{" "}
            <span className="font-mono text-xs text-muted-foreground">{e.mimeType}</span>
          </span>
        ),
      })),
    ];
    if (recorderSettings.mimeType !== "auto" && !opts.some((o) => o.value === recorderSettings.mimeType)) {
      opts.push({
        value: recorderSettings.mimeType,
        label: (
          <span className="font-mono text-xs">{recorderSettings.mimeType} (unsupported here)</span>
        ),
      });
    }
    return opts;
  }, [recorderSettings.mimeType]);

  const bitrateOptions = useMemo(
    () =>
      withCurrent(
        [
          { value: "auto", label: "Auto (browser default)" },
          ...KBPS_CHOICES.map((k) => ({ value: String(k), label: `${k} kbps` })),
        ],
        recorderSettings.audioBitsPerSecond == null
          ? "auto"
          : String(Math.round(recorderSettings.audioBitsPerSecond / 1000)),
      ),
    [recorderSettings.audioBitsPerSecond],
  );

  const timesliceOptions = useMemo(
    () =>
      withCurrent(
        [
          { value: "single", label: "Single blob (no timeslice)" },
          ...TIMESLICE_CHOICES.map((ms) => ({ value: String(ms), label: `Every ${ms} ms` })),
        ],
        recorderSettings.timesliceMs == null ? "single" : String(recorderSettings.timesliceMs),
      ),
    [recorderSettings.timesliceMs],
  );

  const handleStart = async () => {
    let stream = micStream;
    if (!stream) {
      stream = await startMic();
      if (!stream) {
        toast.error("Could not start the microphone — see the error in the Capture constraints card.");
        return;
      }
    }

    // The Graph tab may have started recording while the mic prompt was open.
    if (useAppStore.getState().activeRecording) {
      toast.error("Another recording is already running — stop it first.");
      return;
    }

    // Feed the shared engine so the visualizers show the live signal — but only
    // when it would not hijack a source the user picked on the Graph tab, and
    // never with monitoring on, so the mic cannot feed back into the speakers.
    try {
      audioEngine.ensureContext(contextSettings);
      await audioEngine.resume();
      const snap = audioEngine.getSnapshot();
      if (
        recorderSettings.source === "processed" ||
        snap.sourceKind === "none" ||
        snap.sourceKind === "mic"
      ) {
        if (snap.monitor && snap.sourceKind !== "mic") {
          audioEngine.setMonitor(false);
          toast.info("Monitoring was turned off to avoid microphone feedback.");
        }
        audioEngine.connectMicStream(stream);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      if (recorderSettings.source === "processed") return;
    }

    let recordStream: MediaStream;
    if (recorderSettings.source === "processed") {
      const processed = audioEngine.getProcessedStream();
      if (!processed) {
        toast.error("The audio engine has no processed stream — cannot record the effect graph output.");
        return;
      }
      recordStream = processed;
    } else {
      recordStream = stream;
    }

    begin(recordStream, {
      processed: recorderSettings.source === "processed",
      namePrefix: "Recording",
    });
  };

  return (
    <SectionCard
      title="Recorder"
      description="MediaRecorder options — container/codec, target bitrate and chunking. Options are read once, when a recording starts."
    >
      {!hasMediaRecorder ? (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>MediaRecorder is not supported</AlertTitle>
          <AlertDescription>
            This browser cannot record MediaStreams. Everything else in this app still works.
          </AlertDescription>
        </Alert>
      ) : null}

      <SelectRow
        label="Mime type"
        value={recorderSettings.mimeType}
        options={mimeOptions}
        onChange={(v) => updateRecorder({ mimeType: v })}
        disabled={recActive || !hasMediaRecorder}
        hint="Requested container/codec. The badge next to the timer shows the type MediaRecorder actually picked."
      />
      <SelectRow
        label="Audio bitrate"
        value={
          recorderSettings.audioBitsPerSecond == null
            ? "auto"
            : String(Math.round(recorderSettings.audioBitsPerSecond / 1000))
        }
        options={bitrateOptions}
        onChange={(v) => updateRecorder({ audioBitsPerSecond: v === "auto" ? null : Number(v) * 1000 })}
        disabled={recActive || !hasMediaRecorder}
        hint="audioBitsPerSecond is a target for the encoder — lossy codecs may deviate."
      />
      <SelectRow
        label="Timeslice"
        value={recorderSettings.timesliceMs == null ? "single" : String(recorderSettings.timesliceMs)}
        options={timesliceOptions}
        onChange={(v) => updateRecorder({ timesliceMs: v === "single" ? null : Number(v) })}
        disabled={recActive || !hasMediaRecorder}
        hint="With a timeslice, ondataavailable emits a chunk every N ms — the pattern behind streaming uploads (e.g. shipping audio to a speech-recognition server while recording is still in progress)."
      />
      <SelectRow
        label="Source"
        value={recorderSettings.source}
        options={SOURCE_OPTIONS}
        onChange={(v) => updateRecorder({ source: v === "processed" ? "processed" : "raw" })}
        disabled={recActive || !hasMediaRecorder}
        hint="Processed records the mic through the effect chain. To hear yourself, tweak effects while recording or record another source, use the Graph & FX tab."
      />

      <RecordControls
        rec={rec}
        onStart={() => void handleStart()}
        onStop={() => void finish()}
        disabled={!hasMediaRecorder || micBusy || busyElsewhere}
        startLabel={micBusy ? "Starting mic…" : "Record"}
      />
      {busyElsewhere ? (
        <p className="text-xs text-muted-foreground">
          The Graph &amp; FX tab is recording. Stop it there to record here.
        </p>
      ) : null}

      {rec.error ? (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>Recorder error</AlertTitle>
          <AlertDescription>{rec.error}</AlertDescription>
        </Alert>
      ) : null}

      {recActive ? (
        <div className="grid gap-2">
          <LevelMeter className="h-16" />
          <Oscilloscope className="h-24" />
        </div>
      ) : null}

      {recorderSettings.timesliceMs != null && rec.chunks.length > 0 ? (
        <div className="grid gap-1.5">
          <p className="text-xs font-medium">Chunk stream ({rec.chunks.length})</p>
          <ScrollArea className="h-24 rounded-md border">
            <div className="flex flex-wrap gap-1.5 p-2">
              {rec.chunks.map((c) => (
                <Badge key={c.index} variant="outline" className="font-mono">
                  #{c.index + 1} · {formatBytes(c.sizeBytes)} · @{(c.atMs / 1000).toFixed(1)}s
                </Badge>
              ))}
            </div>
          </ScrollArea>
          <p className="text-xs text-muted-foreground">
            Each badge is one ondataavailable event — exactly what you would POST to a server when
            streaming a live recording.
          </p>
        </div>
      ) : null}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Recordings library
// ---------------------------------------------------------------------------

function RecordingsCard() {
  const recordings = useAppStore((s) => s.recordings);

  return (
    <SectionCard
      className="lg:col-span-2"
      title="Recordings"
      description="Everything captured or converted in this session. Blobs live in memory only — they are gone after a page reload, so download what you want to keep."
      action={<Badge variant="secondary">{recordings.length}</Badge>}
    >
      {recordings.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No recordings yet — press Record above. New recordings, converter outputs and imported
          files all land here.
        </p>
      ) : (
        recordings.map((r) => <RecordingRow key={r.id} recording={r} />)
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

export function RecorderPanel() {
  const micStream = useAppStore((s) => s.micStream);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="grid content-start gap-4">
        <CaptureCard />
        {micStream ? <LiveTrackCard stream={micStream} /> : null}
      </div>
      <div className="grid content-start gap-4">
        <RecorderCard />
      </div>
      <RecordingsCard />
    </div>
  );
}
