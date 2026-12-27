"use client";

import {
  useCallback,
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
import {
  isDoubleTapCandidate,
  type TapPoint,
} from "./double-tap";
import {
  backdropBlurForProgress,
  dragDismissProgress,
  easedDragProgress,
  isEnlargedScale,
  pointInRect,
  shouldDismissDrag,
} from "./gestures";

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
// Measured release-to-release: real thumbs commonly land a double-tap
// 350–450ms apart, so 300ms is too tight for reliable recognition.
const TAP_SLOP = 14;
const TAP_TIME = 700;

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
  /** Press began on the image — only then can a fit-scale drag dismiss. */
  onImage: boolean;
  /** Continues a pinch with one finger — must never dismiss. */
  fromPinch: boolean;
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
  closing,
  onClose,
}: {
  item: ViewerItem;
  items: ViewerItem[];
  index: number;
  /** Exit animation in progress — gestures are ignored, content fades. */
  closing: boolean;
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
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const [settling, setSettling] = useState(false);

  const imageBoxRef = useRef<HTMLDivElement>(null);

  const pointersRef = useRef(new Map<number, PointerInfo>());
  const panRef = useRef<PanGesture | null>(null);
  const pinchRef = useRef<PinchGesture | null>(null);
  const lastTapRef = useRef<TapPoint | null>(null);
  /** Pointer id of a press that may complete a double-tap on release. */
  const pendingDoubleTapRef = useRef<number | null>(null);
  const lastPointerKindRef = useRef("");
  const suppressTapRef = useRef(false);
  const zoomAtRef = useRef<(scale: number, fx?: number, fy?: number) => void>(
    () => {},
  );
  const scaleRef = useRef(view.scale);
  const maxZoomRef = useRef(MAX_ZOOM_CAP);

  const reduceMotion =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Derived straight from the live scale — the × control appears exactly
  // while the image is enlarged and disappears at fit, with a small
  // tolerance so pinch float noise can't flicker it.
  const isEnlarged = isEnlargedScale(view.scale);

  // Dismiss-drag progress drives the backdrop blur: 0 at rest, 1 at the
  // dismissal threshold. Only fit-scale image drags produce a non-zero
  // `drag`, so pinch/pan never affect the backdrop.
  const dragProgress = easedDragProgress(
    dragDismissProgress(drag.x, drag.y),
  );
  const backdropBlur = backdropBlurForProgress(dragProgress);

  /** Hit-test against the displayed (transformed) image bounds. */
  const pointOverImage = (x: number, y: number) =>
    pointInRect(x, y, imageBoxRef.current?.getBoundingClientRect());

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
    const cx = vw / 2 + view.x + drag.x;
    const cy = vh / 2 + view.y + drag.y;
    const px = fx !== undefined ? (fx - cx) / view.scale : 0;
    const py = fy !== undefined ? (fy - cy) / view.scale : 0;
    const ncx = fx !== undefined ? fx - px * s : vw / 2;
    const ncy = fy !== undefined ? fy - py * s : vh / 2;
    applyView({ scale: s, x: ncx - vw / 2, y: ncy - vh / 2 });
  };

  const toggleZoom = (fx?: number, fy?: number) => {
    if (isEnlargedScale(view.scale)) {
      applyView(FIT);
      setDrag({ x: 0, y: 0 });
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
    if (closing) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // Presses that start on a control (e.g. the × button inside the stage)
    // must not begin a gesture or steal pointer capture.
    if ((e.target as HTMLElement).closest("button, a")) return;
    lastPointerKindRef.current = e.pointerType;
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
    // A quick second press near the previous tap may be a double-tap —
    // decided now (finger-off → finger-down gap) but only fired if this
    // press also ends as a clean tap.
    pendingDoubleTapRef.current = null;
    if (pointersRef.current.size === 1) {
      if (
        e.pointerType === "touch" &&
        isDoubleTapCandidate(
          lastTapRef.current,
          performance.now(),
          e.clientX,
          e.clientY,
        )
      ) {
        pendingDoubleTapRef.current = e.pointerId;
      }
    }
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
      pendingDoubleTapRef.current = null;
      setDrag({ x: 0, y: 0 });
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
        onImage: pointOverImage(e.clientX, e.clientY),
        fromPinch: false,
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
      // A tap that turned into a drag must not pair with a later tap
      // as a double-tap.
      lastTapRef.current = null;
      pendingDoubleTapRef.current = null;
    }
    if (isEnlargedScale(view.scale)) {
      // Zoomed: one finger pans the image.
      applyView({
        scale: view.scale,
        x: pan.x0 + dx,
        y: pan.y0 + dy,
      });
    } else if (pan.moved && pan.onImage && !pan.fromPinch) {
      // At fit: a deliberate drag that started on the image is the
      // dismiss gesture — any direction. Dragging the backdrop or the
      // finger continuing a pinch does nothing.
      setDrag({ x: dx, y: dy });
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
            onImage: pointOverImage(p.x, p.y),
            fromPinch: true,
          };
        }
      }
      return;
    }

    const pan = panRef.current;
    if (!pan || e.pointerId !== pan.id) return;
    panRef.current = null;

    const dist = Math.hypot(e.clientX - pan.downX, e.clientY - pan.downY);

    if (
      !pan.moved &&
      dist < TAP_SLOP &&
      performance.now() - pan.downT < TAP_TIME
    ) {
      // A clean tap on the dark surround (outside the image bounds) is
      // backdrop dismissal — for both touch and mouse. Taps on the image
      // itself fall through to the double-tap recogniser.
      if (!pointOverImage(e.clientX, e.clientY)) {
        onClose();
        return;
      }
      if (e.pointerType === "touch" && !suppressTapRef.current) {
        const now = performance.now();
        if (pendingDoubleTapRef.current === e.pointerId) {
          // Second clean tap of a recognised double-tap.
          pendingDoubleTapRef.current = null;
          lastTapRef.current = null;
          toggleZoom(e.clientX, e.clientY);
        } else {
          lastTapRef.current = { t: now, x: e.clientX, y: e.clientY };
        }
      }
      suppressTapRef.current = false;
      return;
    }
    suppressTapRef.current = false;
    // Not a clean tap (drag, slow press, second finger) — it must not
    // pair with an earlier tap as a double-tap.
    lastTapRef.current = null;
    pendingDoubleTapRef.current = null;

    if (
      pan.onImage &&
      !pan.fromPinch &&
      shouldDismissDrag(view.scale, drag.x, drag.y)
    ) {
      onClose();
      return;
    }

    if (drag.x !== 0 || drag.y !== 0) {
      // Spring the image back to centre.
      if (reduceMotion) {
        setDrag({ x: 0, y: 0 });
      } else {
        setSettling(true);
        setDrag({ x: 0, y: 0 });
        window.setTimeout(() => setSettling(false), 220);
      }
    }
  };

  /**
   * pointercancel (OS gesture takeover, incoming call, etc.) must never
   * be read as a tap — clear every gesture and pending-tap state.
   */
  const cancelPointer = (e: ReactPointerEvent<HTMLDivElement>) => {
    const ptrs = pointersRef.current;
    ptrs.delete(e.pointerId);
    pinchRef.current = null;
    panRef.current = null;
    lastTapRef.current = null;
    pendingDoubleTapRef.current = null;
    if (ptrs.size === 0 && (drag.x !== 0 || drag.y !== 0)) {
      setDrag({ x: 0, y: 0 });
    }
  };

  const handleDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    // Presses on controls inside the stage (the × button) are not image
    // double-clicks.
    if ((e.target as HTMLElement).closest("button, a")) return;
    // Touch double-taps are handled by the pointer-tap recogniser; a
    // browser that also synthesises dblclick for them must not toggle
    // a second time.
    if (lastPointerKindRef.current === "touch") return;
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
      onPointerCancel={cancelPointer}
      onDoubleClick={handleDoubleClick}
      className={`absolute inset-0 touch-none select-none ${
        isEnlarged ? "cursor-grab active:cursor-grabbing" : ""
      }`}
      style={{
        // The whole stage drifts slightly with a dismiss drag, and fades
        // out as one piece during the close transition.
        transform: `translate(${-drag.x * 0.35}px, ${-drag.y * 0.35}px)`,
        opacity: closing ? 0 : 1,
        transition: closing
          ? "opacity 200ms ease, transform 200ms ease"
          : settling && !reduceMotion
            ? "transform 200ms ease-out"
            : undefined,
      }}
    >
      {/* Backdrop: dim + blur that clears progressively with the dismiss
          drag. Counter-translated so the stage drift doesn't move it.
          `backdrop-filter` transitions only while settling/closing so it
          tracks the finger 1:1 during the drag itself. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundColor: `rgb(0 0 0 / ${0.75 - 0.15 * dragProgress})`,
          backdropFilter: `blur(${backdropBlur}px)`,
          WebkitBackdropFilter: `blur(${backdropBlur}px)`,
          transform: `translate(${drag.x * 0.35}px, ${drag.y * 0.35}px)`,
          opacity: closing ? 0 : 1,
          transition: closing || settling
            ? "opacity 200ms ease, backdrop-filter 200ms ease, background-color 200ms ease"
            : "opacity 200ms ease",
        }}
      />
      <div className="absolute inset-0 flex items-center justify-center">
        <div
          ref={imageBoxRef}
          className="relative"
          style={{
            width: fit.w,
            height: fit.h,
            transform: `translate(${view.x + drag.x}px, ${
              view.y + drag.y
            }px) scale(${view.scale})`,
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

      {/* Caption + close — lower centre, thumb-reachable. The × only
          exists while the image is enlarged; at fit scale the image
          itself is the dismissal surface (drag or backdrop tap). */}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-3 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        style={{
          // Caption fades with the clearing backdrop during a dismiss drag.
          opacity: closing ? 0 : 1 - dragProgress * 0.9,
          transition: closing || settling ? "opacity 200ms ease" : undefined,
        }}
      >
        {item.caption && (
          <p className="max-w-md text-center text-[0.7rem] uppercase tracking-[0.18em] text-inverse-foreground/70">
            {item.caption}
          </p>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label={t("close")}
          className={`pointer-events-auto flex h-12 w-12 items-center justify-center rounded-full bg-inverse-foreground/90 text-inverse-surface shadow-lg transition-[opacity,visibility] duration-200 hover:bg-inverse-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inverse-foreground ${
            isEnlarged ? "visible opacity-100" : "invisible opacity-0"
          }`}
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
 * pans while zoomed, and at fit scale a deliberate drag in any
 * direction — or a tap on the dark surround — dismisses. The × control
 * appears only while the image is enlarged. Mouse: click the surround
 * to dismiss, wheel zooms, drag pans, double-click toggles, arrow keys
 * navigate, Esc closes.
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
  const [closing, setClosing] = useState(false);

  const item = items[index];

  const reduceMotion =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /**
   * Every close path (drag dismiss, backdrop tap, ×, Esc) funnels here:
   * play the exit fade, then really unmount via `onClose`. Reduced
   * motion skips the animation entirely.
   */
  const requestClose = useCallback(() => {
    setClosing(true);
  }, []);

  useEffect(() => {
    if (!closing) return;
    if (reduceMotion) {
      onClose();
      return;
    }
    const id = window.setTimeout(onClose, 200);
    return () => window.clearTimeout(id);
  }, [closing, onClose, reduceMotion]);

  // Open as a modal dialog and put focus inside it. The × control is
  // hidden at fit scale, so focus lands on the dialog itself; keyboard
  // users still get Esc and the arrow-key navigation.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.focus();
    return () => {
      if (dialog.open) dialog.close();
      // preventScroll: the scroll lock has already restored the exact
      // offset — focus must never nudge the page (scrollIntoView would
      // even animate under the site's smooth scroll-behavior).
      returnFocus?.focus?.({ preventScroll: true });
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
      onCancel={(e) => {
        // Take over Esc so it gets the same fade-out as every other
        // close path instead of the browser's instant dialog close.
        e.preventDefault();
        requestClose();
      }}
      onKeyDown={handleKeyDown}
      aria-label={t("label")}
      tabIndex={-1}
      className="fixed inset-0 m-0 h-dvh w-screen max-h-none max-w-none border-0 bg-transparent p-0 text-inverse-foreground outline-none backdrop:bg-transparent"
    >
      {/* Gesture surface + backdrop + image + caption/close (remounts
          per image for a clean reset) */}
      <ViewerStage
        key={index}
        item={item}
        items={items}
        index={index}
        closing={closing}
        onClose={requestClose}
      />

      {/* Desktop prev/next — hidden on coarse pointers */}
      {items.length > 1 && (
        <>
          <button
            type="button"
            onClick={() => onNavigate(index - 1)}
            aria-label={t("previous")}
            className={`absolute left-4 top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-inverse-foreground/15 text-inverse-foreground backdrop-blur-sm transition-all duration-200 hover:bg-inverse-foreground/30 focus-visible:outline-2 focus-visible:outline-inverse-foreground [@media(pointer:fine)]:flex ${closing ? "pointer-events-none opacity-0" : "opacity-100"}`}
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
            className={`absolute right-4 top-1/2 z-10 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-inverse-foreground/15 text-inverse-foreground backdrop-blur-sm transition-all duration-200 hover:bg-inverse-foreground/30 focus-visible:outline-2 focus-visible:outline-inverse-foreground [@media(pointer:fine)]:flex ${closing ? "pointer-events-none opacity-0" : "opacity-100"}`}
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
