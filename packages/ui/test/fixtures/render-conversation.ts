/**
 * Renders a conversation through the built `@oneharness/ui` entry in a fresh process and reports,
 * as one JSON line, how many code highlighters and Markdown processors were built and how long the
 * render took.
 *
 * Usage: `bun test/fixtures/render-conversation.ts <message count>` (run from `packages/ui`).
 *
 * rehype-highlight constructs its highlighter through lowlight's `createLowlight`, which starts
 * each instance with highlight.js's `newInstance`; counting that call counts constructions. It
 * runs in its own process so a highlighter built when the package first loads is counted too.
 */
import { dirname } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const messageCount = Number(process.argv[2]);
if (!Number.isInteger(messageCount) || messageCount < 2 || messageCount % 2 !== 0) {
  throw new Error("pass an even message count of at least 2");
}

const rehypeHighlightPath = Bun.resolveSync("rehype-highlight", import.meta.dir);
const lowlightPath = Bun.resolveSync("lowlight", dirname(rehypeHighlightPath));
const highlightCorePath = Bun.resolveSync("highlight.js/lib/core", dirname(lowlightPath));
const { default: highlightCore } = (await import(highlightCorePath)) as {
  default: { newInstance: (...args: unknown[]) => unknown };
};
let constructions = 0;
const newInstance = highlightCore.newInstance;
highlightCore.newInstance = (...args: unknown[]) => {
  constructions += 1;
  return newInstance.apply(highlightCore, args);
};

const { unified } = await import(Bun.resolveSync("unified", import.meta.dir));
type CountedProcessor = {
  frozen?: boolean;
  freeze: (...args: unknown[]) => unknown;
  parse: (...args: unknown[]) => unknown;
};
const processorPrototype = Object.getPrototypeOf(unified) as CountedProcessor;
let processorFreezes = 0;
const parsingProcessors = new WeakSet<object>();
let parsingProcessorCount = 0;
const freeze = processorPrototype.freeze;
processorPrototype.freeze = function (this: CountedProcessor, ...args: unknown[]) {
  if (!this.frozen) {
    processorFreezes += 1;
  }
  return freeze.apply(this, args);
};
const parse = processorPrototype.parse;
processorPrototype.parse = function (this: CountedProcessor, ...args: unknown[]) {
  if (!parsingProcessors.has(this)) {
    parsingProcessors.add(this);
    parsingProcessorCount += 1;
  }
  return parse.apply(this, args);
};

const { TurnCard } = await import("@oneharness/ui");

const turns = Array.from({ length: messageCount / 2 }, (_, index) => ({
  assistant: `Updated the loader.\n\n\`\`\`typescript\nexport const attempt${index}: number = ${index};\n\`\`\``,
  failureKind: null,
  harness: "codex",
  id: `turn-${index}`,
  model: null,
  reasoning: null,
  status: "completed" as const,
  timestamp: "2026-08-04T00:00:00Z",
  tools: [],
  unknown: {},
  usage: {},
  user: `Check this:\n\n\`\`\`python\ndef attempt_${index}():\n    return ${index}\n\`\`\``,
}));

const started = performance.now();
const html = renderToStaticMarkup(
  createElement(
    "div",
    null,
    turns.map((turn) => createElement(TurnCard, { key: turn.id, turn })),
  ),
);
const renderMs = performance.now() - started;

console.log(
  JSON.stringify({
    highlightedBlocks: html.split('class="hljs language-').length - 1,
    highlighterConstructions: constructions,
    parsingProcessors: parsingProcessorCount,
    processorFreezes,
    renderMs,
  }),
);
