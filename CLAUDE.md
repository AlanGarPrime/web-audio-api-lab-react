# Web Audio Lab — project notes for Claude

Interactive playground for the Web Audio API: recording with every getUserMedia
constraint, MediaRecorder options, an AudioContext effect chain, WAV/MP3
conversion, and exportable JSON presets. Ships as a static site to GitHub Pages.
UI language is English; conversation with the owner is usually Russian.

## Commands

- Package manager is **pnpm** (owner preference, for its script-blocking security). Never use npm/npx here.
- `pnpm dev` / `pnpm build` (tsc -b && vite build) / `pnpm preview`
- Add shadcn components: `pnpm dlx shadcn@latest add <name>` (CLI v4: pass `-p nova -b radix` on re-init; plain `init` hangs on an interactive preset prompt in non-TTY shells)
- Deploy: `.github/workflows/deploy.yml` builds with `VITE_BASE=/<repo-name>/`; local builds stay at base `/`.

## Architecture (the one thing to understand first)

Serializable state and live audio objects are strictly separated:

- **zustand store** [src/store/useAppStore.ts](src/store/useAppStore.ts) owns everything JSON-able:
  the preset (the exportable product), recordings metadata, outputDeviceId, activeTab —
  plus the shared `micStream` (panels must get the mic via `startMic`/`stopMic`, never
  their own getUserMedia).
- **AudioEngine singleton** [src/lib/audio/engine.ts](src/lib/audio/engine.ts) owns the single
  AudioContext and all nodes. React reads it only through `useEngine()`
  (useSyncExternalStore snapshot). Command direction: store/panels → engine method calls.
- Bridge: `store.updateGraph()` both updates the preset AND calls `audioEngine.applyGraph()` —
  the preset always describes what you hear. Keep that invariant.

Chain (fixed order): source → gain → biquad → compressor → distortion → delay → panner
→ analyser → masterOut → { monitorGain → speakers, MediaStreamAudioDestinationNode }.
The streamDest fork is what enables "processed" recording (MediaRecorder on the
post-effects stream, independent of the monitor).

## Invariants & gotchas (hard-won, do not "simplify" away)

- **Node pool is created once per context.** Effect enable/disable = re-routing
  (`rewireChain`); slider moves = `AudioParam.value` writes. Never rebuild nodes per change.
  `disconnect()` severs only OUTGOING links — that's why `delayInput` is absent from the
  disconnect list and the delay sub-graph/tail wiring survives rewires.
- **Chromium: `createMediaElementSource` works ONCE per element, forever** (even across
  contexts). Hence `contextGeneration` in the engine snapshot; PlayerPanel rebuilds its
  WaveSurfer (fresh `<audio>`) on generation change or when disabling graph routing.
- **sampleRate/latencyHint are AudioContext constructor-only** → `recreateContext()`.
  It auto-restores mic and oscillator sources; element captures are unrecoverable (above).
- **Tabs `record` and `play` are forceMount** in [src/App.tsx](src/App.tsx) (hidden via
  `data-[state=inactive]:hidden`): an active recording / routed playback must survive tab
  switches. Other tabs unmount normally. This came out of an adversarial review — a tab
  switch used to abort recordings.
- **Feedback guards:** RecorderPanel switches the monitor OFF (with a toast) before wiring
  the mic into the engine; PlayerPanel remembers prior monitor state on routing enable and
  restores it on every teardown path. Don't add new mic+monitor paths without a guard.
- **`decodeAudioData` always resamples to the decoding context's rate** — the source file's
  original sample rate is NOT exposed by the API. Converter decodes at fixed 48 kHz
  (`DECODE_SAMPLE_RATE`), then resampling is an explicit OfflineAudioContext step.
- **MP3 legality:** valid bitrates depend on the sample rate's MPEG version —
  always go through `mp3BitratesFor()` / `nearestMp3SampleRate()`. lamejs will produce
  garbage on illegal combos, not throw.
- **Preset import is sanitized** in [src/lib/preset-io.ts](src/lib/preset-io.ts):
  forgiving merge + `coerceChoice` for every enum/choice field, each fallback reported as a
  warning. Enum garbage must never reach the engine or encoders (fftSize/latencyHint used
  to crash it). Extend the sanitation when adding preset fields.
- **AnalyserNode min/maxDecibels assignment order matters** (min ≥ current max throws) —
  see `applyGraph`.
- **Oscillator nodes are one-shot** by spec: `startOscillator` creates a new node each time;
  `updateOscillator` mutates params of the running one; config outlives the node.
- Viz components ([src/components/viz/](src/components/viz/)) take `{ className?: string }`
  ONLY and poll `audioEngine.getAnalyser()` inside a rAF loop via `useVizCanvas` (handles
  DPR, ResizeObserver, theme colors from CSS vars through a 1×1 scratch canvas). No React
  state per frame.
- Recordings hold Blobs + object URLs in memory only; `removeRecording` revokes URLs.
- TS is strict with `verbatimModuleSyntax` (type-only imports must use `import type`) and
  `noUnusedLocals` — the build fails on violations.

## UI conventions

- shadcn/ui (radix, "nova" preset, Tailwind v4, tokens like `bg-background`); dark theme is
  default, toggled by class on `<html>`, persisted as localStorage `web-audio-lab-theme`.
- Panels live in [src/components/panels/](src/components/panels/), one named export each;
  build controls from [src/components/controls.tsx](src/components/controls.tsx)
  (SectionCard/ParamSlider/SwitchRow/SelectRow/InfoRow) for a uniform look.
- Toasts via `import { toast } from "sonner"`.
- Unsupported browser APIs must degrade to an explanatory Alert — the app is itself a
  capability showcase (see the Support tab / [src/lib/audio/support.ts](src/lib/audio/support.ts)).

## Licensing

Repo is MIT (owner: Alexander Garkavenko). `@breezystack/lamejs` is **LGPL-3.0** — keep it
an unmodified npm dependency and keep the acknowledgement section in README. Don't vendor
or fork it; if MP3 ever becomes a licensing problem, drop it and keep WAV (our own encoder).
