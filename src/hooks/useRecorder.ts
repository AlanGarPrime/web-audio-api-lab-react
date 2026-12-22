import { useCallback, useEffect, useRef, useState } from "react";
import type { RecorderSettings } from "@/types/preset";

export type RecorderStatus = "idle" | "recording" | "paused" | "stopping";

export interface ChunkInfo {
  index: number;
  sizeBytes: number;
  /** ms since recording started when the chunk arrived. */
  atMs: number;
}

export interface RecordingResult {
  blob: Blob;
  mimeType: string;
  chunkCount: number;
  /** Wall-clock duration (excludes paused time). */
  durationMs: number;
}

export interface RecorderControls {
  status: RecorderStatus;
  error: string | null;
  /** Actual mime type reported by MediaRecorder (may differ from the requested one). */
  actualMimeType: string | null;
  elapsedMs: number;
  chunks: ChunkInfo[];
  totalBytes: number;
  /**
   * onUnexpectedStop fires when the recorder stops on its own (e.g. the
   * input track ended) so the already-captured audio is not lost.
   * Returns false (with `error` set) when recording could not start.
   */
  start: (
    stream: MediaStream,
    settings: RecorderSettings,
    onUnexpectedStop?: (result: RecordingResult | null) => void,
  ) => boolean;
  pause: () => void;
  resume: () => void;
  /** Resolves with the stitched blob, or null if nothing was recorded. */
  stop: () => Promise<RecordingResult | null>;
}

export function useRecorder(): RecorderControls {
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [actualMimeType, setActualMimeType] = useState<string | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [chunks, setChunks] = useState<ChunkInfo[]>([]);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const blobsRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const activeMsRef = useRef(0); // accumulated non-paused time
  const segmentStartRef = useRef(0); // wall clock when current running segment began
  const tickRef = useRef<number | null>(null);
  const stopResolveRef = useRef<((r: RecordingResult | null) => void) | null>(null);

  const clearTick = () => {
    if (tickRef.current != null) {
      window.clearInterval(tickRef.current);
      tickRef.current = null;
    }
  };

  const startTick = () => {
    clearTick();
    tickRef.current = window.setInterval(() => {
      setElapsedMs(activeMsRef.current + (performance.now() - segmentStartRef.current));
    }, 100);
  };

  const start = useCallback(
    (
      stream: MediaStream,
      settings: RecorderSettings,
      onUnexpectedStop?: (result: RecordingResult | null) => void,
    ): boolean => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") return false;
    setError(null);

    if (typeof MediaRecorder === "undefined") {
      setError("MediaRecorder is not supported in this browser.");
      return false;
    }

    const options: MediaRecorderOptions = {};
    if (settings.mimeType !== "auto") {
      if (!MediaRecorder.isTypeSupported(settings.mimeType)) {
        setError(
          `This browser does not support recording to "${settings.mimeType}". ` +
            "Pick a supported type (see the Support tab) or use Auto.",
        );
        return false;
      }
      options.mimeType = settings.mimeType;
    }
    if (settings.audioBitsPerSecond != null) {
      options.audioBitsPerSecond = settings.audioBitsPerSecond;
    }

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, options);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    }

    blobsRef.current = [];
    setChunks([]);
    setElapsedMs(0);
    activeMsRef.current = 0;
    startedAtRef.current = performance.now();
    segmentStartRef.current = performance.now();

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        blobsRef.current.push(event.data);
        const info: ChunkInfo = {
          index: blobsRef.current.length - 1,
          sizeBytes: event.data.size,
          atMs: Math.round(performance.now() - startedAtRef.current),
        };
        setChunks((prev) => [...prev, info]);
      }
    };

    recorder.onerror = (event) => {
      const err = (event as unknown as { error?: DOMException }).error;
      setError(err ? `${err.name}: ${err.message}` : "MediaRecorder error.");
    };

    recorder.onstop = () => {
      clearTick();
      const mimeType = recorder.mimeType || "application/octet-stream";
      const durationMs = Math.round(
        activeMsRef.current +
          (segmentStartRef.current > 0 ? performance.now() - segmentStartRef.current : 0),
      );
      const parts = blobsRef.current;
      const result: RecordingResult | null =
        parts.length > 0
          ? {
              blob: new Blob(parts, { type: mimeType }),
              mimeType,
              chunkCount: parts.length,
              durationMs,
            }
          : null;
      setStatus("idle");
      if (stopResolveRef.current) {
        stopResolveRef.current(result);
        stopResolveRef.current = null;
      } else {
        // Stopped without stop() being called — surface the captured audio.
        onUnexpectedStop?.(result);
      }
    };

    recorderRef.current = recorder;
    if (settings.timesliceMs != null && settings.timesliceMs > 0) {
      recorder.start(settings.timesliceMs);
    } else {
      recorder.start();
    }
    setActualMimeType(recorder.mimeType || (options.mimeType ?? null));
    setStatus("recording");
    startTick();
    return true;
    },
    [],
  );

  const pause = useCallback(() => {
    const r = recorderRef.current;
    if (r && r.state === "recording") {
      r.pause();
      activeMsRef.current += performance.now() - segmentStartRef.current;
      segmentStartRef.current = 0;
      clearTick();
      setElapsedMs(activeMsRef.current);
      setStatus("paused");
    }
  }, []);

  const resume = useCallback(() => {
    const r = recorderRef.current;
    if (r && r.state === "paused") {
      r.resume();
      segmentStartRef.current = performance.now();
      startTick();
      setStatus("recording");
    }
  }, []);

  const stop = useCallback((): Promise<RecordingResult | null> => {
    const r = recorderRef.current;
    if (!r || r.state === "inactive") return Promise.resolve(null);
    if (r.state === "paused") {
      // Freeze duration bookkeeping — onstop reads the refs.
      segmentStartRef.current = 0;
    } else {
      activeMsRef.current += performance.now() - segmentStartRef.current;
      segmentStartRef.current = 0;
    }
    // Freeze the displayed timer now — onstop may fire >100 ms later and a
    // stray tick would compute elapsed from segmentStartRef === 0.
    clearTick();
    setElapsedMs(activeMsRef.current);
    setStatus("stopping");
    return new Promise((resolve) => {
      stopResolveRef.current = resolve;
      r.stop();
    });
  }, []);

  useEffect(() => {
    return () => {
      clearTick();
      const r = recorderRef.current;
      if (r && r.state !== "inactive") {
        try {
          r.stop();
        } catch {
          /* already stopped */
        }
      }
    };
  }, []);

  return {
    status,
    error,
    actualMimeType,
    elapsedMs,
    chunks,
    totalBytes: chunks.reduce((sum, c) => sum + c.sizeBytes, 0),
    start,
    pause,
    resume,
    stop,
  };
}
