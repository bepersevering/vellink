/**
 * Drag handle for resizing the left/right drawers.
 *
 * Lives inside the drawer (which keeps overflow:hidden) and sets a CSS custom property on the
 * document root, so neither FileDrawer nor SideDrawer needs to know about resizing. The chosen
 * width is persisted through the core/persist port and restored on mount. Pointer capture keeps
 * the drag smooth even when the cursor leaves the thin grip; the separator is also keyboard
 * accessible (arrow keys / Home / End) so the affordance works without a pointer.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { storage } from "../core/persist";

export type Side = "left" | "right";

const KEY = (side: Side) => `vellink:drawer-${side}`;
export const DRAWER_DEFAULTS: Record<Side, number> = { left: 236, right: 276 };
export const DRAWER_MIN: Record<Side, number> = { left: 180, right: 220 };
export const DRAWER_MAX: Record<Side, number> = { left: 420, right: 480 };

export function clampDrawerWidth(side: Side, value: number): number {
  return Math.min(DRAWER_MAX[side], Math.max(DRAWER_MIN[side], value));
}

function readWidth(side: Side): number {
  const value = Number(storage.get(KEY(side)));
  return Number.isFinite(value) && value >= DRAWER_MIN[side] && value <= DRAWER_MAX[side]
    ? value
    : DRAWER_DEFAULTS[side];
}

/** Write the width to both the live CSS var and storage; returns the clamped value. */
function commitWidth(side: Side, value: number): number {
  const next = clampDrawerWidth(side, value);
  document.documentElement.style.setProperty(`--drawer-${side}`, `${next}px`);
  storage.set(KEY(side), String(Math.round(next)));
  return next;
}

/** Apply both saved widths to :root on startup so the CSS var is set before first paint. */
export function useDrawerWidths() {
  useEffect(() => {
    for (const side of ["left", "right"] as const) {
      document.documentElement.style.setProperty(`--drawer-${side}`, `${readWidth(side)}px`);
    }
  }, []);
}

export function DrawerGrip({ side, label }: { side: Side; label: string }) {
  const dragging = useRef(false);
  const [width, setWidth] = useState<number>(() => readWidth(side));

  useEffect(() => setWidth(readWidth(side)), [side]);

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
        const next = clampDrawerWidth(side, startWidth + (move.clientX - startX) * direction);
        document.documentElement.style.setProperty(`--drawer-${side}`, `${next}px`);
      };
      const onUp = () => {
        const value = Number.parseFloat(
          document.documentElement.style.getPropertyValue(`--drawer-${side}`),
        );
        if (Number.isFinite(value)) setWidth(commitWidth(side, value));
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

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? 48 : 16;
      const direction = side === "left" ? 1 : -1;
      let next: number | null = null;
      if (event.key === "ArrowRight") next = width + step * direction;
      else if (event.key === "ArrowLeft") next = width - step * direction;
      else if (event.key === "Home") next = DRAWER_MIN[side];
      else if (event.key === "End") next = DRAWER_MAX[side];
      if (next === null) return;
      event.preventDefault();
      setWidth(commitWidth(side, next));
    },
    [side, width],
  );

  return (
    <div
      className={`drawer-grip ${side}`}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={DRAWER_MIN[side]}
      aria-valuemax={DRAWER_MAX[side]}
    />
  );
}
