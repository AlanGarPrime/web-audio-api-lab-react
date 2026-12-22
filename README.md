# Web Audio Lab

An interactive playground for the **Web Audio API** and the browser media stack.
Every knob the browser exposes — capture constraints, `MediaRecorder` options,
`AudioContext` settings, a full effect chain — in one page, with live
visualization, recording, format conversion and **exportable JSON presets**.

Built with React 19, Vite, TypeScript, Tailwind CSS v4 and [shadcn/ui](https://ui.shadcn.com).
Everything runs locally in your browser — no audio ever leaves the page.

## Why

Browser audio is full of hidden knobs: `getUserMedia` constraints the browser
may or may not honor, `MediaRecorder` codecs that differ per browser
(WebM/Opus, MP4/AAC…), and the inevitable conversion step when a backend —
speech-to-text, audio analysis, archival — expects one canonical format such
as 16 kHz mono PCM WAV. Getting those settings right usually takes trial and
error scattered across docs and test pages. This app puts all of them in one
place: visible, tweakable and exportable as a preset file you can drop into
any other project.

## Features

- **Devices** — enumerate audio inputs/outputs, pick a capture device, switch
  playback output (`setSinkId`), test outputs with a beep.
- **Record** — every `getUserMedia` audio constraint (echo cancellation, noise
  suppression, AGC, voice isolation, sample rate, channels, latency…),
  requested vs **actually applied** track settings, all `MediaRecorder`
  options (mime type/codec, bitrate, timeslice chunking), record raw or
  through the effect graph, live level meter and waveform, recordings library.
- **Play** — load any audio file or recording, waveform seek/zoom
  (wavesurfer.js), playback rate with pitch preservation, route playback
  through the effect graph.
- **Graph & FX** — `AudioContext` sample rate & latency hint, live
  base/output latency readouts, oscillator test source, and a full chain:
  gain → biquad filter → compressor → distortion → delay → panner → analyser,
  each with every parameter exposed. Hear the result live and record it with
  the effects applied, from the microphone, the oscillator or the player.
  Oscilloscope, frequency bars, spectrogram and level meter visualizations.
- **Convert** — decode anything the browser can play (WebM/Opus, Ogg, MP4/AAC,
  MP3, WAV, FLAC) and re-encode to **WAV** (16/24-bit PCM, 32-bit float) or
  **MP3** (lamejs, MPEG-1/2/2.5 bitrates) at any target sample rate and
  channel count — the resample/downmix pipeline is shown explicitly.
- **Presets** — the entire configuration serializes to a single JSON file:
  export, import, copy, plus built-in presets (Azure Speech 16 kHz WAV,
  chunked Opus speech capture, hi-fi 48 kHz capture, podcast MP3).
- **Support** — a capability report for the current browser: which recording
  mime types, APIs and constraints are supported; copy it as Markdown.

## Development

```sh
pnpm install
pnpm dev       # start dev server
pnpm build     # typecheck + production build
pnpm preview   # serve the production build
```

## Deploying to GitHub Pages

The repo ships with `.github/workflows/deploy.yml`. One-time setup:

1. Push the project to GitHub.
2. In the repo: **Settings → Pages → Source → GitHub Actions**.
3. Push to `main` (or run the workflow manually) — the site appears at
   `https://<user>.github.io/<repo>/`.

The Vite base path is injected by the workflow via the `VITE_BASE` env var,
so local builds keep working from `/`.

> **Note:** microphone access requires a secure context. GitHub Pages is
> HTTPS, and `localhost` works in dev — but opening `dist/index.html` from
> disk will not allow recording.

## Preset format

A preset is plain JSON mirroring the browser APIs 1:1:

```jsonc
{
  "name": "Azure Speech — 16 kHz mono WAV",
  "version": 1,
  "capture":    { "echoCancellation": true, "noiseSuppression": true, "autoGainControl": true, "channelCount": 1, "sampleRate": 16000, ... },
  "recorder":   { "mimeType": "audio/webm;codecs=opus", "audioBitsPerSecond": 32000, "timesliceMs": 1000, "source": "raw" },
  "context":    { "sampleRate": 16000, "latencyHint": "interactive", ... },
  "graph":      { "gain": {...}, "biquad": {...}, "compressor": {...}, "distortion": {...}, "delay": {...}, "panner": {...}, "analyser": {...} },
  "conversion": { "format": "wav", "sampleRate": 16000, "channels": 1, "wavBitDepth": 16, "mp3BitrateKbps": 64 }
}
```

`capture` feeds `getUserMedia`, `recorder` feeds `new MediaRecorder(...)`,
`context` feeds `new AudioContext(...)`, `graph` describes the effect chain
and `conversion` the target file format. The **Presets** tab includes a
ready-to-paste consumption snippet.

## License & acknowledgements

This project is licensed under the [MIT License](LICENSE).

It stands on the shoulders of some excellent open-source work:

- [@breezystack/lamejs](https://github.com/shijinyu/lamejs) — pure-JS MP3
  encoder (a maintained fork of lamejs, itself a port of LAME). Licensed
  under **LGPL-3.0**; it is used as an unmodified library dependency, and its
  license applies to the library itself.
- [wavesurfer.js](https://wavesurfer.xyz) — waveform rendering (BSD-3-Clause).
- [shadcn/ui](https://ui.shadcn.com) + [Radix UI](https://www.radix-ui.com) —
  UI components (MIT).
- [Geist](https://vercel.com/font) typeface via Fontsource (SIL OFL 1.1).

Built with the help of [Claude Code](https://claude.com/claude-code).
