"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type SyntheticEvent,
} from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";

export interface ViewerItem {
  /** Full-resolution path under /public — loaded only while open. */
  src: string;
  alt: string;
  /** Optional caption shown discreetly above the close control. */
  caption?: string;
  /** Intrinsic aspect ratio (width / height) of the source. */
  aspect?: number;
}

interface View {
  scale: number;
  x: number;
  y: number;
}

const FIT: View = { scale: 1, x: 0, y: 0 };
const DOUBLE_TAP_ZOOM = 2;
const MAX_ZOOM_CAP = 3;
const DISMISS_THRESHOLD = 90;
const TAP_SLOP = 12;
const TAP_TIME = 700;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_DIST = 40;

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

interface PointerInfo {
  x: number;
  y: number;
  t: number;
}

interface PanGesture {
  id: number;
  px: number;
  py: number;
  downX: number;
  downY: number;
  downT: number;
  x0: number;
  y0: number;
  moved: boolean;
}

interface PinchGesture {
  d0: number;
  s0: number;
  x0: number;
  y0: number;
  mx: number;
  my: number;
}

function computeFit(aspect: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const marginX = vw < 640 ? 12 : Math.min(72, vw * 0.06);
  // Reserve room for the caption + close control at the bottom.
  const availW = vw - marginX * 2;
  const availH = vh - 16 - 96;
  const w = Math.min(availW, availH * aspect);
  return { w, h: w / aspect };
}

/**
 * The image layer + gesture surface. Keyed by image index so every
 * navigation remounts it with a fresh fit/reset state.
 */
function ViewerStage({
  item,
  items,
  index,
  onClose,
}: {
  item: ViewerItem;
  items: ViewerItem[];
  index: number;
  onClose: () => void;
}) {
  const t = useTranslations("viewer");
  const stageRef = useRef<HTMLDivElement>(null);

  const [fit, setFit] = useState(() => computeFit(item.aspect ?? 16 / 9));
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [view, setView] = useState<View>(FIT);
  const [dragY, setDragY] = useState(0);
  const [settling, setSettling] = useState(false);

  const pointersRef = useRef(new Map<number, PointerInfo>());
  const panRef = useRef<PanGesture | null>(null);
  const pinchRef = useRef<PinchGesture | null>(null);
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const suppressTapRef = useRef(false);
  const zoomAtRef = useRef<(scale: number, fx?: number, fy?: number) => void>(
    () => {},
  );
  const scaleRef = useRef(view.scale);
  const maxZoomRef = useRef(MAX_ZOOM_CAP);

  const reduceMotion =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const maxZoom =
    natural && fit
      ? clamp(Math.min(natural.w / fit.w, natural.h / fit.h), 1, MAX_ZOOM_CAP)
      : MAX_ZOOM_CAP;

  // Gesture handlers are recreated every render, so they always see the
  // latest state — no stale-closure mirrors needed.
  const panLimits = (scale: number) => ({
    mx: Math.max(0, (fit.w * scale - window.innerWidth) / 2),
    my: Math.max(0, (fit.h * scale - window.innerHeight) / 2),
  });

  const applyView = (next: View) => {
    const { mx, my } = panLimits(next.scale);
    setView({
      scale: next.scale,
      x: clamp(next.x, -mx, mx),
      y: clamp(next.y, -my, my),
    });
  };

  /** Zoom keeping the image point under (fx, fy) stationary. */
  const zoomAt = (scale: number, fx?: number, fy?: number) => {
    const s = clamp(scale, 1, maxZoom);
    if (s === view.scale) {
      applyView({ ...view, scale: s });
      return;
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cx = vw / 2 + view.x;
    const cy = vh / 2 + view.y + dragY;
    const px = fx !== undefined ? (fx - cx) / view.scale : 0;
    const py = fy !== undefined ? (fy - cy) / view.scale : 0;
    const ncx = fx !== undefined ? fx - px * s : vw / 2;
    const ncy = fy !== undefined ? fy - py * s : vh / 2;
    applyView({ scale: s, x: ncx - vw / 2, y: ncy - vh / 2 });
  };

  const toggleZoom = (fx?: number, fy?: number) => {
    if (view.scale > 1.01) {
      applyView(FIT);
      setDragY(0);
    } else {
      zoomAt(Math.min(DOUBLE_TAP_ZOOM, maxZoom), fx, fy);
    }
  };

  // Keep the once-bound wheel listener on the latest zoom function and
  // the latest scale/limit values.
  useEffect(() => {
    zoomAtRef.current = zoomAt;
    scaleRef.current = view.scale;
    maxZoomRef.current = maxZoom;
  });

  // Preload neighbours so arrow-key navigation feels instant.
  useEffect(() => {
    if (items.length > 1) {
      for (const d of [-1, 1]) {
        const n = items[(index + d + items.length) % items.length];
        if (n.src !== item.src) {
          const img = new window.Image();
          img.src = n.src;
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  // Refit when the true aspect ratio arrives or the viewport resizes.
  useEffect(() => {
    const onResize = () => {
      const aspect = natural ? natural.w / natural.h : (item.aspect ?? 16 / 9);
      setFit(computeFit(aspect));
      setView((v) => {
        const { mx, my } = {
          mx: Math.max(0, (computeFit(aspect).w * v.scale - window.innerWidth) / 2),
          my: Math.max(
            0,
            (computeFit(aspect).h * v.scale - window.innerHeight) / 2,
          ),
        };
        return {
          ...v,
          x: clamp(v.x, -mx, mx),
          y: clamp(v.y, -my, my),
        };
      });
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, [natural, item.aspect]);

  // Non-passive wheel listener for zoom (React's onWheel is passive).
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAtRef.current(
        clamp(scaleRef.current * factor, 1, maxZoomRef.current),
        e.clientX,
        e.clientY,
      );
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, []);

  // ——— gestures ———

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    try {
      stageRef.current?.setPointerCapture?.(e.pointerId);
    } catch {
      // Pointer may already be gone (e.g. synthetic/test events).
    }
    pointersRef.current.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      t: performance.now(),
    });
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      pinchRef.current = {
        d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        s0: view.scale,
        x0: view.x,
        y0: view.y,
        mx: (a.x + b.x) / 2,
        my: (a.y + b.y) / 2,
      };
      panRef.current = null;
      lastTapRef.current = null;
      setDragY(0);
    } else if (pointersRef.current.size === 1) {
      panRef.current = {
        id: e.pointerId,
        px: e.clientX,
        py: e.clientY,
        downX: e.clientX,
        downY: e.clientY,
        downT: performance.now(),
        x0: view.x,
        y0: view.y,
        moved: false,
      };
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const ptrs = pointersRef.current;
    const existing = ptrs.get(e.pointerId);
    if (existing) {
      existing.x = e.clientX;
      existing.y = e.clientY;
    }

    const pinch = pinchRef.current;
    if (pinch && ptrs.size >= 2) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const s = clamp(pinch.s0 * (d / pinch.d0), 1, maxZoom);
      applyView({
        scale: s,
        x: pinch.x0 + (mx - pinch.mx),
        y: pinch.y0 + (my - pinch.my),
      });
      return;
    }

    const pan = panRef.current;
    if (!pan || e.pointerId !== pan.id) return;
    const dx = e.clientX - pan.px;
    const dy = e.clientY - pan.py;
    if (
      !pan.moved &&
      Math.hypot(e.clientX - pan.downX, e.clientY - pan.downY) > TAP_SLOP
    ) {
      pan.moved = true;
    }
    if (view.scale > 1.01) {
      // Zoomed: one finger pans the image.
      applyView({
        scale: view.scale,
        x: pan.x0 + dx,
        y: pan.y0 + dy,
      });
    } else {
      // At fit: track a vertical drag as a dismiss gesture.
      setDragY(clamp(dy, -60, 320));
    }
  };

  const endPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    const ptrs = pointersRef.current;
    ptrs.delete(e.pointerId);

    if (pinchRef.current) {
      if (ptrs.size < 2) {
        pinchRef.current = null;
        const remaining = [...ptrs.entries()][0];
        if (remaining) {
          const [id, p] = remaining;
          panRef.current = {
            id,
            px: p.x,
            py: p.y,
            downX: p.x,
            downY: p.y,
            downT: performance.now(),
            x0: view.x,
            y0: view.y,
            moved: true,
          };
        }
      }
      return;
    }

    const pan = panRef.current;
    if (!pan || e.pointerId !== pan.id) return;
    panRef.current = null;

    const dist = Math.hypot(e.clientX - pan.downX, e.clientY - pan.downY);
    const dxTotal = e.clientX - pan.downX;

    if (
      !pan.moved &&
      dist < TAP_SLOP &&
      performance.now() - pan.downT < TAP_TIME
    ) {
      if (e.pointerType === "touch" && !suppressTapRef.current) {
        const now = performance.now();
        const last = lastTapRef.current;
        if (
          last &&
          now - last.t < DOUBLE_TAP_MS &&
          Math.hypot(e.clientX - last.x, e.clientY - last.y) <
            DOUBLE_TAP_DIST
        ) {
          toggleZoom(e.clientX, e.clientY);
          lastTapRef.current = null;
        } else {
          lastTapRef.current = { t: now, x: e.clientX, y: e.clientY };
        }
      }
      suppressTapRef.current = false;
      return;
    }
    suppressTapRef.current = false;

    if (
      view.scale <= 1.01 &&
      dragY > DISMISS_THRESHOLD &&
      dragY > Math.abs(dxTotal) * 2
    ) {
      onClose();
      return;
    }

    if (dragY !== 0) {
      // Spring the image back to centre.
      if (reduceMotion) {
        setDragY(0);
      } else {
        setSettling(true);
        setDragY(0);
        window.setTimeout(() => setSettling(false), 220);
      }
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const handleDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    toggleZoom(e.clientX, e.clientY);
  };

  const handleImageLoad = (e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    setNatural({ w: nw, h: nh });
    setStatus("ready");
    // Correct the fit box if the manifest aspect estimate was off.
    if (nw > 0 && nh > 0 && Math.abs(fit.h / fit.w - nh / nw) / (nh / nw) > 0.01) {
      setFit(computeFit(nw / nh));
    }
  };

  return (
    <div
      ref={stageRef}
      role="presentation"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      className={`absolute inset-0 touch-none select-none ${
        view.scale > 1.01 ? "cursor-grab active:cursor-grabbing" : ""
      }`}
      style={{
        // The whole stage drifts slightly with a downward dismiss drag.
        transform: `translateY(${-dragY * 0.35}px)`,
        transition:
          settling && !reduceMotion ? "transform 200ms ease-out" : undefined,
      }}
    >
      <div className="absolute inset-0 flex items-center justify-center">
        <div
          className="relative"
          style={{
            width: fit.w,
            height: fit.h,
            transform: `translate(${view.x}px, ${view.y + dragY}px) scale(${
              view.scale
            })`,
            transition:
              settling && !reduceMotion
                ? "transform 200ms ease-out"
                : undefined,
          }}
        >
          {status !== "error" && (
            <Image
              src={item.src}
              alt={item.alt}
              fill
              sizes="100vw"
              unoptimized
              draggable={false}
              onLoad={handleImageLoad}
              onError={() => setStatus("error")}
              className="object-fill"
            />
          )}
          {status === "error" && (
            <div className="flex h-full w-full items-center justify-center bg-inverse-surface/60 px-6 text-center text-sm text-inverse-foreground/80">
              {t("unavailable")}
            </div>
          )}
        </div>
      </div>

      {status === "loading" && (
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-xs uppercase tracking-[0.24em] text-inverse-foreground/50"
          aria-hidden="true"
        >
          …
        </div>
      )}
    </div>
  );
}

/**
 * Shared full-screen image viewer.
 *
 * Mobile (touch): double-tap toggles ~2×, pinch zooms, one-finger drag
 * pans while zoomed, a deliberate downward swipe at fit scale dismisses.
 * Mouse: wheel zooms, drag pans, double-click toggles, arrow keys
 * navigate, Esc closes. The × control is always available.
 */
export function ImageViewerDialog({
  items,
  index,
  onNavigate,
  onClose,
  returnFocus,
}: {
  items: ViewerItem[];
  index: number;
  onNavigate: (index: number) => void;
  onClose: () => void;
  returnFocus: HTMLElement | null;
}) {
  const t = useTranslations("viewer");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const item = items[index];

  // Open as a modal dialog, focus the close control, restore focus on exit.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    closeRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      returnFocus?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key === "ArrowLeft") onNavigate(index - 1);
    else if (e.key === "ArrowRight") onNavigate(index + 1);
  };

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onKeyDown={handleKeyDown}
      aria-label={t("label")}
      className="fixed inset-0 m-0 h-dvh w-screen max-h-none max-w-none border-0 bg-transparent p-0 text-inverse-foreground backdrop:bg-black/75 backdrop:backdrop-blur-md"
    >
      {/* Gesture surface + image (remounts per image for a clean reset) */}
      <ViewerStage
        key={index}
        item={item}
        items={items}
        index={index}
        onClose={onClose}
      />

      {/* Caption + close — lower centre, thumb-reachable */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-3 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {item.caption && (
          <p className="max-w-md text-center text-[0.7rem] uppercase tracking-[0.18em] text-inverse-foreground/70">
            {item.caption}
          </p>
        )}
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={t("close")}
          className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full bg-inverse-foreground/90 text-inverse-surface shadow-lg transition-colors hover:bg-inverse-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inverse-foreground"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="h-5 w-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <path d="M3 3l10 10M13 3L3 13" />
          </svg>
        </button>
      </div>

      {/* Desktop prev/next — hidden on coarse pointers */}
      {items.length > 1 && (
        <>
          <button
            type="button"
            onClick={() => onNavigate(index - 1)}
            aria-label={t("previous")}
            className="absolute left-4 top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-inverse-foreground/15 text-inverse-foreground backdrop-blur-sm transition-colors hover:bg-inverse-foreground/30 focus-visible:outline-2 focus-visible:outline-inverse-foreground [@media(pointer:fine)]:flex"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M10 3L5 8l5 5" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => onNavigate(index + 1)}
            aria-label={t("next")}
            className="absolute right-4 top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-inverse-foreground/15 text-inverse-foreground backdrop-blur-sm transition-colors hover:bg-inverse-foreground/30 focus-visible:outline-2 focus-visible:outline-inverse-foreground [@media(pointer:fine)]:flex"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M6 3l5 5-5 5" />
            </svg>
          </button>
        </>
      )}
    </dialog>
  );
}
