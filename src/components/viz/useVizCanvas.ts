/**
 * Shared canvas plumbing for all visualizers:
 *
 * - runs a requestAnimationFrame draw loop on a <canvas>
 * - keeps the backing store sized via ResizeObserver × devicePixelRatio
 *   (the ctx transform is reset to the DPR scale before every frame, so draw
 *   callbacks work in CSS pixels)
 * - resolves theme colors from CSS custom properties (re-read when the shell
 *   toggles the "dark" class on <html>) and hands them to the draw callback,
 *   pre-parsed to RGB so visualizers can build alpha variants and gradients.
 */
import { useEffect, useRef } from "react";
import type { RefObject } from "react";

export interface VizColor {
  /** CSS color string usable directly as fillStyle/strokeStyle. */
  css: string;
  r: number;
  g: number;
  b: number;
}

export interface VizTheme {
  /** --primary */
  accent: VizColor;
  /** --muted-foreground */
  muted: VizColor;
  /** --foreground */
  foreground: VizColor;
  /** --border */
  border: VizColor;
  /** --background */
  background: VizColor;
}

export interface VizFrame {
  /** Frames rendered since mount. */
  count: number;
  /** requestAnimationFrame timestamp (ms). */
  time: number;
  /** devicePixelRatio the backing store is currently scaled by. */
  dpr: number;
  /** true on the first frame after the canvas bitmap was (re)created. */
  resized: boolean;
  theme: VizTheme;
}

export type VizDraw = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  frame: VizFrame,
) => void;

export const VIZ_FONT_XS = "9px ui-sans-serif, system-ui, sans-serif";
export const VIZ_FONT_SM = "11px ui-sans-serif, system-ui, sans-serif";
export const VIZ_FONT_MONO = "11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

/** rgba() string for a parsed theme color. */
export function withAlpha(color: VizColor, alpha: number): string {
  return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
}

/** Mix a parsed theme color toward white by t (0..1). */
export function lighten(color: VizColor, t: number): string {
  const r = Math.round(color.r + (255 - color.r) * t);
  const g = Math.round(color.g + (255 - color.g) * t);
  const b = Math.round(color.b + (255 - color.b) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

/** Gently pulsing "no signal" label all idle states share. */
export function drawIdleLabel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  frame: VizFrame,
  text = "no signal",
): void {
  const pulse = 0.55 + 0.2 * Math.sin(frame.time / 700);
  ctx.font = VIZ_FONT_SM;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = withAlpha(frame.theme.muted, pulse);
  ctx.fillText(text, x, y);
}

// ----- theme resolution ------------------------------------------------------

const FALLBACKS: VizTheme = {
  accent: { css: "#22d3ee", r: 34, g: 211, b: 238 },
  muted: { css: "#71717a", r: 113, g: 113, b: 122 },
  foreground: { css: "#d4d4d8", r: 212, g: 212, b: 216 },
  border: { css: "#52525b", r: 82, g: 82, b: 91 },
  background: { css: "#18181b", r: 24, g: 24, b: 27 },
};

/** 1×1 scratch canvas that normalizes any CSS color (oklch, hsl, …) to RGB. */
let scratchCtx: CanvasRenderingContext2D | null | undefined;

function parseCssColor(css: string): VizColor | null {
  if (scratchCtx === undefined) {
    const c = document.createElement("canvas");
    c.width = 1;
    c.height = 1;
    scratchCtx = c.getContext("2d", { willReadFrequently: true });
  }
  const ctx = scratchCtx;
  if (!ctx) return null;
  try {
    ctx.globalCompositeOperation = "copy";
    ctx.fillStyle = "#000";
    ctx.fillStyle = css; // invalid strings are ignored, leaving #000
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return { css, r: d[0], g: d[1], b: d[2] };
  } catch {
    return null;
  }
}

function resolveVar(style: CSSStyleDeclaration, name: string, fallback: VizColor): VizColor {
  const raw = style.getPropertyValue(name).trim();
  if (!raw) return fallback;
  return parseCssColor(raw) ?? fallback;
}

/** Resolve the current shadcn theme tokens as seen from the given element. */
export function readVizTheme(el: Element): VizTheme {
  const style = getComputedStyle(el);
  return {
    accent: resolveVar(style, "--primary", FALLBACKS.accent),
    muted: resolveVar(style, "--muted-foreground", FALLBACKS.muted),
    foreground: resolveVar(style, "--foreground", FALLBACKS.foreground),
    border: resolveVar(style, "--border", FALLBACKS.border),
    background: resolveVar(style, "--background", FALLBACKS.background),
  };
}

// ----- the hook ----------------------------------------------------------------

/**
 * Attach the returned ref to a <canvas>. `draw` is called every animation
 * frame with a DPR-normalized 2D context (coordinates in CSS pixels).
 * The latest closure is always used — passing an inline function is fine.
 */
export function useVizCanvas(draw: VizDraw): RefObject<HTMLCanvasElement | null> {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef(draw);

  useEffect(() => {
    drawRef.current = draw;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let frameCount = 0;
    let cssWidth = canvas.clientWidth;
    let cssHeight = canvas.clientHeight;
    let dpr = 1;
    let resized = true;
    let theme = readVizTheme(canvas);

    const applySize = () => {
      dpr = Math.max(1, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(cssWidth * dpr));
      const h = Math.max(1, Math.round(cssHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; // also resets the bitmap
        canvas.height = h;
        resized = true;
      }
    };
    applySize();

    const ro = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) {
        cssWidth = entry.contentRect.width;
        cssHeight = entry.contentRect.height;
      }
      applySize();
    });
    ro.observe(canvas);

    // The shell toggles a "dark" class on <html> — re-resolve tokens when it does.
    const mo = new MutationObserver(() => {
      theme = readVizTheme(canvas);
    });
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    });

    const loop = (time: number) => {
      raf = requestAnimationFrame(loop);
      // Catch browser-zoom DPR changes that don't fire the ResizeObserver.
      if (Math.max(1, window.devicePixelRatio || 1) !== dpr) applySize();
      if (cssWidth < 1 || cssHeight < 1) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawRef.current(ctx, cssWidth, cssHeight, {
        count: frameCount++,
        time,
        dpr,
        resized,
        theme,
      });
      resized = false;
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  return canvasRef;
}
