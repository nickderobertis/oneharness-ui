import { expect, type Locator, type Page, test } from "@playwright/test";
import { harnessOrigin } from "../harness/configuration.ts";
import {
  type ExpectedLine,
  largeChange,
  largePatch,
  largePatchLineCount,
  mixedChange,
} from "./support/change-fixtures.ts";

// Recording every scroll of the long diff takes longer than the scrolls themselves.
test.use({ trace: "off", video: "off" });

async function openDiff(page: Page, patch: "large" | "none"): Promise<Locator> {
  await page.setViewportSize({ height: 900, width: 1_200 });
  await page.goto(
    `${harnessOrigin}/?${new URLSearchParams({ patch, theme: "light", view: "diff" })}`,
  );
  await expect(page.getByRole("list", { name: "Changed files" })).toBeVisible();
  return page.getByRole("region", { name: "Diff host" });
}

/** A line, or a hunk's heading, which has one cell and is given the sign `@`. */
type DrawnRow = ExpectedLine & { row: string };

/**
 * Scrolls `host` from top to bottom by `step`, and reads after each scroll the rows in the page:
 * those on the screen, each kept when first seen, and how many there were at most. It runs in the
 * page as one call, since a call per scroll would mostly time the calls.
 */
async function readWhileScrolling(host: Locator, step: number) {
  return await host.evaluate(async (element, pixels) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const seen = new Map<string, DrawnRow>();
    let [mostInPage, repeated] = [0, 0];
    for (let ended = false; !ended; element.scrollBy(0, pixels)) {
      await frame();
      ended = element.scrollTop >= element.scrollHeight - element.clientHeight - 1;
      const inPage = new Set<string>();
      for (const drawn of element.querySelectorAll('[role="row"]')) {
        const table = drawn.closest('[role="table"]')?.getAttribute("aria-label") ?? "";
        const row = `${table} ${drawn.getAttribute("aria-rowindex")}`;
        if (inPage.has(row)) repeated += 1;
        inPage.add(row);
        const { bottom, top } = drawn.getBoundingClientRect();
        if (bottom <= 0 || top >= window.innerHeight || seen.has(row)) continue;
        const cells = [...drawn.querySelectorAll('[role="cell"]')].map((cell) => cell.textContent);
        const [oldNumber = "", newNumber = "", sign = "", text = ""] =
          cells.length === 4 ? cells : ["", "", "@", cells.join("")];
        const file = table.replace(/^Changes in /, "");
        seen.set(row, { file, newNumber, oldNumber, row, sign, text });
      }
      mostInPage = Math.max(mostInPage, inPage.size);
    }
    return { mostInPage, repeated, seen: [...seen.values()] };
  }, step);
}

test("a 5,000-line diff draws only what is near the screen, and scrolling shows every line once, in order", async ({
  page,
}) => {
  expect(largePatchLineCount).toBe(5_000);
  const host = await openDiff(page, "large");
  // A tall, narrow screen reaches the end in fewer scrolls and has less of each line to paint;
  // each scroll shows a little of the last one again.
  await page.setViewportSize({ height: 1_800, width: 480 });
  const { mostInPage, repeated, seen } = await readWhileScrolling(host, 1_700);

  // The screen holds 90 rows; the rest are just past its edges.
  expect(mostInPage, "rows in the page at once").toBeLessThan(200);
  expect(repeated, "rows in the page twice at once").toBe(0);
  const lines = seen
    .filter(({ sign }) => sign !== "@")
    .map(({ row: _, ...line }): ExpectedLine => line);
  expect(lines).toEqual(largePatch.lines);
});

test("files fold and unfold from the keyboard, and the list moves to a file", async ({ page }) => {
  await openDiff(page, "large");
  const [first, second] = largeChange.files.map(({ path }) => path);
  if (!first || !second) throw new Error("the fixture change has fewer than two files");
  const heading = page.getByRole("region", { name: first }).getByRole("button");
  const lines = page.getByRole("table", { name: `Changes in ${first}` });
  await expect(heading).toHaveAttribute("aria-expanded", "true");
  await expect(lines).toBeVisible();

  await heading.focus();
  await page.keyboard.press("Enter");
  await expect(heading).toHaveAttribute("aria-expanded", "false");
  await expect(lines).toHaveCount(0);
  // The next file moved up without a scroll, and its lines are drawn where it now is.
  await expect(
    page
      .getByRole("table", { name: `Changes in ${second}` })
      .getByRole("row")
      .first(),
  ).toBeInViewport();

  await page.keyboard.press("Space");
  await expect(heading).toHaveAttribute("aria-expanded", "true");
  await expect(lines.getByRole("row").first()).toBeInViewport();

  await page
    .getByRole("list", { name: "Changed files" })
    .getByRole("button", { name: new RegExp(second) })
    .press("Enter");
  const secondHeading = page.getByRole("region", { name: second }).getByRole("button");
  await expect(secondHeading).toBeFocused();
  await expect(secondHeading).toBeInViewport();
});

test("with no patch the diff view is the file list alone", async ({ page }) => {
  await openDiff(page, "none");
  const items = page.getByRole("list", { name: "Changed files" }).getByRole("listitem");
  await expect(items).toHaveCount(mixedChange.files.length);
  await expect(items.first()).toContainText("src/retry-policy.ts");
  await expect(items.first()).toContainText("+4");
  await expect(items.last()).toContainText("the file is larger than 1 MB");
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByRole("button")).toHaveCount(0);
});
