---
id: state
title: App state and presets
paths:
  - src/store/useAppStore.ts
  - src/types/preset.ts
  - src/lib/preset-io.ts
---
The zustand store holds everything serializable — the preset (the exportable product), recordings metadata, the output device, the active tab and the shared mic stream — and the preset types and JSON import/export.

Key files: `useAppStore.ts` (store, `startMic`/`stopMic`, `updateGraph`), `preset.ts` (the
`AudioPreset` type and defaults), `preset-io.ts` (`serializePreset`, `parsePresetJson`).

What a reviewer must check:
- `store.updateGraph()` updates the preset and calls `audioEngine.applyGraph()`, so the
  preset always describes what you hear. Keep that invariant.
- Preset import is forgiving but sanitized: every enum or choice field goes through
  `coerceChoice`, and each fallback is reported as a warning. A new preset field needs its
  sanitation too: enum garbage must never reach the engine or the encoders.
- `TabId` must stay in sync with the tab bar in `App.tsx`.
