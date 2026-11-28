import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { ConversationTurn } from "@oneharness-ui/ipc-contract";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConversationTimeline } from "../src/features/conversations/components/conversation-timeline-view";

let scrollSpy: { mockRestore(): void } | undefined;

afterEach(() => {
  cleanup();
  scrollSpy?.mockRestore();
  scrollSpy = undefined;
});

const turn: ConversationTurn = {
  assistant: "Done",
  failureKind: null,
  harness: "worker",
  id: "turn-1",
  model: null,
  reasoning: null,
  status: "completed",
  timestamp: "2026-08-04T12:00:00Z",
  tools: [{ index: 0, kind: "tool_call", name: "Read" }],
  unknown: {},
  usage: {},
  user: "Inspect it",
};

describe("ConversationTimeline", () => {
  test("starts on one line, expands, and selects the owning turn from tool activity", async () => {
    const selected: string[] = [];
    const user = userEvent.setup();
    render(<ConversationTimeline onSelectTurn={(id) => selected.push(id)} turns={[turn]} />);

    expect(screen.getAllByTestId("timeline-lane")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Expand timeline" }));
    expect(screen.getAllByTestId("timeline-lane")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "Read, point event" }));
    expect(selected).toEqual(["turn-1"]);
  });
});

test("focus selects the tool, including paired result indices, without scrolling outside the timeline", () => {
  const scrolled: Element[] = [];
  // Match the prototype used by the other scroll journeys, which may own this method.
  scrollSpy = spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (
    this: HTMLElement,
  ) {
    scrolled.push(this);
  });
  const turns = [
    {
      ...turn,
      tools: [
        { index: 0, kind: "tool_call", name: "Read" },
        { index: 3, kind: "tool_result", output: "Done" },
      ],
    },
  ];
  const { rerender } = render(
    <ConversationTimeline
      focus={{ turnId: turn.id, eventIndex: 3 }}
      onSelectTurn={() => {}}
      turns={turns}
    />,
  );
  const tool = screen.getByRole("button", { name: "Read, point event" });
  expect(tool.getAttribute("aria-current")).toBe("true");
  expect(tool.getAttribute("data-event-index")).toBe("0");
  // Only the plot's own horizontal offset may move; nothing asks an ancestor to scroll.
  expect(scrolled).toEqual([]);
  expect(screen.getAllByTestId("timeline-lane")).toHaveLength(2);
  rerender(
    <ConversationTimeline focus={{ turnId: turn.id }} onSelectTurn={() => {}} turns={turns} />,
  );
  expect(tool.hasAttribute("aria-current")).toBe(false);
  expect(
    screen.getByRole("button", { name: "worker turn, point event" }).getAttribute("aria-current"),
  ).toBe("true");
});

test("Collapse works under a focus, a new focus expands again, and focusExpands false only marks", async () => {
  const user = userEvent.setup();
  const turns = [turn, { ...turn, id: "turn-2", timestamp: "2026-08-04T12:00:05Z" }];
  const lanes = () => screen.getAllByTestId("timeline-lane").length;
  const marked = () =>
    screen
      .getAllByRole("button", { name: "worker turn, point event" })
      .filter((bar) => bar.getAttribute("aria-current") === "true")
      .map((bar) => bar.dataset.turnId);
  const { rerender } = render(
    <ConversationTimeline focus={{ turnId: "turn-1" }} onSelectTurn={() => {}} turns={turns} />,
  );
  expect(lanes()).toBe(2);
  await user.click(screen.getByRole("button", { name: "Collapse timeline" }));
  expect(lanes()).toBe(1);
  await user.click(screen.getByRole("button", { name: "Expand timeline" }));
  expect(lanes()).toBe(2);
  await user.click(screen.getByRole("button", { name: "Collapse timeline" }));
  rerender(
    <ConversationTimeline focus={{ turnId: "turn-2" }} onSelectTurn={() => {}} turns={turns} />,
  );
  expect(lanes()).toBe(2);
  expect(marked()).toEqual(["turn-2"]);

  rerender(
    <ConversationTimeline
      focus={{ turnId: "turn-1" }}
      focusExpands={false}
      onSelectTurn={() => {}}
      turns={turns}
    />,
  );
  // The chart is back to the reader's own state, collapsed, with the new focus only marked.
  expect(lanes()).toBe(1);
  expect(marked()).toEqual(["turn-1"]);
  await user.click(screen.getByRole("button", { name: "Expand timeline" }));
  expect(lanes()).toBe(2);
  await user.click(screen.getByRole("button", { name: "Collapse timeline" }));
  expect(lanes()).toBe(1);
  rerender(
    <ConversationTimeline
      focus={{ turnId: "turn-2" }}
      focusExpands={false}
      onSelectTurn={() => {}}
      turns={turns}
    />,
  );
  expect(lanes()).toBe(1);
  expect(marked()).toEqual(["turn-2"]);
});
