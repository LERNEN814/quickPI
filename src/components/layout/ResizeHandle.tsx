import { useState } from "react";

interface ResizeHandleProps {
  direction: "horizontal" | "vertical";
  onDelta: (deltaPx: number) => void;
  onResizeEnd?: () => void;
  ariaLabel: string;
}

export function ResizeHandle({
  direction,
  onDelta,
  onResizeEnd,
  ariaLabel,
}: ResizeHandleProps) {
  const [dragging, setDragging] = useState(false);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(true);
    let lastPos = direction === "horizontal" ? e.clientX : e.clientY;

    const onMove = (ev: PointerEvent) => {
      const current = direction === "horizontal" ? ev.clientX : ev.clientY;
      const delta = current - lastPos;
      if (delta !== 0) {
        lastPos = current;
        onDelta(delta);
      }
    };

    const onUp = () => {
      setDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      onResizeEnd?.();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div
      role="separator"
      aria-orientation={direction === "horizontal" ? "vertical" : "horizontal"}
      aria-label={ariaLabel}
      data-dragging={dragging ? "true" : "false"}
      onPointerDown={handlePointerDown}
      className={
        direction === "horizontal"
          ? "qp-resize-x shrink-0 z-20 select-none"
          : "qp-resize-y shrink-0 z-20 select-none"
      }
    />
  );
}
