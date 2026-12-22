---
id: viz
title: Visualizers
paths:
  - src/components/viz/**
---
Canvas visualizers of the analyser output — frequency bars, level meter, oscilloscope, spectrogram — on shared plumbing in `useVizCanvas`.

## Review checks

- Visualizers take `{ className?: string }` only and poll `audioEngine.getAnalyser()` inside
  the requestAnimationFrame loop of `useVizCanvas`: no React state per frame.
- `useVizCanvas` handles device pixel ratio, ResizeObserver and theme colours read from CSS
  variables; drawing code works in CSS pixels and should not duplicate that.
  `Spectrogram` is the exception: it shifts its bitmap in device pixels.
