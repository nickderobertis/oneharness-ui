import type { TimelineItem, TimelineLane, TimelineMarker } from "../../components/timeline";
import { changeDetail, changeLabel } from "./file-change-text";
import type { Conversation, ConversationTurn, FileChangeSummary } from "./presentational-types";
import { pairToolEvents, type ToolInvocation, toolSummary } from "./tool-invocations";

export type ConversationTimelinePayload =
  | { change: FileChangeSummary; turn: ConversationTurn; type: "change" }
  | { type: "message"; turn: ConversationTurn }
  | { type: "milestone"; turn: ConversationTurn }
  | { type: "phase"; turn: ConversationTurn }
  | { type: "tool"; turn: ConversationTurn }
  | { type: "turn"; turn: ConversationTurn };

/** A tool call or file change whose time was not recorded, so it has no place on the time axis. */
export interface UntimedEntry {
  eventIndex?: number;
  id: string;
  label: string;
  payload: ConversationTimelinePayload;
  summary: string;
  toolCallId?: string;
}

export interface ConversationTimeline {
  items: TimelineItem<ConversationTimelinePayload>[];
  lanes: TimelineLane[];
  markers: TimelineMarker<ConversationTimelinePayload>[];
  origin?: number;
  /** In recorded order. */
  untimed: UntimedEntry[];
}

/** Rendered in this order when expanded; lanes without recorded items are omitted. */
const conversationLanes: readonly TimelineLane[] = [
  { id: "turns", label: "Turns" },
  { id: "phases", label: "Phases" },
  { id: "messages", label: "Messages" },
  { id: "tools", label: "Tools" },
];

function instant(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function reported(value: number | null | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

type CallTiming = { duration?: number; end?: number; start: number };

/** When a call happened, or `null` when the record cannot place it. */
function callTiming(invocation: ToolInvocation): CallTiming | null {
  const start = instant(invocation.startedAt);
  const duration = reported(invocation.durationMs);
  const end = instant(invocation.finishedAt);
  if (start !== null)
    return {
      ...(duration !== undefined ? { duration } : end !== null ? { end } : {}),
      start,
    };
  return end !== null && duration !== undefined ? { duration, start: end - duration } : null;
}

const messageExcerptLength = 80;

function messageLabel(text: string): string {
  const line = text.trim().split("\n", 1)[0] ?? "";
  if (!line) return "Agent message";
  return `Agent message: ${line.length > messageExcerptLength ? `${line.slice(0, messageExcerptLength)}…` : line}`;
}

type TimelineEntries = Pick<ConversationTimeline, "items" | "markers" | "untimed">;

function addTurn({ items, markers }: TimelineEntries, turn: ConversationTurn): void {
  const start = instant(turn.startedAt) ?? instant(turn.timestamp);
  if (start === null) return;
  const duration = reported(turn.durationMs);
  const finished = instant(turn.finishedAt);
  items.push({
    ...(duration !== undefined ? { duration } : finished !== null ? { end: finished } : {}),
    ...(turn.label ? { caption: turn.label } : {}),
    turnId: turn.id,
    id: turn.id,
    kind: "turn",
    label: turn.label || `${turn.harness} turn`,
    laneId: "turns",
    payload: { turn, type: "turn" },
    start,
    status: turn.status,
  });

  const phases: ReadonlyArray<readonly [string, number | null | undefined]> = [
    ["model", turn.modelMs],
    ["tools", turn.toolMs],
  ];
  let phaseStart = start;
  for (const [kind, value] of phases) {
    const phaseDuration = reported(value);
    if (phaseDuration === undefined) continue;
    items.push({
      duration: phaseDuration,
      id: `${turn.id}-phase-${kind}`,
      kind: `${kind} phase`,
      label: `${kind === "model" ? "Model" : "Tool"} time`,
      laneId: "phases",
      parent: turn.id,
      payload: { turn, type: "phase" },
      start: phaseStart,
      status: turn.status,
    });
    phaseStart += phaseDuration;
  }
  const firstToken = reported(turn.timeToFirstTokenMs);
  if (firstToken !== undefined) {
    markers.push({
      at: start + firstToken,
      id: `${turn.id}-first-token`,
      label: "First token",
      payload: { turn, type: "milestone" },
      status: turn.status,
    });
  }
}

function addMessages({ items }: TimelineEntries, turn: ConversationTurn): void {
  for (const event of turn.agentEvents ?? []) {
    if (event.kind !== "message") continue;
    const at = instant(event.startedAt) ?? instant(event.finishedAt);
    if (at === null) continue;
    items.push({
      eventIndex: event.index,
      id: `${turn.id}-message-${event.index}`,
      kind: "message",
      label: messageLabel(event.text),
      laneId: "messages",
      parent: turn.id,
      payload: { turn, type: "message" },
      start: at,
      status: turn.status,
      turnId: turn.id,
    });
  }
}

function addCalls({ items, untimed }: TimelineEntries, turn: ConversationTurn): void {
  for (const invocation of pairToolEvents(turn.tools)) {
    const entry = {
      ...(invocation.toolCallId === null ? {} : { toolCallId: invocation.toolCallId }),
      eventIndex: Number(invocation.id.slice(5)),
      id: `${turn.id}-${invocation.id}`,
      label: invocation.name,
      payload: { turn, type: "tool" as const },
    };
    const timing = callTiming(invocation);
    if (timing === null) {
      const { description, summary } = toolSummary(invocation);
      untimed.push({ ...entry, summary: description ?? summary });
      continue;
    }
    items.push({
      ...entry,
      ...timing,
      kind: invocation.kind,
      laneId: "tools",
      parent: turn.id,
      status: invocation.status,
      turnId: turn.id,
    });
  }
}

function addChanges({ markers, untimed }: TimelineEntries, turn: ConversationTurn): void {
  for (const change of turn.fileChanges ?? []) {
    const id = `${turn.id}-change-${change.id}`;
    const payload = { change, turn, type: "change" as const };
    const at = instant(change.at);
    if (at === null)
      untimed.push({ id, label: "File change", payload, summary: changeDetail(change) });
    else
      markers.push({ at, detail: changeDetail(change), id, label: changeLabel(change), payload });
  }
}

export function conversationTimeline(
  conversation: Pick<Conversation, "turns"> & Partial<Pick<Conversation, "startedAt">>,
): ConversationTimeline {
  const entries: TimelineEntries = { items: [], markers: [], untimed: [] };
  for (const turn of conversation.turns) {
    addTurn(entries, turn);
    addMessages(entries, turn);
    addCalls(entries, turn);
    addChanges(entries, turn);
  }
  const origin = instant(conversation.startedAt);
  return {
    ...entries,
    lanes: conversationLanes.filter((lane) =>
      entries.items.some((item) => item.laneId === lane.id),
    ),
    ...(origin === null ? {} : { origin }),
  };
}
