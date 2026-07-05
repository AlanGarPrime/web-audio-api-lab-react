/**
 * Horizontal RMS level meter with a decaying peak-hold marker and a numeric
 * dBFS readout. Uses getFloatTimeDomainData when available (byte fallback
 * otherwise). Scale: -60 dBFS … 0 dBFS with green→yellow→red zones.
 */
import { useRef } from "react";
import { audioEngine } from "@/lib/audio/engine";
import { cn } from "@/lib/utils";
import {
  drawIdleLabel,
  useVizCanvas,
  withAlpha,
  VIZ_FONT_MONO,
  VIZ_FONT_XS,
} from "@/components/viz/useVizCanvas";

const MIN_DB = -60;
/** Hold the peak this long before it starts to fall. */
const HOLD_MS = 500;
/** Decay rate after the hold: full scale (60 dB) in 1.5 s. */
const DECAY_DB_PER_S = 40;

const HAS_P2D_ROUND = typeof Path2D !== "undefined" && typeof Path2D.prototype.roundRect === "function";

function roundedRectPath(x: number, y: number, w: number, h: number, r: number): Path2D {
  const p = new Path2D();
  if (HAS_P2D_ROUND) p.roundRect(x, y, w, h, r);
  else p.rect(x, y, w, h);
  return p;
}

interface MeterState {
  dispDb: number;
  holdDb: number;
  holdAt: number;
  lastTime: number | null;
}

export function LevelMeter({ className }: { className?: string }) {
  const floatRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const byteRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const gradientRef = useRef<{ key: string; gradient: CanvasGradient } | null>(null);
  const stateRef = useRef<MeterState>({ dispDb: MIN_DB, holdDb: MIN_DB, holdAt: 0, lastTime: null });

  const canvasRef = useVizCanvas((ctx, w, h, frame) => {
    ctx.clearRect(0, 0, w, h);
    const { theme } = frame;
    const s = stateRef.current;

    const last = s.lastTime;
    s.lastTime = frame.time;
    const dt = last == null ? 16.7 : Math.min(100, frame.time - last);

    // ----- measure ------------------------------------------------------------
    const analyser = audioEngine.getAnalyser();
    const running = audioEngine.getContext()?.state === "running";
    const active = analyser !== null && running;

    let rmsDb = MIN_DB;
    let peakDb = MIN_DB;
    if (analyser && running) {
      const n = analyser.fftSize; // re-read every frame
      let sumSq = 0;
      let peak = 0;
      if (typeof analyser.getFloatTimeDomainData === "function") {
        let buf = floatRef.current;
        if (!buf || buf.length !== n) {
          buf = new Float32Array(n);
          floatRef.current = buf;
        }
        analyser.getFloatTimeDomainData(buf);
        for (let i = 0; i < n; i++) {
          const x = buf[i];
          sumSq += x * x;
          const a = Math.abs(x);
          if (a > peak) peak = a;
        }
      } else {
        let buf = byteRef.current;
        if (!buf || buf.length !== n) {
          buf = new Uint8Array(n);
          byteRef.current = buf;
        }
        analyser.getByteTimeDomainData(buf);
        for (let i = 0; i < n; i++) {
          const x = (buf[i] - 128) / 128;
          sumSq += x * x;
          const a = Math.abs(x);
          if (a > peak) peak = a;
        }
      }
      const rms = Math.sqrt(sumSq / n);
      rmsDb = rms > 0 ? Math.max(MIN_DB, 20 * Math.log10(rms)) : MIN_DB;
      peakDb = peak > 0 ? Math.max(MIN_DB, 20 * Math.log10(peak)) : MIN_DB;
    }

    // Fast attack, slow release (frame-rate independent).
    const coeff = rmsDb > s.dispDb ? 1 - Math.exp(-dt / 50) : 1 - Math.exp(-dt / 300);
    s.dispDb += (rmsDb - s.dispDb) * coeff;

    // Peak hold with decay.
    if (peakDb >= s.holdDb) {
      s.holdDb = peakDb;
      s.holdAt = frame.time;
    } else if (frame.time - s.holdAt > HOLD_MS) {
      s.holdDb = Math.max(MIN_DB, s.holdDb - (dt / 1000) * DECAY_DB_PER_S);
    }

    // ----- layout ---------------------------------------------------------------
    const padX = 8;
    const trackX = padX;
    const trackW = Math.max(10, w - padX * 2);
    const trackY = 8;
    const trackH = Math.max(10, h - 34);
    const dbToX = (db: number) =>
      trackX + Math.min(1, Math.max(0, (db - MIN_DB) / -MIN_DB)) * trackW;

    // Track.
    const track = roundedRectPath(trackX, trackY, trackW, trackH, Math.min(6, trackH / 2));
    ctx.fillStyle = withAlpha(theme.muted, 0.15);
    ctx.fill(track);
    ctx.strokeStyle = withAlpha(theme.muted, 0.25);
    ctx.lineWidth = 1;
    ctx.stroke(track);

    // Zone gradient (fixed meter semantics: green → yellow → red), cached.
    const key = `${trackX}|${trackW}`;
    let cached = gradientRef.current;
    if (!cached || cached.key !== key) {
      const g = ctx.createLinearGradient(trackX, 0, trackX + trackW, 0);
      g.addColorStop(0, "#15803d");
      g.addColorStop(0.5, "#22c55e");
      g.addColorStop(0.78, "#a3e635");
      g.addColorStop(0.84, "#facc15");
      g.addColorStop(0.92, "#fb923c");
      g.addColorStop(0.96, "#ef4444");
      g.addColorStop(1, "#dc2626");
      cached = { key, gradient: g };
      gradientRef.current = cached;
    }

    ctx.save();
    ctx.clip(track);

    // RMS fill.
    const fillX = dbToX(s.dispDb);
    if (fillX > trackX + 0.5) {
      ctx.fillStyle = cached.gradient;
      ctx.fillRect(trackX, trackY, fillX - trackX, trackH);
    }

    // Instantaneous peak tick.
    if (active && peakDb > MIN_DB + 0.5) {
      ctx.fillStyle = withAlpha(theme.foreground, 0.45);
      ctx.fillRect(dbToX(peakDb) - 0.75, trackY, 1.5, trackH);
    }

    // Peak-hold marker.
    if (s.holdDb > MIN_DB + 0.5) {
      ctx.fillStyle = s.holdDb > -3 ? "#ef4444" : withAlpha(theme.foreground, 0.9);
      ctx.fillRect(dbToX(s.holdDb) - 1, trackY, 2, trackH);
    }

    // Numeric readout, right-aligned inside the track.
    ctx.font = VIZ_FONT_MONO;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillStyle = s.holdDb > -1 ? "#ef4444" : theme.foreground.css;
    const readout = s.dispDb <= MIN_DB + 0.5 ? "-∞ dBFS" : `${s.dispDb.toFixed(1)} dBFS`;
    ctx.fillText(readout, trackX + trackW - 8, trackY + trackH / 2 + 0.5);

    if (!active) {
      drawIdleLabel(ctx, trackX + trackW / 2, trackY + trackH / 2, frame);
    }
    ctx.restore();

    // ----- dB scale below the track ----------------------------------------------
    const tickTop = trackY + trackH + 3;
    ctx.strokeStyle = withAlpha(theme.muted, 0.5);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let db = MIN_DB; db <= 0; db += 6) {
      const x = Math.round(dbToX(db)) + 0.5;
      ctx.moveTo(x, tickTop);
      ctx.lineTo(x, tickTop + (db % 12 === 0 ? 4 : 2.5));
    }
    ctx.stroke();

    ctx.font = VIZ_FONT_XS;
    ctx.textBaseline = "top";
    ctx.textAlign = "center";
    ctx.fillStyle = withAlpha(theme.muted, 0.65);
    for (let db = MIN_DB; db <= 0; db += 12) {
      const x = Math.min(Math.max(dbToX(db), 12), w - 8);
      ctx.fillText(db === 0 ? "0" : String(db), x, tickTop + 6);
    }
  });

  return (
    <div className={cn("relative h-16 overflow-hidden rounded-md border bg-muted/30", className)}>
      <canvas ref={canvasRef} className="block h-full w-full" aria-label="Level meter" />
    </div>
  );
}
