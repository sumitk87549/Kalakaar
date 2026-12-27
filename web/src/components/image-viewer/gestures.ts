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
