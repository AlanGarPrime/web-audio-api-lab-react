/**
 * Scrolling spectrogram: each frame the bitmap is shifted left (self
 * drawImage) and the newest FFT column is painted on the right edge through a
 * magma-like dark→indigo→magenta→yellow LUT. Time-based scrolling (~90 px/s)
 * so 60 Hz and 144 Hz displays scroll at the same rate. Low frequencies at
 * the bottom, Nyquist at the top.
 */
import { useRef } from "react";
import { audioEngine } from "@/lib/audio/engine";
import { useEngine } from "@/hooks/useEngine";
import { formatHz } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useVizCanvas } from "@/components/viz/useVizCanvas";

// ----- color ramp (magnitude 0..255 → rgb) -----------------------------------

const RAMP_STOPS: Array<[number, number, number, number]> = [
  [0.0, 6, 4, 17], // near-black indigo
  [0.15, 30, 27, 75], // indigo
  [0.33, 91, 33, 182], // violet
  [0.5, 162, 28, 175], // fuchsia
  [0.66, 219, 39, 119], // pink
  [0.8, 249, 115, 22], // orange
  [0.92, 250, 204, 21], // yellow
  [1.0, 254, 249, 195], // pale yellow
];

function buildRampLut(): Uint8ClampedArray {
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let hi = RAMP_STOPS.length - 1;
    for (let s = 1; s < RAMP_STOPS.length; s++) {
      if (RAMP_STOPS[s][0] >= t) {
        hi = s;
        break;
      }
    }
    const a = RAMP_STOPS[hi - 1];
    const b = RAMP_STOPS[hi];
    const span = b[0] - a[0] || 1;
    const k = (t - a[0]) / span;
    lut[i * 3] = a[1] + (b[1] - a[1]) * k;
    lut[i * 3 + 1] = a[2] + (b[2] - a[2]) * k;
    lut[i * 3 + 2] = a[3] + (b[3] - a[3]) * k;
  }
  return lut;
}

const RAMP_LUT = buildRampLut();
const RAMP_BOTTOM_CSS = `rgb(${RAMP_LUT[0]}, ${RAMP_LUT[1]}, ${RAMP_LUT[2]})`;

/** Scroll speed in CSS pixels per millisecond. */
const SCROLL_PX_PER_MS = 0.09;

export function Spectrogram({ className }: { className?: string }) {
  const freqRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const columnRef = useRef<ImageData | null>(null);
  const carryRef = useRef(0);
  const lastTimeRef = useRef<number | null>(null);
  const labelRef = useRef<HTMLDivElement | null>(null);

  // Reactive snapshot only for the axis labels (sample rate → Nyquist).
  const engine = useEngine();
  const nyquist = engine.sampleRate != null ? engine.sampleRate / 2 : null;

  const canvasRef = useVizCanvas((ctx, _w, _h, frame) => {
    // The spectrogram works in device pixels — bitmap shifting must be exact.
    const canvas = ctx.canvas;
    const W = canvas.width;
    const H = canvas.height;

    const analyser = audioEngine.getAnalyser();
    const running = audioEngine.getContext()?.state === "running";
    const active = analyser !== null && running;

    // The idle label lives in the DOM (canvas text would smear as it scrolls).
    if (labelRef.current) labelRef.current.style.opacity = active ? "0" : "1";

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    if (frame.resized) {
      // Fresh bitmap after a resize — prime with the ramp's darkest color.
      ctx.fillStyle = RAMP_BOTTOM_CSS;
      ctx.fillRect(0, 0, W, H);
      carryRef.current = 0;
    }

    const last = lastTimeRef.current;
    lastTimeRef.current = frame.time;
    const dt = last == null ? 16.7 : Math.min(100, frame.time - last);

    carryRef.current += dt * SCROLL_PX_PER_MS * frame.dpr;
    let shift = Math.floor(carryRef.current);
    if (shift < 1) {
      ctx.restore();
      return;
    }
    carryRef.current -= shift;
    shift = Math.min(shift, W);

    // Shift the existing image left.
    if (shift < W) {
      ctx.drawImage(canvas, shift, 0, W - shift, H, 0, 0, W - shift, H);
    }

    // Build the newest 1px column.
    let column = columnRef.current;
    if (!column || column.height !== H) {
      column = ctx.createImageData(1, H);
      columnRef.current = column;
    }
    const px = column.data;

    if (analyser && running) {
      const binCount = analyser.frequencyBinCount; // re-read every frame
      let data = freqRef.current;
      if (!data || data.length !== binCount) {
        data = new Uint8Array(binCount);
        freqRef.current = data;
      }
      analyser.getByteFrequencyData(data);
      const denom = Math.max(1, H - 1);
      for (let y = 0; y < H; y++) {
        // y=0 is the top → highest frequency; low bins at the bottom.
        const bin = Math.min(binCount - 1, Math.round(((H - 1 - y) / denom) * (binCount - 1)));
        const c = data[bin] * 3;
        const o = y * 4;
        px[o] = RAMP_LUT[c];
        px[o + 1] = RAMP_LUT[c + 1];
        px[o + 2] = RAMP_LUT[c + 2];
        px[o + 3] = 255;
      }
    } else {
      // Idle: feed dark columns so any old signal scrolls away gracefully.
      for (let y = 0; y < H; y++) {
        const o = y * 4;
        px[o] = RAMP_LUT[0];
        px[o + 1] = RAMP_LUT[1];
        px[o + 2] = RAMP_LUT[2];
        px[o + 3] = 255;
      }
    }

    for (let i = 0; i < shift; i++) {
      ctx.putImageData(column, W - 1 - i, 0);
    }
    ctx.restore();
  });

  return (
    <div className={cn("relative h-48 overflow-hidden rounded-md border bg-muted/30", className)}>
      <canvas ref={canvasRef} className="block h-full w-full" aria-label="Spectrogram" />
      {nyquist != null ? (
        <>
          <span className="pointer-events-none absolute left-1.5 top-1 text-[9px] font-medium text-white/60">
            {formatHz(nyquist)}
          </span>
          <span className="pointer-events-none absolute bottom-1 left-1.5 text-[9px] font-medium text-white/60">
            0 Hz
          </span>
        </>
      ) : null}
      <div
        ref={labelRef}
        className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-white/50 opacity-0 transition-opacity duration-300"
      >
        no signal
      </div>
    </div>
  );
}
