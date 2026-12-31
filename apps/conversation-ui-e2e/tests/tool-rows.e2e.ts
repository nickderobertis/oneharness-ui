import { expect, type Locator, type Page, test } from "@playwright/test";
import { harnessOrigin } from "../harness/configuration.ts";
import { codexWrappedCommand, toolCallFixture } from "./support/fixtures.ts";

type Box = { bottom: number; height: number; left: number; right: number; top: number };

const toolCallsUrl = `${harnessOrigin}/?${new URLSearchParams({ theme: "light", view: "tool-calls" })}`;
const codexName = "command_execution tool details";

/**
 * Opens the tool calls with the package's fonts in place. Rows are drawn before their fonts load
 * and move when those arrive, so two elements measured either side of that would not line up.
 */
async function openToolCalls(page: Page) {
  await page.goto(toolCallsUrl);
  const facesLoaded = await page.evaluate(async () => {
    const families = ["Inter Variable", "JetBrains Mono Variable"];
    const faces = await Promise.all(families.map((name) => document.fonts.load(`1em "${name}"`)));
    return faces.map((loaded) => loaded.length);
  });
  expect(facesLoaded, "each font the package's stylesheet declares").toEqual([1, 1]);
}

async function box(element: Locator): Promise<Box> {
  const bounds = await element.boundingBox();
  if (!bounds) throw new Error("expected a rendered element");
  return {
    bottom: bounds.y + bounds.height,
    height: bounds.height,
    left: bounds.x,
    right: bounds.x + bounds.width,
    top: bounds.y,
  };
}

const centre = ({ bottom, top }: Box) => (top + bottom) / 2;

/** How many lines of its own line height a text element renders, and whether it hides any. */
async function renderedLines(text: Locator) {
  return await text.evaluate((element) => {
    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
    return {
      clipped: element.scrollHeight > element.clientHeight + 1,
      lines: element.getBoundingClientRect().height / lineHeight,
    };
  });
}

/** The panel a call's row expands, which the row labels. */
const panelOf = (page: Page, name: string) =>
  page.getByRole("region", { name: `${name} tool details` });

/** The smallest computed font size of any text an element renders, and the text it belongs to. */
async function smallestText(element: Locator) {
  return await element.evaluate((root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let smallest = { size: Number.POSITIVE_INFINITY, text: "" };
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? "";
      const parent = node.parentElement;
      if (!text || !parent || parent.closest("[hidden]")) continue;
      const size = Number.parseFloat(getComputedStyle(parent).fontSize);
      if (size < smallest.size) smallest = { size, text: text.slice(0, 40) };
    }
    return smallest;
  });
}

/** The Output block's content box against its call's card's border box, in px on each side. */
async function outputInset(panel: Locator, output: Locator) {
  // The panel sits directly in the call's card, whose border box is what the inset is from.
  const outer = await panel.evaluate((element) => {
    const rect = (element.parentElement ?? element).getBoundingClientRect();
    return { left: rect.left, right: rect.right };
  });
  const content = await output.evaluate((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      left:
        rect.left + Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft),
      right:
        rect.right -
        Number.parseFloat(style.borderRightWidth) -
        Number.parseFloat(style.paddingRight),
    };
  });
  return { left: content.left - outer.left, right: outer.right - content.right };
}

/** Opens a call and checks its panel is compact: header, Input and Output at most 8px apart. */
async function expectCompactPanel(page: Page, row: Locator, name: string, callId: string) {
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
  // Only an open call renders its panel, and the journeys open one call at a time.
  const item = panelOf(page, name);
  const input = item.getByRole("button", { name: "Input" });
  await expect(input).toHaveAttribute("aria-expanded", "false");
  await expect(item.getByLabel(`${name} tool input`)).toHaveCount(0);
  await expect(item.getByText(callId)).toHaveCount(0);
  const output = item.getByLabel(`${name} tool output`);
  const outputHeading = item.getByRole("heading", { name: "Output" });
  await expect(output).toBeVisible();
  await expect(item.getByRole("heading", { name: "Command" })).toHaveCount(0);

  const header = await box(row);
  const inputLine = await box(input);
  expect(inputLine.top - header.bottom).toBeLessThanOrEqual(8);
  expect((await box(outputHeading)).top - inputLine.bottom).toBeLessThanOrEqual(8);
  const inset = await outputInset(item, output);
  expect(inset.left).toBeGreaterThanOrEqual(8);
  expect(inset.right).toBeGreaterThanOrEqual(8);

  await input.click();
  await expect(input).toHaveAttribute("aria-expanded", "true");
  await expect(item.getByText(callId)).toBeVisible();
  const raw = item.getByLabel(`${name} tool input`);
  await expect(raw).toBeVisible();
  expect((await box(outputHeading)).top - (await box(raw)).bottom).toBeLessThanOrEqual(8);
  for (const part of [row, item]) {
    const smallest = await smallestText(part);
    expect(smallest.size, `"${smallest.text}" is below 12px`).toBeGreaterThanOrEqual(12);
  }
  return raw;
}

test.describe("tool rows at 1280x800", () => {
  test.use({ viewport: { height: 800, width: 1280 } });

  test("a codex command reads as its stripped command, wrapped, and whole when opened", async ({
    page,
  }) => {
    await openToolCalls(page);
    const row = page.getByRole("button", { name: codexName });
    await expect(row).toBeVisible();
    const command = row.getByText(toolCallFixture.codexCommand, { exact: true });
    await expect(command).toBeVisible();
    await expect(row).not.toContainText("…");
    await expect(row).not.toContainText("/bin/bash");
    await expect(row).not.toContainText("{");
    expect(toolCallFixture.codexCommand.length).toBeGreaterThanOrEqual(500);
    const collapsed = await renderedLines(command);
    expect(collapsed.lines).toBeGreaterThan(1.5);
    expect(collapsed.lines).toBeLessThanOrEqual(3.05);
    expect(collapsed.clipped).toBe(true);

    const raw = await expectCompactPanel(
      page,
      row,
      "command_execution",
      toolCallFixture.codexCallId,
    );
    const opened = await renderedLines(command);
    expect(opened.clipped).toBe(false);
    expect(opened.lines).toBeGreaterThan(3.05);
    // The whole command appears once in the call, in its header, and not again in its panel.
    await expect(page.getByText(toolCallFixture.codexCommand, { exact: true })).toHaveCount(1);
    await expect(
      panelOf(page, "command_execution").getByText(toolCallFixture.codexCommand, { exact: true }),
    ).toHaveCount(0);
    expect(JSON.parse((await raw.textContent()) ?? "")).toEqual({
      command: codexWrappedCommand,
      exit_code: 0,
    });
  });

  test("a claude-code Bash row centres a lone command and shows a described one in full", async ({
    page,
  }) => {
    await openToolCalls(page);
    const rows = page.getByRole("button", { name: "Bash tool details" });
    await expect(rows).toHaveCount(2);
    const plain = rows.filter({ hasText: toolCallFixture.bashCommand });
    const summary = plain.getByText(toolCallFixture.bashCommand, { exact: true });
    const name = plain.getByText("Bash", { exact: true });
    const single = await renderedLines(summary);
    expect(single.lines).toBeLessThanOrEqual(1.05);
    expect(Math.abs(centre(await box(summary)) - centre(await box(name)))).toBeLessThanOrEqual(1);
    await expectCompactPanel(page, plain, "Bash", "call-bash-plain");
    await plain.click();
    await expect(panelOf(page, "Bash")).toHaveCount(0);

    const described = rows.filter({ hasText: toolCallFixture.bashDescribed.description });
    const description = described.getByText(toolCallFixture.bashDescribed.description, {
      exact: true,
    });
    const command = described.getByText(toolCallFixture.bashDescribed.command, { exact: true });
    await expect(description).toBeVisible();
    await expect(command).toBeVisible();
    expect((await box(command)).top).toBeGreaterThanOrEqual((await box(description)).bottom - 0.5);
    await expect(described).not.toContainText("{");
    await expectCompactPanel(page, described, "Bash", "call-bash-described");
    expect((await renderedLines(command)).clipped).toBe(false);
  });
});

test.describe("tool rows at 390x844", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("an open codex command takes its own line under the tool name", async ({ page }) => {
    await openToolCalls(page);
    const row = page.getByRole("button", { name: codexName });
    await row.click();
    await expect(row).toHaveAttribute("aria-expanded", "true");
    const command = row.getByText(toolCallFixture.codexCommand, { exact: true });
    const name = row.getByText("command_execution", { exact: true });
    expect((await box(command)).top).toBeGreaterThanOrEqual((await box(name)).bottom - 0.5);
    expect((await renderedLines(command)).clipped).toBe(false);
    await expect(row).not.toContainText("…");
  });
});
