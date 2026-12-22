---
id: state
title: App state and presets
paths:
  - src/store/useAppStore.ts
  - src/types/preset.ts
  - src/lib/preset-io.ts
---
The zustand store holds everything serializable — the preset (the exportable product), recordings metadata, the output device, the active tab, the running recording's claim and the shared mic stream — and the preset types and JSON import/export.

Key files: `useAppStore.ts` (store, `startMic`/`stopMic`, `updateGraph`), `preset.ts` (the
`AudioPreset` type and defaults), `preset-io.ts` (`serializePreset`, `parsePresetJson`).

## Review checks

- `store.updateGraph()` updates the preset and calls `audioEngine.applyGraph()`, so the
  preset always describes what you hear; `loadPreset` and `resetPreset` do the same. Keep
  that invariant.
- Preset import is forgiving but sanitized: every enum or choice field is checked
  against its allowed values (`coerceChoice`; the context and conversion sample rates and the
  MP3 bitrate have their own checks), and each rejected value is reported as a warning. A new
  preset field needs its sanitation too: enum garbage must never reach the engine or the
  encoders. `recorder.mimeType` is only type-checked here; `useRecorder` tests it with
  `isTypeSupported`.
- Recordings hold Blobs and object URLs in memory only; removing one revokes its URL.
- `TabId` must stay in sync with the tab bar in `App.tsx`.
