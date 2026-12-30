import { expect, type Locator, type Page, test } from "@playwright/test";
import { harnessOrigin } from "../harness/configuration.ts";
import {
  changedTurn,
  changeLineNames,
  turnSeconds,
  twelveFileChange,
} from "./support/change-fixtures.ts";

const harnessUrl = (view: string) =>
  `${harnessOrigin}/?${new URLSearchParams({ theme: "light", view })}`;

async function centre(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (!box) throw new Error("the timeline draws nothing to measure");
  return box.x + box.width / 2;
}

test("a labelled turn and its file changes show in the timeline, and a change opens by pointer and keyboard", async ({
  page,
}) => {
  await page.goto(harnessUrl("file-changes"));
  const timeline = page.getByRole("region", { name: "Conversation timeline" });
  const turnBar = timeline.getByRole("button", { name: `${changedTurn.label}, span` });
  await expect(turnBar).toBeVisible();
  await expect(timeline.getByRole("button", { name: /claude-code/ })).toHaveCount(0);
  await timeline.getByRole("button", { name: "Expand timeline" }).click();
  await expect(turnBar.getByText(changedTurn.label)).toBeVisible();

  const marks = timeline.getByRole("button", { name: /^File change: .*, marker$/ });
  await expect(marks).toHaveCount(changedTurn.fileChanges.length);
  const bar = await turnBar.boundingBox();
  if (!bar) throw new Error("the timeline draws no bar for the turn");
  const selection = page.getByRole("status", { name: "Last selection" });
  let calls = 0;
  for (const [index, seconds] of [40, 80].entries()) {
    const mark = marks.nth(index);
    const own = JSON.stringify(changedTurn.fileChanges[index]);
    expect(((await centre(mark)) - bar.x) / bar.width).toBeCloseTo(seconds / turnSeconds, 1);
    await mark.click();
    calls += 1;
    await expect(selection).toHaveText(`${calls}: ${own}`);
    await mark.press("Enter");
    calls += 1;
    await expect(selection).toHaveText(`${calls}: ${own}`);
  }
  await expect(marks.first()).toHaveAccessibleDescription(/\+120 -34 .* · During just format$/);
});

/** The names a change line shows, and the room it has for them beside the words after them. */
async function readLine(page: Page) {
  const line = page.getByRole("button", { name: /120 lines added/ });
  const names = line.getByText(/^index\.ts/).filter({ visible: true });
  return await names.evaluate((element) => {
    const text = element.textContent;
    return {
      characterWidth: element.getBoundingClientRect().width / text.length,
      clipped: element.scrollWidth > element.clientWidth,
      room: element.parentElement?.getBoundingClientRect().width ?? 0,
      shown: text.split(", "),
      suffix: element.nextElementSibling?.textContent ?? "",
    };
  });
}

test("a change line shows as many file names as fit, says how many it leaves out, and opens", async ({
  page,
}) => {
  await page.setViewportSize({ height: 300, width: 1_100 });
  await page.goto(harnessUrl("change-line"));
  const shownAt: number[] = [];
  for (const width of [1_100, 640, 360]) {
    await page.setViewportSize({ height: 300, width });
    await expect(async () => {
      const { characterWidth, clipped, room, shown, suffix } = await readLine(page);
      expect(clipped).toBe(false);
      expect(shown).toEqual(changeLineNames.slice(0, shown.length));
      expect(suffix).toBe(` and ${twelveFileChange.filesTotal - shown.length} more`);
      const oneMore = `${changeLineNames.slice(0, shown.length + 1).join(", ")} and ${
        twelveFileChange.filesTotal - shown.length - 1
      } more`;
      // The browser may round each run of text by a fraction of a pixel.
      expect(oneMore.length * characterWidth).toBeGreaterThan(room - 1);
      shownAt.push(shown.length);
    }).toPass();
  }
  const [wide = 0, middle = 0, narrow = 0] = shownAt.slice(-3);
  expect(wide).toBeGreaterThan(middle);
  expect(middle).toBeGreaterThan(narrow);

  await page.getByRole("button", { name: /120 lines added/ }).click();
  await expect(page.getByRole("status", { name: "Last selection" })).toHaveText("1: twelve-files");
});
