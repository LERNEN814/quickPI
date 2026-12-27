import { useEffect, useRef } from "react";
import type { AgentVisualState, ParticlePreset } from "../../types/quickpi";
import { PARTICLE_PRESETS } from "./presets";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  angle: number;
  orbit: number;
  alt: boolean;
}

interface ParticleCanvasProps {
  preset: ParticlePreset;
  visualState: AgentVisualState;
  reducedMotionOverride?: boolean | null;
}

export function ParticleCanvas({
  preset,
  visualState,
  reducedMotionOverride = null,
}: ParticleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<AgentVisualState>(visualState);
  stateRef.current = visualState;

  const cfg = PARTICLE_PRESETS[preset];

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const effectiveOff =
      preset === "off" ||
      (reducedMotionOverride === true) ||
      (reducedMotionOverride === null && prefersReduced);

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (effectiveOff) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let rafId: number | null = null;
    let particles: Particle[] = [];
    let width = 1280;
    let height = 820;

    const init = () => {
      const parent = canvas.parentElement;
      const rect = parent?.getBoundingClientRect();
      width = Math.max(rect?.width || window.innerWidth || 1280, 320);
      height = Math.max(rect?.height || window.innerHeight || 820, 240);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const areaScale = Math.min(Math.max((width * height) / (1280 * 800), 0.65), 1.25);
      const count = Math.round(cfg.baseCount * areaScale);
      particles = Array.from({ length: count }, (_, i) => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.42,
        vy:
          preset === "telemetry"
            ? -(0.22 + Math.random() * 0.58)
            : (Math.random() - 0.5) * 0.42,
        r: 0.9 + Math.random() * 1.6,
        alpha: 0.18 + Math.random() * 0.48,
        angle: (i / Math.max(count, 1)) * Math.PI * 2,
        orbit: 85 + Math.random() * 210,
        alt: i % 3 === 0,
      }));
    };

    const drawFrame = () => {
      rafId = null;
      const st = stateRef.current;
      ctx.clearRect(0, 0, width, height);

      const speedMult =
        st === "tool_running"
          ? 2.15
          : st === "thinking"
            ? 1.45
            : st === "error"
              ? 1.2
              : 0.6;
      const cx = width * 0.57;
      const cy = height * 0.48;

      // Subtle state-reactive focal halo
      if (preset === "pulse" || st !== "idle") {
        const haloColor =
          st === "error"
            ? "rgba(245, 158, 11, 0.10)"
            : preset === "telemetry"
              ? "rgba(34, 211, 238, 0.08)"
              : preset === "pulse"
                ? "rgba(129, 140, 248, 0.11)"
                : "rgba(56, 189, 248, 0.08)";
        const grad = ctx.createRadialGradient(
          cx,
          cy,
          12,
          cx,
          cy,
          st === "tool_running" ? 280 : 220,
        );
        grad.addColorStop(0, haloColor);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      const accent = st === "error" ? "#F59E0B" : cfg.accent;
      const secondary = st === "error" ? "#F43F5E" : cfg.secondary;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (preset === "pulse") {
          p.angle += 0.004 * speedMult;
          const rScale = st === "thinking" ? 0.8 : 1.0;
          p.x = cx + Math.cos(p.angle) * p.orbit * 1.32 * rScale;
          p.y = cy + Math.sin(p.angle) * p.orbit * 0.84 * rScale;
        } else if (preset === "telemetry") {
          p.y += p.vy * speedMult;
          p.x += p.vx * 0.45;
          if (p.y < -8) {
            p.y = height + 8;
            p.x = Math.random() * width;
          }
          if (p.x < 0) p.x = width;
          if (p.x > width) p.x = 0;
        } else {
          if (st === "thinking") {
            p.vx += (cx - p.x) * 0.000014;
            p.vy += (cy - p.y) * 0.000014;
            p.vx *= 0.992;
            p.vy *= 0.992;
          }
          p.x += p.vx * speedMult;
          p.y += p.vy * speedMult;
          if (p.x < 0 || p.x > width) p.vx *= -1;
          if (p.y < 0 || p.y > height) p.vy *= -1;
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = p.alt ? secondary : accent;
        ctx.globalAlpha = st === "idle" ? p.alpha * 0.52 : p.alpha * 0.85;
        ctx.fill();

        if (cfg.linkDist > 0) {
          for (let j = i + 1; j < particles.length; j++) {
            const q = particles[j];
            const dx = p.x - q.x;
            const dy = p.y - q.y;
            const dist = Math.hypot(dx, dy);
            if (dist < cfg.linkDist) {
              ctx.beginPath();
              ctx.moveTo(p.x, p.y);
              ctx.lineTo(q.x, q.y);
              ctx.strokeStyle = accent;
              ctx.globalAlpha =
                (1 - dist / cfg.linkDist) * (st === "idle" ? 0.1 : 0.22);
              ctx.lineWidth = 0.7;
              ctx.stroke();
            }
          }
        }
      }
      ctx.globalAlpha = 1;

      if (document.visibilityState !== "hidden") {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const startLoop = () => {
      if (rafId === null && document.visibilityState !== "hidden") {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        stopLoop();
      } else {
        startLoop();
      }
    };

    init();
    startLoop();
    window.addEventListener("resize", init);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stopLoop();
      window.removeEventListener("resize", init);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [preset, cfg.baseCount, cfg.linkDist, cfg.accent, cfg.secondary, reducedMotionOverride]);

  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full z-0"
      />
      {cfg.showGrid && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 opacity-100"
          style={{
            backgroundImage:
              "linear-gradient(rgba(34,211,238,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(34,211,238,0.045) 1px, transparent 1px)",
            backgroundSize: "32px 32px",
          }}
        />
      )}
    </>
  );
}
