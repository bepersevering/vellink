/**
 * Drag handle for resizing the left/right drawers.
 *
 * Lives inside the drawer (which keeps overflow:hidden) and sets a CSS custom property on the
 * document root, so neither FileDrawer nor SideDrawer needs to know about resizing. The chosen
 * width is persisted through the core/persist port and restored on mount. Pointer capture keeps
 * the drag smooth even when the cursor leaves the thin grip.
 */
import { useCallback, useEffect, useRef } from "react";
import { storage } from "../core/persist";

type Side = "left" | "right";

const KEY = (side: Side) => `vellink:drawer-${side}`;
const DEFAULTS: Record<Side, number> = { left: 236, right: 276 };
const MIN: Record<Side, number> = { left: 180, right: 220 };
const MAX: Record<Side, number> = { left: 420, right: 480 };

function readWidth(side: Side): number {
  const value = Number(storage.get(KEY(side)));
  return Number.isFinite(value) && value >= MIN[side] && value <= MAX[side]
    ? value
    : DEFAULTS[side];
}

/** Apply both saved widths to :root on startup so the CSS var is set before first paint. */
export function useDrawerWidths() {
  useEffect(() => {
    for (const side of ["left", "right"] as const) {
      document.documentElement.style.setProperty(`--drawer-${side}`, `${readWidth(side)}px`);
    }
  }, []);
}

export function DrawerGrip({ side }: { side: Side }) {
  const dragging = useRef(false);

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const target = event.currentTarget;
      target.setPointerCapture(event.pointerId);
      dragging.current = true;
      target.classList.add("dragging");
      document.body.classList.add("resizing-drawer");
      const startX = event.clientX;
      const startWidth = readWidth(side);
      // Left drawer grows when dragging right; right drawer grows when dragging left.
      const direction = side === "left" ? 1 : -1;

      const onMove = (move: PointerEvent) => {
        const next = Math.min(
          MAX[side],
          Math.max(MIN[side], startWidth + (move.clientX - startX) * direction),
        );
        document.documentElement.style.setProperty(`--drawer-${side}`, `${next}px`);
      };
      const onUp = () => {
        const value = Number.parseFloat(
          document.documentElement.style.getPropertyValue(`--drawer-${side}`),
        );
        if (Number.isFinite(value)) storage.set(KEY(side), String(Math.round(value)));
        dragging.current = false;
        target.classList.remove("dragging");
        document.body.classList.remove("resizing-drawer");
        target.removeEventListener("pointermove", onMove);
        target.removeEventListener("pointerup", onUp);
        target.removeEventListener("pointercancel", onUp);
      };
      target.addEventListener("pointermove", onMove);
      target.addEventListener("pointerup", onUp);
      target.addEventListener("pointercancel", onUp);
    },
    [side],
  );

  return (
    <div
      className={`drawer-grip ${side}`}
      onPointerDown={onPointerDown}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "left" ? "Resize file panel" : "Resize side panel"}
    />
  );
}
