/**
 * Frequency-domain bar meter: byte FFT magnitudes aggregated into ~64 bars
 * with rounded tops, a vertical accent gradient, and subtle dB / Hz axis
 * hints. Bin count is re-read every frame (fftSize can change live).
 */
import { useRef } from "react";
import { audioEngine } from "@/lib/audio/engine";
import { cn } from "@/lib/utils";
import {
  drawIdleLabel,
  lighten,
  useVizCanvas,
  withAlpha,
  VIZ_FONT_XS,
} from "@/components/viz/useVizCanvas";

const MAX_BARS = 64;

function shortHz(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return `${k >= 10 || Number.isInteger(k) ? Math.round(k) : k.toFixed(1)}k`;
  }
  return `${Math.round(hz)}`;
}

export function FrequencyBars({ className }: { className?: string }) {
  const dataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const gradientRef = useRef<{ key: string; gradient: CanvasGradient } | null>(null);

  const canvasRef = useVizCanvas((ctx, w, h, frame) => {
    ctx.clearRect(0, 0, w, h);
    const { theme } = frame;

    const top = 6;
    const axisH = 14;
    const padX = 6;
    const baseline = Math.max(top + 4, h - axisH);
    const plotH = baseline - top;

    const analyser = audioEngine.getAnalyser();
    const running = audioEngine.getContext()?.state === "running";

    let bins: Uint8Array<ArrayBuffer> | null = null;
    if (analyser && running) {
      const binCount = analyser.frequencyBinCount; // re-read every frame
      let data = dataRef.current;
      if (!data || data.length !== binCount) {
        data = new Uint8Array(binCount);
        dataRef.current = data;
      }
      analyser.getByteFrequencyData(data);
      bins = data;
    }

    const barCount = Math.min(MAX_BARS, analyser ? analyser.frequencyBinCount : MAX_BARS);
    const gap = 2;
    const barW = Math.max(1, (w - padX * 2 - gap * (barCount - 1)) / barCount);

    // Baseline hairline.
    ctx.strokeStyle = withAlpha(theme.muted, 0.3);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, baseline + 0.5);
    ctx.lineTo(w - padX, baseline + 0.5);
    ctx.stroke();

    // Vertical gradient, cached per height/theme.
    const key = `${h}|${theme.accent.css}`;
    let cached = gradientRef.current;
    if (!cached || cached.key !== key) {
      const g = ctx.createLinearGradient(0, baseline, 0, top);
      g.addColorStop(0, withAlpha(theme.accent, 0.45));
      g.addColorStop(0.55, theme.accent.css);
      g.addColorStop(1, lighten(theme.accent, 0.55));
      cached = { key, gradient: g };
      gradientRef.current = cached;
    }

    const canRound = typeof ctx.roundRect === "function";
    ctx.fillStyle = bins ? cached.gradient : withAlpha(theme.muted, 0.3);

    const binCount = bins ? bins.length : 0;
    for (let i = 0; i < barCount; i++) {
      let v = 0;
      if (bins) {
        // Average the bins covered by this bar.
        const start = Math.floor((i * binCount) / barCount);
        const end = Math.max(start + 1, Math.floor(((i + 1) * binCount) / barCount));
        let sum = 0;
        for (let j = start; j < end; j++) sum += bins[j];
        v = sum / (end - start) / 255;
      }
      const x = padX + i * (barW + gap);
      const bh = Math.max(2, v * plotH);
      const y = baseline - bh;
      const r = Math.min(barW / 2, 3, bh / 2);
      ctx.beginPath();
      if (canRound) {
        ctx.roundRect(x, y, barW, bh, [r, r, 0, 0]);
      } else {
        ctx.rect(x, y, barW, bh);
      }
      ctx.fill();
    }

    if (!bins) {
      drawIdleLabel(ctx, w / 2, top + plotH / 2, frame);
      return;
    }

    // ----- axis hints -----
    const sampleRate = audioEngine.getContext()?.sampleRate ?? null;
    ctx.font = VIZ_FONT_XS;
    ctx.fillStyle = withAlpha(theme.muted, 0.65);

    if (sampleRate != null) {
      const nyquist = sampleRate / 2;
      const plotW = w - padX * 2;
      ctx.textBaseline = "top";
      for (let i = 0; i <= 4; i++) {
        const x = padX + (plotW * i) / 4;
        ctx.textAlign = i === 0 ? "left" : i === 4 ? "right" : "center";
        ctx.fillText(shortHz((nyquist * i) / 4), x, baseline + 4);
      }
    }

    // dB range from the analyser, tucked into the right edge of the plot.
    if (analyser) {
      ctx.textAlign = "right";
      ctx.textBaseline = "top";
      ctx.fillText(`${Math.round(analyser.maxDecibels)} dB`, w - padX - 2, top);
      ctx.textBaseline = "bottom";
      ctx.fillText(`${Math.round(analyser.minDecibels)} dB`, w - padX - 2, baseline - 3);
    }
  });

  return (
    <div className={cn("relative h-40 overflow-hidden rounded-md border bg-muted/30", className)}>
      <canvas ref={canvasRef} className="block h-full w-full" aria-label="Frequency bars" />
    </div>
  );
}
