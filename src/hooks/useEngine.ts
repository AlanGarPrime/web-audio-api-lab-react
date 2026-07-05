import { useSyncExternalStore } from "react";
import { audioEngine, type EngineSnapshot } from "@/lib/audio/engine";

/** Reactive snapshot of the shared AudioEngine (context state, source, monitor…). */
export function useEngine(): EngineSnapshot {
  return useSyncExternalStore(audioEngine.subscribe, audioEngine.getSnapshot);
}
