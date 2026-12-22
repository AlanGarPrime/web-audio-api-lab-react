---
id: codecs
title: Decoding and encoding (WAV, MP3)
paths:
  - src/lib/audio/decode.ts
  - src/lib/audio/wav.ts
  - src/lib/audio/mp3.ts
---
Decodes audio files and recordings into AudioBuffers, resamples them explicitly, and encodes them as WAV (own encoder) or MP3 (lamejs) for the converter.

Key files: `decode.ts` (decoding at `DECODE_SAMPLE_RATE` = 48 kHz, resampling through an
OfflineAudioContext), `wav.ts` (`encodeWav`: 16/24-bit integer PCM, 32-bit float), `mp3.ts`
(lamejs wrapper, `nearestMp3SampleRate`). `mp3BitratesFor` lives in `src/types/preset.ts`
(module `state`); preset import uses it too.

## Review checks

- `decodeAudioData` always resamples to the decoding context's rate and hides the file's
  original rate; resampling stays an explicit, visible step.
- MP3 bitrates depend on the sample rate's MPEG version: always go through
  `mp3BitratesFor()` / `nearestMp3SampleRate()`. lamejs produces garbage on illegal
  combinations instead of throwing. More than two channels must be downmixed first.
- `@breezystack/lamejs` is LGPL-3.0: it stays an unmodified npm dependency (no vendoring or
  forking), and the README keeps its acknowledgement.
