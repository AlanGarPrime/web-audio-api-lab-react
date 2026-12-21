---
id: audio-engine
title: Audio engine
paths:
  - src/lib/audio/engine.ts
  - src/hooks/useEngine.ts
---
Owns the single AudioContext and every audio node of the effect chain; the UI drives it through method calls and reads it only through `useEngine()`.

Key files: `engine.ts` (the `audioEngine` singleton: sources, the fixed chain source → gain →
biquad → compressor → distortion → delay → panner → analyser → masterOut → monitor and
MediaStreamAudioDestination), `useEngine.ts` (a `useSyncExternalStore` snapshot).

Used by almost every panel, the visualizers and the store (`store.updateGraph()` calls
`applyGraph()`), so a change here reaches far: check the impacted files on the map.

What a reviewer must check:
- The node pool is created once per context: enabling or disabling an effect re-routes
  (`rewireChain`), sliders write `AudioParam.value`. Nodes are never rebuilt per change.
- `disconnect()` severs only outgoing links, which is why `delayInput` is not in the
  disconnect list.
- `createMediaElementSource` works once per element, forever; `contextGeneration` in the
  snapshot tells the player to rebuild its element.
- `sampleRate` and `latencyHint` exist only at construction: `recreateContext()`, which
  restores mic and oscillator sources but not element captures.
- AnalyserNode min/max decibels must be assigned in a safe order (see `applyGraph`);
  oscillators are one-shot, so `startOscillator` makes a new node each time.
