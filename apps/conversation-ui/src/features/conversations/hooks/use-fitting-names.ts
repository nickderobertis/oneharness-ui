"use client";

import { type RefObject, useRef, useState } from "react";
import { describedNameCount } from "../file-change-text";
import { useBeforePaintEffect } from "./use-before-paint-effect";

export const nameSeparator = ", ";
/** Names past this many are never measured: no line is wide enough for them. */
export const measuredNameLimit = 60;

export const leftOutText = (count: number) => ` and ${count} more`;

/** One count per number of digits, which is all that a count's drawn width depends on. */
export function leftOutSamples(leftOutWithNone: number): number[] {
  return Array.from({ length: String(leftOutWithNone).length }, (_, index) => 10 ** index);
}

interface Widths {
  leftOut: readonly number[];
  names: readonly number[];
  separator: number;
}

function countFitting(widths: Widths, available: number, total: number): number {
  let used = 0;
  let fitting = 0;
  for (const [index, name] of widths.names.entries()) {
    used += name + (index > 0 ? widths.separator : 0);
    const rest = total - index - 1;
    const restWidth = rest > 0 ? (widths.leftOut[String(rest).length - 1] ?? 0) : 0;
    // Half a pixel covers the browser rounding each text run on its own.
    if (used + restWidth + 0.5 <= available) fitting = index + 1;
  }
  return fitting;
}

/**
 * How many leading names fit across `room`, beside the words for those left out. `ruler` holds the
 * same text laid out unseen: each name, the separator, then each of `leftOutSamples`. At least one
 * name is always given, for the line to cut short; without a layout, `describedNameCount` are.
 */
export function useFittingNames(nameCount: number, total: number, text: string) {
  const room: RefObject<HTMLSpanElement | null> = useRef(null);
  const ruler: RefObject<HTMLSpanElement | null> = useRef(null);
  const [fitting, setFitting] = useState(describedNameCount);
  // `text` is what the ruler holds, so it is measured again when that changes.
  useBeforePaintEffect(() => {
    const [box, scale] = [room.current, ruler.current];
    if (!box || !scale) return;
    const measure = () => {
      const available = box.getBoundingClientRect().width;
      const widths = Array.from(scale.children, (child) => child.getBoundingClientRect().width);
      if (available === 0) return;
      setFitting(
        Math.max(
          1,
          countFitting(
            {
              leftOut: widths.slice(nameCount + 1),
              names: widths.slice(0, nameCount),
              separator: widths[nameCount] ?? 0,
            },
            available,
            total,
          ),
        ),
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    // The ruler's own width changes when the code font finishes loading.
    observer.observe(scale);
    return () => observer.disconnect();
  }, [nameCount, text, total]);
  return { fitting: Math.min(fitting, nameCount), room, ruler };
}
