import { afterEach, describe, expect, test } from "bun:test";
import { DiffView, FileChangeLine, type FileChangeSummary } from "@oneharness/ui";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

afterEach(cleanup);

const names = Array.from({ length: 12 }, (_, index) => `module-${index + 1}.ts`);
const twelveFiles: FileChangeSummary = {
  added: 40,
  files: names.map((name) => ({ path: `src/deep/${name}`, status: "modified" })),
  filesTotal: 12,
  id: "twelve",
  removed: 7,
};

const change = (files: FileChangeSummary["files"]): FileChangeSummary => ({
  added: 0,
  files,
  filesTotal: files.length,
  id: "change",
  removed: 0,
});

/** A whole new file as a patch, so that its every line is an added one. */
function newFile(path: string, lines: readonly string[]): string {
  return [
    `diff --git a/${path} b/${path}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
    "",
  ].join("\n");
}

const file = (path: string) => within(screen.getByRole("region", { name: path }));
const linesOf = (path: string) => screen.getByRole("table", { name: `Changes in ${path}` });
/** Each line's cells: its old number, its new number, its sign and its text. */
const cellsOf = (path: string) =>
  within(linesOf(path))
    .getAllByRole("row")
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    );
const marked = (path: string) =>
  [...linesOf(path).querySelectorAll("mark")].map((mark) => mark.textContent);
const highlighted = (path: string, kind: string) =>
  [...linesOf(path).querySelectorAll(`.hljs-${kind}`)].map((token) => token.textContent);

describe("FileChangeLine", () => {
  test("shows both counts and file names, says how many of 12 it leaves out, and opens", async () => {
    const user = userEvent.setup();
    const opened: FileChangeSummary[] = [];
    render(<FileChangeLine change={twelveFiles} onOpen={(opening) => opened.push(opening)} />);
    // Nothing here is laid out, so the line falls back to its first three names.
    const line = screen.getByRole("button", {
      name: "+40 lines added -7 lines removed module-1.ts, module-2.ts, module-3.ts and 9 more",
    });
    await user.click(line);
    await user.keyboard("{Enter}");
    expect(opened).toEqual([twelveFiles, twelveFiles]);
  });

  test("is no button without onOpen, and says why a change could not be read", () => {
    render(
      <FileChangeLine change={{ ...change([]), unavailable: "The folder is not a repository." }} />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("The folder is not a repository.")).toBeTruthy();
    expect(screen.queryByText("+0")).toBeNull();
  });
});

describe("DiffView", () => {
  const patch = `diff --git a/src/edited.ts b/src/edited.ts
--- a/src/edited.ts
+++ b/src/edited.ts
@@ -3,3 +3,3 @@ export function load() {
   const retries = 2;
-  return fetchAll(retries, "slow");
+  return fetchAll(attempts, "slow");
 }
${newFile("src/added.ts", ["export {};"])}diff --git a/src/gone.ts b/src/gone.ts
deleted file mode 100644
--- a/src/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
--- not a header
diff --git a/old name.md b/new name.md
similarity index 90%
rename from old name.md
rename to new name.md
--- a/old name.md
+++ b/new name.md
@@ -1 +1 @@
-Before
+After
diff --git a/logo.png b/logo.png
Binary files a/logo.png and b/logo.png differ
`;
  const files: FileChangeSummary["files"] = [
    { added: 1, path: "src/edited.ts", removed: 1, status: "modified" },
    { path: "src/added.ts", status: "added" },
    { path: "src/gone.ts", status: "removed" },
    { oldPath: "old name.md", path: "new name.md", status: "renamed" },
    { path: "logo.png", status: "modified" },
    { added: 900, omitted: "Too large to show.", path: "bun.lock", removed: 1, status: "modified" },
  ];

  test("shows added, removed, renamed, binary and omitted files with their lines or the reason", () => {
    render(<DiffView change={change(files)} patch={patch} />);
    expect(
      within(screen.getByRole("list", { name: "Changed files" })).getAllByRole("listitem"),
    ).toHaveLength(files.length);
    expect(cellsOf("src/edited.ts")).toEqual([
      ["@@ -3,3 +3,3 @@ export function load() {"],
      ["3", "3", " ", "  const retries = 2;"],
      ["4", "", "-", '  return fetchAll(retries, "slow");'],
      ["", "4", "+", '  return fetchAll(attempts, "slow");'],
      ["5", "5", " ", "}"],
    ]);
    expect(file("src/added.ts").getByRole("button", { name: /added \+1/ })).toBeTruthy();
    expect(cellsOf("src/added.ts").at(-1)).toEqual(["", "1", "+", "export {};"]);
    expect(file("src/gone.ts").getByRole("button", { name: /removed/ })).toBeTruthy();
    expect(cellsOf("src/gone.ts").at(-1)).toEqual(["1", "", "-", "-- not a header"]);
    expect(
      file("new name.md").getByRole("button", { name: /old name\.md to new name\.md renamed/ }),
    ).toBeTruthy();
    expect(file("logo.png").getByText("Binary file, so it has no lines to show.")).toBeTruthy();
    expect(file("bun.lock").getByText("Too large to show.")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Changes in bun.lock" })).toBeNull();
  });

  test("marks only the changed words within a changed line", () => {
    render(<DiffView change={change(files)} patch={patch} />);
    expect(marked("src/edited.ts")).toEqual(["retries", "attempts"]);
  });

  test("highlights by file name, and shows a language it does not know as plain text", () => {
    const typescript = ["// Try again.", 'export const mode = "fast";'];
    const python = ["# Try again.", "def mode():", '    return "fast"'];
    const patches = [
      newFile("mode.ts", typescript),
      newFile("mode.py", python),
      newFile("mode.unknown", typescript),
    ];
    render(<DiffView change={change([])} patch={patches.join("")} />);
    expect(highlighted("mode.ts", "keyword")).toEqual(["export", "const"]);
    expect(highlighted("mode.ts", "string")).toEqual(['"fast"']);
    expect(highlighted("mode.ts", "comment")).toEqual(["// Try again."]);
    expect(highlighted("mode.py", "keyword")).toEqual(["def", "return"]);
    expect(highlighted("mode.py", "string")).toEqual(['"fast"']);
    expect(highlighted("mode.py", "comment")).toEqual(["# Try again."]);
    expect(linesOf("mode.unknown").querySelectorAll("[class*=hljs]")).toHaveLength(0);
    expect(cellsOf("mode.unknown").map((cells) => cells.at(-1))).toEqual([
      "@@ -0,0 +1,2 @@",
      ...typescript,
    ]);
  });

  test("shows HTML and script text in lines and file names as text", () => {
    const path = '<img src=x onerror="globalThis.ran=1">.html';
    const lines = ["<script>globalThis.ran = 1</script>", '<b onclick="x()">bold</b>'];
    const { container } = render(
      <div>
        <DiffView change={change([{ path, status: "<i>odd</i>" }])} patch={newFile(path, lines)} />
        <FileChangeLine change={change([{ path, status: "added" }])} />
      </div>,
    );
    expect(cellsOf(path).map((cells) => cells.at(-1))).toEqual(["@@ -0,0 +1,2 @@", ...lines]);
    expect(screen.getAllByText(path).length).toBeGreaterThan(1);
    expect(screen.getAllByText("<i>odd</i>").length).toBeGreaterThan(0);
    expect(container.querySelectorAll("script, img, b, i")).toHaveLength(0);
    expect(Reflect.get(globalThis, "ran")).toBeUndefined();
  });

  test("shows what it can of a patch that is cut short, and says when it can read none", () => {
    const cut = patch.slice(0, patch.indexOf("+  return"));
    const { rerender } = render(<DiffView change={change([])} patch={cut} />);
    expect(cellsOf("src/edited.ts")).toHaveLength(3);
    rerender(<DiffView change={change([])} patch="not a diff at all" />);
    expect(screen.getByText("This patch could not be read as a unified diff.")).toBeTruthy();
  });
});
