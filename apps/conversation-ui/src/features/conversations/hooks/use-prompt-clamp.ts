"use client";

import { type RefObject, useEffect, useLayoutEffect, useState } from "react";

// React 18 warns of a layout effect while rendering on a server, where there is nothing to measure.
const useBeforePaintEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Whether the clamped prompt box hides any of its content, and whether the reader has opened it.
 * The box clamps by height in CSS, so this only decides whether a toggle is worth offering: it
 * measures before paint and again whenever the box or its width changes, which is how a single
 * long line that wraps past the clamp on a narrow screen is caught as well as a many-line prompt.
 */
export function usePromptClamp(box: RefObject<HTMLElement | null>, text: string) {
  const [overflows, setOverflows] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useBeforePaintEffect(() => {
    const element = box.current;
    if (!element || expanded) return;
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [box, expanded, text]);
  return {
    clamped: overflows && !expanded,
    expanded,
    overflows,
    toggle: () => setExpanded((open) => !open),
  };
}
