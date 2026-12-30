"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { type DiffSection, diffSections } from "../diff-sections";
import type { FileChangeSummary } from "../presentational-types";
import { useBeforePaintEffect } from "./use-before-paint-effect";

interface FileElements {
  section: HTMLElement;
  toggle: HTMLElement;
}

export interface DiffFiles {
  isFolded: (index: number) => boolean;
  register: (index: number, elements: FileElements | null) => void;
  /** `null` when there is no patch, so there is only the list of files. */
  sections: readonly DiffSection[] | null;
  /** Unfolds a file, scrolls to it and moves focus to its heading. */
  show: (index: number) => void;
  toggle: (index: number) => void;
}

/** The diff's files, which of them are folded, and moving between them. */
export function useDiffFiles(change: FileChangeSummary, patch: string | null): DiffFiles {
  const sections = useMemo(
    () => (patch === null ? null : diffSections(change, patch)),
    [change, patch],
  );
  const [folded, setFolded] = useState<ReadonlySet<number>>(new Set());
  const elements = useRef(new Map<number, FileElements>());
  const moved = useRef<{ focus: boolean; index: number } | null>(null);
  const [moves, setMoves] = useState(0);

  // `moves` is the request to move, carried out once the fold it came with is laid out.
  useBeforePaintEffect(() => {
    const target = moved.current && elements.current.get(moved.current.index);
    if (moved.current && target) {
      // Folding a file scrolled past its start would leave the reader in the middle of a later
      // one; `nearest` brings its heading back and otherwise moves nothing.
      target.section.scrollIntoView({ block: moved.current.focus ? "start" : "nearest" });
      if (moved.current.focus) target.toggle.focus({ preventScroll: true });
    }
    moved.current = null;
  }, [moves]);

  const register = useCallback((index: number, entry: FileElements | null) => {
    if (entry) elements.current.set(index, entry);
    else elements.current.delete(index);
  }, []);

  const setFold = (index: number, fold: boolean, focus: boolean) => {
    setFolded((last) => {
      const next = new Set(last);
      if (fold) next.add(index);
      else next.delete(index);
      return next;
    });
    if (fold || focus) {
      moved.current = { focus, index };
      setMoves((count) => count + 1);
    }
  };
  return {
    isFolded: (index) => folded.has(index),
    register,
    sections,
    show: (index) => setFold(index, false, true),
    toggle: (index) => setFold(index, !folded.has(index), false),
  };
}
