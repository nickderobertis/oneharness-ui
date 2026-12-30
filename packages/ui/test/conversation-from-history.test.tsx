import { describe, expect, test } from "bun:test";
import {
  ConversationView,
  conversationFromHistory,
  type HistoryRecordLike,
  TooltipProvider,
} from "@oneharness/ui";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
// What the bridge answered the desktop app for those records while the mapping was still its own.
import shownByTheApp from "./fixtures/history-show-conversation.json";
// The oneharness CLI's own `history show --format json` output for a made-up session of three
// runs, with its identity and project path replaced. The second record also carries what this
// CLI no longer prints: a legacy `thinking` and a field no release defines.
import records from "./fixtures/history-show-session.json";

function firstRecord(): HistoryRecordLike {
  const [record] = records;
  if (!record) throw new Error("the recorded session is empty");
  return record;
}

describe("conversationFromHistory", () => {
  test("gives the conversation the desktop app shows for a recorded session", () => {
    expect(conversationFromHistory(records)).toEqual(shownByTheApp);
  });

  test("renders a recorded session through the published components", async () => {
    const user = userEvent.setup();
    const conversation = conversationFromHistory(records);
    render(
      <TooltipProvider>
        <ConversationView
          continueError={null}
          conversation={conversation}
          hasMoreTurns={false}
          loadingMoreTurns={false}
          loadMoreTurnsError={null}
          onBack={() => undefined}
          onContinue={async () => undefined}
          onLoadMoreTurns={async () => undefined}
          pending={false}
          totalTurnCount={conversation.turns.length}
        />
      </TooltipProvider>,
    );

    const turn = (index: number) =>
      within(
        screen.getByRole("article", { name: `Turn cart-total-example-${index} from claude-code` }),
      );
    expect(screen.getByRole("heading", { name: "cart-total" })).toBeTruthy();

    expect(turn(0).getByText("Why does the cart total come out wrong?")).toBeTruthy();
    expect(turn(0).getByText("I'll read the cart total first.")).toBeTruthy();
    expect(turn(0).getByText("Read the cart module")).toBeTruthy();
    expect(turn(0).getByText("summing").tagName).toBe("STRONG");

    await user.click(turn(1).getByRole("button", { name: /additional upstream data/i }));
    expect(turn(1).getByText(/trace-example/)).toBeTruthy();
    await user.click(turn(1).getByRole("button", { name: /reasoning/i }));
    expect(turn(1).getByText("The reduce call needs a starting value.")).toBeTruthy();

    expect(turn(2).getByText(/rate_limit/)).toBeTruthy();
  });

  test("keeps the recorded time of an agent message, and leaves out one not recorded", () => {
    const message = { finished_at: null, index: 0, kind: "message", output: "Reading." };
    const [turn] = conversationFromHistory([
      {
        ...firstRecord(),
        events: [
          { ...message, started_at: "2026-12-26T05:02:53.000Z" },
          { ...message, index: 1, started_at: null },
        ],
      },
    ]).turns;
    expect(turn?.agentEvents).toStrictEqual([
      { index: 0, kind: "message", startedAt: "2026-12-26T05:02:53.000Z", text: "Reading." },
      { index: 1, kind: "message", text: "Reading." },
    ]);
  });

  test("keeps absent, unreported and measured-zero usage apart", () => {
    const [turn] = conversationFromHistory([
      { ...firstRecord(), usage: { input_tokens: 0, output_tokens: null } },
    ]).turns;
    expect(turn?.usage).toStrictEqual({ inputTokens: 0, outputTokens: null });
  });

  test("offers continuation only after a run that left a session to resume", () => {
    const resumable = { ...firstRecord(), session_id: "native-demo-1" };
    expect(conversationFromHistory([resumable]).canContinue).toBe(true);
    expect(conversationFromHistory([{ ...resumable, status: "skipped" }]).canContinue).toBe(false);
    expect(conversationFromHistory([{ ...resumable, session_id: null }]).canContinue).toBe(false);
  });

  test("says that a session without records has no conversation", () => {
    expect(() => conversationFromHistory([])).toThrow("no history records");
  });

  test("names the remedy for the entry of a run still in flight", () => {
    const inFlight = JSON.parse(
      '{"events":[],"harness":"claude-code","run_id":"run-example","type":"incomplete"}',
    );
    expect(() => conversationFromHistory([firstRecord(), inFlight])).toThrow(
      "leave it out until its run closes",
    );
  });
});
