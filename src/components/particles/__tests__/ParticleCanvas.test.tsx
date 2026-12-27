import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ParticleCanvas } from "../ParticleCanvas";
import { PARTICLE_PRESETS } from "../presets";

describe("ParticleCanvas and presets", () => {
  const rafSpy = vi.fn();
  const cafSpy = vi.fn();

  beforeEach(() => {
    rafSpy.mockReset().mockReturnValue(42);
    cafSpy.mockReset();
    vi.stubGlobal("requestAnimationFrame", rafSpy);
    vi.stubGlobal("cancelAnimationFrame", cafSpy);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fillStyle: "",
      strokeStyle: "",
      globalAlpha: 1,
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("matches exact Neural Constellation default palette from the spec", () => {
    expect(PARTICLE_PRESETS.constellation.bg).toBe("#070A11");
    expect(PARTICLE_PRESETS.constellation.accent).toBe("#38BDF8");
    expect(PARTICLE_PRESETS.constellation.secondary).toBe("#818CF8");
  });

  it("does not schedule animation frames when preset is off", () => {
    render(<ParticleCanvas preset="off" visualState="idle" />);
    expect(rafSpy).not.toHaveBeenCalled();
  });

  it("pauses animation via cancelAnimationFrame when document becomes hidden", () => {
    render(<ParticleCanvas preset="constellation" visualState="thinking" />);
    expect(rafSpy).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, "visibilityState", {
      value: "hidden",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(cafSpy).toHaveBeenCalledWith(42);

    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(rafSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
