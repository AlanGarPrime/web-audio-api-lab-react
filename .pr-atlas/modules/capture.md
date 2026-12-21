---
id: capture
title: Devices, capture and recording
paths:
  - src/lib/audio/constraints.ts
  - src/lib/audio/sink.ts
  - src/hooks/useDevices.ts
  - src/hooks/useRecorder.ts
---
Turns the preset's capture settings into getUserMedia constraints, lists input and output devices, routes playback to an output device, and runs MediaRecorder.

Key files: `constraints.ts` (`buildAudioConstraints`, `getMicStream`, `applyCaptureToTrack`,
`readTrackInfo`), `useDevices.ts` (device lists; labels stay empty until mic permission was
granted once), `sink.ts` (`applySinkId` for `<audio>` elements), `useRecorder.ts`
(MediaRecorder lifecycle: chunks, pause, unexpected stops, the actual mime type).

What a reviewer must check:
- Panels get the microphone through the store (`startMic`/`stopMic`), never their own
  getUserMedia: the stream is shared.
- A live track can take new constraints but not a new device; switching devices needs a new
  getUserMedia call.
- Recordings hold Blobs and object URLs in memory only; removing one revokes its URL.
- Unsupported constraints are ignored by browsers silently; read back what the track reports
  (`readTrackInfo`) rather than trusting what was asked for.
