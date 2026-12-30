import { afterEach, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import shownBefore from "./fixtures/history-show-conversation.json";
import records from "./fixtures/history-show-session.json";
import {
  PreviousReleaseConsumer,
  PreviousReleaseTimelines,
  shown,
  turns,
} from "./fixtures/previous-release-consumer.tsx";
import { runPhase } from "./phase-runner.ts";

const TYPECHECK_TIMEOUT_MS = 60_000;

afterEach(cleanup);

describe("a consumer written against the previous release", () => {
  test(
    "type-checks against the built package without a change",
    async () => {
      await runPhase({
        command: [
          process.execPath,
          Bun.resolveSync("typescript/bin/tsc", import.meta.dir),
          "-p",
          "test/fixtures/previous-release-consumer.tsconfig.json",
        ],
        cwd: resolve(import.meta.dir, ".."),
        name: "previous-release consumer typecheck",
        timeoutMs: TYPECHECK_TIMEOUT_MS,
      });
    },
    TYPECHECK_TIMEOUT_MS + 10_000,
  );

  test("still renders every turn, and every tool call opens when selected", async () => {
    const user = userEvent.setup();
    render(<PreviousReleaseConsumer onAct={() => undefined} />);
    for (const turn of turns) {
      expect(screen.getByText(turn.user)).toBeTruthy();
      expect(screen.getByText(turn.assistant ?? "")).toBeTruthy();
    }
    for (const tool of turns.flatMap((turn) => turn.tools)) {
      const call = screen.getByRole("button", { name: `${tool.name} tool details` });
      expect(call.getAttribute("aria-expanded")).toBe("false");
      await user.click(call);
      expect(call.getAttribute("aria-expanded")).toBe("true");
    }
  });

  test("shows a call with no recorded start at its worked-out time, or in the untimed list", () => {
    render(<PreviousReleaseConsumer onAct={() => undefined} />);
    const timeline = within(screen.getByRole("region", { name: "Conversation timeline" }));
    const startOf = (name: string) => {
      const bar = timeline.getByRole("button", { name });
      const detail = document.getElementById(bar.getAttribute("aria-describedby") ?? "");
      return /Start: (\S+)/.exec(detail?.textContent ?? "")?.[1];
    };
    expect(startOf("codex turn, span")).toBe("2026-08-04T12:00:00.000Z");
    expect(startOf("Started, span")).toBe("2026-08-04T12:00:10.000Z");
    expect(startOf("Finished, span")).toBe("2026-08-04T12:00:35.000Z");
    const untimed = within(
      timeline.getByRole("list", { name: "1 tool call with no recorded time" }),
    );
    expect(untimed.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Untimedcommand: id",
    ]);
  });

  test("still goes back, loads more turns and sends a reply", async () => {
    const user = userEvent.setup();
    const acts: string[] = [];
    render(<PreviousReleaseConsumer onAct={(act) => acts.push(act)} />);
    await user.click(screen.getByRole("button", { name: "Back to conversations" }));
    await user.click(screen.getByRole("button", { name: "Load more turns" }));
    await user.click(screen.getByRole("button", { name: "Send reply" }));
    // An empty reply is refused where it was written, and never reaches the consumer.
    expect(screen.getByRole("alert").textContent).toBe("Write a message first");
    await user.type(
      screen.getByLabelText("Continue this session"),
      "Carry on{Control>}{Enter}{/Control}",
    );
    expect(acts).toEqual(["back", "load more", "reply: Carry on"]);
  });

  test("still selects a turn, an item and a marker from its own timelines", async () => {
    const user = userEvent.setup();
    const selected: string[] = [];
    render(<PreviousReleaseTimelines onSelect={(id) => selected.push(id)} />);
    for (const name of ["codex turn, span", "Work, point event", "Mark, marker"])
      await user.click(screen.getByRole("button", { name }));
    expect(selected).toEqual(["first", "w", "m"]);
  });

  test("still maps a recorded session to the same conversation", () => {
    expect(shown(records)).toEqual(shownBefore);
  });
});
