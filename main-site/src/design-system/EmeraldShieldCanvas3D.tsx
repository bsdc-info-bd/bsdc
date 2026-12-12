import { useEffect, useRef } from 'react';
import { paintToken, SHIELD_CANVAS_FALLBACK } from './paint';
import { cn } from '@/lib/cn';
import { useMotionStore } from '@/store/motion-store';
import { useThemeStore } from '@/store/theme-store';

export interface EmeraldShieldCanvas3DProps {
  /** Logical canvas size in CSS pixels. */
  size?: number;
  className?: string;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Faceted emerald developer shield vertices in normalized object space `[-1, 1]`.
 * Zero external 3D library dependency — projects directly on 2D Canvas with DPR
 * scaling, keeping bundle size under ~2 kB gzipped while rendering at 60/120fps.
 */
const SHIELD_NODES: readonly Vec3[] = [
  // Front crest
  { x: 0, y: -0.92, z: 0.24 },
  { x: 0.72, y: -0.58, z: 0.18 },
  { x: 0.64, y: 0.18, z: 0.18 },
  { x: 0, y: 0.94, z: 0.24 },
  { x: -0.64, y: 0.18, z: 0.18 },
  { x: -0.72, y: -0.58, z: 0.18 },
  // Center emerald gem core
  { x: 0, y: -0.05, z: 0.48 },
  { x: 0, y: -0.05, z: -0.42 },
  // Rear crest
  { x: 0, y: -0.84, z: -0.22 },
  { x: 0.65, y: -0.52, z: -0.18 },
  { x: 0.58, y: 0.16, z: -0.18 },
  { x: 0, y: 0.86, z: -0.22 },
  { x: -0.58, y: 0.16, z: -0.18 },
  { x: -0.65, y: -0.52, z: -0.18 },
  // Orbiting developer code nodes
  { x: 0.98, y: -0.18, z: 0.36 },
  { x: -0.96, y: 0.28, z: -0.28 },
  { x: 0.34, y: -0.96, z: -0.34 },
];

const SHIELD_EDGES: readonly (readonly [number, number])[] = [
  // Front rim
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [5, 0],
  // Front core facets
  [6, 0],
  [6, 1],
  [6, 2],
  [6, 3],
  [6, 4],
  [6, 5],
  // Back rim
  [8, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [12, 13],
  [13, 8],
  // Back core facets
  [7, 8],
  [7, 9],
  [7, 10],
  [7, 11],
  [7, 12],
  [7, 13],
  // Depth struts
  [0, 8],
  [1, 9],
  [2, 10],
  [3, 11],
  [4, 12],
  [5, 13],
  // Subtle satellite links
  [1, 14],
  [2, 14],
  [4, 15],
  [5, 15],
  [0, 16],
];

function rotatePoint(point: Vec3, yaw: number, pitch: number): Vec3 {
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const x1 = point.x * cosY + point.z * sinY;
  const z1 = -point.x * sinY + point.z * cosY;
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);
  const y2 = point.y * cosP - z1 * sinP;
  const z2 = point.y * sinP + z1 * cosP;
  return { x: x1, y: y2, z: z2 };
}

/**
 * Lazy-loaded rotating 3D wireframe emerald shield accent for hero, auth, and
 * verification showcases. Automatically pauses when scrolled out of view,
 * when the browser tab is hidden, or when `reduced` motion is active.
 */
export function EmeraldShieldCanvas3D({ size = 220, className }: EmeraldShieldCanvas3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const motionTier = useMotionStore((state) => state.resolved);
  const theme = useThemeStore((state) => state.resolved);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bright = paintToken('--bsdc-green-500', SHIELD_CANVAS_FALLBACK.emeraldBright);
    const deep = paintToken('--bsdc-green-700', SHIELD_CANVAS_FALLBACK.emeraldDeep);
    const blue = paintToken('--bsdc-blue', SHIELD_CANVAS_FALLBACK.accentBlue);
    const hi = paintToken('--bsdc-green-200', SHIELD_CANVAS_FALLBACK.highlight);

    let rafId = 0;
    let visible = true;
    let start = performance.now();

    const drawFrame = (now: number) => {
      const elapsed = (now - start) / 1000;
      const speed = motionTier === 'full3d' ? 0.42 : motionTier === 'balanced' ? 0.18 : 0;
      const yaw = elapsed * speed + 0.35;
      const pitch = Math.sin(elapsed * speed * 0.7) * 0.18 - 0.08;

      ctx.clearRect(0, 0, size, size);

      const cx = size / 2;
      const cy = size / 2;
      const scale = size * 0.36;
      const cam = 3.2;

      // Soft emerald radial halo behind shield
      const halo = ctx.createRadialGradient(cx, cy, size * 0.04, cx, cy, size * 0.46);
      halo.addColorStop(0, bright);
      halo.addColorStop(1, 'transparent');
      ctx.save();
      ctx.globalAlpha = theme === 'high-contrast' ? 0.08 : 0.16;
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.46, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      const projected = SHIELD_NODES.map((node) => {
        const r = rotatePoint(node, yaw, pitch);
        const perspective = cam / (cam - r.z);
        return {
          sx: cx + r.x * scale * perspective,
          sy: cy + r.y * scale * perspective,
          z: r.z,
          p: perspective,
        };
      });

      // Draw wireframe edges with depth-weighted opacity
      for (const [i, j] of SHIELD_EDGES) {
        const a = projected[i];
        const b = projected[j];
        if (!a || !b) continue;
        const depth = (a.z + b.z) * 0.5;
        const alpha = Math.max(0.18, Math.min(0.88, 0.48 + depth * 0.42));
        const isOrbit = i >= 14 || j >= 14;
        ctx.save();
        ctx.globalAlpha = isOrbit ? alpha * 0.55 : alpha;
        ctx.strokeStyle = isOrbit ? blue : depth > 0.05 ? bright : deep;
        ctx.lineWidth = isOrbit ? 1 : depth > 0.12 ? 1.65 : 1.1;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
        ctx.restore();
      }

      // Draw luminous node vertices
      projected.forEach((pt, idx) => {
        const isCore = idx === 6;
        const isOrbit = idx >= 14;
        const r = isCore ? 4.2 : isOrbit ? 2.6 : Math.max(1.5, 2.3 * pt.p);
        ctx.save();
        ctx.globalAlpha = Math.max(0.35, Math.min(0.98, 0.62 + pt.z * 0.45));
        ctx.fillStyle = isCore ? hi : isOrbit ? blue : bright;
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    };

    const tick = (now: number) => {
      if (!visible || document.hidden || motionTier === 'reduced') return;
      drawFrame(now);
      rafId = window.requestAnimationFrame(tick);
    };

    drawFrame(start);

    if (motionTier !== 'reduced') {
      rafId = window.requestAnimationFrame(tick);
    }

    const onVisibility = () => {
      if (!document.hidden && visible && motionTier !== 'reduced') {
        start = performance.now();
        window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(tick);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    let observer: IntersectionObserver | undefined;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          visible = entries[0]?.isIntersecting ?? true;
          if (visible && !document.hidden && motionTier !== 'reduced') {
            window.cancelAnimationFrame(rafId);
            rafId = window.requestAnimationFrame(tick);
          }
        },
        { threshold: 0.05 },
      );
      observer.observe(canvas);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibility);
      observer?.disconnect();
    };
  }, [motionTier, size, theme]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={cn('pointer-events-none select-none', className)}
    />
  );
}
