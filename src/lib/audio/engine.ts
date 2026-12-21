import type { ContextSettings, GraphSettings } from "@/types/preset";

/**
 * AudioEngine — the single shared AudioContext of the app plus the effect
 * chain built from preset.graph:
 *
 *   source (mic | media element | oscillator)
 *     → gain → biquad → compressor → distortion → delay → panner
 *     → analyser → masterOut ─┬→ monitorGain → ctx.destination (speakers)
 *                             └→ MediaStreamAudioDestinationNode (processed stream
 *                                for MediaRecorder "processed" mode)
 *
 * Disabled effects are bypassed by routing, but their nodes persist, so
 * slider moves only touch AudioParams (no node churn).
 *
 * React components subscribe via useSyncExternalStore (see hooks/useEngine.ts).
 *
 * Caveat (Chromium): an HTMLMediaElement can be captured by
 * createMediaElementSource only ONCE per element, even after the context is
 * closed. Recreating the context therefore drops element sources — the player
 * must create a fresh <audio> element and re-attach.
 */

export type SourceKind = "none" | "mic" | "element" | "oscillator";

export interface OscillatorConfig {
  type: OscillatorType;
  frequency: number;
  detune: number;
}

export interface EngineSnapshot {
  running: boolean;
  contextState: AudioContextState | "none";
  sampleRate: number | null;
  baseLatency: number | null;
  outputLatency: number | null;
  sourceKind: SourceKind;
  monitor: boolean;
  /** Bumped every time the context is (re)created — players key their <audio> off this. */
  contextGeneration: number;
}

interface EffectChainNodes {
  gain: GainNode;
  biquad: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  distortion: WaveShaperNode;
  delayInput: GainNode;
  delayOutput: GainNode;
  delayDry: GainNode;
  delayWet: GainNode;
  delayNode: DelayNode;
  delayFeedback: GainNode;
  panner: StereoPannerNode;
  analyser: AnalyserNode;
  masterOut: GainNode;
  monitorGain: GainNode;
  streamDest: MediaStreamAudioDestinationNode;
}

const MAX_DELAY_SECONDS = 5;

class AudioEngine {
  private ctx: AudioContext | null = null;
  private nodes: EffectChainNodes | null = null;
  private graph: GraphSettings | null = null;

  private sourceKind: SourceKind = "none";
  private sourceNode: AudioNode | null = null;
  private micStream: MediaStream | null = null;
  private oscillator: OscillatorNode | null = null;
  private oscillatorConfig: OscillatorConfig = { type: "sine", frequency: 440, detune: 0 };
  private capturedElements = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();

  private monitor = false;
  private contextGeneration = 0;

  private listeners = new Set<() => void>();
  private snapshot: EngineSnapshot = this.computeSnapshot();
  private distortionCurveCache = new Map<number, Float32Array>();

  // ----- React subscription -------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): EngineSnapshot => this.snapshot;

  private notify(): void {
    this.snapshot = this.computeSnapshot();
    for (const l of this.listeners) l();
  }

  private computeSnapshot(): EngineSnapshot {
    const ctx = this.ctx;
    return {
      running: ctx?.state === "running",
      contextState: ctx ? ctx.state : "none",
      sampleRate: ctx ? ctx.sampleRate : null,
      baseLatency: ctx ? ctx.baseLatency : null,
      outputLatency: ctx && "outputLatency" in ctx ? ctx.outputLatency : null,
      sourceKind: this.sourceKind,
      monitor: this.monitor,
      contextGeneration: this.contextGeneration,
    };
  }

  /** Call from a rAF loop if you want live outputLatency readings. */
  refreshSnapshot(): void {
    this.notify();
  }

  // ----- Context lifecycle ---------------------------------------------------

  getContext(): AudioContext | null {
    return this.ctx;
  }

  /** Create the context (and node pool) if needed, using the given settings. */
  ensureContext(settings: ContextSettings): AudioContext {
    if (this.ctx && this.ctx.state !== "closed") return this.ctx;

    const options: AudioContextOptions = {
      latencyHint:
        settings.latencyHint === "custom" ? settings.customLatencySeconds : settings.latencyHint,
    };
    if (settings.sampleRate != null) options.sampleRate = settings.sampleRate;

    let ctx: AudioContext;
    try {
      ctx = new AudioContext(options);
    } catch {
      // Some browsers reject exotic sample rates — retry with the default.
      delete options.sampleRate;
      ctx = new AudioContext(options);
    }
    this.ctx = ctx;
    this.contextGeneration += 1;
    this.buildNodePool(ctx);
    if (this.graph) this.applyGraph(this.graph);
    ctx.onstatechange = () => this.notify();
    this.notify();
    return ctx;
  }

  /**
   * Tear down and recreate the context with new settings (sampleRate /
   * latencyHint changes require it). Mic and oscillator sources are
   * reconnected automatically; element sources are dropped (see class docs).
   */
  async recreateContext(settings: ContextSettings): Promise<AudioContext> {
    const micStream = this.micStream;
    const hadMic = this.sourceKind === "mic";
    const hadOsc = this.sourceKind === "oscillator";
    await this.closeContext();
    const ctx = this.ensureContext(settings);
    if (hadMic && micStream && micStream.active) {
      this.connectMicStream(micStream);
    } else if (hadOsc) {
      // startOscillator() with no args replays the retained oscillatorConfig.
      this.startOscillator();
    }
    return ctx;
  }

  async resume(): Promise<void> {
    if (this.ctx && this.ctx.state === "suspended") {
      await this.ctx.resume();
      this.notify();
    }
  }

  async suspend(): Promise<void> {
    if (this.ctx && this.ctx.state === "running") {
      await this.ctx.suspend();
      this.notify();
    }
  }

  async closeContext(): Promise<void> {
    this.stopOscillator();
    this.disconnectSource();
    const ctx = this.ctx;
    this.ctx = null;
    this.nodes = null;
    this.capturedElements = new WeakMap();
    if (ctx && ctx.state !== "closed") {
      try {
        await ctx.close();
      } catch {
        // already closed
      }
    }
    this.notify();
  }

  // ----- Node pool & routing -------------------------------------------------

  private buildNodePool(ctx: AudioContext): void {
    const nodes: EffectChainNodes = {
      gain: ctx.createGain(),
      biquad: ctx.createBiquadFilter(),
      compressor: ctx.createDynamicsCompressor(),
      distortion: ctx.createWaveShaper(),
      delayInput: ctx.createGain(),
      delayOutput: ctx.createGain(),
      delayDry: ctx.createGain(),
      delayWet: ctx.createGain(),
      delayNode: ctx.createDelay(MAX_DELAY_SECONDS),
      delayFeedback: ctx.createGain(),
      panner: ctx.createStereoPanner(),
      analyser: ctx.createAnalyser(),
      masterOut: ctx.createGain(),
      monitorGain: ctx.createGain(),
      streamDest: ctx.createMediaStreamDestination(),
    };

    // Delay sub-graph wiring is static; enable/disable happens in the outer chain.
    nodes.delayInput.connect(nodes.delayDry);
    nodes.delayDry.connect(nodes.delayOutput);
    nodes.delayInput.connect(nodes.delayNode);
    nodes.delayNode.connect(nodes.delayWet);
    nodes.delayWet.connect(nodes.delayOutput);
    nodes.delayNode.connect(nodes.delayFeedback);
    nodes.delayFeedback.connect(nodes.delayNode);

    // Tail of the chain is static too.
    nodes.analyser.connect(nodes.masterOut);
    nodes.masterOut.connect(nodes.monitorGain);
    nodes.monitorGain.connect(ctx.destination);
    nodes.masterOut.connect(nodes.streamDest);
    nodes.monitorGain.gain.value = this.monitor ? 1 : 0;

    this.nodes = nodes;
  }

  /** Apply preset.graph: set every AudioParam and re-route enabled effects. */
  applyGraph(graph: GraphSettings): void {
    this.graph = graph;
    const ctx = this.ctx;
    const n = this.nodes;
    if (!ctx || !n) return;

    n.gain.gain.value = graph.gain.gain;

    n.biquad.type = graph.biquad.type;
    n.biquad.frequency.value = clamp(graph.biquad.frequency, 10, ctx.sampleRate / 2);
    n.biquad.Q.value = graph.biquad.q;
    n.biquad.gain.value = graph.biquad.gain;
    n.biquad.detune.value = graph.biquad.detune;

    n.compressor.threshold.value = graph.compressor.threshold;
    n.compressor.knee.value = graph.compressor.knee;
    n.compressor.ratio.value = graph.compressor.ratio;
    n.compressor.attack.value = graph.compressor.attack;
    n.compressor.release.value = graph.compressor.release;

    n.distortion.curve = this.getDistortionCurve(graph.distortion.amount);
    n.distortion.oversample = graph.distortion.oversample;

    n.delayNode.delayTime.value = clamp(graph.delay.delayTime, 0, MAX_DELAY_SECONDS);
    n.delayFeedback.gain.value = clamp(graph.delay.feedback, 0, 0.95);
    n.delayWet.gain.value = clamp(graph.delay.mix, 0, 1);
    n.delayDry.gain.value = 1 - clamp(graph.delay.mix, 0, 1);

    n.panner.pan.value = clamp(graph.panner.pan, -1, 1);

    const a = graph.analyser;
    n.analyser.fftSize = a.fftSize;
    n.analyser.smoothingTimeConstant = clamp(a.smoothingTimeConstant, 0, 1);
    if (a.minDecibels < a.maxDecibels) {
      // Order matters: assigning min > current max throws.
      if (a.minDecibels >= n.analyser.maxDecibels) {
        n.analyser.maxDecibels = a.maxDecibels;
        n.analyser.minDecibels = a.minDecibels;
      } else {
        n.analyser.minDecibels = a.minDecibels;
        n.analyser.maxDecibels = a.maxDecibels;
      }
    }

    this.rewireChain();
  }

  /** Chain of enabled effect entry/exit points, in fixed order. */
  private enabledUnits(): Array<{ input: AudioNode; output: AudioNode }> {
    const n = this.nodes!;
    const g = this.graph;
    if (!g) return [];
    const units: Array<{ input: AudioNode; output: AudioNode }> = [];
    if (g.gain.enabled) units.push({ input: n.gain, output: n.gain });
    if (g.biquad.enabled) units.push({ input: n.biquad, output: n.biquad });
    if (g.compressor.enabled) units.push({ input: n.compressor, output: n.compressor });
    if (g.distortion.enabled) units.push({ input: n.distortion, output: n.distortion });
    if (g.delay.enabled) units.push({ input: n.delayInput, output: n.delayOutput });
    if (g.panner.enabled) units.push({ input: n.panner, output: n.panner });
    return units;
  }

  private rewireChain(): void {
    const n = this.nodes;
    if (!n) return;

    // Disconnect the outer chain links. disconnect() only severs OUTGOING
    // connections, so the delay sub-graph internals and the tail stay wired
    // (delayInput is deliberately not in this list — its outputs are internal).
    for (const node of [n.gain, n.biquad, n.compressor, n.distortion, n.delayOutput, n.panner]) {
      try {
        node.disconnect();
      } catch {
        /* not connected */
      }
    }

    const units = this.enabledUnits();
    for (let i = 0; i < units.length; i++) {
      const next = i + 1 < units.length ? units[i + 1].input : n.analyser;
      units[i].output.connect(next);
    }

    this.connectSourceToChain();
  }

  private chainEntry(): AudioNode {
    const n = this.nodes!;
    const units = this.enabledUnits();
    return units.length > 0 ? units[0].input : n.analyser;
  }

  private connectSourceToChain(): void {
    if (!this.sourceNode || !this.nodes) return;
    try {
      this.sourceNode.disconnect();
    } catch {
      /* not connected */
    }
    this.sourceNode.connect(this.chainEntry());
  }

  // ----- Sources -------------------------------------------------------------

  /** Connect a microphone stream as the chain source. */
  connectMicStream(stream: MediaStream): void {
    const ctx = this.ctx;
    if (!ctx || !this.nodes) throw new Error("AudioContext is not created yet.");
    this.disconnectSource();
    const source = ctx.createMediaStreamSource(stream);
    this.sourceNode = source;
    this.sourceKind = "mic";
    this.micStream = stream;
    this.connectSourceToChain();
    this.notify();
  }

  /**
   * Capture an HTMLMediaElement. The returned source is cached per element
   * (Chromium allows createMediaElementSource only once per element).
   */
  connectElement(element: HTMLMediaElement): void {
    const ctx = this.ctx;
    if (!ctx || !this.nodes) throw new Error("AudioContext is not created yet.");
    this.disconnectSource();
    let source = this.capturedElements.get(element);
    if (!source) {
      source = ctx.createMediaElementSource(element);
      this.capturedElements.set(element, source);
    }
    this.sourceNode = source;
    this.sourceKind = "element";
    this.connectSourceToChain();
    this.notify();
  }

  /** true if the element was already captured by the CURRENT context. */
  isElementCaptured(element: HTMLMediaElement): boolean {
    return this.capturedElements.has(element);
  }

  startOscillator(config?: Partial<OscillatorConfig>): void {
    const ctx = this.ctx;
    if (!ctx || !this.nodes) throw new Error("AudioContext is not created yet.");
    this.oscillatorConfig = { ...this.oscillatorConfig, ...config };
    this.disconnectSource();
    const osc = ctx.createOscillator();
    osc.type = this.oscillatorConfig.type;
    osc.frequency.value = this.oscillatorConfig.frequency;
    osc.detune.value = this.oscillatorConfig.detune;
    osc.start();
    this.oscillator = osc;
    this.sourceNode = osc;
    this.sourceKind = "oscillator";
    this.connectSourceToChain();
    this.notify();
  }

  updateOscillator(config: Partial<OscillatorConfig>): void {
    this.oscillatorConfig = { ...this.oscillatorConfig, ...config };
    if (this.oscillator) {
      if (config.type) this.oscillator.type = config.type;
      if (config.frequency != null) this.oscillator.frequency.value = config.frequency;
      if (config.detune != null) this.oscillator.detune.value = config.detune;
    }
  }

  getOscillatorConfig(): OscillatorConfig {
    return this.oscillatorConfig;
  }

  stopOscillator(): void {
    if (this.oscillator) {
      try {
        this.oscillator.stop();
      } catch {
        /* already stopped */
      }
      if (this.sourceNode === this.oscillator) {
        this.sourceNode = null;
        this.sourceKind = "none";
      }
      this.oscillator.disconnect();
      this.oscillator = null;
      this.notify();
    }
  }

  /** Detach whatever source is currently feeding the chain. */
  disconnectSource(): void {
    if (this.sourceKind === "oscillator") {
      this.stopOscillator();
      return;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        /* not connected */
      }
    }
    this.sourceNode = null;
    this.sourceKind = "none";
    if (this.micStream) this.micStream = null;
    this.notify();
  }

  // ----- Outputs & taps ------------------------------------------------------

  setMonitor(on: boolean): void {
    this.monitor = on;
    if (this.nodes && this.ctx) {
      // Short ramp avoids clicks when toggling.
      const t = this.ctx.currentTime;
      this.nodes.monitorGain.gain.cancelScheduledValues(t);
      this.nodes.monitorGain.gain.setTargetAtTime(on ? 1 : 0, t, 0.01);
    }
    this.notify();
  }

  getSampleRate(): number | null {
    return this.getContext()?.sampleRate ?? null;
  }

  getAnalyser(): AnalyserNode | null {
    return this.nodes?.analyser ?? null;
  }

  /** Post-effects stream — feed this to MediaRecorder for "processed" recording. */
  getProcessedStream(): MediaStream | null {
    return this.nodes?.streamDest.stream ?? null;
  }

  getCurrentGraph(): GraphSettings | null {
    return this.graph;
  }

  // ----- misc ----------------------------------------------------------------

  private getDistortionCurve(amount: number): Float32Array {
    const key = Math.round(clamp(amount, 0, 100) * 10) / 10;
    let curve = this.distortionCurveCache.get(key);
    if (!curve) {
      curve = makeDistortionCurve(key);
      this.distortionCurveCache.set(key, curve);
    }
    return curve;
  }
}

function makeDistortionCurve(amount: number): Float32Array {
  const k = amount;
  const samples = 44100;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The one shared engine instance. */
export const audioEngine = new AudioEngine();
