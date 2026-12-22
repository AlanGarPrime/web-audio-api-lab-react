/** Recording UI shared by the Record and Graph tabs: transport controls and a library row. */
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Download, MicOff, Pause, Pencil, Play, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { RecorderControls } from "@/hooks/useRecorder";
import { applySinkId } from "@/lib/audio/sink";
import { downloadBlob, extensionForMimeType } from "@/lib/download";
import { formatBytes, formatDuration, slugifyFilename } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAppStore, type RecordingItem } from "@/store/useAppStore";

/**
 * Turns the shared microphone off. The stream stays live after a recording ends,
 * and the browser shows the mic as in use until it is stopped.
 */
export function StopMicButton({ disabled }: { disabled?: boolean }) {
  const stopMic = useAppStore((s) => s.stopMic);
  return (
    <Button
      variant="outline"
      disabled={disabled}
      onClick={stopMic}
      title="Release the microphone, so the browser stops showing it as in use"
    >
      <MicOff /> Stop mic
    </Button>
  );
}

export interface RecordControlsProps {
  rec: RecorderControls;
  onStart: () => void;
  onStop: () => void;
  /** Blocks starting only — a running recording can always be stopped. */
  disabled?: boolean;
  startLabel?: string;
}

export function RecordControls({
  rec,
  onStart,
  onStop,
  disabled = false,
  startLabel = "Record",
}: RecordControlsProps) {
  const micLive = useAppStore((s) => s.micStream !== null);
  const recordingAnywhere = useAppStore((s) => s.activeRecording !== null);
  const recActive = rec.status === "recording" || rec.status === "paused";

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        size="lg"
        variant={recActive ? "destructive" : "default"}
        onClick={recActive ? onStop : onStart}
        disabled={rec.status === "stopping" || (!recActive && disabled)}
      >
        <span className="relative flex size-2.5">
          {rec.status === "recording" ? (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-75" />
          ) : null}
          <span
            className={cn(
              "relative inline-flex size-2.5 rounded-full",
              recActive ? "bg-destructive" : "bg-destructive/70",
            )}
          />
        </span>
        {recActive ? "Stop" : startLabel}
      </Button>
      {recActive ? (
        <Button
          size="lg"
          variant="outline"
          onClick={() => (rec.status === "paused" ? rec.resume() : rec.pause())}
        >
          {rec.status === "paused" ? (
            <>
              <Play /> Resume
            </>
          ) : (
            <>
              <Pause /> Pause
            </>
          )}
        </Button>
      ) : null}
      <span className="font-mono text-lg tabular-nums">{formatDuration(rec.elapsedMs)}</span>
      {recActive && rec.actualMimeType ? (
        <Badge variant="outline" className="font-mono">
          {rec.actualMimeType}
        </Badge>
      ) : null}
      {rec.status === "paused" ? <Badge variant="secondary">Paused</Badge> : null}
      {recActive ? (
        <span className="text-xs text-muted-foreground">{formatBytes(rec.totalBytes)} received</span>
      ) : null}
      {micLive && !recordingAnywhere ? <StopMicButton /> : null}
    </div>
  );
}

export function RecordingRow({ recording }: { recording: RecordingItem }) {
  const outputDeviceId = useAppStore((s) => s.outputDeviceId);
  const renameRecording = useAppStore((s) => s.renameRecording);
  const removeRecording = useAppStore((s) => s.removeRecording);
  const sendToConverter = useAppStore((s) => s.sendToConverter);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(recording.name);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    void applySinkId(el, outputDeviceId).then((err) => {
      // Stable toast id: many rows re-applying at once produce a single toast.
      if (err) toast.error(err, { id: "recordings-sink-error" });
    });
  }, [outputDeviceId]);

  const commitRename = () => {
    const name = draft.trim();
    if (name && name !== recording.name) renameRecording(recording.id, name);
    setEditing(false);
  };

  const handleDownload = () => {
    downloadBlob(
      recording.blob,
      `${slugifyFilename(recording.name)}.${extensionForMimeType(recording.mimeType)}`,
    );
  };

  return (
    <div className="grid gap-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {editing ? (
            <div className="flex items-center gap-1">
              <Input
                value={draft}
                autoFocus
                className="h-7 w-56"
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitRename();
                  if (e.key === "Escape") {
                    setDraft(recording.name);
                    setEditing(false);
                  }
                }}
              />
              <Button variant="ghost" size="icon-sm" onClick={commitRename} aria-label="Save name">
                <Check />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Cancel rename"
                onClick={() => {
                  setDraft(recording.name);
                  setEditing(false);
                }}
              >
                <X />
              </Button>
            </div>
          ) : (
            <>
              <span className="max-w-72 truncate text-sm font-medium" title={recording.name}>
                {recording.name}
              </span>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Rename recording"
                onClick={() => {
                  setDraft(recording.name);
                  setEditing(true);
                }}
              >
                <Pencil />
              </Button>
            </>
          )}
          <Badge variant="secondary">{recording.origin}</Badge>
          <Badge variant="outline" className="font-mono">
            {recording.mimeType || "unknown type"}
          </Badge>
          {recording.chunkCount != null ? (
            <Badge variant="outline">
              {recording.chunkCount} chunk{recording.chunkCount === 1 ? "" : "s"}
            </Badge>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={handleDownload}>
            <Download /> Download
          </Button>
          <Button variant="ghost" size="sm" onClick={() => sendToConverter(recording.id)}>
            <ArrowRight /> To converter
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-destructive"
            aria-label="Delete recording"
            onClick={() => removeRecording(recording.id)}
          >
            <Trash2 />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums text-muted-foreground">
        <span>{formatBytes(recording.sizeBytes)}</span>
        <span>{formatDuration(recording.durationMs)}</span>
        <span title={new Date(recording.createdAt).toLocaleString()}>
          {new Date(recording.createdAt).toLocaleTimeString()}
        </span>
      </div>

      <audio ref={audioRef} controls preload="metadata" src={recording.url} className="h-9 w-full" />
    </div>
  );
}
