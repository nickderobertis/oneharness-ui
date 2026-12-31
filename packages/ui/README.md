# @oneharness/ui

Presentational React components and hooks for rendering oneharness conversation history.

```tsx
import { ConversationView } from "@oneharness/ui";
import "@oneharness/ui/styles.css";
```

`conversationFromHistory` makes the `Conversation` these components show from one session's
oneharness history records, in file order, as `oneharness history show --format json` prints them:

```tsx
import { ConversationTimeline, conversationFromHistory, TurnCard } from "@oneharness/ui";

const conversation = conversationFromHistory(records);
<ConversationTimeline onSelectTurn={() => undefined} turns={conversation.turns} />;
conversation.turns.map((turn) => <TurnCard key={turn.id} turn={turn} />);
```

It runs in a browser and needs neither Node nor `@oneharness/sdk`, though a record typed by that
SDK is accepted as is. `HistoryRecordLike` names the fields it reads and allows any other: one it
does not know is kept in the turn's `unknown`. It does not validate, so check records from an
untrusted source first. An empty list throws, and so do the `"type": "incomplete"` entries printed
for a run still in flight: leave those out until the run closes.

The stylesheet uses Tailwind CSS v4 and includes the theme tokens, transcript markdown,
formatted JSON, and syntax-highlight styles used by the components. Add the Inter and
JetBrains Mono variable fonts in the consumer when matching the desktop app typography.

React, Radix primitives, form/markdown dependencies, and Tailwind utilities remain peer
dependencies so consumers keep one runtime copy. The exported conversation types are
structural TypeScript interfaces and do not depend on the desktop app's Zod validators.

The components stay presentational, so a consumer that follows a session live owns the
transport itself: keep re-rendering `ConversationView` with the grown `conversation.turns`
and pass `live` to show its live indicator.

`ConversationView` and `ConversationTimeline` accept, and `TurnCard` takes for its own turn,
`focus?: { turnId: string; toolCallId?: string; eventIndex?: number; part?: "prompt" | "answer" | "end" }`.
A tool call ID takes precedence over an event index, which takes precedence over a part. An
event index matches a tool call, an agent message or a reasoning item. A part names the turn's
prompt (its "You" block), its answer (the final assistant text, or the note standing in for it)
or its end (the usage chips and any failure note). With none of the three, or one naming nothing
in the turn, the turn's article is focused. The focused element alone carries
`aria-current="true"`; a part also carries `data-turn-part`, which every part has. It is
outlined, with a faint tint, in `--conversation-focus-highlight`, which both themes set to their
`--primary`; set it on any ancestor of the conversation to recolour the highlight.

A focused turn, reasoning item or tool call that starts collapsed is open on the render that
carries the focus. Before that render is painted, and again whenever the focus changes, the
nearest scrollable ancestor is scrolled so the focused element's top sits at the container's
visible top plus `--conversation-focus-offset` (default `0px`): set it on any ancestor to the
height of whatever you pin over the top of that container. An element taller than the space
left has its top there and fills the rest. Until the focus changes or the reader scrolls, the
element's top is held there while content around it settles. `ConversationView` adds its own
sticky timeline to the offset. Focus waits for a missing turn to arrive in the supplied data; the
consumer owns loading it.
Every transcript turn has `data-turn-id`; tool, agent message and reasoning entries have
`data-event-index`, and tool entries, when reported, `data-tool-call-id`. Paired call/result entries use the call's index.
Selectors and scrolling are scoped to each rendered instance.

`ConversationTimeline` takes `focusExpands?: boolean` (default `true`). By default a focus, or
a change of focus, expands the chart to its lanes; its Collapse and Expand controls then work as
usual until the focus changes again. With `focusExpands={false}` the chart starts collapsed to its
single overlay row and a focus only marks the focused turn's bar, leaving Expand and Collapse to
the reader.

A turn's prompt longer than 12 rendered lines shows its first 12 with a "Show full prompt" toggle
that expands it in place. A collapsed tool call reads as its input's `description`, when it has
one, above a plain-text summary of the call (its command, file path, pattern or query, or else its
top-level scalar fields as `key: value`), wrapped to three lines and shown whole once the call is
opened. The raw input JSON and the call ID sit behind the opened call's collapsed Input section.

Every `Timeline` plot lays out its bars, markers, crosshair and axis ticks inside a horizontal
inset read from the CSS custom property `--timeline-plot-inset-x` (default `12px`, registered
with `@property` as an inherited `<length>` by the stylesheet), so the range's first and last
instants, and the edge tick labels, sit that far inside the plot's frame. Set it on any ancestor
to align a host's own chart containers with the plot; a time maps to the same x on the bars and
the axis at any inset.

`Timeline` accepts `ticks?: { minSpacingPx?: number }` (default spacing: 80 px).
Axis markers use round second, minute or hour intervals and adapt to plot width and
zoom. `crosshair?: boolean` defaults to `true`: hovering the plot shows a vertical
line labeled with absolute ISO time and elapsed time since `axis.origin` (or the
first recorded time). Set `crosshair={false}` to hide it.

`onHover?: (hover: { entry; element } | null) => void` reports what the pointer resolves to
anywhere over the plot, whenever that changes: the item or marker under the pointer, or
else the one nearest it horizontally, so a marker past the last bar is found from the
marker row. `element` is that entry's bar or marker glyph, which carries
`data-timeline-hovered="true"` while it is resolved. It is called with `null` once the
pointer leaves the plot.

A tool call is charted only at a time its record gives: its start, or its end less its length.
Calls with neither are left off the axis; the timeline says how many there are and lists them in
order, each selectable like a charted one. An agent message with a `startedAt` or `finishedAt` is
a point at that time. A turn's `label` names it in the timeline in place of its harness.

## File changes

`FileChangeSummary` is one change: its `files`, how many there were (`filesTotal`), its line counts,
and when known the ISO time (`at`) and what ran then (`during`). Map your own data onto it; the
package reads and fetches nothing. Give a turn's changes as `fileChanges` and the timeline marks
each at its time. Selecting a mark calls `onOpenFileChange(change)` on `ConversationView` or
`ConversationTimeline`, or selects the turn when there is no such handler.

```tsx
import { DiffView, FileChangeLine } from "@oneharness/ui";

<FileChangeLine change={change} onOpen={(opened) => setOpen(opened)} />;
<div style={{ height: "100vh", overflowY: "auto" }}>
  <DiffView change={change} patch={unifiedDiff} />
</div>;
```

`FileChangeLine` shows `+12 -3`, as many file names as its width holds, and `and N more`. With
`onOpen` it is a button.

`DiffView` lists the files, then shows each one's part of `patch`, a unified diff from git or
`diff -u`; with `patch={null}` it is the list alone. It scrolls with whatever ancestor scrolls it
and keeps only the lines near the screen in the page, so put it in a container that scrolls, not in
one that grows. Keep the `change` object and the `patch` string stable between renders, since a new
one is parsed again. A file's `omitted` words are shown where its lines would be. Everything in the
patch and the paths is rendered as text, never as markup.
