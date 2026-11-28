import type { ConversationToolEvent } from "./presentational-types";

const toolResultKind = "tool_result";

export interface ToolInvocation {
  eventIndices: readonly number[];
  durationMs: number | null;
  finishedAt: string | null;
  id: string;
  input: unknown;
  kind: string;
  name: string;
  output: string | null;
  startedAt: string | null;
  status: string | null;
  timingSource: string | null;
  toolCallId: string | null;
}

type Pair = { call: ConversationToolEvent | null; result: ConversationToolEvent | null };

function firstReported<Value>(...candidates: Array<Value | null | undefined>): Value | null {
  for (const candidate of candidates) {
    if (candidate !== undefined && candidate !== null) return candidate;
  }
  return null;
}

function unpairedCall(pairs: Pair[]): Pair | undefined {
  for (let index = pairs.length - 1; index >= 0; index -= 1) {
    const pair = pairs[index];
    if (pair?.call && !pair.result) return pair;
  }
  return undefined;
}

function toInvocation({ call, result }: Pair): ToolInvocation {
  const anchor = call ?? result;
  const kind = anchor?.kind ?? toolResultKind;
  return {
    eventIndices: [call?.index, result?.index].filter(
      (index): index is number => index !== undefined,
    ),
    durationMs: firstReported(call?.durationMs, result?.durationMs),
    finishedAt: firstReported(call?.finishedAt, result?.finishedAt),
    id: `tool-${anchor?.index ?? 0}`,
    input: call?.input ?? result?.input,
    kind,
    name: firstReported(call?.name, result?.name) ?? kind,
    output: firstReported(result?.output, call?.output),
    startedAt: firstReported(call?.startedAt, result?.startedAt),
    status: firstReported(call?.status, result?.status),
    timingSource: firstReported(call?.timingSource, result?.timingSource),
    toolCallId: firstReported(call?.toolCallId, result?.toolCallId),
  };
}

/**
 * Groups a turn's raw action events into one invocation per tool call. Results correlate by
 * `toolCallId` when the harness reports one and otherwise attach to the nearest preceding
 * unanswered call. An event that pairs with nothing stays its own invocation rather than
 * disappearing.
 */
export function pairToolEvents(events: readonly ConversationToolEvent[]): ToolInvocation[] {
  const pairs: Pair[] = [];
  const openCalls = new Map<string, Pair>();
  for (const event of events) {
    if (event.kind === toolResultKind) {
      const correlated = event.toolCallId ? openCalls.get(event.toolCallId) : unpairedCall(pairs);
      if (correlated && !correlated.result) {
        correlated.result = event;
        if (correlated.call?.toolCallId) openCalls.delete(correlated.call.toolCallId);
        continue;
      }
      pairs.push({ call: null, result: event });
      continue;
    }
    const pair: Pair = { call: event, result: null };
    pairs.push(pair);
    if (event.toolCallId) openCalls.set(event.toolCallId, pair);
  }
  return pairs.map(toInvocation);
}

/** What a tool row reads as: the call's own description, if any, and its input in plain text. */
export interface ToolSummary {
  description: string | null;
  summary: string;
}

type InputRecord = Readonly<Record<string, unknown>>;

const commandTools = new Set(["Bash", "Monitor", "bash", "shell"]);
const fileTools = new Set(["Edit", "Read", "Write"]);
const searchTools = new Set(["Glob", "Grep"]);
const queryTools = new Set(["WebSearch", "web_search"]);
const shellWrapper = /^(?:\/usr)?\/bin\/(?:bash|sh|zsh) -l?c\s+/;
const singleQuoted = /^'((?:[^']|'\\'')*)'$/;
const doubleQuoted = /^"((?:[^"\\]|\\[\s\S])*)"$/;

function textField(input: InputRecord, key: string): string | null {
  const value = input[key];
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/**
 * Codex records each command as `/bin/bash -lc '<command>'`. The row shows `<command>` with the
 * shell's own quoting undone; anything that is not one quoted word is shown as recorded, so the
 * row never displays a command the shell would not have run.
 */
export function stripShellWrapper(command: string): string {
  const trimmed = command.trim();
  const wrapper = shellWrapper.exec(trimmed);
  if (!wrapper) return command;
  const rest = trimmed.slice(wrapper[0].length);
  const single = singleQuoted.exec(rest);
  if (single) return (single[1] ?? "").replaceAll("'\\''", "'");
  const double = doubleQuoted.exec(rest);
  if (double) return (double[1] ?? "").replace(/\\([\\"$`])/g, "$1");
  return /['"\\]/.test(rest) ? command : rest;
}

function scalarFields(input: InputRecord, omit: string | null): string {
  return Object.entries(input)
    .filter(([key]) => key !== omit)
    .filter(
      (entry): entry is [string, string | number | boolean] =>
        typeof entry[1] === "string" ||
        typeof entry[1] === "number" ||
        typeof entry[1] === "boolean",
    )
    .map(([key, value]) => `${key}: ${String(value)}`)
    .join(", ");
}

function knownToolText(name: string, input: InputRecord): string | null {
  if (commandTools.has(name)) return textField(input, "command");
  if (name === "command_execution") {
    const command = textField(input, "command");
    return command === null ? null : stripShellWrapper(command);
  }
  if (fileTools.has(name)) return textField(input, "file_path");
  if (searchTools.has(name)) {
    const pattern = textField(input, "pattern");
    const path = textField(input, "path");
    return pattern === null ? null : path === null ? pattern : `${pattern} in ${path}`;
  }
  if (queryTools.has(name)) return textField(input, "query");
  return null;
}

/**
 * The tool row's text, read from the call's `name` and its input's field names alone: a known
 * tool shows its command, file path, pattern or query; any other object input shows its
 * top-level scalar fields as `key: value`; a string input shows as it is.
 */
export function toolSummary(invocation: ToolInvocation): ToolSummary {
  const { input } = invocation;
  if (input === undefined || input === null)
    return { description: null, summary: invocation.output?.split("\n", 1)[0]?.trim() ?? "" };
  if (typeof input === "string") return { description: null, summary: input };
  if (typeof input !== "object" || Array.isArray(input))
    return { description: null, summary: String(input) };
  // A non-array object's own enumerable keys are exactly what a string-keyed record reads.
  const record = input as InputRecord;
  const description = textField(record, "description")?.trim() ?? null;
  return {
    description,
    // The description already leads the row, so the field list does not repeat it.
    summary:
      knownToolText(invocation.name, record) ??
      scalarFields(record, description === null ? null : "description"),
  };
}
