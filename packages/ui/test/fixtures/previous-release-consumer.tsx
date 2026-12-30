/**
 * A consumer written against the release before file changes and turn labels: it names no newer
 * field. `previous-release-consumer.test.tsx` type-checks it against the built package.
 */
import {
  type Conversation,
  type ConversationFocus,
  ConversationTimeline,
  type ConversationTurn,
  ConversationView,
  conversationFromHistory,
  type HistoryRecordLike,
  Timeline,
  type TimelineItem,
  type TimelineMarker,
  TooltipProvider,
} from "@oneharness/ui";
import type { ComponentProps } from "react";

type ViewProps = ComponentProps<typeof ConversationView>;

export const shown = (records: readonly HistoryRecordLike[]): Conversation =>
  conversationFromHistory(records);

export const turns: ConversationTurn[] = [
  {
    agentEvents: [{ index: 0, kind: "message", text: "Reading first." }],
    assistant: "First answer",
    durationMs: 60_000,
    failureKind: null,
    harness: "codex",
    id: "first",
    model: "model",
    reasoning: null,
    status: "completed",
    timestamp: "2026-08-04T12:00:00.000Z",
    tools: [
      {
        durationMs: 5_000,
        index: 1,
        input: { command: "pwd" },
        kind: "tool_call",
        name: "Started",
        startedAt: "2026-08-04T12:00:10.000Z",
        toolCallId: "started",
      },
      {
        durationMs: 5_000,
        finishedAt: "2026-08-04T12:00:40.000Z",
        index: 2,
        input: { command: "ls" },
        kind: "tool_call",
        name: "Finished",
        toolCallId: "finished",
      },
      { index: 3, input: { command: "id" }, kind: "tool_call", name: "Untimed" },
    ],
    unknown: {},
    usage: {},
    user: "First question",
  },
  {
    assistant: "Second answer",
    failureKind: null,
    harness: "claude-code",
    id: "second",
    model: null,
    reasoning: null,
    status: "completed",
    timestamp: "2026-08-04T12:02:00.000Z",
    tools: [],
    unknown: {},
    usage: {},
    user: "Second question",
  },
];

const conversation: Conversation = {
  canContinue: true,
  harnesses: ["codex", "claude-code"],
  id: "session",
  name: "Previous release",
  project: "/workspace",
  startedAt: "2026-08-04T12:00:00.000Z",
  state: "completed",
  turns,
};

/** Renders the view, telling `onAct` each thing the reader does through it. */
export function PreviousReleaseConsumer({
  focus,
  onAct,
}: {
  focus?: ConversationFocus;
  onAct: (act: string) => void;
}) {
  const viewProps: ViewProps = {
    continueError: null,
    conversation,
    hasMoreTurns: true,
    loadingMoreTurns: false,
    loadMoreTurnsError: null,
    onBack: () => onAct("back"),
    onContinue: async (message) => onAct(`reply: ${message}`),
    onLoadMoreTurns: async () => onAct("load more"),
    pending: false,
    totalTurnCount: turns.length + 1,
  };
  return (
    <TooltipProvider>
      <ConversationView {...viewProps} {...(focus ? { focus } : {})} />
    </TooltipProvider>
  );
}

export function PreviousReleaseTimelines({ onSelect }: { onSelect: (id: string) => void }) {
  const items: TimelineItem<string>[] = [{ id: "work", label: "Work", payload: "w", start: 0 }];
  const markers: TimelineMarker<string>[] = [{ at: 1, id: "mark", label: "Mark", payload: "m" }];
  return (
    <>
      <ConversationTimeline onSelectTurn={onSelect} turns={conversation.turns} />
      <Timeline
        items={items}
        markers={markers}
        onSelect={(entry: TimelineItem<string> | TimelineMarker<string>) => onSelect(entry.payload)}
      />
    </>
  );
}
