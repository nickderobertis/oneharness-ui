/** File changes and patches the component harness renders and the journeys reason about. */
import type { ConversationTurn, FileChange, FileChangeSummary } from "@oneharness/ui";

const start = Date.UTC(2026, 10, 20, 9, 0, 0);
/** The ISO time `seconds` into the fixture turn, which lasts `turnSeconds`. */
export const timeAt = (seconds: number) => new Date(start + seconds * 1_000).toISOString();
export const turnSeconds = 100;

const baseTurn: ConversationTurn = {
  assistant: "Finished.",
  failureKind: null,
  harness: "claude-code",
  id: "timed",
  model: "fixture-model",
  reasoning: null,
  status: "completed",
  timestamp: timeAt(0),
  tools: [],
  unknown: {},
  usage: {},
  user: "Fix the retries.",
};

const call = (index: number, name: string, timing: Partial<ConversationTurn["tools"][number]>) => ({
  index,
  input: { command: `${name.toLowerCase()} step ${index}` },
  kind: "tool_call",
  name,
  toolCallId: `call-${index}`,
  ...timing,
});

/** Two turns: one mixing recorded, worked-out and missing call times, one with no call timed. */
export const callTimeTurns: ConversationTurn[] = [
  {
    ...baseTurn,
    agentEvents: [
      { index: 6, kind: "message", startedAt: timeAt(75), text: "The retries are fixed." },
      { index: 7, kind: "message", text: "This one was never timed." },
    ],
    durationMs: turnSeconds * 1_000,
    tools: [
      call(0, "Read", { durationMs: 10_000, startedAt: timeAt(20) }),
      call(1, "Unclocked", {}),
      call(2, "Bash", { durationMs: 10_000, finishedAt: timeAt(60) }),
      call(3, "EndOnly", { finishedAt: timeAt(80) }),
      call(4, "LengthOnly", { durationMs: 5_000 }),
    ],
  },
  {
    ...baseTurn,
    durationMs: 20_000,
    id: "untimed",
    timestamp: timeAt(turnSeconds),
    tools: [call(0, "Later", {})],
  },
];

const files = (names: readonly string[], status = "modified"): FileChange[] =>
  names.map((path, index) => ({ added: index + 1, path, removed: index, status }));

export const changeLineNames = [
  "index.ts",
  "retry-policy.ts",
  "backoff.ts",
  "client.py",
  "README.md",
  "settings.json",
  "very-long-component-name.tsx",
  "a.rs",
  "session-store.ts",
  "schema.sql",
  "deploy.yml",
  "theme.css",
];
export const twelveFileChange: FileChangeSummary = {
  added: 120,
  at: timeAt(40),
  during: "just format",
  files: files(changeLineNames.map((name) => `src/retry/${name}`)),
  filesTotal: 12,
  id: "twelve-files",
  removed: 34,
};
const oneFileChange: FileChangeSummary = {
  added: 3,
  at: timeAt(80),
  files: files(["src/retry/index.ts"]),
  filesTotal: 1,
  id: "one-file",
  removed: 1,
};
/** The turn whose label and two file changes the conversation's timeline shows. */
export const changedTurn = {
  ...baseTurn,
  durationMs: turnSeconds * 1_000,
  fileChanges: [twelveFileChange, oneFileChange],
  id: "changed",
  label: "Planner, second attempt",
} satisfies ConversationTurn;

/** One line of a patch as the diff view should show it. */
export interface ExpectedLine {
  file: string;
  newNumber: string;
  oldNumber: string;
  sign: string;
  text: string;
}

const largeFiles = [
  [
    "src/retry-policy.ts",
    (n: number) => `  const attempt${n} = await retry("step ${n}"); // try ${n}`,
  ],
  ["src/client.py", (n: number) => `    delay_${n} = backoff(${n}, "step")  # wait ${n}`],
  // A removed SQL comment is written `--- …`, which only a hunk's counts tell from a file header.
  ["db/schema.sql", (n: number) => `-- column ${n} holds the retry count`],
  ["docs/retries.md", (n: number) => `Paragraph ${n} explains one more retry.`],
  ["fixtures/plain.unknown", (n: number) => `record ${n} | value ${n * 7}`],
] as const;
const hunksPerFile = 5;
const linesPerHunk = 200;
export const largePatchLineCount = largeFiles.length * hunksPerFile * linesPerHunk;

/** Five files of five 200-line hunks, each hunk far from the last, with every line distinct. */
function buildLargePatch() {
  const patch: string[] = [];
  const lines: ExpectedLine[] = [];
  for (const [file, lineText] of largeFiles) {
    patch.push(`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`);
    let shift = 0;
    for (let hunk = 0; hunk < hunksPerFile; hunk += 1) {
      const oldStart = 11 + hunk * 1_000;
      let [oldNumber, newNumber] = [oldStart, oldStart + shift];
      const body: string[] = [];
      for (let index = 0; index < linesPerHunk; index += 1) {
        const kind = index % 10;
        const sign = kind === 4 || kind === 5 ? "-" : kind > 5 && kind < 9 ? "+" : " ";
        const text = lineText(hunk * linesPerHunk + index);
        body.push(`${sign}${text}`);
        lines.push({
          file,
          newNumber: sign === "-" ? "" : String(newNumber),
          oldNumber: sign === "+" ? "" : String(oldNumber),
          sign,
          text,
        });
        if (sign !== "+") oldNumber += 1;
        if (sign !== "-") newNumber += 1;
      }
      const oldCount = oldNumber - oldStart;
      const newCount = newNumber - oldStart - shift;
      patch.push(`@@ -${oldStart},${oldCount} +${oldStart + shift},${newCount} @@`, ...body);
      shift += newCount - oldCount;
    }
  }
  return { lines, patch: `${patch.join("\n")}\n` };
}
export const largePatch = buildLargePatch();
export const largeChange: FileChangeSummary = {
  added: largePatch.lines.filter((line) => line.sign === "+").length,
  files: largeFiles.map(([path]) => ({ path, status: "modified" })),
  filesTotal: largeFiles.length,
  id: "large",
  removed: largePatch.lines.filter((line) => line.sign === "-").length,
};

/** A readable change with one file of every kind the view tells apart. */
export const mixedPatch = `diff --git a/src/retry-policy.ts b/src/retry-policy.ts
--- a/src/retry-policy.ts
+++ b/src/retry-policy.ts
@@ -8,10 +8,12 @@ export interface RetryPolicy {
 /** Waits longer after each failure. */
 export async function retry<T>(run: () => Promise<T>, policy: RetryPolicy): Promise<T> {
   let delay = policy.initialDelayMs;
-  for (let attempt = 0; attempt < 3; attempt += 1) {
+  for (let attempt = 0; attempt < policy.maxAttempts; attempt += 1) {
     try {
       return await run();
     } catch (error) {
-      console.warn("retrying after a failure", error);
+      // The last failure is the caller's to report.
+      if (attempt === policy.maxAttempts - 1) throw error;
+      console.warn("retrying after failure", { attempt, error });
     }
     await sleep(delay);
diff --git a/src/backoff.py b/src/backoff.py
new file mode 100644
--- /dev/null
+++ b/src/backoff.py
@@ -0,0 +1,4 @@
+def backoff(attempt: int) -> float:
+    """Seconds to wait before the next attempt."""
+    # Doubles each time, up to a minute.
+    return min(60.0, 0.5 * 2**attempt)
diff --git a/src/legacy.ts b/src/legacy.ts
deleted file mode 100644
--- a/src/legacy.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-export const attempts = 3;
-export const delayMs = 500;
\\ No newline at end of file
diff --git a/docs/retry.md b/docs/retries.md
similarity index 100%
rename from docs/retry.md
rename to docs/retries.md
diff --git a/docs/flow.png b/docs/flow.png
index 1111111..2222222 100644
Binary files a/docs/flow.png and b/docs/flow.png differ
`;
export const mixedChange: FileChangeSummary = {
  added: 8,
  at: timeAt(40),
  during: "just format",
  files: [
    { added: 4, path: "src/retry-policy.ts", removed: 2, status: "modified" },
    { added: 4, path: "src/backoff.py", removed: 0, status: "added" },
    { added: 0, path: "src/legacy.ts", removed: 2, status: "removed" },
    { oldPath: "docs/retry.md", path: "docs/retries.md", status: "renamed" },
    { path: "docs/flow.png", status: "modified" },
    {
      added: 9_120,
      omitted: "Left out: the file is larger than 1 MB.",
      path: "bun.lock",
      removed: 8_004,
      status: "modified",
    },
  ],
  filesTotal: 6,
  id: "mixed",
  removed: 4,
};
