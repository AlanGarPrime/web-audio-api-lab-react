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

What a reviewer must check:
- Feedback guards: RecorderPanel switches the monitor off (with a toast) before wiring the
  mic into the engine; PlayerPanel remembers the monitor state when routing is enabled and
  restores it on every teardown path. A new mic-plus-monitor path needs a guard.
- PlayerPanel rebuilds its WaveSurfer (a fresh `<audio>`) when `contextGeneration` changes
  or routing is disabled, because an element can be captured only once.
- Panels talk to the engine and the store; they never call getUserMedia themselves.
