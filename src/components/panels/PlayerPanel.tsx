/**
 * PlayerPanel — file/recording playback with a wavesurfer.js v7 waveform,
 * playback-rate / zoom / normalize options, output-device routing and an
 * optional "route through the effect graph" mode (createMediaElementSource).
 *
 * Element-capture caveat (Chromium): once an <audio> element has been captured
 * by the graph it can never be un-captured, so disabling routing (or losing
 * the AudioContext) destroys the WaveSurfer instance and rebuilds it with a
 * fresh media element, then reloads the current source.
 */
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import WaveSurfer from "wavesurfer.js";
import { toast } from "sonner";
import {
  CircleAlert,
  FastForward,
  Info,
  Loader2,
  Pause,
  Play,
  Rewind,
  Square,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { InfoRow, ParamSlider, SectionCard, SelectRow, SwitchRow } from "@/components/controls";
import { audioEngine } from "@/lib/audio/engine";
import { supportsSetSinkId } from "@/lib/audio/support";
import { formatBytes, formatDuration } from "@/lib/format";
import { useAppStore } from "@/store/useAppStore";
import { useEngine } from "@/hooks/useEngine";

interface PlayerSource {
  /** Unique per selection so effects re-run even for the same underlying blob. */
  key: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
}

/** Resolve a CSS custom property to a concrete color, with a fallback. */
function cssColor(el: Element, varName: string, fallback: string): string {
  const value = getComputedStyle(el).getPropertyValue(varName).trim();
  return value || fallback;
}

const WAVE_HEIGHT = 110;

export function PlayerPanel() {
  const recordings = useAppStore((s) => s.recordings);
  const outputDeviceId = useAppStore((s) => s.outputDeviceId);
  const engine = useEngine();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);

  const [source, setSource] = useState<PlayerSource | null>(null);
  const [recordingSelectId, setRecordingSelectId] = useState("");

  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const lastTimeTickRef = useRef(-1);

  const [zoom, setZoom] = useState(1);
  const [rate, setRate] = useState(1);
  const [preservePitch, setPreservePitch] = useState(true);
  const [normalize, setNormalize] = useState(false);

  const [routed, setRouted] = useState(false);
  const routedRef = useRef(false);
  const routedGenerationRef = useRef<number | null>(null);
  /** Monitor state before enableRouting forced it on, restored on tear-down. */
  const prevMonitorRef = useRef(false);
  /**
   * Undo enableRouting's forced monitor-on when routing ends: turn the monitor
   * back off unless the user already had it on before routing. Never turns it
   * on, so it cannot reintroduce mic feedback another panel just prevented.
   */
  const restoreMonitor = () => {
    if (!prevMonitorRef.current) audioEngine.setMonitor(false);
  };
  /** Bumped to force a WaveSurfer rebuild (fresh media element). */
  const [waveKey, setWaveKey] = useState(0);
  const sinkAppliedRef = useRef(false);

  // ----- WaveSurfer lifecycle: (re)create per source / normalize / rebuild ---

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !source) {
      setIsReady(false);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setLoading(false);
      return;
    }

    let disposed = false;
    setLoadError(null);
    setLoading(true);
    setIsReady(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    lastTimeTickRef.current = -1;

    const ws = WaveSurfer.create({
      container,
      height: WAVE_HEIGHT,
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      normalize,
      dragToSeek: true,
      waveColor: cssColor(container, "--muted-foreground", "#8b8b94"),
      progressColor: cssColor(container, "--primary", "#6366f1"),
      cursorColor: cssColor(container, "--primary", "#6366f1"),
    });
    wsRef.current = ws;

    ws.on("ready", (dur) => {
      if (disposed) return;
      setDuration(dur);
      setIsReady(true);
      setLoading(false);
    });
    ws.on("play", () => {
      if (!disposed) setIsPlaying(true);
    });
    ws.on("pause", () => {
      if (!disposed) setIsPlaying(false);
    });
    ws.on("finish", () => {
      if (!disposed) setIsPlaying(false);
    });
    ws.on("timeupdate", (t) => {
      if (disposed) return;
      // Throttle to display precision (0.1 s) to avoid 60 fps re-renders.
      const tick = Math.round(t * 10);
      if (tick !== lastTimeTickRef.current) {
        lastTimeTickRef.current = tick;
        setCurrentTime(t);
      }
    });
    ws.on("error", (err) => {
      if (disposed) return;
      setLoadError(err instanceof Error ? err.message : String(err));
      setLoading(false);
    });

    // Re-attach a fresh element to the graph if routing survived a rebuild
    // (e.g. the source changed while routed).
    if (routedRef.current) {
      try {
        audioEngine.ensureContext(useAppStore.getState().preset.context);
        audioEngine.connectElement(ws.getMediaElement());
        routedGenerationRef.current = audioEngine.getSnapshot().contextGeneration;
      } catch (err) {
        routedRef.current = false;
        routedGenerationRef.current = null;
        setRouted(false);
        toast.error("Could not re-attach the player to the effect graph", {
          description: err instanceof Error ? err.message : String(err),
        });
      }
    }

    ws.loadBlob(source.blob).catch((err: unknown) => {
      // Rapid source changes / destroy() abort the pending load — not an error.
      if (disposed) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      setLoadError(err instanceof Error ? err.message : String(err));
      setLoading(false);
    });

    return () => {
      disposed = true;
      wsRef.current = null;
      try {
        ws.destroy();
      } catch {
        /* already destroyed */
      }
    };
  }, [source, normalize, waveKey]);

  // On unmount: if the graph is still eating our (about to be destroyed)
  // element, detach it so the engine is not left with a dead source.
  useEffect(() => {
    return () => {
      if (routedRef.current) {
        if (audioEngine.getSnapshot().sourceKind === "element") {
          audioEngine.disconnectSource();
        }
        // Restore the monitor state we overrode when routing was enabled,
        // so a later mic session cannot feed back through the speakers.
        restoreMonitor();
      }
    };
  }, []);

  // ----- Option effects --------------------------------------------------------

  // Zoom (throws before the audio is decoded — guard with try/catch).
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || !isReady) return;
    try {
      ws.zoom(zoom);
    } catch {
      /* not decoded yet */
    }
  }, [zoom, isReady]);

  // Playback rate & pitch preservation (re-applied after every rebuild).
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws) return;
    try {
      ws.setPlaybackRate(rate, preservePitch);
    } catch {
      /* no media yet */
    }
  }, [rate, preservePitch, isReady]);

  // Output device. While routed the audio exits via the AudioContext
  // destination, so the element's sinkId is irrelevant — skip it.
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || !isReady || routed || !supportsSetSinkId()) return;
    const sink = outputDeviceId === "default" ? "" : outputDeviceId;
    if (sink === "" && !sinkAppliedRef.current) return; // nothing to reset
    sinkAppliedRef.current = sink !== "";
    ws.setSinkId(sink).catch((err: unknown) => {
      toast.error("Could not set the output device", {
        description: err instanceof Error ? err.message : String(err),
      });
    });
  }, [outputDeviceId, routed, isReady]);

  // Auto-disable routing when the capture went dead: the context was
  // recreated/closed, or another panel took over the engine source.
  useEffect(() => {
    if (!routed) return;
    const alive =
      engine.contextGeneration === routedGenerationRef.current &&
      engine.contextState !== "closed" &&
      engine.contextState !== "none" &&
      engine.sourceKind === "element";
    if (alive) return;
    routedRef.current = false;
    routedGenerationRef.current = null;
    setRouted(false);
    restoreMonitor();
    setWaveKey((k) => k + 1);
    toast.warning("Graph routing was switched off", {
      description:
        "The audio context or engine source changed, so the captured element went dead. The player was rebuilt with a fresh audio element.",
    });
  }, [engine.contextGeneration, engine.contextState, engine.sourceKind, routed]);

  // Clear a dangling recordings-select value if that recording was deleted
  // (the loaded source keeps its own blob reference and stays playable).
  useEffect(() => {
    if (recordingSelectId && !recordings.some((r) => r.id === recordingSelectId)) {
      setRecordingSelectId("");
    }
  }, [recordings, recordingSelectId]);

  // ----- Handlers ----------------------------------------------------------------

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setRecordingSelectId("");
    setSource({
      key: `file-${Date.now()}`,
      name: file.name,
      mimeType: file.type || "unknown",
      sizeBytes: file.size,
      blob: file,
    });
  };

  const handlePickRecording = (id: string) => {
    const rec = useAppStore.getState().recordings.find((r) => r.id === id);
    if (!rec) return;
    setRecordingSelectId(id);
    setSource({
      key: `rec-${rec.id}-${Date.now()}`,
      name: rec.name,
      mimeType: rec.mimeType,
      sizeBytes: rec.sizeBytes,
      blob: rec.blob,
    });
  };

  const handlePlayPause = () => {
    const ws = wsRef.current;
    if (!ws) return;
    if (routedRef.current) void audioEngine.resume();
    ws.playPause().catch((err: unknown) => {
      toast.error("Playback failed", {
        description: err instanceof Error ? err.message : String(err),
      });
    });
  };

  const enableRouting = () => {
    const ws = wsRef.current;
    if (!ws) {
      toast.error("Load an audio source first.");
      return;
    }
    if (typeof AudioContext === "undefined") {
      toast.error("Web Audio API is not available in this browser.");
      return;
    }
    try {
      audioEngine.ensureContext(useAppStore.getState().preset.context);
      void audioEngine.resume();
      audioEngine.connectElement(ws.getMediaElement());
      prevMonitorRef.current = audioEngine.getSnapshot().monitor;
      audioEngine.setMonitor(true);
      routedRef.current = true;
      routedGenerationRef.current = audioEngine.getSnapshot().contextGeneration;
      setRouted(true);
      toast.success("Playing through the effect graph", {
        description: "The player now feeds the shared effect chain — tweak it on the Graph tab.",
      });
    } catch (err) {
      toast.error("Could not route through the graph", {
        description: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const disableRouting = () => {
    routedRef.current = false;
    routedGenerationRef.current = null;
    setRouted(false);
    if (audioEngine.getSnapshot().sourceKind === "element") {
      audioEngine.disconnectSource();
    }
    // Restore the monitor state we overrode when routing was enabled.
    restoreMonitor();
    // The captured element can never be released — rebuild with a fresh one.
    setWaveKey((k) => k + 1);
    toast("Graph routing off", {
      description:
        "Captured elements cannot be released, so the player was rebuilt with a fresh audio element and the source reloaded.",
    });
  };

  // ----- Render -------------------------------------------------------------------

  const sinkSupported = supportsSetSinkId();
  const timeReadout = `${formatDuration(currentTime * 1000)} / ${formatDuration(duration * 1000)}`;

  return (
    <div className="grid gap-4">
      <SectionCard
        title="Source"
        description="Upload an audio file or pick one of your recordings. Decoding happens in the browser via wavesurfer.js."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label className="text-xs font-medium" htmlFor="player-file-input">
              Upload a file
            </Label>
            <Input
              id="player-file-input"
              type="file"
              accept="audio/*,video/webm"
              onChange={handleFile}
            />
          </div>
          <SelectRow
            label="From recordings"
            value={recordingSelectId}
            options={recordings.map((r) => ({
              value: r.id,
              label: `${r.name} (${formatBytes(r.sizeBytes)})`,
            }))}
            onChange={handlePickRecording}
            placeholder={recordings.length === 0 ? "No recordings yet" : "Pick a recording…"}
            disabled={recordings.length === 0}
            hint={recordings.length === 0 ? "Record something on the Record tab first." : undefined}
          />
        </div>

        {source ? (
          <div className="grid gap-1 rounded-md border bg-muted/20 p-3">
            <InfoRow label="Name" value={source.name} />
            <InfoRow label="Type" value={source.mimeType} />
            <InfoRow label="Size" value={formatBytes(source.sizeBytes)} />
          </div>
        ) : null}

        {loadError ? (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>Could not load this source</AlertTitle>
            <AlertDescription>
              {loadError} — the browser may not support this container/codec. Try converting it
              first, or pick another file.
            </AlertDescription>
          </Alert>
        ) : null}
      </SectionCard>

      <SectionCard
        title="Waveform"
        description="Rendered by wavesurfer.js. Click or drag to seek; zoom with the slider below."
      >
        <div className="relative overflow-hidden rounded-md border bg-muted/20">
          <div ref={containerRef} className="w-full" style={{ minHeight: WAVE_HEIGHT }} />
          {!source ? (
            <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted-foreground">
              Load a file or a recording to see its waveform.
            </div>
          ) : null}
          {loading ? (
            <div className="pointer-events-none absolute inset-0 grid place-items-center bg-background/50">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="icon"
            onClick={handlePlayPause}
            disabled={!isReady}
            aria-label={isPlaying ? "Pause" : "Play"}
          >
            {isPlaying ? <Pause /> : <Play />}
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => wsRef.current?.stop()}
            disabled={!isReady}
            aria-label="Stop"
          >
            <Square />
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => wsRef.current?.skip(-5)}
            disabled={!isReady}
          >
            <Rewind /> 5 s
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => wsRef.current?.skip(5)}
            disabled={!isReady}
          >
            5 s <FastForward />
          </Button>
          <span className="ml-auto font-mono text-xs tabular-nums text-muted-foreground">
            {timeReadout}
          </span>
        </div>
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard
          title="Playback options"
          description="Zoom, speed and rendering options for the current source."
        >
          <ParamSlider
            label="Zoom"
            value={zoom}
            min={1}
            max={500}
            step={1}
            onChange={setZoom}
            unit="px/s"
            disabled={!isReady}
            hint="Minimum pixels per second of audio — higher values scroll horizontally."
          />
          <ParamSlider
            label="Playback rate"
            value={rate}
            min={0.25}
            max={4}
            step={0.05}
            onChange={setRate}
            format={(v) => `${v.toFixed(2)}×`}
            disabled={!source}
          />
          <SwitchRow
            label="Preserve pitch"
            checked={preservePitch}
            onCheckedChange={(v) => setPreservePitch(v)}
            hint="Maps to HTMLMediaElement.preservesPitch — off means classic tape-style pitch shift."
            disabled={!source}
          />
          <SwitchRow
            label="Normalize waveform"
            checked={normalize}
            onCheckedChange={(v) => setNormalize(v)}
            hint="Stretches peaks to full height. Rebuilds the renderer and reloads the source."
            disabled={!source}
          />
          {sinkSupported ? (
            <InfoRow
              label="Output device"
              value={
                routed
                  ? "bypassed (graph routing)"
                  : outputDeviceId === "default"
                    ? "system default"
                    : `${outputDeviceId.slice(0, 14)}…`
              }
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              This browser does not support HTMLMediaElement.setSinkId — playback always uses the
              default output device.
            </p>
          )}
          {sinkSupported && !routed ? (
            <p className="text-xs text-muted-foreground">
              Playback follows the output device chosen on the Devices tab.
            </p>
          ) : null}
        </SectionCard>

        <SectionCard
          title="Route through effect graph"
          description="Capture the player's audio element with createMediaElementSource and feed the shared effect chain."
        >
          <SwitchRow
            label="Route playback through the graph"
            checked={routed}
            onCheckedChange={(v) => (v ? enableRouting() : disableRouting())}
            disabled={!source || !isReady}
            hint={!source ? "Load a source first." : undefined}
          />
          <Alert>
            <Info />
            <AlertTitle>Element capture is a one-way door</AlertTitle>
            <AlertDescription>
              Once an element is captured by createMediaElementSource it can never be un-captured
              (Chromium). Switching routing off therefore rebuilds the player with a fresh audio
              element and reloads the source. While routed, sound exits through the AudioContext
              destination, so the output-device picker has no effect. If the audio context is
              recreated or another source takes over the graph, routing switches itself off.
            </AlertDescription>
          </Alert>
          <div className="grid gap-1 rounded-md border bg-muted/20 p-3">
            <InfoRow label="Engine source" value={engine.sourceKind} />
            <InfoRow label="Context state" value={engine.contextState} />
            <InfoRow label="Monitor (speakers)" value={engine.monitor ? "on" : "off"} />
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
