/**
 * Time-domain waveform. Re-reads analyser.fftSize every frame (the user can
 * change it live from the Graph panel) and renders a smoothed polyline with a
 * soft glow and an area fill toward the center line.
 */
import { useRef } from "react";
import { audioEngine } from "@/lib/audio/engine";
import { cn } from "@/lib/utils";
import {
  drawIdleLabel,
  useVizCanvas,
  withAlpha,
  VIZ_FONT_XS,
} from "@/components/viz/useVizCanvas";

export function Oscilloscope({ className }: { className?: string }) {
  const dataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);

  const canvasRef = useVizCanvas((ctx, w, h, frame) => {
    ctx.clearRect(0, 0, w, h);
    const { theme } = frame;
    const cy = h / 2;

    // Subtle dashed center (zero) line.
    ctx.save();
    ctx.strokeStyle = withAlpha(theme.muted, 0.3);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.moveTo(0, cy + 0.5);
    ctx.lineTo(w, cy + 0.5);
    ctx.stroke();
    ctx.restore();

    const analyser = audioEngine.getAnalyser();
    const running = audioEngine.getContext()?.state === "running";

    if (!analyser || !running) {
      // Idle: flat line + label.
      ctx.strokeStyle = withAlpha(theme.muted, 0.55);
      ctx.lineWidth = 1.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(10, cy);
      ctx.lineTo(w - 10, cy);
      ctx.stroke();
      drawIdleLabel(ctx, w / 2, Math.min(cy + 22, h - 10), frame);
      return;
    }

    // Size can change live — re-read every frame.
    const n = analyser.fftSize;
    let data = dataRef.current;
    if (!data || data.length !== n) {
      data = new Uint8Array(n);
      dataRef.current = data;
    }
    analyser.getByteTimeDomainData(data);

    const pad = 5;
    const amp = (v: number) => cy - ((v - 128) / 128) * (cy - pad);
    const step = Math.max(1, Math.floor(n / (w * 2)));

    // Midpoint-smoothed polyline.
    const path = new Path2D();
    let prevX = 0;
    let prevY = amp(data[0]);
    path.moveTo(prevX, prevY);
    for (let i = step; i < n; i += step) {
      const x = (i / (n - 1)) * w;
      const y = amp(data[i]);
      path.quadraticCurveTo(prevX, prevY, (prevX + x) / 2, (prevY + y) / 2);
      prevX = x;
      prevY = y;
    }
    path.lineTo(prevX, prevY);
    path.lineTo(w, amp(data[n - 1]));

    // Soft area fill toward the center line.
    const area = new Path2D(path);
    area.lineTo(w, cy);
    area.lineTo(0, cy);
    area.closePath();
    ctx.fillStyle = withAlpha(theme.accent, 0.08);
    ctx.fill(area);

    // Under-glow, then the crisp trace.
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = withAlpha(theme.accent, 0.18);
    ctx.lineWidth = 5;
    ctx.stroke(path);
    ctx.strokeStyle = theme.accent.css;
    ctx.lineWidth = 1.75;
    ctx.stroke(path);

    // Corner hint.
    ctx.font = VIZ_FONT_XS;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = withAlpha(theme.muted, 0.7);
    ctx.fillText(`time domain · ${n} pts`, 6, 5);
  });

  return (
    <div className={cn("relative h-40 overflow-hidden rounded-md border bg-muted/30", className)}>
      <canvas ref={canvasRef} className="block h-full w-full" aria-label="Oscilloscope" />
    </div>
  );
}
