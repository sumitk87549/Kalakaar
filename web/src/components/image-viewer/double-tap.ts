/**
 * Pure double-tap recognition helpers for the image viewer.
 *
 * A double-tap is two clean taps close together in time and space.
 * The timing metric is the inter-tap gap measured finger-off →
 * finger-down (`pointerup` of tap 1 → `pointerdown` of tap 2), which
 * matches how users perceive double-tap speed and stays reliable on
 * real devices where release-to-release spans 350–550ms.
 */

export interface TapPoint {
  /** `performance.now()` timestamp of the event. */
  t: number;
  x: number;
  y: number;
}

/** Max finger-off → finger-down gap that still counts as a double-tap. */
export const DOUBLE_TAP_GAP_MS = 450;

/** Max distance (CSS px) between the two tap positions. */
export const DOUBLE_TAP_DIST = 36;

/**
 * Should the press starting now be treated as the possible second tap
 * of a double-tap? Called on `pointerdown`; the result is only acted
 * on if the press also ends as a clean tap.
 */
export function isDoubleTapCandidate(
  lastTap: TapPoint | null,
  now: number,
  x: number,
  y: number,
): boolean {
  if (!lastTap) return false;
  const gap = now - lastTap.t;
  if (gap < 0 || gap >= DOUBLE_TAP_GAP_MS) return false;
  return Math.hypot(x - lastTap.x, y - lastTap.y) < DOUBLE_TAP_DIST;
}
