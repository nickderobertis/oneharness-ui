/**
 * Brings `element` into the horizontal view of the nearest horizontal scroller between it and
 * `plot` (the plot itself when none is closer). Unlike `scrollIntoView`, it never scrolls
 * vertically and never scrolls anything outside the plot, so a consumer's own scroll position,
 * and the focus placement it holds, stay where they are.
 */
export function revealHorizontally(element: Element, plot: HTMLElement) {
  let scroller: HTMLElement = plot;
  for (let node = element.parentElement; node && node !== plot; node = node.parentElement) {
    if (getComputedStyle(node).overflowX !== "visible") {
      scroller = node;
      break;
    }
  }
  const target = element.getBoundingClientRect();
  const bounds = scroller.getBoundingClientRect();
  const left = bounds.left + scroller.clientLeft;
  const right = left + scroller.clientWidth;
  if (target.left < left) scroller.scrollLeft += target.left - left;
  else if (target.right > right) scroller.scrollLeft += target.right - right;
}
