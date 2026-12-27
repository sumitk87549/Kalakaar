/**
 * Pure gesture predicates for the image viewer, kept DOM-free so they
 * can be unit-tested. The component owns the gesture state machine;
 * these helpers only answer "what does this input mean".
 */

/** Scale must exceed fit by this much before the image counts as enlarged. */
export const ENLARGED_THRESHOLD = 1.01;

/** Fit-scale drag distance (CSS px) that dismisses the viewer. */
export const DISMISS_THRESHOLD_PX = 90;

/** Is the image enlarged past fit (within float tolerance)? */
export function isEnlargedScale(scale: number): boolean {
  return scale > ENLARGED_THRESHOLD;
}

/**
 * Should a completed one-finger drag dismiss the viewer? Only at fit
 * scale — once enlarged the same gesture pans the image instead.
 * `panOnImage`/`fromPinch` are enforced by the caller's gesture state.
 */
export function shouldDismissDrag(
  scale: number,
  dx: number,
  dy: number,
): boolean {
  return (
    !isEnlargedScale(scale) && Math.hypot(dx, dy) > DISMISS_THRESHOLD_PX
  );
}

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Is the point inside the (already transformed) image bounds? */
export function pointInRect(
  x: number,
  y: number,
  rect: RectLike | null | undefined,
): boolean {
  return (
    !!rect &&
    x >= rect.left &&
    x <= rect.right &&
    y >= rect.top &&
    y <= rect.bottom
  );
}

/**
 * Normalised dismiss-drag progress: 0 at rest, 1 at the dismissal
 * threshold, clamped beyond it. Direction-agnostic — any drag away
 * from centre counts.
 */
export function dragDismissProgress(dx: number, dy: number): number {
  return Math.min(1, Math.hypot(dx, dy) / DISMISS_THRESHOLD_PX);
}

/** Smoothstep easing so the blur responds gently at first, fully at threshold. */
export function easedDragProgress(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  return p * p * (3 - 2 * p);
}

/** Backdrop blur radius (px) for a given eased drag progress. */
export function backdropBlurForProgress(
  easedProgress: number,
  maxBlur = 12,
): number {
  const e = Math.min(1, Math.max(0, easedProgress));
  // Never quite zero — a whisper of blur keeps the page from flashing.
  return maxBlur * (1 - e) + 0.5;
}
