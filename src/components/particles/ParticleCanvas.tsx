import { useEffect, useRef } from "react";
import type { AgentVisualState, ParticlePreset } from "../../types/quickpi";
import { PARTICLE_PRESETS } from "./presets";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  angle: number;
  orbit: number;
  alt: boolean;
}

interface ParticleCanvasProps {
  preset: ParticlePreset;
  visualState: AgentVisualState;
  reducedMotionOverride?: boolean | null;
}

function getTargetFrameIntervalMs(state: AgentVisualState): number {
  if (state === "tool_running") return 33; // ~30 FPS
  if (state === "thinking" || state === "error") return 42; // ~24 FPS
  return 83; // ~12 FPS while idle
}

function getHaloColor(preset: ParticlePreset, state: AgentVisualState): string {
  if (state === "error") return "rgba(245, 158, 11, 0.11)";
  if (preset === "telemetry") return "rgba(34, 211, 238, 0.09)";
  if (preset === "pulse") return "rgba(129, 140, 248, 0.12)";
  return "rgba(56, 189, 248, 0.09)";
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
  const prefersReduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const effectiveOff =
    preset === "off" ||
    reducedMotionOverride === true ||
    (reducedMotionOverride === null && prefersReduced);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    if (effectiveOff) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    let rafId: number | null = null;
    let lastDrawMs = -Infinity;
    let windowFocused = true;
    let particles: Particle[] = [];
    let width = 1280;
    let height = 820;

    const init = () => {
      const parent = canvas.parentElement;
      const rect = parent?.getBoundingClientRect();
      width = Math.max(rect?.width || window.innerWidth || 1280, 320);
      height = Math.max(rect?.height || window.innerHeight || 820, 240);
      // Cap backing buffer to 1x DPR to cut HiDPI iGPU fill rate by 4x
      const dpr = 1;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const areaScale = Math.min(
        Math.max((width * height) / (1280 * 800), 0.65),
        1.15,
      );
      const count = Math.round(cfg.baseCount * areaScale);
      particles = Array.from({ length: count }, (_, i) => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.42,
        vy:
          preset === "telemetry"
            ? -(0.22 + Math.random() * 0.58)
            : (Math.random() - 0.5) * 0.42,
        r: 0.9 + Math.random() * 1.4,
        angle: (i / Math.max(count, 1)) * Math.PI * 2,
        orbit: 85 + Math.random() * 210,
        alt: i % 3 === 0,
      }));
      lastDrawMs = -Infinity;
    };

    const canRun = () =>
      document.visibilityState !== "hidden" && windowFocused;

    const drawFrame = (now: number) => {
      rafId = null;
      if (!canRun()) return;

      const st = stateRef.current;
      const targetInterval = getTargetFrameIntervalMs(st);
      if (lastDrawMs !== -Infinity && now - lastDrawMs < targetInterval) {
        rafId = requestAnimationFrame(drawFrame);
        return;
      }

      const dtScale =
        lastDrawMs === -Infinity
          ? 1
          : Math.min(Math.max(now - lastDrawMs, 0), 100) / 16.667;
      lastDrawMs = now;

      ctx.clearRect(0, 0, width, height);

      const speedMult =
        (st === "tool_running"
          ? 2.15
          : st === "thinking"
            ? 1.45
            : st === "error"
              ? 1.2
              : 0.6) * dtScale;
      const cx = width * 0.57;
      const cy = height * 0.48;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (preset === "pulse") {
          p.angle += 0.004 * speedMult;
          const rScale = st === "thinking" ? 0.8 : 1.0;
          p.x = cx + Math.cos(p.angle) * p.orbit * 1.32 * rScale;
          p.y = cy + Math.sin(p.angle) * p.orbit * 0.84 * rScale;
        } else if (preset === "telemetry") {
          p.y += p.vy * speedMult;
          p.x += p.vx * 0.45 * dtScale;
          if (p.y < -8) {
            p.y = height + 8;
            p.x = Math.random() * width;
          }
          if (p.x < 0) p.x = width;
          if (p.x > width) p.x = 0;
        } else {
          if (st === "thinking") {
            p.vx += (cx - p.x) * 0.000014 * dtScale;
            p.vy += (cy - p.y) * 0.000014 * dtScale;
            const drag = Math.pow(0.992, dtScale);
            p.vx *= drag;
            p.vy *= drag;
          }
          p.x += p.vx * speedMult;
          p.y += p.vy * speedMult;
          if (p.x < 0 || p.x > width) p.vx *= -1;
          if (p.y < 0 || p.y > height) p.vy *= -1;
        }
      }

      const accent = st === "error" ? "#F59E0B" : cfg.accent;
      const secondary = st === "error" ? "#F43F5E" : cfg.secondary;
      const particleAlpha = st === "idle" ? 0.34 : 0.62;

      // Batch particle dots into 2 fill calls (accent + secondary)
      ctx.globalAlpha = particleAlpha;
      ctx.fillStyle = accent;
      ctx.beginPath();
      let hasPrimary = false;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!p.alt) {
          hasPrimary = true;
          ctx.moveTo(p.x + p.r, p.y);
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        }
      }
      if (hasPrimary) ctx.fill();

      ctx.fillStyle = secondary;
      ctx.beginPath();
      let hasSecondary = false;
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (p.alt) {
          hasSecondary = true;
          ctx.moveTo(p.x + p.r, p.y);
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        }
      }
      if (hasSecondary) ctx.fill();

      // Batch constellation links into 2 squared-distance buckets (near / far)
      if (cfg.linkDist > 0 && particles.length > 1) {
        const linkDistSq = cfg.linkDist * cfg.linkDist;
        const nearDistSq = linkDistSq * 0.25;
        const nearLines: number[] = [];
        const farLines: number[] = [];

        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          for (let j = i + 1; j < particles.length; j++) {
            const q = particles[j];
            const dx = p.x - q.x;
            const dy = p.y - q.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < linkDistSq) {
              if (distSq < nearDistSq) {
                nearLines.push(p.x, p.y, q.x, q.y);
              } else {
                farLines.push(p.x, p.y, q.x, q.y);
              }
            }
          }
        }

        ctx.strokeStyle = accent;
        ctx.lineWidth = 0.7;

        if (nearLines.length > 0) {
          ctx.globalAlpha = st === "idle" ? 0.1 : 0.2;
          ctx.beginPath();
          for (let k = 0; k < nearLines.length; k += 4) {
            ctx.moveTo(nearLines[k], nearLines[k + 1]);
            ctx.lineTo(nearLines[k + 2], nearLines[k + 3]);
          }
          ctx.stroke();
        }

        if (farLines.length > 0) {
          ctx.globalAlpha = st === "idle" ? 0.05 : 0.1;
          ctx.beginPath();
          for (let k = 0; k < farLines.length; k += 4) {
            ctx.moveTo(farLines[k], farLines[k + 1]);
            ctx.lineTo(farLines[k + 2], farLines[k + 3]);
          }
          ctx.stroke();
        }
      }

      ctx.globalAlpha = 1;

      if (canRun()) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const startLoop = () => {
      if (rafId === null && canRun()) {
        lastDrawMs = -Infinity;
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

    const onBlur = () => {
      windowFocused = false;
      stopLoop();
    };

    const onFocus = () => {
      windowFocused = true;
      startLoop();
    };

    init();
    startLoop();
    window.addEventListener("resize", init);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stopLoop();
      window.removeEventListener("resize", init);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [
    preset,
    cfg.baseCount,
    cfg.linkDist,
    cfg.accent,
    cfg.secondary,
    effectiveOff,
  ]);

  const showHalo = !effectiveOff && (preset === "pulse" || visualState !== "idle");
  const haloColor = getHaloColor(preset, visualState);
  const haloRadius = visualState === "tool_running" ? "48%" : "40%";

  return (
    <>
      <div
        data-testid="particle-focal-halo"
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 transition-opacity duration-500"
        style={{
          opacity: showHalo ? 1 : 0,
          background: `radial-gradient(circle at 57% 48%, ${haloColor} 0%, transparent ${haloRadius})`,
        }}
      />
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
