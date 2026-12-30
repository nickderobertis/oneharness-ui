import { afterEach, expect, test } from "bun:test";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { ConversationView } from "../src/features/conversations/components/conversation-view";
import { DiffView } from "../src/features/conversations/components/diff-view";
import { FileChangeLine } from "../src/features/conversations/components/file-change-line";
import type {
  Conversation,
  FileChangeSummary,
} from "../src/features/conversations/presentational-types";

afterEach(cleanup);

const formatted: FileChangeSummary = {
  added: 3,
  at: "2026-08-04T12:00:05Z",
  during: "just format",
  files: [
    { added: 1, path: "src/retry.ts", removed: 1, status: "modified" },
    { added: 2, path: "src/wait.py", removed: 0, status: "added" },
    { omitted: "Larger than 1 MB.", path: "bun.lock", status: "modified" },
  ],
  filesTotal: 3,
  id: "formatted",
  removed: 1,
};
const unread: FileChangeSummary = {
  added: 0,
  at: "2026-08-04T12:00:08Z",
  files: [],
  filesTotal: 0,
  id: "unread",
  removed: 0,
  unavailable: "The folder is not a repository.",
};
/** Recorded with neither a time nor its files, which only its patch names. */
const moved: FileChangeSummary = { added: 3, files: [], filesTotal: 5, id: "moved", removed: 1 };
const patches: Readonly<Record<string, string>> = {
  formatted: `diff --git a/src/retry.ts b/src/retry.ts
--- a/src/retry.ts
+++ b/src/retry.ts
@@ -1,2 +1,2 @@
 /* Tries again. */
-export const limit = "three";
+export const limit = "five";
diff --git a/src/wait.py b/src/wait.py
new file mode 100644
--- /dev/null
+++ b/src/wait.py
@@ -0,0 +1,2 @@
+# Seconds.
+wait = "1"
`,
  moved: String.raw`diff --git a/old.md b/new.md
similarity index 100%
rename from old.md
rename to new.md
diff --git a/logo.png b/logo.png
Binary files a/logo.png and b/logo.png differ
diff --git a/run.sh b/run.sh
old mode 100644
new mode 100755
diff --git "a/caf\303\251.txt" "b/caf\303\251.txt"
new file mode 100644
diff --git a/NOTES b/NOTES
--- a/NOTES
+++ b/NOTES
@@ -1,2 +1,4 @@
 Kept.
-Wait for two seconds.
+First of all.
+Wait for five seconds.
+Last of all.
\ No newline at end of file
`,
};
const conversation: Conversation = {
  canContinue: false,
  harnesses: ["worker"],
  id: "conversation",
  name: "Changed files",
  project: "/project",
  startedAt: "2026-08-04T12:00:00Z",
  state: "completed",
  turns: [
    {
      agentEvents: [
        { index: 0, kind: "message", startedAt: "2026-08-04T12:00:02Z", text: "Formatting now." },
      ],
      assistant: "Done",
      durationMs: 10_000,
      failureKind: null,
      fileChanges: [formatted, unread, moved],
      harness: "worker",
      id: "turn",
      label: "Implement retries",
      model: null,
      reasoning: null,
      status: "completed",
      timestamp: "2026-08-04T12:00:00Z",
      tools: [],
      unknown: {},
      usage: {},
      user: "Format it",
    },
  ],
};

/** Opens a selected change beside its conversation, the way the package's consumers do. */
function Reader() {
  const [open, setOpen] = useState<FileChangeSummary | null>(null);
  return (
    <>
      <ConversationView
        continueError={null}
        conversation={conversation}
        hasMoreTurns={false}
        loadingMoreTurns={false}
        loadMoreTurnsError={null}
        onBack={() => undefined}
        onContinue={async () => undefined}
        onLoadMoreTurns={async () => undefined}
        onOpenFileChange={setOpen}
        pending={false}
        totalTurnCount={1}
      />
      <FileChangeLine change={formatted} onOpen={setOpen} />
      {open ? <DiffView change={open} patch={patches[open.id] ?? null} /> : null}
    </>
  );
}

const diff = () => within(screen.getByRole("region", { name: "File changes" }));
const lines = (path: string) => diff().getByRole("table", { name: `Changes in ${path}` });
const tokens = (path: string, selector: string) =>
  [...lines(path).querySelectorAll(selector)].map((token) => token.textContent);

test("a change marked in the timeline opens as a highlighted diff whose files fold and unfold", async () => {
  const user = userEvent.setup();
  render(<Reader />);
  await user.click(screen.getByRole("button", { name: "Expand timeline" }));
  expect(screen.getByRole("button", { name: "Implement retries, span" })).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Agent message: Formatting now., point event" }),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /^File change: 3 added, 1 removed/ }));

  expect(tokens("src/retry.ts", ".hljs-keyword")).toEqual(["export", "const", "export", "const"]);
  expect(tokens("src/retry.ts", ".hljs-comment")).toEqual(["/* Tries again. */"]);
  expect(tokens("src/retry.ts", "mark")).toEqual(["three", "five"]);
  expect(tokens("src/wait.py", ".hljs-comment")).toEqual(["# Seconds."]);
  expect(tokens("src/wait.py", ".hljs-string")).toEqual(['"1"']);
  expect(diff().getByText("Larger than 1 MB.")).toBeTruthy();

  const heading = within(diff().getByRole("region", { name: "src/wait.py" })).getByRole("button");
  heading.focus();
  await user.keyboard("{Enter}");
  expect(heading.getAttribute("aria-expanded")).toBe("false");
  expect(diff().queryByRole("table", { name: "Changes in src/wait.py" })).toBeNull();
  // Choosing a folded file from the list unfolds it and moves the reader to its heading.
  await user.click(
    within(diff().getByRole("list", { name: "Changed files" })).getByRole("button", {
      name: /src\/wait\.py/,
    }),
  );
  expect(lines("src/wait.py")).toBeTruthy();
  expect(document.activeElement).toBe(heading);
});

test("a change with no recorded time opens from the list of them, and its patch names its files", async () => {
  const user = userEvent.setup();
  render(<Reader />);
  const untimed = screen.getByRole("list", { name: "1 file change with no recorded time" });
  await user.click(within(untimed).getByRole("button"));

  const file = (path: string) => within(diff().getByRole("region", { name: path }));
  expect(file("new.md").getByRole("button", { name: /old\.md to new\.md renamed/ })).toBeTruthy();
  expect(file("new.md").getByText("Renamed, with no line changed.")).toBeTruthy();
  expect(file("logo.png").getByText("Binary file, so it has no lines to show.")).toBeTruthy();
  expect(
    file("run.sh").getByText("Only the file’s mode changed, from 100644 to 100755."),
  ).toBeTruthy();
  expect(file("café.txt").getByText("The file is empty.")).toBeTruthy();
  // The removed line pairs with the added line most like it, not with the first one.
  expect(tokens("NOTES", "mark")).toEqual(["two", "five"]);
  expect(tokens("NOTES", "[class*=hljs]")).toEqual([]);
  expect(within(lines("NOTES")).getByText("No newline at end of file")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: /3 lines added.*retry\.ts/ }));
  expect(lines("src/retry.ts")).toBeTruthy();
  expect(diff().queryByRole("region", { name: "NOTES" })).toBeNull();
});

test("a change that could not be read opens to the reason, with no files or lines", async () => {
  const user = userEvent.setup();
  render(<Reader />);
  await user.click(screen.getByRole("button", { name: /The folder is not a repository/ }));
  expect(diff().getByText("The folder is not a repository.")).toBeTruthy();
  expect(diff().queryAllByRole("listitem")).toHaveLength(0);
  expect(diff().queryByRole("table")).toBeNull();
});
