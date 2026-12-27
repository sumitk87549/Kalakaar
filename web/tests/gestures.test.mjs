import assert from "node:assert/strict";
import test from "node:test";
import {
  DISMISS_THRESHOLD_PX,
  ENLARGED_THRESHOLD,
  backdropBlurForProgress,
  dragDismissProgress,
  easedDragProgress,
  isEnlargedScale,
  pointInRect,
  shouldDismissDrag,
} from "../src/components/image-viewer/gestures.ts";

test("scale at fit is not enlarged; anything past the threshold is", () => {
  assert.equal(isEnlargedScale(1), false);
  assert.equal(isEnlargedScale(ENLARGED_THRESHOLD), false);
  assert.equal(isEnlargedScale(ENLARGED_THRESHOLD + 0.001), true);
  assert.equal(isEnlargedScale(2), true);
});

test("fit-scale drags beyond the threshold dismiss in any direction", () => {
  // straight down
  assert.equal(shouldDismissDrag(1, 0, DISMISS_THRESHOLD_PX + 1), true);
  // straight up
  assert.equal(shouldDismissDrag(1, 0, -(DISMISS_THRESHOLD_PX + 1)), true);
  // horizontal
  assert.equal(shouldDismissDrag(1, DISMISS_THRESHOLD_PX + 1, 0), true);
  // diagonal
  assert.equal(
    shouldDismissDrag(1, DISMISS_THRESHOLD_PX, DISMISS_THRESHOLD_PX),
    true,
  );
});

test("small or borderline drags do not dismiss", () => {
  assert.equal(shouldDismissDrag(1, 0, DISMISS_THRESHOLD_PX), false);
  assert.equal(shouldDismissDrag(1, 10, 10), false);
  assert.equal(shouldDismissDrag(1, 0, 0), false);
});

test("enlarged scale never dismisses — the drag pans instead", () => {
  assert.equal(shouldDismissDrag(1.5, 0, 500), false);
  assert.equal(shouldDismissDrag(2.5, 500, 0), false);
});

test("pointInRect classifies points against the image bounds", () => {
  const rect = { left: 100, top: 50, right: 300, bottom: 250 };
  assert.equal(pointInRect(200, 150, rect), true);
  // edges count as inside
  assert.equal(pointInRect(100, 50, rect), true);
  assert.equal(pointInRect(300, 250, rect), true);
  // outside on each side
  assert.equal(pointInRect(99, 150, rect), false);
  assert.equal(pointInRect(301, 150, rect), false);
  assert.equal(pointInRect(200, 49, rect), false);
  assert.equal(pointInRect(200, 251, rect), false);
});

test("pointInRect treats a missing rect as outside", () => {
  assert.equal(pointInRect(10, 10, null), false);
  assert.equal(pointInRect(10, 10, undefined), false);
});

test("dragDismissProgress is 0 at rest and 1 at the dismiss threshold", () => {
  assert.equal(dragDismissProgress(0, 0), 0);
  assert.equal(dragDismissProgress(45, 0), 0.5);
  assert.equal(dragDismissProgress(0, DISMISS_THRESHOLD_PX), 1);
  // beyond threshold clamps at 1
  assert.equal(dragDismissProgress(0, 500), 1);
  // direction-agnostic
  assert.equal(dragDismissProgress(-DISMISS_THRESHOLD_PX, 0), 1);
});

test("easedDragProgress is smoothstep: gentle start, full at 1", () => {
  assert.equal(easedDragProgress(0), 0);
  assert.equal(easedDragProgress(1), 1);
  const mid = easedDragProgress(0.5);
  assert.ok(mid > 0.4 && mid < 0.6);
  // eased value at quarter progress is below linear
  assert.ok(easedDragProgress(0.25) < 0.25);
  // clamps out-of-range input
  assert.equal(easedDragProgress(-1), 0);
  assert.equal(easedDragProgress(2), 1);
});

test("backdropBlurForProgress reduces blur toward (but not to) zero", () => {
  const full = backdropBlurForProgress(0);
  const half = backdropBlurForProgress(0.5);
  const done = backdropBlurForProgress(1);
  assert.ok(full > half && half > done);
  assert.ok(done > 0 && done < 1);
});
