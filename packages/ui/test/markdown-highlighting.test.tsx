import { afterEach, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { MessageResponse, TurnCard } from "@oneharness/ui";
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import { runPhase } from "./phase-runner.ts";

afterEach(cleanup);

const RENDER_TIMEOUT_MS = 60_000;

function turn(index: number, assistant: string, user: string) {
  return {
    assistant,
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
    user,
  };
}

const conversation = [0, 1, 2].map((index) =>
  turn(
    index,
    "Updated the loader.\n\n```typescript\nexport const retries: number = 3;\n```\n\nThen run:\n\n```\nplain step output\n```",
    "Check this:\n\n```python\ndef retries():\n    return 3\n```",
  ),
);

function codeBlocks(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("pre > code")];
}

describe("Markdown code highlighting", () => {
  test("highlights fenced code by language in every message and leaves unlabelled blocks plain", () => {
    render(
      <div>
        {conversation.map((entry) => (
          <TurnCard key={entry.id} turn={entry} />
        ))}
      </div>,
    );

    const blocks = codeBlocks();
    expect(blocks).toHaveLength(conversation.length * 3);
    const [python, typescript, plain] = blocks;

    expect(python?.className).toBe("hljs language-python");
    expect(python?.querySelector(".hljs-keyword")?.textContent).toBe("def");
    expect(python?.querySelector(".hljs-title.function_")?.textContent).toBe("retries");
    expect(python?.querySelector(".hljs-number")?.textContent).toBe("3");

    expect(typescript?.className).toBe("hljs language-typescript");
    expect(typescript?.querySelector(".hljs-keyword")?.textContent).toBe("export");
    expect(typescript?.querySelector(".hljs-built_in")?.textContent).toBe("number");

    // Without a language label nothing is detected: the block keeps its text and gains no classes.
    expect(plain?.outerHTML).toBe("<code>plain step output\n</code>");

    // Every later message is highlighted exactly like the first.
    for (let index = 3; index < blocks.length; index += 3) {
      expect(blocks.slice(index, index + 3).map((block) => block.outerHTML)).toEqual(
        [python, typescript, plain].map((block) => block?.outerHTML),
      );
    }
  });

  test("renders Markdown exactly as react-markdown did, filtering included", () => {
    // The element allowlist and options MessageResponse passed to react-markdown before it shared
    // one processor across messages.
    const allowedElements = [
      ...["a", "blockquote", "br", "code", "del", "em", "h1", "h2", "h3", "h4", "h5", "h6"],
      ...["hr", "li", "ol", "p", "pre", "span", "strong", "table", "tbody", "td", "th"],
      ...["thead", "tr", "ul"],
    ];
    const samples = [
      "# Title\n\n## Section\n\nSome *em*, **strong**, `inline code` and a [link](https://example.test/a?b=1).",
      "- one\n- two\n  1. nested\n\n> quoted\n> text\n\n---\n\nline  \nbreak",
      "[unsafe](javascript:alert(1)) [mail](mailto:a@example.test) [relative](/docs#x) <https://auto.test>",
      "![an image](https://example.test/i.png) stays out, its alt with it.",
      'Raw <b>bold</b> and <script>alert("x")</script> HTML is dropped.\n\n<div>block html</div>',
      "```js\nconst answer = 42;\n```\n\n```\nunlabelled\n```\n\n```not-a-language\nleft alone\n```",
      "| a | b |\n| - | - |\n| 1 | 2 |\n\n~~strike~~ is plain without GFM.",
      "",
    ];
    for (const sample of samples) {
      const expected = renderToStaticMarkup(
        <div className="message-markdown">
          <Markdown
            allowedElements={allowedElements}
            rehypePlugins={[rehypeHighlight]}
            skipHtml={true}
          >
            {sample}
          </Markdown>
        </div>,
      );
      expect(
        renderToStaticMarkup(<MessageResponse label="Message">{sample}</MessageResponse>),
      ).toBe(expected);
    }
  });

  test(
    "builds the code highlighter and its Markdown processor once for a conversation of many messages",
    async () => {
      const result = await runPhase({
        command: [process.execPath, "test/fixtures/render-conversation.ts", "60"],
        cwd: resolve(import.meta.dir, ".."),
        name: "render conversation",
        timeoutMs: RENDER_TIMEOUT_MS,
      });
      const report = JSON.parse(result.stdout.trim()) as {
        highlightedBlocks: number;
        highlighterConstructions: number;
        parsingProcessors: number;
        processorFreezes: number;
      };
      expect(report.highlightedBlocks).toBe(60);
      expect(report.highlighterConstructions).toBe(1);
      expect(report.processorFreezes).toBe(1);
      expect(report.parsingProcessors).toBe(1);
    },
    RENDER_TIMEOUT_MS + 10_000,
  );
});
