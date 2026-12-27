"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ImageViewerDialog, type ViewerItem } from "./image-viewer-dialog";
import { lockDocumentScroll, releaseScrollLock } from "./scroll-lock";

interface ViewerSession {
  items: ViewerItem[];
  index: number;
}

interface ImageViewerContextValue {
  /**
   * Opens the shared viewer on `items[index]`. `returnFocus` should be the
   * element that triggered the viewer so focus can be restored on close.
   */
  open: (
    items: ViewerItem[],
    index: number,
    returnFocus?: HTMLElement | null,
  ) => void;
  close: () => void;
}

const ImageViewerContext = createContext<ImageViewerContextValue | null>(null);

export function useImageViewer(): ImageViewerContextValue {
  const ctx = useContext(ImageViewerContext);
  if (!ctx) {
    throw new Error("useImageViewer must be used within ImageViewerProvider");
  }
  return ctx;
}

/**
 * Freezes the page behind the viewer without losing the scroll position:
 * the body is pinned with `position: fixed` at the current offset and the
 * exact offset is restored on close. The modal <dialog> already makes the
 * rest of the page inert, so no navigation or interaction can leak through.
 */
function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const snapshot = lockDocumentScroll();
    return () => releaseScrollLock(snapshot);
  }, [active]);
}

/**
 * One shared image viewer for the whole site. Only images explicitly
 * wrapped in `ZoomableFigure` can open it — there is no global image
 * interception.
 */
export function ImageViewerProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<ViewerSession | null>(null);
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null);

  useScrollLock(session !== null);

  const open = useCallback(
    (items: ViewerItem[], index: number, el?: HTMLElement | null) => {
      if (items.length === 0) return;
      setReturnFocus(el ?? null);
      setSession({
        items,
        index: Math.min(Math.max(0, index), items.length - 1),
      });
    },
    [],
  );

  const close = useCallback(() => setSession(null), []);

  const navigate = useCallback((index: number) => {
    setSession((prev) =>
      prev
        ? { ...prev, index: (index + prev.items.length) % prev.items.length }
        : prev,
    );
  }, []);

  const value = useMemo(() => ({ open, close }), [open, close]);

  return (
    <ImageViewerContext.Provider value={value}>
      {children}
      {session && (
        <ImageViewerDialog
          items={session.items}
          index={session.index}
          onNavigate={navigate}
          onClose={close}
          returnFocus={returnFocus}
        />
      )}
    </ImageViewerContext.Provider>
  );
}
