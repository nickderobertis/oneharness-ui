"use client";

import { Timeline } from "@/components/timeline";
import { conversationTimeline } from "../conversation-timeline";
import { useFocusExpansion } from "../hooks/use-focus-expansion";
import type { Conversation, ConversationFocus } from "../presentational-types";
import { pairToolEvents } from "../tool-invocations";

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
  const focusedItem = focus
    ? timeline.items.find(
        (item) =>
          item.turnId === focus.turnId &&
          item.id === (focusedTool ? `${focus.turnId}-${focusedTool.id}` : focus.turnId),
      )
    : undefined;
  return (
    <Timeline
      {...(cursor === undefined ? {} : { cursor })}
      expanded={expansion.expanded}
      onExpandedChange={expansion.setExpanded}
      getFailureExcerpt={(item) => item.payload.turn.failureKind}
      items={timeline.items}
      label="Conversation timeline"
      lanes={timeline.lanes}
      markers={timeline.markers}
      onSelect={(entry) => onSelectTurn(entry.payload.turn.id)}
      {...(focusedItem
        ? { selectedId: focusedItem.id }
        : selectedTurnId
          ? { selectedId: selectedTurnId }
          : {})}
    />
  );
}
