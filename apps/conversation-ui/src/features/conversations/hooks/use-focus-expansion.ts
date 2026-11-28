"use client";

import { useState } from "react";
import type { ConversationFocus } from "../presentational-types";

/**
 * The timeline's expanded state under a focus: a focus, or a change of focus, expands it when
 * `focusExpands` is set, and the reader's Expand and Collapse then win until the focus changes
 * again. `expanded`, when given, is the host's own state, which this defers to otherwise.
 */
export function useFocusExpansion({
  expanded,
  focus,
  focusExpands,
  onExpandedChange,
}: {
  expanded: boolean | undefined;
  focus: ConversationFocus | undefined;
  focusExpands: boolean;
  onExpandedChange: ((expanded: boolean) => void) | undefined;
}) {
  const focusKey = focus ? JSON.stringify(focus) : undefined;
  const [internalExpanded, setInternalExpanded] = useState(false);
  const [openedByFocus, setOpenedByFocus] = useState(focusKey !== undefined && focusExpands);
  // A new focus expands the chart during this render, before anything is painted.
  const [seenFocus, setSeenFocus] = useState(focusKey);
  if (seenFocus !== focusKey) {
    setSeenFocus(focusKey);
    setOpenedByFocus(focusKey !== undefined && focusExpands);
  }
  return {
    expanded: openedByFocus || (expanded ?? internalExpanded),
    setExpanded: (value: boolean) => {
      setOpenedByFocus(false);
      if (expanded === undefined) setInternalExpanded(value);
      onExpandedChange?.(value);
    },
  };
}
