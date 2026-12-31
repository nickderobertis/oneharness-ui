"use client";

import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useBeforePaintEffect } from "./use-before-paint-effect";

export interface RowRange {
  from: number;
  to: number;
}

/** How far past each edge of the screen rows are drawn, so a scroll meets rows already there. */
const overscanPx = 600;
/** The range moves this many rows at a time, so most scroll events change nothing. */
const rowStep = 10;

function rowsNearScreen(body: HTMLElement, rowCount: number, rowHeight: number): RowRange {
  const { top } = body.getBoundingClientRect();
  const row = (y: number) => (y - top) / rowHeight;
  const clamp = (value: number) => Math.min(rowCount, Math.max(0, value));
  const from = clamp(Math.floor(row(-overscanPx) / rowStep) * rowStep);
  const to = clamp(Math.ceil(row(window.innerHeight + overscanPx) / rowStep) * rowStep);
  return to > from ? { from, to } : { from: 0, to: 0 };
}

/**
 * Which of `body`'s fixed-height rows are near the screen, whatever ancestor scrolls it. Scroll
 * events do not bubble, so they are caught on their way down from the document.
 */
export function useVisibleRows(
  body: RefObject<HTMLElement | null>,
  {
    initialRows,
    rowCount,
    rowHeight,
  }: { initialRows: number; rowCount: number; rowHeight: number },
): RowRange {
  const [range, setRange] = useState<RowRange>({ from: 0, to: Math.min(initialRows, rowCount) });
  const drawn = useRef(range);
  const measure = useCallback(() => {
    if (!body.current) return;
    const next = rowsNearScreen(body.current, rowCount, rowHeight);
    if (drawn.current.from === next.from && drawn.current.to === next.to) return;
    drawn.current = next;
    setRange(next);
  }, [body, rowCount, rowHeight]);
  // Folding a file above this one renders it again and moves it without a scroll. A render for a
  // new range moves nothing, and measuring after it would lay the page out an extra time.
  const measured = useRef(range);
  useBeforePaintEffect(() => {
    if (measured.current === range) measure();
    measured.current = drawn.current;
  });
  useEffect(() => {
    // Drawn within the scroll's own frame, so a long jump never shows the empty space first.
    const measureScroll = () => flushSync(measure);
    document.addEventListener("scroll", measureScroll, { capture: true, passive: true });
    window.addEventListener("resize", measure);
    // The host can also move the view into place, as a dialog does while it opens.
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(measure, { rootMargin: `${overscanPx}px` });
    if (body.current) observer?.observe(body.current);
    return () => {
      document.removeEventListener("scroll", measureScroll, { capture: true });
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [body, measure]);
  return range;
}
