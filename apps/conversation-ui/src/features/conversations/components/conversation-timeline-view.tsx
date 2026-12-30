"use client";

import { FileDiff } from "lucide-react";
import { Timeline } from "@/components/timeline";
import { type ConversationTimelinePayload, conversationTimeline } from "../conversation-timeline";
import { useFocusExpansion } from "../hooks/use-focus-expansion";
import type { Conversation, ConversationFocus, FileChangeSummary } from "../presentational-types";
import { pairToolEvents } from "../tool-invocations";
import { UntimedEntries } from "./untimed-entries";

export interface ConversationTimelineProps {
  cursor?: number;
  focus?: ConversationFocus;
  expanded?: boolean;
  /**
   * Whether a focus, or a change of focus, expands the chart to its lanes (default `true`). With
   * `false` a focus only marks its bar, and the chart stays as the reader left it.
   */
  focusExpands?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  /** Called with a selected file change; without it, selecting one selects its turn. */
  onOpenFileChange?: (change: FileChangeSummary) => void;
  onSelectTurn: (id: string) => void;
  selectedTurnId?: string;
  turns: Conversation["turns"];
}

export function ConversationTimeline({
  cursor,
  focus,
  expanded,
  focusExpands = true,
  onExpandedChange,
  onOpenFileChange,
  onSelectTurn,
  selectedTurnId,
  turns,
}: ConversationTimelineProps) {
  const expansion = useFocusExpansion({ expanded, focus, focusExpands, onExpandedChange });
  const timeline = conversationTimeline({ turns });
  const focusedTurn = turns.find((turn) => turn.id === focus?.turnId);
  const focusedTool =
    focusedTurn && focus
      ? pairToolEvents(focusedTurn.tools).find((invocation) =>
          focus.toolCallId !== undefined
            ? invocation.toolCallId === focus.toolCallId
            : focus.eventIndex !== undefined && invocation.eventIndices.includes(focus.eventIndex),
        )
      : undefined;
  const focusedId = focusedTool
    ? `${focus?.turnId}-${focusedTool.id}`
    : focus?.eventIndex !== undefined && focus.toolCallId === undefined
      ? `${focus.turnId}-message-${focus.eventIndex}`
      : undefined;
  const charted = [...timeline.items, ...timeline.untimed];
  const focused = focus
    ? (charted.find((entry) => entry.id === focusedId) ??
      timeline.items.find((item) => item.id === focus.turnId))
    : undefined;
  const selectedId = focused?.id ?? selectedTurnId;
  const select = ({ payload }: { payload: ConversationTimelinePayload }) => {
    if (payload.type === "change" && onOpenFileChange) onOpenFileChange(payload.change);
    else onSelectTurn(payload.turn.id);
  };
  return (
    <Timeline
      {...(cursor === undefined ? {} : { cursor })}
      expanded={expansion.expanded}
      onExpandedChange={expansion.setExpanded}
      getFailureExcerpt={(item) => item.payload.turn.failureKind}
      items={timeline.items}
      label="Conversation timeline"
      lanes={timeline.lanes}
      footer={
        <UntimedEntries entries={timeline.untimed} onSelect={select} selectedId={selectedId} />
      }
      markers={timeline.markers.map((marker) =>
        marker.payload.type === "change"
          ? { ...marker, icon: <FileDiff aria-hidden="true" className="size-3" /> }
          : marker,
      )}
      onSelect={select}
      {...(selectedId ? { selectedId } : {})}
    />
  );
}
