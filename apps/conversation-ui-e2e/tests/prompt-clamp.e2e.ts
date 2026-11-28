import { expect, type Locator, type Page, test } from "@playwright/test";
import { harnessOrigin } from "../harness/configuration.ts";
import { promptFixture } from "./support/fixtures.ts";

const promptsUrl = `${harnessOrigin}/?${new URLSearchParams({ theme: "light", view: "prompts" })}`;
const showFull = "Show full prompt";

const turnOf = (page: Page, id: string) =>
  page.getByRole("article", { name: `Turn ${id} from claude-code` });

/** The prompt box a turn's toggle controls, found through the toggle's `aria-controls`. */
async function promptBox(turn: Locator): Promise<Locator> {
  const id = await turn.getByRole("button", { name: showFull }).getAttribute("aria-controls");
  if (!id) throw new Error("expected the prompt toggle to name the box it controls");
  return turn.page().locator(`[id="${id}"]`);
}

/** How many lines of the prompt's line height the box shows, and whether it hides any. */
async function shownLines(box: Locator) {
  return await box.evaluate((element) => {
    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
    return {
      hidesContent: element.scrollHeight > element.clientHeight + 1,
      lines: element.getBoundingClientRect().height / lineHeight,
    };
  });
}

async function top(element: Locator): Promise<number> {
  const bounds = await element.boundingBox();
  if (!bounds) throw new Error("expected a rendered element");
  return bounds.y;
}

test.describe("long prompts at 1280x800", () => {
  test.use({ viewport: { height: 800, width: 1280 } });

  test("a 2,000-line prompt is clamped to 12 lines until its toggle shows it whole", async ({
    page,
  }) => {
    await page.goto(promptsUrl);
    const turn = turnOf(page, promptFixture.turnIds.long);
    const toggle = turn.getByRole("button", { name: showFull });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    const box = await promptBox(turn);
    const clamped = await shownLines(box);
    expect(clamped.lines).toBeLessThanOrEqual(12.05);
    expect(clamped.hidesContent).toBe(true);

    const prompt = turn.getByText(promptFixture.longLines[0] ?? "", { exact: true });
    const answer = turn.getByText(`Answered ${promptFixture.turnIds.long}.`);
    const viewport = page.viewportSize()?.height ?? 0;
    expect((await top(answer)) - (await top(prompt))).toBeLessThanOrEqual(viewport);

    // Scrolling to a clipped line would scroll the clamped box itself, so the line's place is
    // read against the box instead: below its visible bottom until the toggle shows it.
    const lastLine = turn.getByText(promptFixture.longLines.at(-1) ?? "", { exact: true });
    const boxBottom = async () => {
      const bounds = await box.boundingBox();
      return (bounds?.y ?? 0) + (bounds?.height ?? 0);
    };
    expect(await top(lastLine)).toBeGreaterThanOrEqual(await boxBottom());
    await toggle.click();
    await expect(turn.getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect((await shownLines(box)).hidesContent).toBe(false);
    expect(await top(lastLine)).toBeLessThan(await boxBottom());
    await lastLine.scrollIntoViewIfNeeded();
    await expect(lastLine).toBeInViewport();
  });

  test("focusing a clamped prompt still marks it", async ({ page }) => {
    await page.goto(`${promptsUrl}#${promptFixture.turnIds.long}`);
    const turn = turnOf(page, promptFixture.turnIds.long);
    const toggle = turn.getByRole("button", { name: showFull });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    const marked = turn.locator('[aria-current="true"]');
    await expect(marked).toHaveCount(1);
    await expect(marked).toHaveAttribute("data-turn-part", "prompt");
    await expect(marked).toContainText(promptFixture.longLines[0] ?? "");
  });

  test("a 5-line prompt shows whole, with no toggle", async ({ page }) => {
    await page.goto(promptsUrl);
    const turn = turnOf(page, promptFixture.turnIds.short);
    await expect(turn.getByText(promptFixture.shortLines.at(-1) ?? "")).toBeVisible();
    await expect(turn.getByRole("button", { name: showFull })).toHaveCount(0);
  });
});

test.describe("long prompts at 390x844", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("one unbroken line that wraps past 12 lines is clamped, and its toggle reveals it", async ({
    page,
  }) => {
    expect(promptFixture.singleLine).not.toContain("\n");
    await page.goto(promptsUrl);
    const turn = turnOf(page, promptFixture.turnIds.single);
    const toggle = turn.getByRole("button", { name: showFull });
    await toggle.scrollIntoViewIfNeeded();
    await expect(toggle).toBeVisible();
    const box = await promptBox(turn);
    const clamped = await shownLines(box);
    expect(clamped.lines).toBeLessThanOrEqual(12.05);
    expect(clamped.hidesContent).toBe(true);

    await toggle.click();
    const text = turn.getByText(promptFixture.singleLine, { exact: true });
    await expect(text).toBeVisible();
    const opened = await shownLines(box);
    expect(opened.hidesContent).toBe(false);
    expect(opened.lines).toBeGreaterThan(12);
  });
});
