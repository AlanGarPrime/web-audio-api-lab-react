import { useState } from "react";
import { toast } from "sonner";
import { useRecorder, type RecorderControls, type RecordingResult } from "@/hooks/useRecorder";
import { getBlobDurationMs } from "@/lib/audio/decode";
import { formatBytes, timestampForFilename } from "@/lib/format";
import { useAppStore, type ActiveRecording } from "@/store/useAppStore";

export interface RecordingSession {
  rec: RecorderControls;
  /** Another panel is recording — only one recording runs at a time. */
  busyElsewhere: boolean;
  /** Library id of the last recording this session saved. */
  lastRecordingId: string | null;
  /** Start recording `stream` with the preset's recorder settings. */
  begin: (stream: MediaStream, options: { processed: boolean; namePrefix: string }) => void;
  finish: () => Promise<void>;
}

/**
 * useRecorder plus everything around it that the Record and Graph tabs share:
 * the one-recording-at-a-time claim in the store and saving to the library.
 */
export function useRecordingSession(owner: ActiveRecording["owner"]): RecordingSession {
  const rec = useRecorder();
  const busyElsewhere = useAppStore(
    (s) => s.activeRecording !== null && s.activeRecording.owner !== owner,
  );
  const [lastRecordingId, setLastRecordingId] = useState<string | null>(null);

  const save = (result: RecordingResult, namePrefix: string, unexpected: boolean) => {
    const { addRecording, updateRecordingDuration } = useAppStore.getState();
    const item = addRecording({
      name: `${namePrefix} ${timestampForFilename()}`,
      blob: result.blob,
      mimeType: result.mimeType,
      sizeBytes: result.blob.size,
      durationMs: result.durationMs,
      origin: "recording",
      chunkCount: result.chunkCount,
    });
    setLastRecordingId(item.id);
    void getBlobDurationMs(result.blob).then((d) => {
      if (d != null) updateRecordingDuration(item.id, d);
    });
    if (unexpected) {
      toast.warning("The recorder stopped unexpectedly — the partial audio was saved to the library.");
    } else {
      toast.success(`Saved "${item.name}" (${formatBytes(item.sizeBytes)}).`);
    }
  };

  const [namePrefix, setNamePrefix] = useState("Recording");

  const begin: RecordingSession["begin"] = (stream, options) => {
    const { activeRecording, setActiveRecording, preset } = useAppStore.getState();
    if (activeRecording) {
      toast.error("Another recording is already running — stop it first.");
      return;
    }
    const started = rec.start(stream, preset.recorder, (result) => {
      setActiveRecording(null);
      if (result) {
        save(result, options.namePrefix, true);
      } else {
        toast.error("The recorder stopped unexpectedly and nothing was captured.");
      }
    });
    if (!started) return;
    setNamePrefix(options.namePrefix);
    setActiveRecording({ owner, processed: options.processed });
  };

  const finish = async () => {
    const result = await rec.stop();
    useAppStore.getState().setActiveRecording(null);
    if (result) {
      save(result, namePrefix, false);
    } else {
      toast.error("Nothing was captured.");
    }
  };

  return { rec, busyElsewhere, lastRecordingId, begin, finish };
}
