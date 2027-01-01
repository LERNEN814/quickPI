import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ParticleCanvas } from "../ParticleCanvas";
import { PARTICLE_PRESETS } from "../presets";

describe("ParticleCanvas and presets", () => {
  const rafCallbacks: FrameRequestCallback[] = [];
  const rafSpy = vi.fn();
  const cafSpy = vi.fn();
  let mockCtx: {
    setTransform: ReturnType<typeof vi.fn>;
    clearRect: ReturnType<typeof vi.fn>;
    createRadialGradient: ReturnType<typeof vi.fn>;
    fillRect: ReturnType<typeof vi.fn>;
    beginPath: ReturnType<typeof vi.fn>;
    arc: ReturnType<typeof vi.fn>;
    fill: ReturnType<typeof vi.fn>;
    moveTo: ReturnType<typeof vi.fn>;
    lineTo: ReturnType<typeof vi.fn>;
    stroke: ReturnType<typeof vi.fn>;
    fillStyle: string;
    strokeStyle: string;
    globalAlpha: number;
    lineWidth: number;
  };

  beforeEach(() => {
    rafCallbacks.length = 0;
    let nextId = 42;
    rafSpy.mockReset().mockImplementation((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return nextId++;
    });
    cafSpy.mockReset();
    vi.stubGlobal("requestAnimationFrame", rafSpy);
    vi.stubGlobal("cancelAnimationFrame", cafSpy);

    mockCtx = {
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
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      mockCtx as unknown as CanvasRenderingContext2D,
    );
  });

  afterEach(() => {
    Object.defineProperty(document, "visibilityState", {
      value: "visible",
      configurable: true,
    });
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

  it("caps canvas backing buffer to 1x DPR even on 2x HiDPI screens", () => {
    vi.stubGlobal("devicePixelRatio", 2);
    const { container } = render(
      <ParticleCanvas preset="constellation" visualState="idle" />,
    );
    const canvas = container.querySelector("canvas")!;
    expect(mockCtx.setTransform).toHaveBeenCalledWith(1, 0, 0, 1, 0, 0);
    expect(canvas.width).toBeLessThanOrEqual(window.innerWidth || 1280);
  });

  it("uses static CSS focal halo instead of per-frame createRadialGradient and fillRect", () => {
    const { getByTestId } = render(
      <ParticleCanvas preset="pulse" visualState="idle" />,
    );
    expect(getByTestId("particle-focal-halo")).toBeInTheDocument();

    rafCallbacks.shift()?.(0);
    rafCallbacks.shift()?.(100);
    expect(mockCtx.createRadialGradient).not.toHaveBeenCalled();
    expect(mockCtx.fillRect).not.toHaveBeenCalled();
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

  it("pauses animation immediately on window blur and resumes on window focus", () => {
    render(<ParticleCanvas preset="pulse" visualState="idle" />);
    expect(rafSpy).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new Event("blur"));
    expect(cafSpy).toHaveBeenCalledWith(42);

    window.dispatchEvent(new Event("focus"));
    expect(rafSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("throttles idle draws to >= 83ms intervals and batches fill and stroke calls", () => {
    render(<ParticleCanvas preset="constellation" visualState="idle" />);

    rafCallbacks.shift()?.(100);
    expect(mockCtx.clearRect).toHaveBeenCalledTimes(1);
    expect(mockCtx.fill.mock.calls.length).toBeLessThanOrEqual(2);
    expect(mockCtx.stroke.mock.calls.length).toBeLessThanOrEqual(2);

    // 20ms later during idle (< 83ms): must skip drawing
    rafCallbacks.shift()?.(120);
    expect(mockCtx.clearRect).toHaveBeenCalledTimes(1);

    // 100ms after first draw (>= 83ms): must draw second frame
    rafCallbacks.shift()?.(200);
    expect(mockCtx.clearRect).toHaveBeenCalledTimes(2);
  });
});
