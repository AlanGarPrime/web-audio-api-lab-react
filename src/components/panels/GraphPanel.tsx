/**
 * GraphPanel — AudioContext lifecycle, source selection (mic / oscillator),
 * monitoring and recording of the output, the full effect chain (preset.graph)
 * and live visualization.
 *
 * All graph edits go through store.updateGraph so the preset stays the single
 * source of truth (the store forwards changes to audioEngine.applyGraph).
 */
import { useEffect, useState } from "react";
import {
  Activity,
  AudioWaveform,
  CircleOff,
  Info,
  Mic,
  Pause,
  Play,
  Power,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { InfoRow, ParamSlider, SectionCard, SelectRow, SwitchRow } from "@/components/controls";
import { RecordControls, RecordingRow, StopMicButton } from "@/components/recording";
import { Oscilloscope } from "@/components/viz/Oscilloscope";
import { FrequencyBars } from "@/components/viz/FrequencyBars";
import { Spectrogram } from "@/components/viz/Spectrogram";
import { LevelMeter } from "@/components/viz/LevelMeter";

import { useAppStore } from "@/store/useAppStore";
import { useEngine } from "@/hooks/useEngine";
import { useRecordingSession } from "@/hooks/useRecordingSession";
import { audioEngine } from "@/lib/audio/engine";
import type { OscillatorConfig } from "@/lib/audio/engine";
import { BIQUAD_TYPES, FFT_SIZE_CHOICES, SAMPLE_RATE_CHOICES } from "@/types/preset";
import type { LatencyHintChoice } from "@/types/preset";
import { formatHz, formatSeconds } from "@/lib/format";

const LATENCY_HINT_OPTIONS: Array<{ value: LatencyHintChoice; label: string }> = [
  { value: "interactive", label: "interactive (lowest latency)" },
  { value: "balanced", label: "balanced" },
  { value: "playback", label: "playback (power-friendly)" },
  { value: "custom", label: "custom (seconds)" },
];

function stateBadgeVariant(
  state: AudioContextState | "none",
): "default" | "secondary" | "outline" | "destructive" {
  switch (state) {
    case "running":
      return "default";
    case "suspended":
      return "secondary";
    case "closed":
      return "destructive";
    default:
      return "outline";
  }
}

function formatPan(v: number): string {
  if (Math.abs(v) < 0.005) return "C";
  return v < 0 ? `L ${Math.abs(v).toFixed(2)}` : `R ${v.toFixed(2)}`;
}

/**
 * End of the chain: speakers (monitor) and MediaRecorder. The two are
 * independent, so recording never touches the monitor switch.
 * A separate component, because the recording timer re-renders it 10×/s.
 */
function OutputCard() {
  const snapshot = useEngine();
  const capture = useAppStore((s) => s.preset.capture);
  const recordings = useAppStore((s) => s.recordings);
  const { rec, busyElsewhere, lastRecordingId, begin, finish } = useRecordingSession("graph");

  const hasMediaRecorder = typeof MediaRecorder !== "undefined";
  const hasSource = snapshot.sourceKind !== "none";
  const lastRecording = recordings.find((r) => r.id === lastRecordingId);
  const monitoringMic = snapshot.monitor && snapshot.sourceKind === "mic";
  const speechProcessing =
    capture.echoCancellation || capture.noiseSuppression || capture.autoGainControl;

  const handleStart = async () => {
    try {
      await audioEngine.resume();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
      return;
    }
    const stream = audioEngine.getProcessedStream();
    if (!stream) {
      toast.error("The audio engine has no processed stream — pick a source first.");
      return;
    }
    begin(stream, { processed: true, namePrefix: "FX recording" });
  };

  return (
    <SectionCard
      className="lg:col-span-2"
      title="Output & recording"
      description="Hear the end of the chain and record it with all effects applied. Changes you make while recording are part of the recording."
    >
      <SwitchRow
        label="Monitor (hear the output)"
        checked={snapshot.monitor}
        onCheckedChange={(on) => audioEngine.setMonitor(on)}
        hint="Routes the end of the chain to the speakers. Works with or without recording and can be switched at any time."
      />
      {monitoringMic ? (
        <p className="text-xs font-medium text-destructive">
          Feedback risk: monitoring a live microphone through speakers can howl — use headphones.
        </p>
      ) : null}
      {monitoringMic && speechProcessing ? (
        <p className="text-xs text-muted-foreground">
          Playing an instrument? Echo cancellation, noise suppression and auto gain are tuned for
          speech and can distort it. Turn them off on the Record tab and re-acquire the mic.
        </p>
      ) : null}

      {!hasMediaRecorder ? (
        <Alert variant="destructive">
          <Info />
          <AlertTitle>MediaRecorder is not supported</AlertTitle>
          <AlertDescription>
            This browser cannot record MediaStreams. The effect chain and the monitor still work.
          </AlertDescription>
        </Alert>
      ) : null}

      <RecordControls
        rec={rec}
        onStart={() => void handleStart()}
        onStop={() => void finish()}
        disabled={!hasMediaRecorder || !hasSource || busyElsewhere}
        startLabel="Record with effects"
      />
      <p className="text-xs text-muted-foreground">
        {busyElsewhere
          ? "The Record tab is recording. Stop it there to record here."
          : hasSource
            ? "Format, bitrate and timeslice come from the Record tab, where all recordings are listed."
            : "Pick a source above (microphone or oscillator) or route the player from the Play tab to record."}
      </p>

      {rec.error ? (
        <Alert variant="destructive">
          <Info />
          <AlertTitle>Recorder error</AlertTitle>
          <AlertDescription>{rec.error}</AlertDescription>
        </Alert>
      ) : null}

      {lastRecording ? <RecordingRow key={lastRecording.id} recording={lastRecording} /> : null}
    </SectionCard>
  );
}

export function GraphPanel() {
  const snapshot = useEngine();
  const preset = useAppStore((s) => s.preset);
  const micStream = useAppStore((s) => s.micStream);
  const micBusy = useAppStore((s) => s.micBusy);
  const micError = useAppStore((s) => s.micError);
  const startMic = useAppStore((s) => s.startMic);
  const updateContext = useAppStore((s) => s.updateContext);
  const updateGraph = useAppStore((s) => s.updateGraph);

  const graph = preset.graph;
  const ctxSettings = preset.context;

  const [osc, setOsc] = useState<OscillatorConfig>(() => audioEngine.getOscillatorConfig());

  const isActiveTab = useAppStore((s) => s.activeTab === "graph");
  const recordingAnywhere = useAppStore((s) => s.activeRecording !== null);
  // A recording of the engine's output dies with the context, so lock its lifecycle.
  const contextLocked = useAppStore((s) => s.activeRecording?.processed === true);

  // Poll the engine once per second for live latency / state readouts. The
  // panel stays mounted on other tabs, so poll only while it is visible.
  useEffect(() => {
    if (!isActiveTab) return;
    const id = window.setInterval(() => audioEngine.refreshSnapshot(), 1000);
    return () => window.clearInterval(id);
  }, [isActiveTab]);

  // ----- context lifecycle handlers -----------------------------------------

  const handleRecreate = async () => {
    try {
      const ctx = await audioEngine.recreateContext(useAppStore.getState().preset.context);
      await audioEngine.resume();
      toast.success(`AudioContext created at ${formatHz(ctx.sampleRate)}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  };

  // ----- source handlers -----------------------------------------------------

  const connectMic = (stream: MediaStream) => {
    audioEngine.ensureContext(useAppStore.getState().preset.context);
    audioEngine.connectMicStream(stream);
    void audioEngine.resume();
  };

  const handleStartMicAndConnect = async () => {
    const stream = await startMic();
    if (stream) {
      connectMic(stream);
    } else {
      const message = useAppStore.getState().micError;
      if (message) toast.error(message);
    }
  };

  const startOscillatorSource = () => {
    audioEngine.ensureContext(useAppStore.getState().preset.context);
    audioEngine.startOscillator(osc);
    void audioEngine.resume();
  };

  const handleSourceChange = (value: string) => {
    if (value === "mic") {
      if (micStream) {
        connectMic(micStream);
      } else {
        void handleStartMicAndConnect();
      }
      return;
    }
    if (value === "oscillator") {
      startOscillatorSource();
      return;
    }
    // "none" or "" (item deselected) — silence the chain input.
    audioEngine.stopOscillator();
    audioEngine.disconnectSource();
  };

  const updateOsc = (patch: Partial<OscillatorConfig>) => {
    setOsc((prev) => ({ ...prev, ...patch }));
    audioEngine.updateOscillator(patch);
  };

  const toggleValue = snapshot.sourceKind === "element" ? "" : snapshot.sourceKind;

  return (
    <div className="grid gap-4">
      {snapshot.contextState === "none" ? (
        <Alert>
          <Info />
          <AlertTitle>No AudioContext yet</AlertTitle>
          <AlertDescription>
            Create the AudioContext to start — click “Create / apply settings” below, or just pick
            a source and the context will be created automatically.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---------------- AudioContext ---------------- */}
        <SectionCard
          title="AudioContext"
          description="Constructor options and lifecycle of the shared context."
          action={<Badge variant={stateBadgeVariant(snapshot.contextState)}>{snapshot.contextState}</Badge>}
        >
          <SelectRow
            label="Sample rate"
            value={ctxSettings.sampleRate == null ? "default" : String(ctxSettings.sampleRate)}
            options={[
              { value: "default", label: "Device default" },
              ...SAMPLE_RATE_CHOICES.map((r) => ({ value: String(r), label: formatHz(r) })),
            ]}
            onChange={(v) => updateContext({ sampleRate: v === "default" ? null : Number(v) })}
          />
          <SelectRow
            label="Latency hint"
            value={ctxSettings.latencyHint}
            options={LATENCY_HINT_OPTIONS}
            onChange={(v) => updateContext({ latencyHint: v as LatencyHintChoice })}
            hint="sampleRate and latencyHint are constructor-only options — they cannot be changed on a live context, which is exactly why the recreate button exists."
          />
          {ctxSettings.latencyHint === "custom" ? (
            <ParamSlider
              label="Custom latency"
              value={ctxSettings.customLatencySeconds}
              min={0.001}
              max={0.5}
              step={0.001}
              unit="s"
              format={(v) => v.toFixed(3)}
              onChange={(v) => updateContext({ customLatencySeconds: v })}
            />
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button disabled={contextLocked} onClick={() => void handleRecreate()}>
              <RefreshCw data-icon="inline-start" />
              Create / apply settings
            </Button>
            <Button
              variant="outline"
              disabled={snapshot.contextState !== "suspended"}
              onClick={() => void audioEngine.resume()}
            >
              <Play data-icon="inline-start" />
              Resume
            </Button>
            <Button
              variant="outline"
              disabled={contextLocked || snapshot.contextState !== "running"}
              onClick={() => void audioEngine.suspend()}
            >
              <Pause data-icon="inline-start" />
              Suspend
            </Button>
            <Button
              variant="destructive"
              disabled={
                contextLocked ||
                snapshot.contextState === "none" ||
                snapshot.contextState === "closed"
              }
              onClick={() => void audioEngine.closeContext()}
            >
              <Power data-icon="inline-start" />
              Close
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {contextLocked
              ? "Locked while the chain output is being recorded: recreating, suspending or closing the context would break the recording."
              : "Recreating the context drops captured player elements — the Play tab must re-attach its audio element afterwards. The microphone source reconnects automatically."}
          </p>

          <div className="grid gap-1 rounded-lg border bg-muted/30 p-3">
            <InfoRow
              label="State"
              value={<Badge variant={stateBadgeVariant(snapshot.contextState)}>{snapshot.contextState}</Badge>}
            />
            <InfoRow label="Sample rate" value={formatHz(snapshot.sampleRate)} />
            <InfoRow label="Base latency" value={formatSeconds(snapshot.baseLatency)} />
            <InfoRow label="Output latency" value={formatSeconds(snapshot.outputLatency)} />
          </div>
        </SectionCard>

        {/* ---------------- Source ---------------- */}
        <SectionCard
          title="Source"
          description="What feeds the effect chain. The Play tab can also capture its audio element as a source."
        >
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={0}
            value={toggleValue}
            onValueChange={handleSourceChange}
            className="w-full"
          >
            <ToggleGroupItem value="none" className="flex-1" aria-label="No source">
              <CircleOff data-icon="inline-start" />
              None
            </ToggleGroupItem>
            <ToggleGroupItem value="mic" className="flex-1" aria-label="Microphone source">
              <Mic data-icon="inline-start" />
              Microphone
            </ToggleGroupItem>
            <ToggleGroupItem value="oscillator" className="flex-1" aria-label="Oscillator source">
              <AudioWaveform data-icon="inline-start" />
              Oscillator
            </ToggleGroupItem>
          </ToggleGroup>

          {snapshot.sourceKind === "element" ? (
            <p className="text-xs text-muted-foreground">
              A player element from the Play tab is currently feeding the chain. Picking a source
              here takes over.
            </p>
          ) : null}

          {!micStream ? (
            <div className="flex items-center gap-3">
              <Button
                variant="secondary"
                disabled={micBusy}
                onClick={() => void handleStartMicAndConnect()}
              >
                <Mic data-icon="inline-start" />
                {micBusy ? "Starting mic…" : "Start mic first"}
              </Button>
              <p className="text-xs text-muted-foreground">
                Acquires the microphone with the capture settings from the Devices tab, then
                connects it to the chain.
              </p>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <StopMicButton disabled={recordingAnywhere} />
              <p className="text-xs text-muted-foreground">
                {recordingAnywhere
                  ? "The microphone is on. Stop the recording before turning it off."
                  : "The microphone is on, even when another source is selected or nothing is being recorded."}
              </p>
            </div>
          )}
          {micError ? <p className="text-xs text-destructive">{micError}</p> : null}

          {snapshot.sourceKind === "oscillator" ? (
            <div className="grid gap-4 rounded-lg border p-3">
              <SelectRow
                label="Waveform"
                value={osc.type}
                options={["sine", "square", "sawtooth", "triangle"].map((t) => ({
                  value: t,
                  label: t,
                }))}
                onChange={(v) => updateOsc({ type: v as OscillatorType })}
              />
              <ParamSlider
                label="Frequency"
                value={osc.frequency}
                min={20}
                max={5000}
                step={1}
                format={formatHz}
                onChange={(v) => updateOsc({ frequency: v })}
              />
              <ParamSlider
                label="Detune"
                value={osc.detune}
                min={-1200}
                max={1200}
                step={1}
                unit="cents"
                onChange={(v) => updateOsc({ detune: v })}
              />
            </div>
          ) : null}
        </SectionCard>

        <OutputCard />

        {/* ---------------- Gain ---------------- */}
        <SectionCard
          title="Gain"
          description="GainNode — plain linear volume."
          action={
            <Switch
              checked={graph.gain.enabled}
              onCheckedChange={(v) => updateGraph("gain", { enabled: v })}
              aria-label="Enable gain"
            />
          }
        >
          <ParamSlider
            label="Gain"
            value={graph.gain.gain}
            min={0}
            max={4}
            step={0.01}
            format={(v) => `×${v.toFixed(2)}`}
            disabled={!graph.gain.enabled}
            onChange={(v) => updateGraph("gain", { gain: v })}
          />
        </SectionCard>

        {/* ---------------- Biquad filter ---------------- */}
        <SectionCard
          title="Biquad filter"
          description="BiquadFilterNode — the classic EQ building block."
          action={
            <Switch
              checked={graph.biquad.enabled}
              onCheckedChange={(v) => updateGraph("biquad", { enabled: v })}
              aria-label="Enable biquad filter"
            />
          }
        >
          <SelectRow
            label="Type"
            value={graph.biquad.type}
            options={BIQUAD_TYPES.map((t) => ({ value: t, label: t }))}
            disabled={!graph.biquad.enabled}
            onChange={(v) => updateGraph("biquad", { type: v as BiquadFilterType })}
          />
          <ParamSlider
            label="Frequency"
            value={graph.biquad.frequency}
            min={10}
            max={20000}
            step={1}
            format={formatHz}
            disabled={!graph.biquad.enabled}
            onChange={(v) => updateGraph("biquad", { frequency: v })}
          />
          <ParamSlider
            label="Q"
            value={graph.biquad.q}
            min={0.05}
            max={30}
            step={0.05}
            format={(v) => v.toFixed(2)}
            disabled={!graph.biquad.enabled}
            hint="Resonance/width — used by lowpass, highpass, bandpass, peaking, notch and allpass."
            onChange={(v) => updateGraph("biquad", { q: v })}
          />
          <ParamSlider
            label="Gain"
            value={graph.biquad.gain}
            min={-40}
            max={40}
            step={0.5}
            unit="dB"
            format={(v) => v.toFixed(1)}
            disabled={!graph.biquad.enabled}
            hint="Only lowshelf, highshelf and peaking use gain."
            onChange={(v) => updateGraph("biquad", { gain: v })}
          />
          <ParamSlider
            label="Detune"
            value={graph.biquad.detune}
            min={-1200}
            max={1200}
            step={1}
            unit="cents"
            disabled={!graph.biquad.enabled}
            onChange={(v) => updateGraph("biquad", { detune: v })}
          />
        </SectionCard>

        {/* ---------------- Compressor ---------------- */}
        <SectionCard
          title="Compressor"
          description="DynamicsCompressorNode — evens out loudness."
          action={
            <Switch
              checked={graph.compressor.enabled}
              onCheckedChange={(v) => updateGraph("compressor", { enabled: v })}
              aria-label="Enable compressor"
            />
          }
        >
          <ParamSlider
            label="Threshold"
            value={graph.compressor.threshold}
            min={-100}
            max={0}
            step={1}
            unit="dB"
            disabled={!graph.compressor.enabled}
            onChange={(v) => updateGraph("compressor", { threshold: v })}
          />
          <ParamSlider
            label="Knee"
            value={graph.compressor.knee}
            min={0}
            max={40}
            step={1}
            unit="dB"
            disabled={!graph.compressor.enabled}
            onChange={(v) => updateGraph("compressor", { knee: v })}
          />
          <ParamSlider
            label="Ratio"
            value={graph.compressor.ratio}
            min={1}
            max={20}
            step={0.5}
            format={(v) => `${v.toFixed(1)} : 1`}
            disabled={!graph.compressor.enabled}
            onChange={(v) => updateGraph("compressor", { ratio: v })}
          />
          <ParamSlider
            label="Attack"
            value={graph.compressor.attack}
            min={0}
            max={1}
            step={0.001}
            unit="s"
            format={(v) => v.toFixed(3)}
            disabled={!graph.compressor.enabled}
            onChange={(v) => updateGraph("compressor", { attack: v })}
          />
          <ParamSlider
            label="Release"
            value={graph.compressor.release}
            min={0}
            max={1}
            step={0.005}
            unit="s"
            format={(v) => v.toFixed(3)}
            disabled={!graph.compressor.enabled}
            onChange={(v) => updateGraph("compressor", { release: v })}
          />
        </SectionCard>

        {/* ---------------- Distortion ---------------- */}
        <SectionCard
          title="Distortion"
          description="WaveShaperNode — non-linear waveshaping curve."
          action={
            <Switch
              checked={graph.distortion.enabled}
              onCheckedChange={(v) => updateGraph("distortion", { enabled: v })}
              aria-label="Enable distortion"
            />
          }
        >
          <ParamSlider
            label="Amount"
            value={graph.distortion.amount}
            min={0}
            max={100}
            step={1}
            disabled={!graph.distortion.enabled}
            onChange={(v) => updateGraph("distortion", { amount: v })}
          />
          <SelectRow
            label="Oversample"
            value={graph.distortion.oversample}
            options={[
              { value: "none", label: "none" },
              { value: "2x", label: "2x" },
              { value: "4x", label: "4x" },
            ]}
            disabled={!graph.distortion.enabled}
            hint="Oversampling reduces aliasing at the cost of CPU."
            onChange={(v) => updateGraph("distortion", { oversample: v as OverSampleType })}
          />
        </SectionCard>

        {/* ---------------- Delay ---------------- */}
        <SectionCard
          title="Delay"
          description="DelayNode with a feedback loop and dry/wet mix."
          action={
            <Switch
              checked={graph.delay.enabled}
              onCheckedChange={(v) => updateGraph("delay", { enabled: v })}
              aria-label="Enable delay"
            />
          }
        >
          <ParamSlider
            label="Delay time"
            value={graph.delay.delayTime}
            min={0}
            max={5}
            step={0.01}
            unit="s"
            format={(v) => v.toFixed(2)}
            disabled={!graph.delay.enabled}
            onChange={(v) => updateGraph("delay", { delayTime: v })}
          />
          <ParamSlider
            label="Feedback"
            value={graph.delay.feedback}
            min={0}
            max={0.95}
            step={0.01}
            format={(v) => v.toFixed(2)}
            disabled={!graph.delay.enabled}
            onChange={(v) => updateGraph("delay", { feedback: v })}
          />
          <ParamSlider
            label="Mix"
            value={graph.delay.mix}
            min={0}
            max={1}
            step={0.01}
            format={(v) => `${Math.round((1 - v) * 100)}% dry / ${Math.round(v * 100)}% wet`}
            disabled={!graph.delay.enabled}
            onChange={(v) => updateGraph("delay", { mix: v })}
          />
        </SectionCard>

        {/* ---------------- Stereo panner ---------------- */}
        <SectionCard
          title="Stereo panner"
          description="StereoPannerNode — equal-power left/right placement."
          action={
            <Switch
              checked={graph.panner.enabled}
              onCheckedChange={(v) => updateGraph("panner", { enabled: v })}
              aria-label="Enable stereo panner"
            />
          }
        >
          <ParamSlider
            label="Pan"
            value={graph.panner.pan}
            min={-1}
            max={1}
            step={0.01}
            format={formatPan}
            disabled={!graph.panner.enabled}
            onChange={(v) => updateGraph("panner", { pan: v })}
          />
        </SectionCard>

        {/* ---------------- Analyser ---------------- */}
        <SectionCard
          title="Analyser"
          description="AnalyserNode — feeds every visualizer below. It never leaves the chain."
          action={
            <Badge variant="secondary">
              <Activity />
              always on
            </Badge>
          }
        >
          <SelectRow
            label="FFT size"
            value={String(graph.analyser.fftSize)}
            options={FFT_SIZE_CHOICES.map((n) => ({ value: String(n), label: String(n) }))}
            hint="Bigger = finer frequency resolution, slower time response."
            onChange={(v) => updateGraph("analyser", { fftSize: Number(v) })}
          />
          <ParamSlider
            label="Smoothing time constant"
            value={graph.analyser.smoothingTimeConstant}
            min={0}
            max={0.99}
            step={0.01}
            format={(v) => v.toFixed(2)}
            onChange={(v) => updateGraph("analyser", { smoothingTimeConstant: v })}
          />
          <ParamSlider
            label="Min decibels"
            value={graph.analyser.minDecibels}
            min={-120}
            max={-41}
            step={1}
            unit="dB"
            onChange={(v) =>
              updateGraph("analyser", { minDecibels: Math.min(v, graph.analyser.maxDecibels - 1) })
            }
          />
          <ParamSlider
            label="Max decibels"
            value={graph.analyser.maxDecibels}
            min={-40}
            max={0}
            step={1}
            unit="dB"
            onChange={(v) =>
              updateGraph("analyser", { maxDecibels: Math.max(v, graph.analyser.minDecibels + 1) })
            }
          />
        </SectionCard>

        {/* ---------------- Visualization ---------------- */}
        <SectionCard
          title="Visualization"
          description={
            <>
              Live views of the analyser tap. Chain order is fixed: source → gain → filter →
              compressor → distortion → delay → panner → analyser → output.
            </>
          }
          className="lg:col-span-2"
        >
          <div className="grid gap-4 lg:grid-cols-2">
            <figure className="grid gap-1.5">
              <Oscilloscope className="h-32" />
              <figcaption className="text-xs text-muted-foreground">
                Oscilloscope — time domain waveform
              </figcaption>
            </figure>
            <figure className="grid gap-1.5">
              <FrequencyBars className="h-32" />
              <figcaption className="text-xs text-muted-foreground">
                Frequency bars — FFT magnitude
              </figcaption>
            </figure>
            <figure className="grid gap-1.5">
              <Spectrogram className="h-32" />
              <figcaption className="text-xs text-muted-foreground">
                Spectrogram — frequency over time
              </figcaption>
            </figure>
            <figure className="grid gap-1.5 lg:col-span-2">
              <LevelMeter className="h-16 lg:col-span-2" />
              <figcaption className="text-xs text-muted-foreground">Level meter — output level</figcaption>
            </figure>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
