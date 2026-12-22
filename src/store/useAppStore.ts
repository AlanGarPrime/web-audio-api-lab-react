import { create } from "zustand";
import type {
  AudioPreset,
  CaptureSettings,
  ContextSettings,
  ConversionSettings,
  GraphSettings,
  RecorderSettings,
} from "@/types/preset";
import { makeDefaultPreset } from "@/types/preset";
import { applyCaptureToTrack, getMicStream } from "@/lib/audio/constraints";
import { audioEngine } from "@/lib/audio/engine";

/** App tab ids — keep in sync with the tab bar in App.tsx. */
export type TabId = "devices" | "record" | "play" | "graph" | "convert" | "presets" | "support";

export interface RecordingItem {
  id: string;
  name: string;
  blob: Blob;
  /** Object URL for playback; revoked when the item is removed. */
  url: string;
  mimeType: string;
  sizeBytes: number;
  durationMs: number | null;
  createdAt: number;
  origin: "recording" | "conversion" | "file";
  /** How many MediaRecorder chunks were stitched into the blob (recordings only). */
  chunkCount?: number;
}

/** Which panel is recording — one recording at a time across the app. */
export interface ActiveRecording {
  owner: "record" | "graph";
  /** true when it records the engine's output, so the AudioContext must stay alive. */
  processed: boolean;
}

interface AppState {
  preset: AudioPreset;

  /** Live microphone stream shared by recorder / graph panels. */
  micStream: MediaStream | null;
  micError: string | null;
  micBusy: boolean;

  /** Output device (sinkId) applied to playback <audio> elements. */
  outputDeviceId: string;

  recordings: RecordingItem[];
  activeRecording: ActiveRecording | null;

  activeTab: TabId;
  /** Recording selected as the converter's input (set via "send to converter"). */
  converterSourceId: string | null;

  // --- preset editing ---
  setPresetName: (name: string) => void;
  updateCapture: (patch: Partial<CaptureSettings>) => void;
  updateRecorder: (patch: Partial<RecorderSettings>) => void;
  updateContext: (patch: Partial<ContextSettings>) => void;
  updateGraph: <K extends keyof GraphSettings>(key: K, patch: Partial<GraphSettings[K]>) => void;
  updateConversion: (patch: Partial<ConversionSettings>) => void;
  loadPreset: (preset: AudioPreset) => void;
  resetPreset: () => void;

  // --- microphone lifecycle ---
  /** (Re)acquire the mic with current capture settings. Returns the stream or null on error. */
  startMic: () => Promise<MediaStream | null>;
  stopMic: () => void;
  /** applyConstraints on the live track (no re-acquisition). Returns an error message or null. */
  applyCaptureToLiveTrack: () => Promise<string | null>;

  // --- devices ---
  setOutputDeviceId: (deviceId: string) => void;

  // --- recordings ---
  addRecording: (item: Omit<RecordingItem, "id" | "url" | "createdAt">) => RecordingItem;
  removeRecording: (id: string) => void;
  renameRecording: (id: string, name: string) => void;
  updateRecordingDuration: (id: string, durationMs: number) => void;
  setActiveRecording: (active: ActiveRecording | null) => void;

  // --- navigation ---
  setActiveTab: (tab: TabId) => void;
  sendToConverter: (recordingId: string) => void;
  setConverterSourceId: (id: string | null) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  preset: makeDefaultPreset(),

  micStream: null,
  micError: null,
  micBusy: false,

  outputDeviceId: "default",

  recordings: [],
  activeRecording: null,

  activeTab: "record",
  converterSourceId: null,

  // --- preset editing ---

  setPresetName: (name) => set((s) => ({ preset: { ...s.preset, name } })),

  updateCapture: (patch) =>
    set((s) => ({ preset: { ...s.preset, capture: { ...s.preset.capture, ...patch } } })),

  updateRecorder: (patch) =>
    set((s) => ({ preset: { ...s.preset, recorder: { ...s.preset.recorder, ...patch } } })),

  updateContext: (patch) =>
    set((s) => ({ preset: { ...s.preset, context: { ...s.preset.context, ...patch } } })),

  updateGraph: (key, patch) =>
    set((s) => {
      const graph: GraphSettings = {
        ...s.preset.graph,
        [key]: { ...s.preset.graph[key], ...patch },
      };
      // Keep the live audio chain in sync with the preset.
      audioEngine.applyGraph(graph);
      return { preset: { ...s.preset, graph } };
    }),

  updateConversion: (patch) =>
    set((s) => ({ preset: { ...s.preset, conversion: { ...s.preset.conversion, ...patch } } })),

  loadPreset: (preset) =>
    set(() => {
      audioEngine.applyGraph(preset.graph);
      return { preset };
    }),

  resetPreset: () =>
    set(() => {
      const preset = makeDefaultPreset();
      audioEngine.applyGraph(preset.graph);
      return { preset };
    }),

  // --- microphone lifecycle ---

  startMic: async () => {
    const { preset, micStream: oldStream, micBusy } = get();
    if (micBusy) return null;
    set({ micBusy: true, micError: null });
    try {
      const stream = await getMicStream(preset.capture);
      // Only tear down the old stream once the new one is live.
      if (oldStream) {
        for (const track of oldStream.getTracks()) track.stop();
      }
      const [track] = stream.getAudioTracks();
      if (track) {
        track.addEventListener("ended", () => {
          // Device unplugged / revoked by the OS.
          if (get().micStream === stream) {
            set({ micStream: null, micError: "The input device stopped (unplugged or revoked)." });
            if (audioEngine.getSnapshot().sourceKind === "mic") audioEngine.disconnectSource();
          }
        });
      }
      set({ micStream: stream, micBusy: false, micError: null });
      // If the engine was listening to the old mic, switch it to the new stream.
      if (audioEngine.getSnapshot().sourceKind === "mic" && audioEngine.getContext()) {
        audioEngine.connectMicStream(stream);
      }
      return stream;
    } catch (err) {
      // Keep the previously working stream (if any) instead of wiping it.
      set({
        micBusy: false,
        micError: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  },

  stopMic: () => {
    const { micStream } = get();
    if (micStream) {
      for (const track of micStream.getTracks()) track.stop();
    }
    if (audioEngine.getSnapshot().sourceKind === "mic") {
      audioEngine.disconnectSource();
    }
    set({ micStream: null });
  },

  applyCaptureToLiveTrack: async () => {
    const { micStream, preset } = get();
    const track = micStream?.getAudioTracks()[0];
    if (!track) return "No live microphone track — start the mic first.";
    try {
      await applyCaptureToTrack(track, preset.capture);
      return null;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      set({ micError: message });
      return message;
    }
  },

  // --- devices ---

  setOutputDeviceId: (deviceId) => set({ outputDeviceId: deviceId }),

  // --- recordings ---

  addRecording: (item) => {
    const recording: RecordingItem = {
      ...item,
      id: crypto.randomUUID(),
      url: URL.createObjectURL(item.blob),
      createdAt: Date.now(),
    };
    set((s) => ({ recordings: [recording, ...s.recordings] }));
    return recording;
  },

  removeRecording: (id) => {
    const target = get().recordings.find((r) => r.id === id);
    if (target) URL.revokeObjectURL(target.url);
    set((s) => ({
      recordings: s.recordings.filter((r) => r.id !== id),
      converterSourceId: s.converterSourceId === id ? null : s.converterSourceId,
    }));
  },

  renameRecording: (id, name) =>
    set((s) => ({
      recordings: s.recordings.map((r) => (r.id === id ? { ...r, name } : r)),
    })),

  updateRecordingDuration: (id, durationMs) =>
    set((s) => ({
      recordings: s.recordings.map((r) => (r.id === id ? { ...r, durationMs } : r)),
    })),

  setActiveRecording: (active) => set({ activeRecording: active }),

  // --- navigation ---

  setActiveTab: (tab) => set({ activeTab: tab }),

  sendToConverter: (recordingId) => set({ converterSourceId: recordingId, activeTab: "convert" }),

  setConverterSourceId: (id) => set({ converterSourceId: id }),
}));
