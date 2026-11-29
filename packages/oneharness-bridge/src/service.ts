import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import { basename, extname } from "node:path";
import {
  type ActionEvent,
  HistoryListSchema,
  type HistoryRecord,
  HistoryRecordSchema,
  HistoryRecordsSchema,
  type HistorySessionSummary,
  HistoryStreamEnvelopeSchema,
  OneHarness,
  RunOptionsSchema,
  RunReportSchema,
} from "@oneharness/sdk";
import {
  agentEventKindSchema,
  type BridgeRequest,
  type BridgeResponse,
  type BridgeStreamFrame,
  bridgeRequestSchema,
  bridgeResponseSchema,
  bridgeStreamFrameSchema,
  type ConversationAgentEvent,
  type ConversationCursor,
  type ConversationPage,
  type ConversationSummary,
  type ConversationToolEvent,
  type ConversationTurn,
} from "@oneharness-ui/ipc-contract";
import { z } from "zod";
import type { BridgeEnvironment } from "./environment.ts";
import { labelsFor, setLabels } from "./label-store.ts";

const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const CONVERSATION_LIST_PAGE_SIZE = 25;
const CONVERSATION_TURN_PAGE_SIZE = 20;
export const MAX_CONVERSATION_PAGE_BYTES = 512 * 1024;
const MAX_ERROR_DETAIL_CHARACTERS = 16_384;
// A watched conversation only ever needs the runs oneharness has not closed
// yet, so the unresolved-event buffer stays small and self-trimming.
export const MAX_PENDING_WATCH_RUNS = 32;
export const MAX_PENDING_WATCH_EVENTS = 256;
const ABORTED = Symbol("aborted");

/// Settles once `signal` aborts, and never when there is no signal.
function abortion(signal: AbortSignal | undefined): Promise<typeof ABORTED> {
  return new Promise((resolve) => {
    if (signal?.aborted) resolve(ABORTED);
    signal?.addEventListener("abort", () => resolve(ABORTED), { once: true });
  });
}

export const authorizationSchema = z.string().min(32).max(256);
const environmentValueSchema = z.string().max(32_768);
const CLI_ENVIRONMENT_KEYS = [
  "APPDATA",
  "HOME",
  "LOCALAPPDATA",
  "NODE_EXTRA_CA_CERTS",
  "ONEHARNESS_CONFIG",
  "ONEHARNESS_NO_CONFIG",
  "PATH",
  "PATHEXT",
  "Path",
  "SSL_CERT_DIR",
  "SSL_CERT_FILE",
  "SystemRoot",
  "TEMP",
  "TMP",
  "TMPDIR",
  "USERPROFILE",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
] as const;
// The generated record schema is JSON Schema, whose composition keywords
// (allOf/anyOf/oneOf) and object property maps are the standard's, not the
// SDK's; the SDK composes its object variants with unions and intersections
// and nests them differently per release. The walk reads only those
// keywords, validated at this boundary, never a property's own schema, so
// nested keys such as usage counters stay out of the set.
type SchemaComposition = {
  allOf?: SchemaComposition[] | undefined;
  anyOf?: SchemaComposition[] | undefined;
  oneOf?: SchemaComposition[] | undefined;
  properties?: Record<string, unknown> | undefined;
};
const schemaCompositionSchema: z.ZodType<SchemaComposition> = z.lazy(() =>
  z.looseObject({
    allOf: z.array(schemaCompositionSchema).optional(),
    anyOf: z.array(schemaCompositionSchema).optional(),
    oneOf: z.array(schemaCompositionSchema).optional(),
    properties: z.record(z.string(), z.unknown()).optional(),
  }),
);

function recordPropertyKeys(schema: SchemaComposition): string[] {
  return [
    ...Object.keys(schema.properties ?? {}),
    ...[...(schema.allOf ?? []), ...(schema.anyOf ?? []), ...(schema.oneOf ?? [])].flatMap(
      recordPropertyKeys,
    ),
  ];
}

const knownRecordKeys = new Set([
  ...recordPropertyKeys(schemaCompositionSchema.parse(HistoryRecordSchema.toJSONSchema())),
  // Legacy SDK records may carry either alias outside the current schema.
  "reasoning",
  "thinking",
]);

type Executable = { command: string; prefix: string[] };

function discoveryEnvironment(
  input: Readonly<Record<string, string | undefined>>,
): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const key of CLI_ENVIRONMENT_KEYS) {
    const value = input[key];
    if (value !== undefined) environment[key] = environmentValueSchema.parse(value);
  }
  return environment;
}

function resolveExecutable(environment: BridgeEnvironment): Executable {
  if (environment.executable) return { command: environment.executable, prefix: [] };
  const sdkRequire = createRequire(import.meta.resolve("@oneharness/sdk"));
  return {
    command: process.execPath,
    prefix: [sdkRequire.resolve("oneharness-cli/bin/oneharness.js")],
  };
}

async function invokeDiscovery(environment: BridgeEnvironment): Promise<HistorySessionSummary[]> {
  const executable = resolveExecutable(environment);
  const args = [
    ...executable.prefix,
    "history",
    "list",
    "--format",
    "json",
    "--compact",
    "--all-projects",
  ];
  if (environment.historyDir) args.push("--history-dir", environment.historyDir);
  return await new Promise((resolve, reject) => {
    const child = spawn(executable.command, args, {
      env: discoveryEnvironment(process.env),
      shell: false,
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    const append = (target: "stdout" | "stderr", chunk: string) => {
      if (stdout.length + stderr.length + chunk.length > MAX_OUTPUT_BYTES) {
        child.kill();
        reject(new Error("oneharness history output exceeded the safe size limit"));
        return;
      }
      if (target === "stdout") stdout += chunk;
      else stderr += chunk;
    };
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => append("stdout", chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => append("stderr", chunk));
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) {
        reject(new Error(`oneharness history discovery exited ${code}: ${stderr.trim()}`));
        return;
      }
      try {
        resolve(HistoryListSchema.parse(JSON.parse(stdout)));
      } catch {
        reject(new Error("oneharness history discovery returned malformed JSON"));
      }
    });
  });
}

function stateFor(status: string): string {
  if (status === "ok") return "completed";
  if (status === "nonzero" || status === "spawn-error") return "failed";
  if (status === "timeout" || status === "skipped" || status === "planned") return "stopped";
  return status;
}

function optionalNumber(value: number | null | undefined): number | null | undefined {
  return value;
}

type HistoryActionEvent = NonNullable<HistoryRecord["events"]>[number];

// History events keep an open shape, so each reported timing value is checked before it crosses
// the contract: an unreported measurement stays absent and a null one stays null.
function reportedNumber(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === "number" ? value : undefined;
}

function reportedText(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

function toHistoryActionToolEvent(event: HistoryActionEvent): ConversationToolEvent {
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
function toAgentEvent(event: HistoryActionEvent): ConversationAgentEvent | undefined {
  const kind = agentEventKindSchema.safeParse(event.kind);
  if (!kind.success) return undefined;
  return { index: event.index, kind: kind.data, text: reportedText(event.output) ?? "" };
}

function splitEvents(events: readonly HistoryActionEvent[]): {
  agentEvents: ConversationAgentEvent[];
  tools: ConversationToolEvent[];
} {
  const agentEvents: ConversationAgentEvent[] = [];
  const tools: ConversationToolEvent[] = [];
  for (const event of events) {
    const agentEvent = toAgentEvent(event);
    if (agentEvent) agentEvents.push(agentEvent);
    else tools.push(toHistoryActionToolEvent(event));
  }
  return { agentEvents, tools };
}

function reasoningFrom(record: HistoryRecord): string | null {
  const source = record as HistoryRecord & Record<string, unknown>;
  for (const key of ["reasoning", "thinking"] as const) {
    const value = source[key];
    if (typeof value === "string" && value.trim()) return value;
    if (value !== undefined && value !== null) return JSON.stringify(value, null, 2);
  }
  return null;
}

function toTurn(record: HistoryRecord, index: number): ConversationTurn {
  const unknown = Object.fromEntries(
    Object.entries(record).filter(([key]) => !knownRecordKeys.has(key)),
  );
  const { agentEvents, tools } = splitEvents(record.events ?? []);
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
      ...(record.usage.cache_read_tokens !== undefined
        ? { cacheReadTokens: optionalNumber(record.usage.cache_read_tokens) }
        : {}),
      ...(record.usage.cache_write_tokens !== undefined
        ? { cacheWriteTokens: optionalNumber(record.usage.cache_write_tokens) }
        : {}),
      ...(record.usage.cost_usd !== undefined
        ? { costUsd: optionalNumber(record.usage.cost_usd) }
        : {}),
      ...(record.usage.input_tokens !== undefined
        ? { inputTokens: optionalNumber(record.usage.input_tokens) }
        : {}),
      ...(record.usage.output_tokens !== undefined
        ? { outputTokens: optionalNumber(record.usage.output_tokens) }
        : {}),
    },
    user: record.prompt,
  };
}

function toConversationPage(records: HistoryRecord[], requestedOffset = 0): ConversationPage {
  const first = records[0];
  const last = records.at(-1);
  if (!first || !last) throw new Error("history session contains no valid SDK records");
  if (requestedOffset >= records.length && requestedOffset !== 0) {
    throw new Error("conversation turn offset is outside the history session");
  }
  const harnesses = [...new Set(records.map(({ harness }) => harness))];
  const state = stateFor(last.status);
  const canContinue =
    Boolean(last.session_id) && !["planned", "skipped", "spawn-error"].includes(last.status);
  const conversation: ConversationPage = {
    canContinue,
    harnesses,
    ...(first.labels && Object.keys(first.labels).length > 0
      ? { historyLabels: first.labels }
      : {}),
    id: first.session,
    name: first.name,
    project: first.project,
    startedAt: first.timestamp,
    state,
    turns: [],
    nextTurnOffset: null,
    totalTurnCount: records.length,
  };
  for (
    let index = requestedOffset;
    index < records.length && index < requestedOffset + CONVERSATION_TURN_PAGE_SIZE;
    index += 1
  ) {
    const record = records[index];
    if (!record) break;
    const turn = toTurn(record, index);
    const candidate = { ...conversation, turns: [...conversation.turns, turn] };
    const exceedsPageBudget =
      Buffer.byteLength(JSON.stringify(candidate)) > MAX_CONVERSATION_PAGE_BYTES;
    if (exceedsPageBudget && conversation.turns.length > 0) break;
    // HistoryRecordsSchema validates persisted IO before this soft multi-turn budget is applied.
    // A single validated turn remains intact and loadable even when it exceeds the budget alone.
    conversation.turns.push(turn);
    if (exceedsPageBudget) break;
  }
  const nextOffset = requestedOffset + conversation.turns.length;
  conversation.nextTurnOffset = nextOffset < records.length ? nextOffset : null;
  return conversation;
}

function runningConversationPage(summary: HistorySessionSummary): ConversationPage {
  return {
    canContinue: false,
    harnesses: summary.harnesses,
    ...(summary.labels && Object.keys(summary.labels).length > 0
      ? { historyLabels: summary.labels }
      : {}),
    id: summary.id,
    name: summary.name || summary.id,
    nextTurnOffset: null,
    project: summary.project,
    startedAt: summary.started,
    state: "running",
    // Its turns arrive over the watch stream, which replays the session.
    totalTurnCount: 0,
    turns: [],
  };
}

/// A turn whose run has written events but no closing record yet. Its prompt,
/// text and usage live only in that record, so they stay empty until it lands
/// and replaces this turn under the same id.
function inFlightTurn(sessionId: string, index: number, harness: string): ConversationTurn {
  return {
    assistant: null,
    failureKind: null,
    harness,
    id: `${sessionId}-${index}`,
    model: null,
    reasoning: null,
    status: "running",
    timestamp: new Date().toISOString(),
    tools: [],
    unknown: {},
    usage: {},
    user: "",
  };
}

function toSummary(summary: HistorySessionSummary, labels: string[]): ConversationSummary {
  return {
    harnesses: summary.harnesses,
    ...(summary.labels && Object.keys(summary.labels).length > 0
      ? { historyLabels: summary.labels }
      : {}),
    id: summary.id,
    ...(labels.length > 0 ? { labels } : {}),
    name: summary.name,
    project: summary.project,
    ...(summary.running ? { running: true } : {}),
    startedAt: summary.started,
    turnCount: summary.record_count,
  };
}

function summaryOrder(left: HistorySessionSummary, right: HistorySessionSummary): number {
  return right.started.localeCompare(left.started) || right.id.localeCompare(left.id);
}

function followsCursor(summary: HistorySessionSummary, cursor: ConversationCursor): boolean {
  return (
    summary.started < cursor.startedAt ||
    (summary.started === cursor.startedAt && summary.id < cursor.sessionId)
  );
}

function publicError(error: unknown): BridgeResponse {
  const detail = (error instanceof Error ? error.message : String(error)).slice(
    0,
    MAX_ERROR_DETAIL_CHARACTERS,
  );
  if (/ENOENT|not found|cannot find|spawn/i.test(detail)) {
    return {
      error: {
        code: "EXECUTABLE_NOT_FOUND",
        detail,
        message:
          "oneharness could not be started. Reinstall the app or set ONEHARNESS_BIN to a valid executable.",
      },
      ok: false,
    };
  }
  if (/config|toml/i.test(detail)) {
    return {
      error: {
        code: "CONFIG_ERROR",
        detail,
        message: "oneharness configuration could not be loaded. Check the reported config path.",
      },
      ok: false,
    };
  }
  if (/invalid|malformed|valid SDK records|contract/i.test(detail)) {
    return {
      error: {
        code: "MALFORMED_HISTORY",
        detail,
        message: "A history session is malformed or uses an unsupported contract version.",
      },
      ok: false,
    };
  }
  return {
    error: {
      code: "ONEHARNESS_ERROR",
      detail,
      message: "oneharness could not complete the request. Review the detail and try again.",
    },
    ok: false,
  };
}

function errorFrame(error: Extract<BridgeResponse, { ok: false }>["error"]): BridgeStreamFrame {
  return bridgeStreamFrameSchema.parse({ error, kind: "error" });
}

function bufferPendingEvent(
  pending: Map<string, ActionEvent[]>,
  runId: string,
  event: ActionEvent,
): void {
  const buffered = pending.get(runId) ?? [];
  if (buffered.length >= MAX_PENDING_WATCH_EVENTS) buffered.shift();
  buffered.push(event);
  pending.set(runId, buffered);
  for (const oldest of pending.keys()) {
    if (pending.size <= MAX_PENDING_WATCH_RUNS) break;
    pending.delete(oldest);
  }
}

export class BridgeService {
  readonly #client: OneHarness;
  readonly #expectedAuthorization: Buffer;

  constructor(
    readonly environment: BridgeEnvironment,
    expectedAuthorization: string,
  ) {
    this.#expectedAuthorization = Buffer.from(authorizationSchema.parse(expectedAuthorization));
    this.#client = new OneHarness({
      env: { ONEHARNESS_RUN_MODE: "parallel" },
      ...(environment.executable ? { executable: environment.executable } : {}),
    });
  }

  isAuthorized(presentedAuthorization: unknown): presentedAuthorization is string {
    const parsed = authorizationSchema.safeParse(presentedAuthorization);
    if (!parsed.success) return false;
    const presented = Buffer.from(parsed.data);
    return (
      presented.length === this.#expectedAuthorization.length &&
      timingSafeEqual(presented, this.#expectedAuthorization)
    );
  }

  async #history(session: string): Promise<HistoryRecord[]> {
    return HistoryRecordsSchema.parse(
      await this.#client.history({
        allProjects: true,
        ...(this.environment.historyDir ? { historyDir: this.environment.historyDir } : {}),
        session,
      }),
    );
  }

  /// Read a session through `history show`, or — when that cannot be read and
  /// `history list` marks the session running — its running summary instead.
  /// The released SDK rejects `history show`'s entry for a run with no closing
  /// record, so a running session's turns come from `history watch` instead.
  async #snapshot(
    session: string,
  ): Promise<
    | { kind: "closed"; records: HistoryRecord[] }
    | { kind: "running"; summary: HistorySessionSummary }
  > {
    try {
      return { kind: "closed", records: await this.#history(session) };
    } catch (error) {
      const summary = (await invokeDiscovery(this.environment)).find(({ id }) => id === session);
      if (summary?.running) return { kind: "running", summary };
      throw error;
    }
  }

  async #list(cursor?: ConversationCursor): Promise<{
    conversations: ConversationSummary[];
    nextCursor: ConversationCursor | null;
    totalCount: number;
  }> {
    const [discovered, storedLabels] = await Promise.all([
      invokeDiscovery(this.environment).then((summaries) => summaries.sort(summaryOrder)),
      labelsFor(this.environment),
    ]);
    const remaining = cursor
      ? discovered.filter((summary) => followsCursor(summary, cursor))
      : discovered;
    const page = remaining.slice(0, CONVERSATION_LIST_PAGE_SIZE);
    const last = page.at(-1);
    return {
      conversations: page.map((summary) => toSummary(summary, storedLabels[summary.id] ?? [])),
      nextCursor:
        remaining.length > page.length && last
          ? { sessionId: last.id, startedAt: last.started }
          : null,
      totalCount: discovered.length,
    };
  }

  async #continue(sessionId: string, message: string): Promise<ConversationPage> {
    const current = await this.#history(sessionId);
    const latest = current.at(-1);
    if (!latest?.session_id || ["planned", "skipped", "spawn-error"].includes(latest.status)) {
      throw new Error("the selected conversation has no eligible native continuation session");
    }
    const options = RunOptionsSchema.parse({
      cwd: latest.project,
      events: true,
      harnesses: [latest.harness],
      history: true,
      historyName: latest.name,
      ...(latest.labels && Object.keys(latest.labels).length > 0
        ? { historyLabels: latest.labels }
        : {}),
      mode: latest.permission_mode,
      prompt: message,
      resume: latest.session_id,
      ...(this.environment.historyDir ? { historyDir: this.environment.historyDir } : {}),
      ...(this.environment.providerBin
        ? {
            bins: {
              [this.environment.providerHarness ?? latest.harness]: this.environment.providerBin,
            },
          }
        : {}),
    });
    const report = RunReportSchema.parse(await this.#client.run(options));
    if (!report.history_file) throw new Error("continued run did not create a history session");
    const filename = basename(report.history_file);
    const nextId = filename.slice(0, filename.length - extname(filename).length);
    return toConversationPage(await this.#history(nextId));
  }

  /// Follow one conversation as oneharness records it. History event lines
  /// correlate by `run_id` only, so unresolved events wait in a bounded buffer
  /// until the closing record names the session they belong to; events for a
  /// run already known to be part of this conversation stream straight through.
  async *watch(
    input: unknown,
    presentedAuthorization: unknown,
    signal?: AbortSignal,
  ): AsyncGenerator<BridgeStreamFrame> {
    if (!this.isAuthorized(presentedAuthorization)) {
      yield errorFrame({ code: "UNAUTHORIZED", message: "Local bridge authorization failed." });
      return;
    }
    const parsedRequest = bridgeRequestSchema.safeParse(input);
    if (!parsedRequest.success || parsedRequest.data.kind !== "watch") {
      yield errorFrame({
        code: "INVALID_REQUEST",
        message: "The local bridge watch request is invalid.",
      });
      return;
    }
    const request = parsedRequest.data;
    const turnIndexes = new Map<string, number>();
    const pendingEvents = new Map<string, ActionEvent[]>();
    let turnCount = 0;
    let cursor = request.after;
    try {
      const snapshot = await this.#snapshot(request.sessionId);
      const running = snapshot.kind === "running";
      const existing = running ? [] : snapshot.records;
      for (const [index, record] of existing.entries()) {
        turnIndexes.set(record.history_id, index);
      }
      turnCount = existing.length;
      cursor ??= existing.at(-1)?.history_id;
      yield bridgeStreamFrameSchema.parse({
        cursor: cursor ?? null,
        kind: "opened",
        sessionId: request.sessionId,
        totalTurnCount: turnCount,
      });
      const envelopes = this.#client.historyWatch({
        allProjects: true,
        ...(cursor ? { after: cursor } : {}),
        events: true,
        ...(this.environment.historyDir ? { historyDir: this.environment.historyDir } : {}),
        // Following only this session makes every event line its own, so an
        // in-flight run shows as a turn before its closing record exists.
        ...(running ? { session: request.sessionId } : {}),
      });
      // Iterate by hand so closing this stream never waits on the upstream
      // watcher's own teardown; a caller that stops reading must return at once.
      // A quiet session sends nothing for as long as it stays quiet, so the
      // wait for the next envelope also ends when the caller aborts: otherwise
      // a closed tab would hold this stream open until oneharness next wrote.
      const stopped = abortion(signal);
      try {
        while (!signal?.aborted) {
          const next = await Promise.race([envelopes.next(), stopped]);
          if (next === ABORTED || next.done) break;
          const envelope = HistoryStreamEnvelopeSchema.parse(next.value);
          if (envelope.type === "event") {
            const { harness, run_id: runId } = envelope.line;
            if (running && !turnIndexes.has(runId)) {
              turnIndexes.set(runId, turnCount);
              yield bridgeStreamFrameSchema.parse({
                cursor: null,
                kind: "turn",
                turn: inFlightTurn(request.sessionId, turnCount, harness),
              });
              turnCount += 1;
            }
            const frame = this.#eventFrame(request.sessionId, envelope.line, turnIndexes);
            if (frame) yield frame;
            // An in-flight run's closing record replaces the turn its events
            // built, so they are kept to rejoin that record when it lands.
            if (!frame || running) bufferPendingEvent(pendingEvents, runId, envelope.line.event);
            continue;
          }
          const record = envelope.record;
          const recorded = new Set((record.events ?? []).map(({ index }) => index));
          const joined = (pendingEvents.get(record.history_id) ?? []).filter(
            ({ index }) => !recorded.has(index),
          );
          pendingEvents.delete(record.history_id);
          if (record.session !== request.sessionId) continue;
          const index = turnIndexes.get(record.history_id) ?? turnCount;
          if (!turnIndexes.has(record.history_id)) {
            turnIndexes.set(record.history_id, index);
            turnCount += 1;
          }
          yield bridgeStreamFrameSchema.parse({
            cursor: record.history_id,
            kind: "turn",
            turn: toTurn(
              HistoryRecordSchema.parse({
                ...record,
                events: [...(record.events ?? []), ...joined],
              }),
              index,
            ),
          });
        }
      } finally {
        // The upstream watcher owns its own teardown; a failure there is not
        // the reader's to await or report.
        void envelopes.return(undefined).catch(() => {});
      }
    } catch (error) {
      if (signal?.aborted) return;
      const response = publicError(error);
      if (!response.ok) yield errorFrame(response.error);
    }
  }

  #eventFrame(
    sessionId: string,
    line: { event: ActionEvent; run_id: string },
    turnIndexes: ReadonlyMap<string, number>,
  ): BridgeStreamFrame | undefined {
    const index = turnIndexes.get(line.run_id);
    if (index === undefined) return undefined;
    const turnId = `${sessionId}-${index}`;
    const agentEvent = toAgentEvent(line.event);
    return bridgeStreamFrameSchema.parse(
      agentEvent
        ? { event: agentEvent, kind: "agent-event", turnId }
        : { kind: "tool-event", tool: toHistoryActionToolEvent(line.event), turnId },
    );
  }

  async handle(input: unknown, presentedAuthorization: unknown): Promise<BridgeResponse> {
    if (!this.isAuthorized(presentedAuthorization)) {
      return bridgeResponseSchema.parse({
        error: {
          code: "UNAUTHORIZED",
          message: "Local bridge authorization failed.",
        },
        ok: false,
      });
    }
    const parsedRequest = bridgeRequestSchema.safeParse(input);
    // A watch is only answerable over the newline-delimited stream transport.
    if (!parsedRequest.success || parsedRequest.data.kind === "watch") {
      return bridgeResponseSchema.parse({
        error: {
          code: "INVALID_REQUEST",
          message: "The local bridge request is invalid.",
        },
        ok: false,
      });
    }
    try {
      const request: BridgeRequest = parsedRequest.data;
      const response: BridgeResponse = await (async () => {
        if (request.kind === "list") {
          return { data: { ...(await this.#list(request.cursor)), kind: "list" }, ok: true };
        }
        if (request.kind === "get") {
          const snapshot = await this.#snapshot(request.sessionId);
          return {
            data: {
              conversation:
                snapshot.kind === "running"
                  ? runningConversationPage(snapshot.summary)
                  : toConversationPage(snapshot.records, request.turnOffset),
              kind: "get",
            },
            ok: true,
          };
        }
        if (request.kind === "set-labels") {
          // llmlint: ignore[changed_behavior_has_e2e] service.integration.test.ts proves this boundary with the packaged CLI and held provider, saving and listing labels while the first run remains active.
          await this.#snapshot(request.sessionId);
          return {
            data: {
              kind: "set-labels",
              labels: await setLabels(this.environment, request.sessionId, request.labels),
              sessionId: request.sessionId,
            },
            ok: true,
          };
        }
        const conversation = await this.#continue(request.sessionId, request.message);
        return {
          data: {
            conversation,
            kind: "continue",
            selectedSessionId: conversation.id,
          },
          ok: true,
        };
      })();
      return bridgeResponseSchema.parse(response);
    } catch (error) {
      return bridgeResponseSchema.parse(publicError(error));
    }
  }
}
