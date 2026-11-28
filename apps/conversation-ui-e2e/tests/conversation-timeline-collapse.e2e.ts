import { expect, type Locator, type Page, test } from "@playwright/test";
import { harnessOrigin } from "../harness/configuration.ts";
import { focusedTimelineTurnIds } from "./support/fixtures.ts";

const focusedUrl = (focusExpands?: "false") =>
  `${harnessOrigin}/?${new URLSearchParams({
    theme: "light",
    view: "focused-timeline",
    ...(focusExpands ? { focusExpands } : {}),
  })}`;

function chart(page: Page) {
  const timeline = page.getByRole("region", { name: "Conversation timeline" });
  return {
    collapse: timeline.getByRole("button", { name: "Collapse timeline" }),
    expand: timeline.getByRole("button", { name: "Expand timeline" }),
    rows: timeline.getByTestId("timeline-lane"),
    timeline,
  };
}

/** The chart shows its lanes (one per turn and tool lane) or its single overlay row. */
async function expectLanes(view: ReturnType<typeof chart>, expanded: boolean) {
  if (expanded) {
    await expect(view.collapse).toBeVisible();
    await expect.poll(() => view.rows.count()).toBeGreaterThan(1);
  } else {
    await expect(view.expand).toBeVisible();
    await expect(view.rows).toHaveCount(1);
  }
}

/** The one bar the focus marks, named by the turn it charts. */
async function expectMarked(timeline: Locator, turnId: string) {
  const marked = timeline.locator('[aria-current="true"]');
  await expect(marked).toHaveCount(1);
  await expect(marked).toHaveAttribute("data-turn-id", turnId);
}

/** A consumer moves the focus in place; the harness takes it from the hash. */
async function focusOn(page: Page, turnId: string) {
  await page.evaluate((hash) => {
    window.location.hash = hash;
  }, turnId);
}

test("a focus expands the chart, and Collapse and Expand still work under it and a new focus", async ({
  page,
}) => {
  await page.goto(`${focusedUrl()}#${focusedTimelineTurnIds.first}`);
  const view = chart(page);
  await expectLanes(view, true);
  await expectMarked(view.timeline, focusedTimelineTurnIds.first);
  await view.collapse.click();
  await expectLanes(view, false);
  await view.expand.click();
  await expectLanes(view, true);

  await view.collapse.click();
  await expectLanes(view, false);
  await focusOn(page, focusedTimelineTurnIds.second);
  await expectMarked(view.timeline, focusedTimelineTurnIds.second);
  await expectLanes(view, true);
  await view.collapse.click();
  await expectLanes(view, false);
  await expectMarked(view.timeline, focusedTimelineTurnIds.second);
  await view.expand.click();
  await expectLanes(view, true);
});

test("with focusExpands false a focus marks its bar and leaves the chart collapsed", async ({
  page,
}) => {
  await page.goto(`${focusedUrl("false")}#${focusedTimelineTurnIds.first}`);
  const view = chart(page);
  await expectLanes(view, false);
  await expectMarked(view.timeline, focusedTimelineTurnIds.first);
  await focusOn(page, focusedTimelineTurnIds.second);
  await expectMarked(view.timeline, focusedTimelineTurnIds.second);
  await expectLanes(view, false);
  await view.expand.click();
  await expectLanes(view, true);
  await view.collapse.click();
  await expectLanes(view, false);
  await expectMarked(view.timeline, focusedTimelineTurnIds.second);
});
