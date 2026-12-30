import type {
  Conversation,
  ConversationAgentEvent,
  ConversationToolEvent,
  ConversationTurn,
} from "./conversation.ts";

/** One normalized event of a run, as far as the mapping reads it. */
interface HistoryEventLike {
  index: number;
  input?: unknown;
  kind: string;
  name?: string | null | undefined;
  output?: string | null | undefined;
  [field: string]: unknown;
}

/**
 * One closed run as `oneharness history show --format json` prints it, as far as the mapping
 * reads it. A record typed by `@oneharness/sdk` is one, and so is a record from a newer
 * oneharness: a field the mapping does not know reaches the turn's `unknown`.
 */
export interface HistoryRecordLike {
  duration_ms?: number | null | undefined;
  events?: readonly HistoryEventLike[] | null | undefined;
  failure_kind?: string | null | undefined;
  finished_at?: string | null | undefined;
  harness: string;
  labels?: Readonly<Record<string, string>> | null | undefined;
  model?: string | null | undefined;
  model_ms?: number | null | undefined;
  name: string;
  project: string;
  prompt: string;
  session: string;
  session_id?: string | null | undefined;
  started_at?: string | null | undefined;
  status: string;
  text?: string | null | undefined;
  time_to_first_token_ms?: number | null | undefined;
  timestamp: string;
  tool_ms?: number | null | undefined;
  usage: {
    cache_read_tokens?: number | null | undefined;
    cache_write_tokens?: number | null | undefined;
    cost_usd?: number | null | undefined;
    input_tokens?: number | null | undefined;
    output_tokens?: number | null | undefined;
    [field: string]: unknown;
  };
  [field: string]: unknown;
}

// Every field oneharness defines on a record, shown or not, so that `unknown` holds only what
// a newer oneharness added. The bridge typechecks this list against the pinned SDK.
const KNOWN_RECORD_FIELDS = {
  duration_ms: true,
  error: true,
  events: true,
  exit_code: true,
  failure_kind: true,
  finished_at: true,
  harness: true,
  harness_id: true,
  history_id: true,
  labels: true,
  model: true,
  model_ms: true,
  name: true,
  observed_model: true,
  observed_tool_ms: true,
  permission_mode: true,
  project: true,
  prompt: true,
  schema_version: true,
  session: true,
  session_id: true,
  started_at: true,
  status: true,
  text: true,
  text_source: true,
  time_to_first_token_ms: true,
  timestamp: true,
  tool_ms: true,
  usage: true,
  variant: true,
  work: true,
};
export type KnownHistoryRecordField = keyof typeof KNOWN_RECORD_FIELDS;

const knownRecordFields = new Set([
  ...Object.keys(KNOWN_RECORD_FIELDS),
  // Older records may carry the turn's reasoning under either alias, outside the current schema.
  "reasoning",
  "thinking",
]);

function stateFor(status: string): string {
  if (status === "ok") return "completed";
  if (status === "nonzero" || status === "spawn-error") return "failed";
  if (status === "timeout" || status === "skipped" || status === "planned") return "stopped";
  return status;
}

// History events keep an open shape, so each reported timing value is checked before it is
// shown: an unreported measurement stays absent and a null one stays null.
function reportedNumber(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === "number" ? value : undefined;
}

function reportedText(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

export function toolEventFromHistory(event: HistoryEventLike): ConversationToolEvent {
  const durationMs = reportedNumber(event.duration_ms);
  const finishedAt = reportedText(event.finished_at);
  const startedAt = reportedText(event.started_at);
  const status = reportedText(event.status);
  const timingSource = reportedText(event.timing_source);
  const toolCallId = reportedText(event.tool_call_id);
  return {
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(finishedAt !== undefined ? { finishedAt } : {}),
    index: event.index,
    ...(event.input !== undefined ? { input: event.input } : {}),
    kind: event.kind,
    ...(event.name !== undefined ? { name: event.name } : {}),
    ...(event.output !== undefined ? { output: event.output } : {}),
    ...(startedAt !== undefined ? { startedAt } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(timingSource !== undefined ? { timingSource } : {}),
    ...(toolCallId !== undefined ? { toolCallId } : {}),
  };
}

// oneharness records the agent's own text and reasoning as `message` and
// `reasoning` events beside its tool activity. They are narration, never tool
// calls, so they leave the tool list; every other kind, including one a later
// oneharness adds, is still presented as a tool event.
export function agentEventFromHistory(event: HistoryEventLike): ConversationAgentEvent | undefined {
  if (event.kind !== "message" && event.kind !== "reasoning") return undefined;
  const finishedAt = reportedText(event.finished_at);
  const startedAt = reportedText(event.started_at);
  return {
    ...(finishedAt ? { finishedAt } : {}),
    index: event.index,
    kind: event.kind,
    ...(startedAt ? { startedAt } : {}),
    text: reportedText(event.output) ?? "",
  };
}

function splitEvents(events: readonly HistoryEventLike[]): {
  agentEvents: ConversationAgentEvent[];
  tools: ConversationToolEvent[];
} {
  const agentEvents: ConversationAgentEvent[] = [];
  const tools: ConversationToolEvent[] = [];
  for (const event of events) {
    const agentEvent = agentEventFromHistory(event);
    if (agentEvent) agentEvents.push(agentEvent);
    else tools.push(toolEventFromHistory(event));
  }
  return { agentEvents, tools };
}

function reasoningFrom(record: HistoryRecordLike): string | null {
  for (const value of [record.reasoning, record.thinking]) {
    if (typeof value === "string" && value.trim()) return value;
    if (value !== undefined && value !== null) return JSON.stringify(value, null, 2);
  }
  return null;
}

/** Maps one record to the turn at `index`, its position among its session's records. */
export function turnFromHistory(record: HistoryRecordLike, index: number): ConversationTurn {
  // `history show` prints a run still in flight as an entry with events but no prompt or usage.
  if (record.type === "incomplete") {
    throw new Error("a history record is incomplete: leave it out until its run closes");
  }
  const unknown = Object.fromEntries(
    Object.entries(record).filter(([field]) => !knownRecordFields.has(field)),
  );
  const { agentEvents, tools } = splitEvents(record.events ?? []);
  const { usage } = record;
  return {
    ...(agentEvents.length > 0 ? { agentEvents } : {}),
    assistant: record.text ?? null,
    ...(record.duration_ms !== undefined ? { durationMs: record.duration_ms } : {}),
    failureKind: record.failure_kind ?? null,
    ...(record.finished_at !== undefined ? { finishedAt: record.finished_at } : {}),
    harness: record.harness,
    id: `${record.session}-${index}`,
    model: record.model ?? null,
    ...(record.model_ms !== undefined ? { modelMs: record.model_ms } : {}),
    reasoning: reasoningFrom(record),
    status: stateFor(record.status),
    ...(record.started_at !== undefined ? { startedAt: record.started_at } : {}),
    timestamp: record.timestamp,
    ...(record.time_to_first_token_ms !== undefined
      ? { timeToFirstTokenMs: record.time_to_first_token_ms }
      : {}),
    ...(record.tool_ms !== undefined ? { toolMs: record.tool_ms } : {}),
    tools,
    unknown,
    usage: {
      ...(usage.cache_read_tokens !== undefined
        ? { cacheReadTokens: usage.cache_read_tokens }
        : {}),
      ...(usage.cache_write_tokens !== undefined
        ? { cacheWriteTokens: usage.cache_write_tokens }
        : {}),
      ...(usage.cost_usd !== undefined ? { costUsd: usage.cost_usd } : {}),
      ...(usage.input_tokens !== undefined ? { inputTokens: usage.input_tokens } : {}),
      ...(usage.output_tokens !== undefined ? { outputTokens: usage.output_tokens } : {}),
    },
    user: record.prompt,
  };
}

/**
 * Maps one session's records, in file order, to the conversation the components show.
 *
 * @throws when `records` is empty: a conversation takes its identity from its first record.
 */
export function conversationFromHistory(records: readonly HistoryRecordLike[]): Conversation {
  const first = records[0];
  const last = records.at(-1);
  if (!first || !last) {
    throw new Error("no history records: a conversation needs at least one record of its session");
  }
  return {
    canContinue:
      Boolean(last.session_id) && !["planned", "skipped", "spawn-error"].includes(last.status),
    harnesses: [...new Set(records.map(({ harness }) => harness))],
    ...(first.labels && Object.keys(first.labels).length > 0
      ? { historyLabels: { ...first.labels } }
      : {}),
    id: first.session,
    name: first.name,
    project: first.project,
    startedAt: first.timestamp,
    state: stateFor(last.status),
    turns: records.map(turnFromHistory),
  };
}
