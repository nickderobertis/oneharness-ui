import { afterEach, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { TurnCard } from "@oneharness/ui";
import { cleanup, render } from "@testing-library/react";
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

  test(
    "constructs the code highlighter once for a conversation of many messages",
    async () => {
      const result = await runPhase({
        command: [process.execPath, "test/fixtures/render-conversation.ts", "60"],
        cwd: resolve(import.meta.dir, ".."),
        name: "render conversation",
        timeoutMs: RENDER_TIMEOUT_MS,
      });
      const report = JSON.parse(result.stdout.trim()) as {
        constructions: number;
        highlightedBlocks: number;
      };
      expect(report.highlightedBlocks).toBe(60);
      expect(report.constructions).toBe(1);
    },
    RENDER_TIMEOUT_MS + 10_000,
  );
});
