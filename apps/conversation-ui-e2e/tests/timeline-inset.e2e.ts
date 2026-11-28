import { expect, type Locator, test } from "@playwright/test";
import { harnessOrigin } from "../harness/configuration.ts";
import { insetTimelineFixture } from "./support/fixtures.ts";

type Box = { bottom: number; left: number; right: number; top: number };

const plotName = "Timeline plot. Scroll to zoom or drag to select a range.";
const insetUrl = (inset?: string) =>
  `${harnessOrigin}/?${new URLSearchParams({
    theme: "light",
    view: "inset-timeline",
    ...(inset ? { inset } : {}),
  })}`;

async function box(element: Locator): Promise<Box> {
  const bounds = await element.boundingBox();
  if (!bounds) throw new Error("expected a rendered element");
  return {
    bottom: bounds.y + bounds.height,
    left: bounds.x,
    right: bounds.x + bounds.width,
    top: bounds.y,
  };
}

const middle = ({ left, right }: Box) => (left + right) / 2;

/** `box` lies inside `frame`, at least `inset` px from its left and right edges. */
function expectInset(name: string, inner: Box, frame: Box, inset: number) {
  expect(inner.left - frame.left, `${name} from the plot's left edge`).toBeGreaterThanOrEqual(
    inset - 0.5,
  );
  expect(frame.right - inner.right, `${name} from the plot's right edge`).toBeGreaterThanOrEqual(
    inset - 0.5,
  );
  expect(inner.top).toBeGreaterThanOrEqual(frame.top - 0.5);
  expect(inner.bottom).toBeLessThanOrEqual(frame.bottom + 0.5);
}

for (const viewport of [
  { height: 800, width: 1280 },
  { height: 800, width: 390 },
] as const) {
  for (const override of [undefined, "40px"] as const) {
    test(`at ${viewport.width}x${viewport.height} the plot keeps its bars and edge labels inside a ${override ?? "default"} inset`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto(insetUrl(override));
      const plot = page.getByLabel(plotName);
      await expect(plot).toBeVisible();
      const inset = await plot.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).getPropertyValue("--timeline-plot-inset-x")),
      );
      expect(inset).toBe(override ? 40 : 12);
      const frame = await box(plot);

      for (const item of insetTimelineFixture.items) {
        const bar = plot.getByRole("button", { name: `${item.label}, span` });
        expectInset(item.label, await box(bar), frame, inset);
      }
      const ticks = plot.getByRole("list", { name: "Timeline axis" }).getByRole("listitem");
      await expect.poll(() => ticks.count()).toBeGreaterThanOrEqual(2);
      expectInset("the first tick label", await box(ticks.first()), frame, inset);
      expectInset("the last tick label", await box(ticks.last()), frame, inset);
      const [first, last] = await Promise.all([
        box(plot.getByRole("button", { name: "First step, span" })),
        box(plot.getByRole("button", { name: "Last step, span" })),
      ]);
      // The range's first and last instants sit exactly the inset inside the plot's border.
      const border = await plot.evaluate((element) => element.clientLeft);
      expect(first.left - frame.left - border).toBeCloseTo(inset, 0);
      expect(frame.right - border - last.right).toBeCloseTo(inset, 0);

      // One known instant has the same x on the bar rows, the axis, its marker and the crosshair.
      const knownTick = ticks.filter({ hasText: /\+1 min$/ });
      await expect(knownTick).toHaveCount(1);
      const axisX = middle(await box(knownTick));
      const barX = (await box(plot.getByRole("button", { name: "Known step, span" }))).left;
      const markerX = middle(await box(plot.getByTestId("timeline-marker-line")));
      expect(Math.abs(barX - axisX)).toBeLessThanOrEqual(1);
      expect(Math.abs(markerX - axisX)).toBeLessThanOrEqual(1);
      await page.mouse.move(axisX, (frame.top + frame.bottom) / 2);
      const crosshair = page.getByLabel("Timeline crosshair");
      await expect(crosshair).toBeVisible();
      expect(Math.abs(middle(await box(crosshair)) - axisX)).toBeLessThanOrEqual(1);
    });
  }
}
