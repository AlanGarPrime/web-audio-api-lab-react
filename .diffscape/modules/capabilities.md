---
id: capabilities
title: Browser capability probing
paths:
  - src/lib/audio/support.ts
  - src/lib/audio/constraint-support.ts
---
Detects which Web Audio, MediaRecorder and media-capture features and codecs this browser supports; the Support tab reports it and other panels use it to degrade gracefully.

Key files: `support.ts` (`probeFeatures`, `probeRecorderMimeTypes`, `guessDefaultMimeType`),
`constraint-support.ts` (split out so `constraints.ts` stays dependency-light).

## Review checks

- The app is itself a capability showcase, so an unsupported API must degrade to an
  explanatory Alert, never to a crash or a silently missing control.
- New probes belong here, not inline in panels; the panels today hold only plain `typeof`
  checks.
