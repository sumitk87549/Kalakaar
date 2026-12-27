/**
 * Document scroll lock for the image viewer.
 *
 * The body is pinned with `position: fixed` at the current scroll offset
 * so the page cannot move while the modal viewer is open, and the exact
 * offset is restored on release. Kept DOM-injectable so the lock /
 * restore contract can be unit-tested without a browser.
 */

export interface ScrollSnapshot {
  scrollX: number;
  scrollY: number;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
  bodyOverflow: string;
  htmlScrollBehavior: string;
  htmlScrollbarGutter: string;
  bodyOverflowAnchor: string;
  htmlOverflowAnchor: string;
}

/**
 * Scroll anchoring must stay disabled for a short window *after* the
 * lock releases: the browser performs its anchor adjustment during the
 * same style/layout pass that restores the page, so restoring the
 * property synchronously would re-arm it too early. Originals are held
 * here so a rapid reopen can't snapshot the temporary "none".
 */
interface AnchorHold {
  body: { style: StyleLike };
  html: { style: StyleLike };
  bodyValue: string;
  htmlValue: string;
}

let anchorHold: AnchorHold | null = null;

interface StyleLike {
  position: string;
  top: string;
  left: string;
  right: string;
  width: string;
  overflow: string;
  scrollBehavior: string;
  scrollbarGutter: string;
  overflowAnchor: string;
}

interface WinLike {
  scrollX: number;
  scrollY: number;
  scrollTo: (options: {
    left?: number;
    top?: number;
    behavior?: ScrollBehavior;
  }) => void;
}

interface DocLike {
  body: { style: StyleLike };
  documentElement: { style: StyleLike; clientWidth: number };
}

/**
 * Freeze the document at its current scroll position. Returns a snapshot
 * that must be handed to `releaseScrollLock`.
 */
export function lockDocumentScroll(
  win: WinLike = window as unknown as WinLike,
  doc: DocLike = document as unknown as DocLike,
): ScrollSnapshot {
  const body = doc.body.style;
  const html = doc.documentElement.style;
  const snapshot: ScrollSnapshot = {
    scrollX: win.scrollX,
    scrollY: win.scrollY,
    bodyPosition: body.position,
    bodyTop: body.top,
    bodyLeft: body.left,
    bodyRight: body.right,
    bodyWidth: body.width,
    bodyOverflow: body.overflow,
    htmlScrollBehavior: html.scrollBehavior,
    htmlScrollbarGutter: html.scrollbarGutter,
    bodyOverflowAnchor: body.overflowAnchor,
    htmlOverflowAnchor: html.overflowAnchor,
  };
  // Pin the body at the exact content width (viewport minus scrollbar).
  // `width: 100%` on a fixed element resolves against the full viewport
  // *including* the scrollbar area, which would reflow the page on
  // release and let scroll anchoring shift the restored offset.
  const contentWidth = doc.documentElement.clientWidth;
  body.position = "fixed";
  body.top = `-${snapshot.scrollY}px`;
  body.left = "0";
  body.right = "0";
  body.width = `${contentWidth}px`;
  body.overflow = "hidden";
  html.scrollBehavior = "auto";
  // Keep the scrollbar gutter reserved while the body's overflow is
  // hidden — otherwise the viewport widens, content reflows, and the
  // browser's scroll anchoring shifts the restored position by a few px.
  html.scrollbarGutter = "stable";
  // Disable scroll anchoring for the whole lock window: the fixed-body
  // transition changes layout, and without this the browser "helpfully"
  // adjusts the scroll offset by a few px on every release.
  if (
    !anchorHold &&
    (body.overflowAnchor !== "none" || html.overflowAnchor !== "none")
  ) {
    anchorHold = {
      body: doc.body,
      html: doc.documentElement,
      bodyValue: snapshot.bodyOverflowAnchor,
      htmlValue: snapshot.htmlOverflowAnchor,
    };
  }
  body.overflowAnchor = "none";
  html.overflowAnchor = "none";
  return snapshot;
}

/**
 * Restore the document exactly as it was and return to the captured
 * scroll offset.
 *
 * The scroll must be instant: the site sets `scroll-behavior: smooth`
 * on <html>, so a plain `window.scrollTo()` would animate from the top
 * of the page — the visible "jump" on close. `behavior: "instant"`
 * overrides the stylesheet regardless of restore ordering.
 */
export function releaseScrollLock(
  snapshot: ScrollSnapshot,
  win: WinLike = window as unknown as WinLike,
  doc: DocLike = document as unknown as DocLike,
): void {
  const body = doc.body.style;
  const html = doc.documentElement.style;
  body.position = snapshot.bodyPosition;
  body.top = snapshot.bodyTop;
  body.left = snapshot.bodyLeft;
  body.right = snapshot.bodyRight;
  body.width = snapshot.bodyWidth;
  body.overflow = snapshot.bodyOverflow;
  // Scroll while the inline `scroll-behavior: auto` is still in place and
  // with `behavior: "instant"` — two independent guards against the
  // stylesheet's `scroll-behavior: smooth` animating the restore.
  win.scrollTo({
    left: snapshot.scrollX,
    top: snapshot.scrollY,
    behavior: "instant",
  });
  html.scrollBehavior = snapshot.htmlScrollBehavior;
  html.scrollbarGutter = snapshot.htmlScrollbarGutter;
  // Keep anchoring disabled briefly past the unlock layout pass, then
  // restore the original values captured before the lock.
  const hold = anchorHold;
  if (hold) {
    anchorHold = null;
    setTimeout(() => {
      hold.body.style.overflowAnchor = hold.bodyValue;
      hold.html.style.overflowAnchor = hold.htmlValue;
    }, 300);
  }
}
