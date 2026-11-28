/** Data the component harness renders and the journeys reason about, shared so they agree. */

export const turnCount = 200;
/** Where each focusable item sits in every fixture turn's recorded event stream. */
export const focusEventIndex = { message: 3, reasoning: 0, tool: 1 } as const;
export type FocusKind = keyof typeof focusEventIndex;
/**
 * The turn each kind is focused in: far enough down the list that each starts below the fold,
 * even of the view the previous focus scrolled to.
 */
export const focusedTurnIds: Readonly<Record<FocusKind, string>> = {
  message: "turn-150",
  reasoning: "turn-160",
  tool: "turn-170",
};

/** The pinned-list view: more turns than the fold by far, under a sticky summary this tall. */
export const pinnedTurnCount = 220;
export const pinnedOffsetPx = 96;
/** How tall the pinned-list view's pin is when it holds the conversation's timeline card. */
export const pinnedTimelineOffsetPx = 240;
/** Turns whose prompt, or whose reasoning item, runs to several screens; the prompt is clamped. */
export const tallTurnIds = { prompt: "turn-100", reasoning: "turn-110" } as const;
/**
 * Each focus the pinned-list view can open on, by the hash that names it: every focus kind, the
 * two in the tall turns (only the reasoning item is still taller than the visible area once the
 * prompt is clamped), and two whose item starts collapsed in a mounted list.
 */
export const pinnedFocuses = {
  answer: { part: "answer", turnId: "turn-130" },
  "collapsed-reasoning": { eventIndex: focusEventIndex.reasoning, turnId: "turn-80" },
  "collapsed-turn-tool": { toolCallId: "call-60", turnId: "turn-60" },
  end: { part: "end", turnId: "turn-140" },
  message: { eventIndex: focusEventIndex.message, turnId: "turn-150" },
  prompt: { part: "prompt", turnId: "turn-120" },
  reasoning: { eventIndex: focusEventIndex.reasoning, turnId: "turn-160" },
  "tall-prompt": { part: "prompt", turnId: tallTurnIds.prompt },
  "tall-reasoning": { eventIndex: focusEventIndex.reasoning, turnId: tallTurnIds.reasoning },
  tool: { toolCallId: "call-170", turnId: "turn-170" },
} as const;
export type PinnedFocusName = keyof typeof pinnedFocuses;

const origin = Date.UTC(2026, 10, 20, 9, 0, 0);
const at = (seconds: number) => origin + seconds * 1_000;

/**
 * Three bars that end at 60 s, a marker over the first, and three markers after the last bar,
 * on a 100 s range so no marker glyph sits on the plot's clipped edge.
 */
export const timelineFixture = {
  items: [
    {
      end: at(20),
      id: "plan",
      label: "Plan the run",
      laneId: "agent",
      payload: null,
      start: at(0),
    },
    {
      end: at(35),
      id: "tests",
      label: "Run the tests",
      laneId: "tools",
      payload: null,
      start: at(25),
    },
    {
      end: at(60),
      id: "patch",
      label: "Write the patch",
      laneId: "agent",
      payload: null,
      start: at(40),
    },
  ],
  lanes: [
    { id: "agent", label: "Agent" },
    { id: "tools", label: "Tools" },
  ],
  markers: [
    { at: at(10), id: "checkpoint", label: "Checkpoint", payload: null },
    { at: at(70), id: "review-requested", label: "Review requested", payload: null },
    { at: at(80), id: "review-passed", label: "Review passed", payload: null },
    { at: at(90), id: "merged", label: "Merged", payload: null },
  ],
  range: [at(0), at(100)] as const,
};
export const timelineRangeSeconds = 100;

/**
 * The scrolled-host view's timeline: the fixture above plus a point event on the range's last
 * instant, whose glyph straddles the plot's right edge, so selecting it needs the plot to pan.
 */
export const hostedTimelineFixture = {
  ...timelineFixture,
  items: [
    ...timelineFixture.items,
    { end: at(100), id: "ship", label: "Ship it", laneId: "tools", payload: null, start: at(100) },
  ],
};
/** Where a journey scrolls the scrolled-host view before it sets a selection. */
export const hostScroll = { left: 160, top: 240 } as const;

/**
 * The tool-calls view's turns: a codex command of over 500 characters in the shape codex records
 * it, and claude-code `Bash` calls with and without a description.
 */
const codexSteps = Array.from(
  { length: 24 },
  (_, step) => `bunx nx run conversation-ui:test --shard=${step + 1}/24`,
);
export const toolCallFixture = {
  bashCommand: "git diff --stat origin/main...HEAD",
  bashDescribed: {
    command: "NX_BASE=origin/main NX_HEAD=HEAD just check-affected",
    description: "Run the affected checks",
  },
  codexCallId: "call-codex-1",
  codexCommand: codexSteps.join(" && "),
  turnIds: { claude: "claude-tools", codex: "codex-tools" },
} as const;
export const codexWrappedCommand = `/bin/bash -lc '${toolCallFixture.codexCommand}'`;

/** The prompts view's turns: a prompt of 2,000 lines, one of 5, and one long unbroken line. */
export const promptFixture = {
  longLines: Array.from({ length: 2_000 }, (_, line) => `Brief line ${line + 1}.`),
  shortLines: Array.from({ length: 5 }, (_, line) => `Short line ${line + 1}.`),
  singleLine: Array.from({ length: 160 }, (_, word) => `word${word + 1}`).join(" "),
  turnIds: { long: "long-prompt", short: "short-prompt", single: "single-line-prompt" },
} as const;

/**
 * The inset view's timeline: bars on the range's first and last instants and a bar, a marker and
 * an axis tick at 60 s, a round time both a narrow and a wide plot label.
 */
export const insetTimelineFixture = {
  items: [
    { end: at(20), id: "first", label: "First step", laneId: "agent", payload: null, start: at(0) },
    {
      end: at(70),
      id: "known",
      label: "Known step",
      laneId: "tools",
      payload: null,
      start: at(60),
    },
    { end: at(100), id: "last", label: "Last step", laneId: "agent", payload: null, start: at(80) },
  ],
  knownAt: at(60),
  lanes: [
    { id: "agent", label: "Agent" },
    { id: "tools", label: "Tools" },
  ],
  markers: [{ at: at(60), id: "known-marker", label: "Known marker", payload: null }],
  range: [at(0), at(100)] as const,
};
/** The turns the focused-timeline view charts, and the two it is focused on in turn. */
export const focusedTimelineTurnCount = 6;
export const focusedTimelineTurnIds = { first: "turn-2", second: "turn-4" } as const;
