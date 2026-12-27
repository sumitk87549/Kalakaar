import assert from "node:assert/strict";
import test from "node:test";
import {
  DOUBLE_TAP_DIST,
  DOUBLE_TAP_GAP_MS,
  isDoubleTapCandidate,
} from "../src/components/image-viewer/double-tap.ts";

const tap = { t: 1000, x: 100, y: 200 };

test("a press shortly after a tap at the same spot is a double-tap candidate", () => {
  // finger-off → finger-down gap well inside the window
  assert.equal(isDoubleTapCandidate(tap, 1000 + 200, 105, 205), true);
  // boundary: just under the gap limit still counts
  assert.equal(
    isDoubleTapCandidate(tap, 1000 + DOUBLE_TAP_GAP_MS - 1, 100, 200),
    true,
  );
});

test("taps separated by more than the gap window are not double-taps", () => {
  assert.equal(isDoubleTapCandidate(tap, 1000 + DOUBLE_TAP_GAP_MS, 100, 200), false);
  assert.equal(isDoubleTapCandidate(tap, 1000 + 900, 100, 200), false);
});

test("taps too far apart in space are not double-taps", () => {
  assert.equal(
    isDoubleTapCandidate(tap, 1100, 100 + DOUBLE_TAP_DIST + 1, 200),
    false,
  );
  assert.equal(isDoubleTapCandidate(tap, 1100, 100, 200 + DOUBLE_TAP_DIST + 1), false);
});

test("no previous tap means no double-tap", () => {
  assert.equal(isDoubleTapCandidate(null, 1100, 100, 200), false);
});

test("timestamps in the future or equal are rejected", () => {
  assert.equal(isDoubleTapCandidate(tap, 999, 100, 200), false);
});
