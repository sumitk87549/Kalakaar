"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import { useImageViewer } from "./image-viewer-context";
import type { ViewerItem } from "./image-viewer-dialog";

const LENS_ZOOM = 2.2;

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

interface LensState {
  /** Position/size of the lens box relative to the wrapper. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** Content box the magnified layer replicates (img box for cover,
   *  letterboxed content for contain). */
  layerW: number;
  layerH: number;
  bgSize: string;
  /** Inner magnified layer transform. */
  tx: number;
  ty: number;
  scale: number;
  backgroundImage: string;
}

/**
 * Opt-in wrapper that makes a `MediaFigure` (or any figure) open the
 * shared image viewer.
 *
 * - Click / Enter / Space opens the viewer on `items[index]`.
 * - `preventDefault` + `stopPropagation` keep this safe inside links
 *   (e.g. the homepage Selected Work cards).
 * - On fine pointers, hovering shows a cursor-following magnifier lens
 *   over the rendered image — pointer-events-none, so it never blocks
 *   the click that opens the viewer.
 */
export function ZoomableFigure({
  items,
  index = 0,
  label,
  className = "",
  children,
}: {
  /** The logical group the image belongs to (its gallery section). */
  items: ViewerItem[];
  index?: number;
  /** Accessible name for the trigger; defaults to a generic label. */
  label?: string;
  /** Layout classes for the trigger wrapper (grid placement etc.). */
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("viewer");
  const { open } = useImageViewer();
  const ref = useRef<HTMLDivElement>(null);
  const [lens, setLens] = useState<LensState | null>(null);
  const lensFrame = useRef(0);

  const activate = useCallback(
    (el: HTMLElement) => {
      setLens(null);
      open(items, index, el);
    },
    [items, index, open],
  );

  const handleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (ref.current) activate(ref.current);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      if (ref.current) activate(ref.current);
    }
  };

  const hideLens = useCallback(() => setLens(null), []);

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    const wrap = ref.current;
    if (!wrap) return;
    const img = wrap.querySelector("img");
    if (!img) return;
    const imgRect = img.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const rx = e.clientX - imgRect.left;
    const ry = e.clientY - imgRect.top;
    if (
      rx < 0 ||
      ry < 0 ||
      rx > imgRect.width ||
      ry > imgRect.height
    ) {
      hideLens();
      return;
    }

    cancelAnimationFrame(lensFrame.current);
    lensFrame.current = requestAnimationFrame(() => {
      const iw = imgRect.width;
      const ih = imgRect.height;
      // Replicate the image element's object-fit inside the lens: cover
      // crops into the full box, contain letterboxes the source.
      const objectFit = getComputedStyle(img).objectFit;
      let layerW = iw;
      let layerH = ih;
      let offX = 0;
      let offY = 0;
      let bgSize = "cover";
      if (objectFit === "contain" && img.naturalWidth > 0) {
        const na = img.naturalWidth / img.naturalHeight;
        if (iw / ih > na) {
          layerH = ih;
          layerW = ih * na;
        } else {
          layerW = iw;
          layerH = iw / na;
        }
        offX = (iw - layerW) / 2;
        offY = (ih - layerH) / 2;
        bgSize = "100% 100%";
      }
      const lensW = Math.min(260, Math.max(140, iw * 0.42));
      const lensH = lensW * (ih / iw);
      // Cursor position inside the rendered content box.
      const px = rx - offX;
      const py = ry - offY;
      // Keep the magnified window inside the content edges.
      const srcHalfW = lensW / (2 * LENS_ZOOM);
      const srcHalfH = lensH / (2 * LENS_ZOOM);
      const cx =
        layerW * LENS_ZOOM > lensW
          ? clamp(px, srcHalfW, layerW - srcHalfW)
          : layerW / 2;
      const cy =
        layerH * LENS_ZOOM > lensH
          ? clamp(py, srcHalfH, layerH - srcHalfH)
          : layerH / 2;
      const left = clamp(
        imgRect.left - wrapRect.left + rx - lensW / 2,
        0,
        Math.max(0, wrapRect.width - lensW),
      );
      const top = clamp(
        imgRect.top - wrapRect.top + ry - lensH / 2,
        0,
        Math.max(0, wrapRect.height - lensH),
      );
      setLens({
        left,
        top,
        width: lensW,
        height: lensH,
        layerW,
        layerH,
        bgSize,
        tx: lensW / 2 - cx * LENS_ZOOM,
        ty: lensH / 2 - cy * LENS_ZOOM,
        scale: LENS_ZOOM,
        backgroundImage: `url("${img.currentSrc || img.src}")`,
      });
    });
  };

  // The lens tracks the image, not the wrapper — hide it if the page
  // scrolls or resizes while it is visible.
  useEffect(() => {
    if (!lens) return;
    const hide = () => setLens(null);
    window.addEventListener("scroll", hide, { capture: true, passive: true });
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, { capture: true });
      window.removeEventListener("resize", hide);
      cancelAnimationFrame(lensFrame.current);
    };
  }, [lens]);

  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      aria-label={label ?? t("openImage")}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      onPointerMove={handlePointerMove}
      onPointerLeave={hideLens}
      className={`relative block w-full cursor-zoom-in touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-charcoal ${className}`}
    >
      {children}
      {lens && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-20 overflow-hidden rounded-md border border-white/60 bg-charcoal shadow-2xl"
          style={{
            left: lens.left,
            top: lens.top,
            width: lens.width,
            height: lens.height,
          }}
        >
          <div
            className="absolute left-0 top-0"
            style={{
              width: lens.layerW,
              height: lens.layerH,
              transform: `translate(${lens.tx}px, ${lens.ty}px) scale(${lens.scale})`,
              transformOrigin: "0 0",
              backgroundImage: lens.backgroundImage,
              backgroundColor: "var(--color-charcoal)",
              backgroundSize: lens.bgSize,
              backgroundPosition: "center",
            }}
          />
        </div>
      )}
    </div>
  );
}
