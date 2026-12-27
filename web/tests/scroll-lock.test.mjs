import assert from "node:assert/strict";
import test from "node:test";
import {
  lockDocumentScroll,
  releaseScrollLock,
} from "../src/components/image-viewer/scroll-lock.ts";

function makeEnv({ scrollX = 0, scrollY = 0, bodyStyles = {}, htmlStyles = {} } = {}) {
  const calls = [];
  const bodyStyle = {
    position: "",
    top: "",
    left: "",
    right: "",
    width: "",
    overflow: "",
    scrollBehavior: "",
    scrollbarGutter: "",
    overflowAnchor: "",
    ...bodyStyles,
  };
  const htmlStyle = {
    position: "",
    top: "",
    left: "",
    right: "",
    width: "",
    overflow: "",
    scrollBehavior: "",
    scrollbarGutter: "",
    overflowAnchor: "",
    ...htmlStyles,
  };
  const win = {
    scrollX,
    scrollY,
    scrollTo(opts) {
      calls.push(opts);
      win.scrollX = opts.left ?? win.scrollX;
      win.scrollY = opts.top ?? win.scrollY;
    },
  };
  const doc = {
    body: { style: bodyStyle },
    documentElement: { style: htmlStyle, clientWidth: 375 },
  };
  return { win, doc, bodyStyle, htmlStyle, calls };
}

test("lock pins the body at the current scroll offset and freezes html scrolling", () => {
  const { win, doc, bodyStyle, htmlStyle } = makeEnv({ scrollY: 2400, scrollX: 12 });
  lockDocumentScroll(win, doc);
  assert.equal(bodyStyle.position, "fixed");
  assert.equal(bodyStyle.top, "-2400px");
  assert.equal(bodyStyle.overflow, "hidden");
  // pinned to the content width, not 100% (which would include the
  // scrollbar area and reflow the page on release)
  assert.equal(bodyStyle.width, "375px");
  assert.equal(htmlStyle.scrollBehavior, "auto");
});

test("release restores every prior inline style and scrolls back instantly", () => {
  const { win, doc, bodyStyle, htmlStyle, calls } = makeEnv({
    scrollY: 2400,
    bodyStyles: { position: "relative", overflow: "auto" },
    htmlStyles: { scrollBehavior: "" },
  });
  const snap = lockDocumentScroll(win, doc);
  // simulate scroll drift while locked
  win.scrollY = 0;
  releaseScrollLock(snap, win, doc);
  assert.equal(bodyStyle.position, "relative");
  assert.equal(bodyStyle.overflow, "auto");
  assert.equal(bodyStyle.top, "");
  assert.equal(htmlStyle.scrollBehavior, "");
  assert.equal(win.scrollY, 2400);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { left: 0, top: 2400, behavior: "instant" });
});

test("release never lets smooth scroll-behavior animate the restore", () => {
  const { win, doc, htmlStyle, calls } = makeEnv({ scrollY: 900 });
  const snap = lockDocumentScroll(win, doc);
  releaseScrollLock(snap, win, doc);
  // scrollTo must be called with behavior:"instant" — the stylesheet's
  // scroll-behavior:smooth would otherwise animate top→bottom on close.
  assert.equal(calls[0].behavior, "instant");
  assert.equal(htmlStyle.scrollBehavior, snap.htmlScrollBehavior);
});

test("scroll anchoring stays disabled through the unlock, then restores", async () => {
  const { win, doc, bodyStyle, htmlStyle } = makeEnv({ scrollY: 500 });
  const snap = lockDocumentScroll(win, doc);
  assert.equal(bodyStyle.overflowAnchor, "none");
  assert.equal(htmlStyle.overflowAnchor, "none");
  releaseScrollLock(snap, win, doc);
  // still disabled immediately after release — the browser's anchor
  // adjustment happens in the same layout pass as the restore
  assert.equal(bodyStyle.overflowAnchor, "none");
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(bodyStyle.overflowAnchor, "");
  assert.equal(htmlStyle.overflowAnchor, "");
});

test("pre-existing unrelated inline styles survive a lock/release cycle", () => {
  const { win, doc, bodyStyle } = makeEnv({
    scrollY: 100,
    bodyStyles: { width: "97%", left: "1.5rem" },
  });
  const snap = lockDocumentScroll(win, doc);
  releaseScrollLock(snap, win, doc);
  assert.equal(bodyStyle.width, "97%");
  assert.equal(bodyStyle.left, "1.5rem");
});
