/**
 * Full-screen image preview (G9).
 *
 * Opens on a click in the document, shows the image at viewport size, and lets the
 * reader zoom / pan / flip through every other image in the same document without
 * touching the editor's selection or scroll position — the overlay is a sibling of the
 * editing surface, not a decoration inside it.
 *
 * The arithmetic (which images, which index, zoom ladder, pan clamping) lives in
 * core/lightbox.ts; this file is presentation and gestures.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { clampOffset, stepIndex, zoomLabel, zoomStep, type GalleryImage } from "../core/lightbox";
import { t } from "../i18n";
import { Icon } from "./Icon";

interface Props {
  images: readonly GalleryImage[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
  /** Optional annotation entry; opens the drawing overlay for the current image. */
  onAnnotate?: () => void;
}

export function ImageLightbox({ images, index, onIndex, onClose, onAnnotate }: Props) {
  const total = images.length;
  const image = images[index] ?? null;
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  /** On-screen size at scale 1 — the basis for clamping the pan. */
  const baseRef = useRef({ width: 0, height: 0 });
  const dragRef = useRef<{ x: number; y: number } | null>(null);

  const reset = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  // A new image starts fitted; carrying the previous zoom would be disorienting.
  useEffect(() => {
    reset();
  }, [index, reset]);

  const clampToStage = useCallback((next: { x: number; y: number }, atScale: number) => {
    const stage = stageRef.current;
    if (!stage) return next;
    return clampOffset(next, baseRef.current, atScale, {
      width: stage.clientWidth,
      height: stage.clientHeight,
    });
  }, []);

  const zoomTo = useCallback(
    (next: number) => {
      setScale(next);
      // Zooms out towards the centre rather than leaving the image parked off-screen
      setOffset((prev) => clampToStage(prev, next));
    },
    [clampToStage],
  );

  const step = useCallback(
    (delta: number) => {
      if (total <= 1) return;
      onIndex(stepIndex(index, delta, total));
    },
    [index, onIndex, total],
  );

  // Keyboard is bound in the capture phase: the editor listens for Escape/arrows too and
  // must not act on them while the overlay owns the screen.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const handled = ["Escape", "ArrowLeft", "ArrowRight", "+", "=", "-", "0", " "].includes(
        event.key,
      );
      if (!handled) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowLeft") step(-1);
      else if (event.key === "ArrowRight") step(1);
      else if (event.key === "+" || event.key === "=") zoomTo(zoomStep(scale, 1));
      else if (event.key === "-") zoomTo(zoomStep(scale, -1));
      else if (event.key === "0") reset();
      else if (event.key === " ") zoomTo(scale > 1 ? 1 : 2);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, reset, scale, step, zoomTo]);

  // Wheel zoom needs a non-passive listener; React's onWheel is passive in some runtimes.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const direction = event.deltaY < 0 ? 1 : -1;
      setScale((prev) => {
        const next = zoomStep(prev, direction);
        setOffset((current) => clampToStage(current, next));
        return next;
      });
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [clampToStage]);

  // Measure the fitted size whenever the image (or the window) changes.
  useLayoutEffect(() => {
    const measure = () => {
      const img = imgRef.current;
      if (!img) return;
      baseRef.current = { width: img.offsetWidth, height: img.offsetHeight };
    };
    measure();
    const img = imgRef.current;
    img?.addEventListener("load", measure);
    window.addEventListener("resize", measure);
    return () => {
      img?.removeEventListener("load", measure);
      window.removeEventListener("resize", measure);
    };
  }, [image?.src]);

  const onPointerDown = (event: React.MouseEvent) => {
    // Dragging only makes sense once the image overflows the stage
    if (scale <= 1) return;
    event.preventDefault();
    dragRef.current = { x: event.clientX - offset.x, y: event.clientY - offset.y };
    setDragging(true);
  };

  useEffect(() => {
    if (!dragging) return;
    const onMove = (event: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      setOffset(clampToStage({ x: event.clientX - drag.x, y: event.clientY - drag.y }, scale));
    };
    const onUp = () => {
      dragRef.current = null;
      setDragging(false);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [dragging, scale, clampToStage]);

  if (!image) return null;

  return (
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={image.alt || t("lightbox.title")}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="lightbox-bar">
        <span className="lightbox-alt" title={image.alt}>
          {image.alt || t("lightbox.untitled")}
        </span>
        <div className="lightbox-actions">
          {total > 1 && (
            <span className="lightbox-count">
              {index + 1} / {total}
            </span>
          )}
          <button
            type="button"
            className="lightbox-btn"
            onClick={() => zoomTo(zoomStep(scale, -1))}
            title={t("lightbox.zoomOut")}
            aria-label={t("lightbox.zoomOut")}
            disabled={scale <= 0.25}
          >
            <Icon name="minus" />
          </button>
          <button
            type="button"
            className="lightbox-btn lightbox-zoom"
            onClick={reset}
            title={t("lightbox.reset")}
            aria-label={t("lightbox.reset")}
          >
            {zoomLabel(scale)}
          </button>
          <button
            type="button"
            className="lightbox-btn"
            onClick={() => zoomTo(zoomStep(scale, 1))}
            title={t("lightbox.zoomIn")}
            aria-label={t("lightbox.zoomIn")}
            disabled={scale >= 4}
          >
            <Icon name="plus" />
          </button>
          <button
            type="button"
            className="lightbox-btn"
            onClick={reset}
            title={t("lightbox.fit")}
            aria-label={t("lightbox.fit")}
          >
            <Icon name="fit" />
          </button>
          {onAnnotate && (
            <button
              type="button"
              className="lightbox-btn lightbox-annotate"
              onClick={onAnnotate}
              title={t("annotate.title")}
              aria-label={t("annotate.title")}
            >
              <Icon name="edit" />
            </button>
          )}
          <button
            type="button"
            className="lightbox-btn lightbox-close"
            onClick={onClose}
            title={t("lightbox.close")}
            aria-label={t("lightbox.close")}
          >
            <Icon name="close" />
          </button>
        </div>
      </div>

      <div
        className={`lightbox-stage ${scale > 1 ? "can-drag" : ""} ${dragging ? "dragging" : ""}`}
        ref={stageRef}
        onMouseDown={onPointerDown}
        onDoubleClick={() => (scale > 1 ? reset() : zoomTo(2))}
      >
        <img
          ref={imgRef}
          src={image.src}
          alt={image.alt}
          draggable={false}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
          }}
        />
      </div>

      {total > 1 && (
        <>
          <button
            type="button"
            className="lightbox-nav prev"
            onClick={() => step(-1)}
            title={t("lightbox.prev")}
            aria-label={t("lightbox.prev")}
          >
            <Icon name="chevron" />
          </button>
          <button
            type="button"
            className="lightbox-nav next"
            onClick={() => step(1)}
            title={t("lightbox.next")}
            aria-label={t("lightbox.next")}
          >
            <Icon name="chevron" />
          </button>
        </>
      )}
    </div>
  );
}
