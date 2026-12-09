/**
 * Image annotation overlay.
 *
 * Loads the clicked image into a canvas, lets the reader draw pen strokes, arrows and text on top,
 * then exports the composite as a PNG file. The caller decides how to insert that file — in the
 * app it goes through the same image pipeline as any pasted image, so storage policy is preserved.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { Icon } from "./Icon";
import {
  annotateBounds,
  arrowHead,
  nextColor,
  type AnnotateStroke,
  type AnnotateTool,
  type Point,
} from "../core/image-annotate";

interface Props {
  src: string;
  alt: string;
  onExport: (blob: Blob, name: string) => void;
  onClose: () => void;
}

const COLORS = ["#e5484d", "#1a73e8", "#188038", "#f29900", "#202124"];
const TOOLS: AnnotateTool[] = ["pen", "arrow", "text"];

export function ImageAnnotator({ src, alt, onExport, onClose }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const draftRef = useRef<AnnotateStroke | null>(null);
  const [strokes, setStrokes] = useState<AnnotateStroke[]>([]);
  const [tool, setTool] = useState<AnnotateTool>("pen");
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(4);
  const [text, setText] = useState("");
  const [error, setError] = useState("");

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const all = draftRef.current ? [...strokes, draftRef.current] : strokes;
    for (const stroke of all) drawStroke(ctx, stroke);
  }, [strokes]);

  useEffect(() => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      imageRef.current = image;
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
      }
      redraw();
    };
    image.onerror = () => setError(t("annotate.loadFailed"));
    image.src = src;
  }, [src, redraw]);

  useEffect(() => {
    redraw();
  }, [redraw]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  const pointAt = (event: React.PointerEvent<HTMLCanvasElement>): Point => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const at = pointAt(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === "text") {
      const label = text.trim() || t("annotate.textPlaceholder");
      setStrokes((prev) => [...prev, { kind: "text", color, size: 24, at, text: label }]);
      return;
    }
    draftRef.current =
      tool === "pen"
        ? { kind: "pen", color, width, points: [at] }
        : { kind: "arrow", color, width, from: at, to: at };
    redraw();
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const draft = draftRef.current;
    if (!draft) return;
    const at = pointAt(event);
    if (draft.kind === "pen") draft.points = [...draft.points, at];
    else if (draft.kind === "arrow") draft.to = at;
    redraw();
  };

  const onPointerUp = () => {
    const draft = draftRef.current;
    draftRef.current = null;
    if (!draft) return;
    if (draft.kind === "pen" && draft.points.length < 2) return;
    if (draft.kind === "arrow" && draft.from.x === draft.to.x && draft.from.y === draft.to.y)
      return;
    setStrokes((prev) => [...prev, draft]);
    redraw();
  };

  const undo = () => setStrokes((prev) => prev.slice(0, -1));

  const exportImage = () => {
    const canvas = canvasRef.current;
    const image = imageRef.current;
    if (!canvas || !image) return;
    const bounds = annotateBounds(strokes, { width: canvas.width, height: canvas.height });
    if (!bounds) {
      setError(t("annotate.empty"));
      return;
    }
    try {
      // Export only the annotated region to avoid carrying unnecessary pixels.
      const out = document.createElement("canvas");
      out.width = bounds.width;
      out.height = bounds.height;
      const ctx = out.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(
        canvas,
        bounds.x,
        bounds.y,
        bounds.width,
        bounds.height,
        0,
        0,
        bounds.width,
        bounds.height,
      );
      out.toBlob((blob) => {
        if (!blob) {
          setError(t("annotate.exportFailed"));
          return;
        }
        const base = (alt || "image").replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 40) || "image";
        onExport(blob, `${base}-annotated.png`);
      }, "image/png");
    } catch {
      setError(t("annotate.crossOrigin"));
    }
  };

  return (
    <div className="annotate-overlay" role="dialog" aria-label={t("annotate.title")}>
      <div className="annotate-toolbar">
        <strong>{t("annotate.title")}</strong>
        {TOOLS.map((item) => (
          <button
            key={item}
            type="button"
            className={tool === item ? "active" : ""}
            onClick={() => setTool(item)}
          >
            {t(`annotate.tool.${item}`)}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setColor(nextColor(COLORS, color))}
          title={t("annotate.color")}
        >
          <span className="annotate-swatch" style={{ background: color }} />
          {t("annotate.color")}
        </button>
        <label>
          {t("annotate.width")}
          <input
            type="range"
            min={1}
            max={16}
            value={width}
            onChange={(event) => setWidth(Number(event.target.value))}
          />
        </label>
        {tool === "text" && (
          <input
            className="annotate-text"
            value={text}
            placeholder={t("annotate.textPlaceholder")}
            onChange={(event) => setText(event.target.value)}
          />
        )}
        <button type="button" onClick={undo} disabled={strokes.length === 0}>
          {t("annotate.undo")}
        </button>
        <button type="button" onClick={exportImage} className="primary">
          {t("annotate.insert")}
        </button>
        <button type="button" onClick={onClose} aria-label={t("lightbox.close")}>
          <Icon name="close" />
        </button>
      </div>
      {error && <div className="annotate-error">{error}</div>}
      <div className="annotate-stage">
        <canvas
          ref={canvasRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        />
      </div>
    </div>
  );
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: AnnotateStroke) {
  ctx.save();
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (stroke.kind === "pen") {
    ctx.lineWidth = stroke.width;
    const points = stroke.points;
    if (points.length < 2) {
      ctx.restore();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
    ctx.stroke();
  } else if (stroke.kind === "arrow") {
    ctx.lineWidth = stroke.width;
    ctx.beginPath();
    ctx.moveTo(stroke.from.x, stroke.from.y);
    ctx.lineTo(stroke.to.x, stroke.to.y);
    ctx.stroke();
    const [a, b] = arrowHead(stroke.from, stroke.to, 12 + stroke.width * 2);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(stroke.to.x, stroke.to.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  } else {
    ctx.font = `${stroke.size}px sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillText(stroke.text, stroke.at.x, stroke.at.y);
  }
  ctx.restore();
}
