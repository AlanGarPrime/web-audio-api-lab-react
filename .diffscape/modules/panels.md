---
id: panels
title: Panels (tabs)
paths:
  - src/components/panels/**
  - src/components/controls.tsx
---
The tabs of the app — Devices, Record, Play, Graph, Convert, Presets, Support — built from the shared controls in `controls.tsx`.

Each panel is one named export in `src/components/panels/`; controls come from
`controls.tsx` (`SectionCard`, `ParamSlider`, `SwitchRow`, `SelectRow`, `InfoRow`) for a
uniform look; toasts go through `sonner`.

## Review checks

- Feedback guards: RecorderPanel switches the monitor off (with a toast) before wiring the
  mic into the engine, unless the mic is already the engine's source; PlayerPanel remembers
  the monitor state when routing is enabled and must restore it on every teardown path. A new
  mic-plus-monitor path needs a guard.
- PlayerPanel rebuilds its WaveSurfer (a fresh `<audio>`) when routing is disabled or,
  while routed, `contextGeneration` changes or another source takes over, because an element
  can be captured only once.
- Panels talk to the engine and the store; they never call getUserMedia themselves.
