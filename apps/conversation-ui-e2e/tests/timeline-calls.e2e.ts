import { expect, type Locator, type Page, test } from "@playwright/test";
import { harnessOrigin } from "../harness/configuration.ts";
import { timeAt, turnSeconds } from "./support/change-fixtures.ts";

const untimedText = "4 tool calls with no recorded time";

async function openTimeline(page: Page): Promise<Locator> {
  await page.goto(
    `${harnessOrigin}/?${new URLSearchParams({ theme: "light", view: "call-times" })}`,
  );
  const timeline = page.getByRole("region", { name: "Conversation timeline" });
  await timeline.getByRole("button", { name: "Expand timeline" }).click();
  return timeline;
}

/** Where a bar starts, in seconds from the start of the first turn's own bar. */
async function startSeconds(timeline: Locator, bar: Locator): Promise<number> {
  const turnBar = timeline.getByRole("button", { name: "claude-code turn, span" }).first();
  const [turn, box] = [await turnBar.boundingBox(), await bar.boundingBox()];
  if (!turn || !box) throw new Error("the timeline draws no bar to measure");
  return ((box.x - turn.x) / turn.width) * turnSeconds;
}

test("calls are drawn where they happened, and those with no time are stated and listed", async ({
  page,
}) => {
  const timeline = await openTimeline(page);
  const read = timeline.getByRole("button", { name: "Read, span" });
  const bash = timeline.getByRole("button", { name: "Bash, span" });

  await expect(read).toHaveAccessibleDescription(new RegExp(`Start: ${timeAt(20)}`));
  expect(await startSeconds(timeline, read)).toBeCloseTo(20, 0);
  // Recorded with only its end, at 60 s, and its length of 10 s.
  await expect(bash).toHaveAccessibleDescription(
    new RegExp(`Start: ${timeAt(50)} · End: ${timeAt(60)}`),
  );
  expect(await startSeconds(timeline, bash)).toBeCloseTo(50, 0);
  await expect(
    timeline.getByRole("button", { name: "Agent message: The retries are fixed., point event" }),
  ).toHaveAccessibleDescription(new RegExp(`Start: ${timeAt(75)}`));
  await expect(timeline.getByRole("button", { name: /never timed/ })).toHaveCount(0);

  await expect(timeline.getByText(untimedText)).toBeVisible();
  const listed = timeline.getByRole("list", { name: untimedText });
  await expect(listed.getByRole("listitem")).toHaveText([
    /^Unclocked/,
    /^EndOnly/,
    /^LengthOnly/,
    /^Later/,
  ]);
  for (const name of ["Unclocked", "EndOnly", "LengthOnly", "Later"])
    await expect(timeline.getByRole("button", { name: new RegExp(`^${name}, `) })).toHaveCount(0);
});

test("every call selects its turn, timed or not, by pointer and by keyboard", async ({ page }) => {
  const timeline = await openTimeline(page);
  const listed = timeline.getByRole("list", { name: untimedText });
  const selection = page.getByRole("status", { name: "Last selection" });
  const calls: readonly (readonly [Locator, string])[] = [
    [timeline.getByRole("button", { name: "Read, span" }), "timed"],
    [timeline.getByRole("button", { name: "Bash, span" }), "timed"],
    [listed.getByRole("button", { name: /^Unclocked/ }), "timed"],
    [listed.getByRole("button", { name: /^EndOnly/ }), "timed"],
    [listed.getByRole("button", { name: /^LengthOnly/ }), "timed"],
    [listed.getByRole("button", { name: /^Later/ }), "untimed"],
  ];
  let count = 0;
  for (const [call, turnId] of calls) {
    await call.click();
    count += 1;
    await expect(selection).toHaveText(`${count}: ${turnId}`);
    await call.press("Enter");
    count += 1;
    await expect(selection).toHaveText(`${count}: ${turnId}`);
  }
});
