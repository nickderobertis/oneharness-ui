import {
  type Conversation,
  type ConversationFocus,
  ConversationTimeline,
  type ConversationTurn,
  ConversationView,
  DiffView,
  FileChangeLine,
  type FileChangeSummary,
  Timeline,
  type TimelineHover,
  TooltipProvider,
  TurnCard,
} from "@oneharness/ui";
import { type CSSProperties, memo, type ReactNode, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import {
  callTimeTurns,
  changedTurn,
  largeChange,
  largePatch,
  mixedChange,
  mixedPatch,
  twelveFileChange,
} from "../tests/support/change-fixtures.ts";
import {
  codexWrappedCommand,
  focusEventIndex,
  focusedTimelineTurnCount,
  focusedTurnIds,
  hostedTimelineFixture,
  insetTimelineFixture,
  type PinnedFocusName,
  pinnedFocuses,
  pinnedOffsetPx,
  pinnedTimelineOffsetPx,
  pinnedTurnCount,
  promptFixture,
  tallTurnIds,
  timelineFixture,
  toolCallFixture,
  turnCount,
} from "../tests/support/fixtures.ts";

const query = z
  .object({
    component: z.enum(["conversation-timeline", "timeline"]).optional(),
    focusExpands: z.enum(["false", "true"]).optional(),
    highlight: z
      .string()
      .regex(/^#[0-9a-f]{6}$/)
      .optional(),
    /** A consumer's `--timeline-plot-inset-x`, set on the inset view's wrapper. */
    inset: z
      .string()
      .regex(/^\d{1,3}px$/)
      .optional(),
    patch: z.enum(["large", "mixed", "none"]).optional(),
    pin: z.enum(["summary", "timeline"]).optional(),
    theme: z.enum(["dark", "light"]),
    view: z.enum([
      "call-times",
      "change-line",
      "conversation",
      "diff",
      "file-changes",
      "focused-timeline",
      "inset-timeline",
      "pinned-list",
      "prompts",
      "scrolled-host",
      "timeline",
      "tool-calls",
      "turn-list",
    ]),
  })
  .parse(Object.fromEntries(new URLSearchParams(window.location.search)));

function turn(index: number): ConversationTurn {
  return {
    agentEvents: [
      { index: focusEventIndex.reasoning, kind: "reasoning", text: `Plan step ${index}.` },
      { index: focusEventIndex.message, kind: "message", text: `Checked step ${index}.` },
    ],
    assistant: `Finished step ${index}.`,
    failureKind: null,
    harness: "claude-code",
    id: `turn-${index}`,
    model: "fixture-model",
    reasoning: null,
    status: "completed",
    timestamp: new Date(Date.UTC(2026, 10, 20, 9, 0, index)).toISOString(),
    tools: [
      {
        index: focusEventIndex.tool,
        input: { command: `ls step-${index}` },
        kind: "tool_call",
        name: "Bash",
        startedAt: new Date(Date.UTC(2026, 10, 20, 9, 0, index)).toISOString(),
        toolCallId: `call-${index}`,
      },
      {
        index: focusEventIndex.tool + 1,
        kind: "tool_result",
        output: "ok",
        toolCallId: `call-${index}`,
      },
    ],
    unknown: {},
    usage: { inputTokens: 1_200 + index, outputTokens: 80 },
    user: `Run step ${index}.`,
  };
}

const turns = Array.from({ length: turnCount }, (_, index) => turn(index));
const screens = (line: string) => Array.from({ length: 160 }, (_, at) => `${line} ${at}.`);
/** The pinned list's turns, two of them with a prompt or a reasoning item of several screens. */
const pinnedTurns = Array.from({ length: pinnedTurnCount }, (_, index): ConversationTurn => {
  const entry = turn(index);
  if (entry.id === tallTurnIds.prompt)
    return { ...entry, user: screens("Read the long brief, paragraph").join("\n\n") };
  if (entry.id === tallTurnIds.reasoning)
    return {
      ...entry,
      agentEvents: entry.agentEvents?.map((event) =>
        event.kind === "reasoning"
          ? { ...event, text: screens("Weigh the next option, line").join("\n") }
          : event,
      ),
    };
  return entry;
});
/**
 * The turns the pin's timeline card charts: those around the focuses it is opened on. Charting
 * all of them leaves WebKit's sticky pin too costly to paint every frame for the journeys.
 */
const pinnedTimelineTurns = pinnedTurns.slice(145, 175);
const focusKind = z.enum(["message", "reasoning", "tool"]).optional();
const hashFocusKind = () => focusKind.parse(window.location.hash.slice(1) || undefined);

/** The focus the URL's hash names, e.g. `#reasoning`; a consumer changes it in place. */
function useHashFocus(): ConversationFocus | undefined {
  const [kind, setKind] = useState(hashFocusKind);
  useEffect(() => {
    const update = () => setKind(hashFocusKind());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return kind ? { eventIndex: focusEventIndex[kind], turnId: focusedTurnIds[kind] } : undefined;
}
// `Object.keys` widens to string[]; the keys are exactly the fixture's focus names.
const pinnedFocusName = z.enum(Object.keys(pinnedFocuses) as [PinnedFocusName]).optional();

const hashPinnedFocusName = () => pinnedFocusName.parse(window.location.hash.slice(1) || undefined);

/** The pinned list's focus, named by the URL's hash, e.g. `#tall-prompt`. */
function usePinnedHashFocus(): ConversationFocus | undefined {
  const [name, setName] = useState(hashPinnedFocusName);
  useEffect(() => {
    const update = () => setName(hashPinnedFocusName());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return name ? pinnedFocuses[name] : undefined;
}

/**
 * A consumer's scroll container that pins a summary over its top and tells the package how tall
 * that is through `--conversation-focus-offset`.
 */
function PinnedList() {
  const focus = usePinnedHashFocus();
  // With `pin=timeline` the pin is the conversation's timeline card, which marks the focus too.
  const pinTimeline = query.pin === "timeline";
  const pinHeight = pinTimeline ? pinnedTimelineOffsetPx : pinnedOffsetPx;
  // React's style type has no entry for custom properties, so the offset is cast in.
  const offset = { "--conversation-focus-offset": `${pinHeight}px` } as CSSProperties;
  return (
    <section
      aria-label="Pinned turn list"
      style={{ ...offset, height: "100vh", overflowY: "auto" }}
    >
      <aside
        aria-label="Pinned summary"
        className="border-b bg-background"
        style={{ height: pinHeight, position: "sticky", top: 0, zIndex: 1 }}
      >
        {pinTimeline ? (
          <ConversationTimeline
            onSelectTurn={() => undefined}
            turns={pinnedTimelineTurns}
            {...(focus ? { focus } : {})}
          />
        ) : (
          "Pinned run summary"
        )}
      </aside>
      <div style={{ padding: "0 24px" }}>
        {pinnedTurns.map((entry) => (
          <MemoizedTurnCard
            key={entry.id}
            turn={entry}
            {...(focus && entry.id === focus.turnId ? { focus } : {})}
          />
        ))}
      </div>
    </section>
  );
}

const conversation: Conversation = {
  canContinue: false,
  harnesses: ["claude-code"],
  id: "harness-conversation",
  name: "Two hundred turns",
  project: "/workspace/harness",
  startedAt: turns[0]?.timestamp ?? "",
  state: "completed",
  turns,
};

// A list consumer memoizes its cards the way ConversationView does, so a focus change re-renders
// only the turn it moves to or from.
const MemoizedTurnCard = memo(TurnCard);

function TurnList() {
  const focus = useHashFocus();
  return (
    <section aria-label="Turn list" style={{ height: "100vh", overflowY: "auto", padding: 24 }}>
      {turns.map((entry) => (
        <MemoizedTurnCard
          key={entry.id}
          turn={entry}
          {...(focus && entry.id === focus.turnId ? { focus } : {})}
        />
      ))}
    </section>
  );
}

function ConversationHarness() {
  const focus = useHashFocus();
  return (
    <div style={{ display: "grid", height: "100vh" }}>
      <ConversationView
        continueError={null}
        conversation={conversation}
        hasMoreTurns={false}
        loadMoreTurnsError={null}
        loadingMoreTurns={false}
        onBack={() => undefined}
        onContinue={async () => undefined}
        onLoadMoreTurns={async () => undefined}
        pending={false}
        totalTurnCount={turnCount}
        {...(focus ? { focus } : {})}
      />
    </div>
  );
}

/** Shows what `onHover` last reported, so a journey reads it the way a consumer would. */
function TimelineHarness() {
  const [reading, setReading] = useState({ calls: 0, label: "none" });
  const describe = (hover: TimelineHover<null> | null) =>
    hover
      ? `${hover.entry.id} · ${hover.element.getAttribute("aria-label") ?? "unlabelled"}`
      : "none";
  return (
    <div style={{ padding: 24 }}>
      <Timeline
        expanded
        items={timelineFixture.items}
        lanes={timelineFixture.lanes}
        markers={timelineFixture.markers}
        onHover={(hover) =>
          setReading((last) => ({ calls: last.calls + 1, label: describe(hover) }))
        }
        range={timelineFixture.range}
      />
      <p aria-label="Hover reading" role="status">
        {reading.label}
      </p>
      <p aria-label="Hover reports" role="status">
        {reading.calls}
      </p>
    </div>
  );
}

const hashSelection = () => window.location.hash.slice(1) || undefined;

/** The timeline entry id the URL's hash names, e.g. `#ship`; a consumer changes it in place. */
function HostedTimeline() {
  const [selectedId, setSelectedId] = useState(hashSelection);
  useEffect(() => {
    const update = () => setSelectedId(hashSelection());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  // The pan journeys need the last instant's glyph to straddle the plot's edge, which only an
  // un-inset plot draws, so this consumer sets the inset to zero.
  const flush = { "--timeline-plot-inset-x": "0px" } as CSSProperties;
  return (
    <div style={flush}>
      <Timeline
        expanded
        items={hostedTimelineFixture.items}
        lanes={hostedTimelineFixture.lanes}
        markers={hostedTimelineFixture.markers}
        range={hostedTimelineFixture.range}
        {...(selectedId ? { selectedId } : {})}
      />
    </div>
  );
}

/** The conversation's timeline, focused on the item kind the URL's hash names. */
function HostedConversationTimeline() {
  const focus = useHashFocus();
  return (
    <ConversationTimeline
      onSelectTurn={() => undefined}
      turns={turns}
      {...(focus ? { focus } : {})}
    />
  );
}

/**
 * A consumer's container, scrolled both ways by the journey, holding a timeline well inside its
 * scrolled content: `Timeline` by default, or `ConversationTimeline` with that `component`.
 */
function ScrolledHost() {
  return (
    <section aria-label="Timeline host" style={{ height: 360, overflow: "auto", width: 480 }}>
      <div style={{ height: 1_600, paddingLeft: 600, paddingTop: 800, width: 1_400 }}>
        {query.component === "conversation-timeline" ? (
          <HostedConversationTimeline />
        ) : (
          <HostedTimeline />
        )}
      </div>
    </section>
  );
}

/** A finished turn in the shape the readability views share. */
function readabilityTurn(
  id: string,
  harness: string,
  user: string,
  tools: ConversationTurn["tools"],
): ConversationTurn {
  return {
    assistant: `Answered ${id}.`,
    failureKind: null,
    harness,
    id,
    model: "fixture-model",
    reasoning: null,
    status: "completed",
    timestamp: new Date(Date.UTC(2026, 10, 20, 10, 0, 0)).toISOString(),
    tools,
    unknown: {},
    usage: { inputTokens: 900, outputTokens: 40 },
    user,
  };
}

const toolCallTurns: ConversationTurn[] = [
  readabilityTurn(toolCallFixture.turnIds.codex, "codex", "Run the sharded tests.", [
    {
      durationMs: 41_200,
      index: 0,
      input: { command: codexWrappedCommand, exit_code: 0 },
      kind: "tool_call",
      name: "command_execution",
      output: "Successfully ran target test for 24 shards",
      status: "completed",
      toolCallId: toolCallFixture.codexCallId,
    },
  ]),
  readabilityTurn(toolCallFixture.turnIds.claude, "claude-code", "Check the branch.", [
    {
      index: 0,
      input: { command: toolCallFixture.bashCommand },
      kind: "tool_call",
      name: "Bash",
      toolCallId: "call-bash-plain",
    },
    {
      durationMs: 180,
      index: 1,
      kind: "tool_result",
      output: " 4 files changed, 120 insertions(+)",
      status: "completed",
      toolCallId: "call-bash-plain",
    },
    {
      index: 2,
      input: { ...toolCallFixture.bashDescribed, timeout: 600_000 },
      kind: "tool_call",
      name: "Bash",
      toolCallId: "call-bash-described",
    },
    {
      durationMs: 52_000,
      index: 3,
      kind: "tool_result",
      output: "affected gate: ok",
      status: "completed",
      toolCallId: "call-bash-described",
    },
  ]),
];

function ToolCalls() {
  return (
    <section aria-label="Turn list" style={{ height: "100vh", overflowY: "auto", padding: 16 }}>
      {toolCallTurns.map((entry) => (
        <TurnCard key={entry.id} turn={entry} />
      ))}
    </section>
  );
}

const promptTurns: ConversationTurn[] = [
  readabilityTurn(
    promptFixture.turnIds.long,
    "claude-code",
    promptFixture.longLines.join("\n\n"),
    [],
  ),
  readabilityTurn(
    promptFixture.turnIds.short,
    "claude-code",
    promptFixture.shortLines.join("\n\n"),
    [],
  ),
  readabilityTurn(promptFixture.turnIds.single, "claude-code", promptFixture.singleLine, []),
];
const promptFocusName = z.enum([promptFixture.turnIds.long]).optional();

const hashPromptFocus = () => promptFocusName.parse(window.location.hash.slice(1) || undefined);

/** The prompts view's focus: `#long-prompt` focuses that turn's prompt. */
function usePromptFocus(): ConversationFocus | undefined {
  const [turnId, setTurnId] = useState(hashPromptFocus);
  useEffect(() => {
    const update = () => setTurnId(hashPromptFocus());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return turnId ? { part: "prompt", turnId } : undefined;
}

function Prompts() {
  const focus = usePromptFocus();
  return (
    <section aria-label="Turn list" style={{ height: "100vh", overflowY: "auto", padding: 16 }}>
      {promptTurns.map((entry) => (
        <TurnCard
          key={entry.id}
          turn={entry}
          {...(focus && entry.id === focus.turnId ? { focus } : {})}
        />
      ))}
    </section>
  );
}

/** A consumer's wrapper that may set `--timeline-plot-inset-x`, from the `inset` query. */
function InsetTimeline() {
  const inset = (query.inset ? { "--timeline-plot-inset-x": query.inset } : {}) as CSSProperties;
  return (
    <div style={{ ...inset, padding: 16 }}>
      <Timeline
        expanded
        items={insetTimelineFixture.items}
        lanes={insetTimelineFixture.lanes}
        markers={insetTimelineFixture.markers}
        range={insetTimelineFixture.range}
      />
    </div>
  );
}

const timelineFocusTurn = z
  .string()
  .regex(/^turn-\d+$/)
  .optional();

const hashTimelineFocus = () => timelineFocusTurn.parse(window.location.hash.slice(1) || undefined);

/** The conversation's timeline focused on the turn the hash names, e.g. `#turn-2`. */
function FocusedTimeline() {
  const [turnId, setTurnId] = useState(hashTimelineFocus);
  useEffect(() => {
    const update = () => setTurnId(hashTimelineFocus());
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return (
    <div style={{ padding: 16 }}>
      <ConversationTimeline
        onSelectTurn={() => undefined}
        turns={turns.slice(0, focusedTimelineTurnCount)}
        {...(query.focusExpands === undefined
          ? {}
          : { focusExpands: query.focusExpands === "true" })}
        {...(turnId ? { focus: { turnId } } : {})}
      />
    </div>
  );
}

/** Shows what was last selected and how often, the way a consumer would act on it. */
function useSelectionReading() {
  const [reading, setReading] = useState({ calls: 0, selected: "none" });
  const output = (
    <p aria-label="Last selection" className="break-all" role="status">
      {`${reading.calls}: ${reading.selected}`}
    </p>
  );
  const select = (selected: string) => setReading(({ calls }) => ({ calls: calls + 1, selected }));
  return { output, select };
}

function CallTimes() {
  const { output, select } = useSelectionReading();
  return (
    <div style={{ padding: 16 }}>
      <ConversationTimeline onSelectTurn={select} turns={callTimeTurns} />
      {output}
    </div>
  );
}

const changedConversation: Conversation = {
  ...conversation,
  id: "changed-conversation",
  name: "A labelled turn",
  turns: [changedTurn],
};

function FileChanges() {
  const { output, select } = useSelectionReading();
  return (
    <div style={{ display: "grid", gridTemplateRows: "minmax(0, 1fr) auto", height: "100vh" }}>
      <ConversationView
        continueError={null}
        conversation={changedConversation}
        hasMoreTurns={false}
        loadMoreTurnsError={null}
        loadingMoreTurns={false}
        onBack={() => undefined}
        onContinue={async () => undefined}
        onLoadMoreTurns={async () => undefined}
        onOpenFileChange={(change) => select(JSON.stringify(change))}
        pending={false}
        totalTurnCount={1}
      />
      {output}
    </div>
  );
}

function ChangeLine() {
  const { output, select } = useSelectionReading();
  return (
    <div style={{ padding: 16 }}>
      <FileChangeLine change={twelveFileChange} onOpen={(change) => select(change.id)} />
      {output}
    </div>
  );
}

const diffs: Record<
  "large" | "mixed" | "none",
  { change: FileChangeSummary; patch: string | null }
> = {
  large: { change: largeChange, patch: largePatch.patch },
  mixed: { change: mixedChange, patch: mixedPatch },
  none: { change: mixedChange, patch: null },
};

function Diff() {
  return (
    <section aria-label="Diff host" style={{ height: "100vh", overflowY: "auto", padding: 12 }}>
      <DiffView {...diffs[query.patch ?? "mixed"]} />
    </section>
  );
}

const views: Record<typeof query.view, () => ReactNode> = {
  "call-times": CallTimes,
  "change-line": ChangeLine,
  conversation: ConversationHarness,
  diff: Diff,
  "file-changes": FileChanges,
  "focused-timeline": FocusedTimeline,
  "inset-timeline": InsetTimeline,
  "pinned-list": PinnedList,
  prompts: Prompts,
  "scrolled-host": ScrolledHost,
  timeline: TimelineHarness,
  "tool-calls": ToolCalls,
  "turn-list": TurnList,
};
const View = views[query.view];
document.documentElement.classList.toggle("dark", query.theme === "dark");
const root = document.getElementById("root");
if (!root) throw new Error("component harness: the page has no #root element");
// A consumer recolours the focus highlight by setting the token on an ancestor; React's style
// type has no entry for custom properties, so the one this harness sets is cast in.
const highlight = (
  query.highlight ? { "--conversation-focus-highlight": query.highlight } : {}
) as CSSProperties;
createRoot(root).render(
  <StrictMode>
    <TooltipProvider>
      <div style={highlight}>
        <View />
      </div>
    </TooltipProvider>
  </StrictMode>,
);
