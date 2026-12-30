import { sharedText, sharedTextNeeded } from "./changed-words";

/**
 * Reads a unified diff, git's or plain `diff -u`'s, into files and hunks. The text is untrusted:
 * a truncated or malformed patch yields what could be read of it and never throws.
 */
export interface DiffLine {
  kind: "added" | "context" | "removed";
  newNumber: number | null;
  oldNumber: number | null;
  /** The line on the other side it replaced or was replaced by. */
  pair: DiffLine | null;
  text: string;
}

/** Text of the patch about the lines around it, such as a missing newline at the end of a file. */
export interface DiffRemark {
  kind: "remark";
  text: string;
}

export interface DiffHunk {
  entries: (DiffLine | DiffRemark)[];
  header: string;
  newStart: number;
  oldStart: number;
}

export interface PatchFile {
  added: number;
  binary: boolean;
  hunks: DiffHunk[];
  modes: { new: string; old: string } | null;
  oldPath: string | null;
  path: string;
  removed: number;
  status: "added" | "copied" | "modified" | "removed" | "renamed";
}

interface FileDraft {
  binary: boolean;
  copied: boolean;
  hunks: DiffHunk[];
  /** Set once `---` and `+++` have named the file, so the next pair starts another. */
  named: boolean;
  newMode: string | null;
  newPath: string | null;
  oldMode: string | null;
  oldPath: string | null;
}

const hunkHeader = /^@@ -(\d{1,9})(?:,(\d{1,9}))? \+(\d{1,9})(?:,(\d{1,9}))? @@/;
const nullPath = "/dev/null";
const escapes: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  f: 12,
  n: 10,
  r: 13,
  t: 9,
  v: 11,
};

function draft(paths: Partial<Pick<FileDraft, "newPath" | "oldPath">> = {}): FileDraft {
  return {
    binary: false,
    copied: false,
    hunks: [],
    named: false,
    newMode: null,
    newPath: null,
    oldMode: null,
    oldPath: null,
    ...paths,
  };
}

/** Undoes git's C-style quoting, whose octal escapes are the bytes of a UTF-8 name. */
function unquote(quoted: string): string {
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (const [token, octal, escaped] of quoted
    .slice(1, -1)
    .matchAll(/\\([0-3][0-7]{2})|\\([\s\S])|[^\\]+/g)) {
    if (octal !== undefined) bytes.push(Number.parseInt(octal, 8));
    else if (escaped !== undefined)
      bytes.push(...(escapes[escaped] ? [escapes[escaped]] : encoder.encode(escaped)));
    else bytes.push(...encoder.encode(token));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** A path as `---`, `+++` and `rename` lines write it: maybe quoted, maybe followed by a time. */
function readPath(text: string): string {
  const quoted = /^"(?:[^"\\]|\\.)*"/.exec(text);
  return quoted ? unquote(quoted[0]) : (text.split("\t", 1)[0] ?? "");
}

/** Drops git's `a/` and `b/`, unless the pair shows the patch was written without them. */
function withoutPrefixes(oldPath: string, newPath: string): readonly [string, string] {
  const prefixed =
    (oldPath === nullPath || oldPath.startsWith("a/")) &&
    (newPath === nullPath || newPath.startsWith("b/"));
  const strip = (path: string) => (path === nullPath || !prefixed ? path : path.slice(2));
  return [strip(oldPath), strip(newPath)];
}

function namePair(oldPath: string, newPath: string) {
  const [before, after] = withoutPrefixes(oldPath, newPath);
  return {
    newPath: after === nullPath ? null : after,
    oldPath: before === nullPath ? null : before,
  };
}

/**
 * The names in `diff --git a/x b/x`, which alone names a file with no lines. Unquoted names may
 * hold spaces, so the two are found as equal halves; a rename is named by its own lines instead.
 */
function gitHeaderPaths(rest: string): Partial<Pick<FileDraft, "newPath" | "oldPath">> {
  const quoted = /^("(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*"|\S+)$/.exec(rest);
  if (quoted?.[1] && quoted[2]) return namePair(readPath(quoted[1]), readPath(quoted[2]));
  const middle = (rest.length - 1) / 2;
  if (rest[middle] !== " ") return {};
  return namePair(rest.slice(0, middle), rest.slice(middle + 1));
}

function readMetadata(file: FileDraft, line: string): void {
  const value = (prefix: string) => (line.startsWith(prefix) ? line.slice(prefix.length) : null);
  const from = value("rename from ") ?? value("copy from ");
  const to = value("rename to ") ?? value("copy to ");
  if (from !== null) file.oldPath = readPath(from);
  if (to !== null) file.newPath = readPath(to);
  if (line.startsWith("copy from ")) file.copied = true;
  if (line.startsWith("new file mode ")) file.oldPath = null;
  if (line.startsWith("deleted file mode ")) file.newPath = null;
  file.oldMode = value("old mode ") ?? file.oldMode;
  file.newMode = value("new mode ") ?? file.newMode;
  if (line === "GIT binary patch" || /^Binary files .* differ$/.test(line)) file.binary = true;
}

/** Larger blocks are paired line by line: comparing every pair of their lines would be slow. */
const matchedLinePairs = 400;

/** Pairs a block's removed lines with the added lines that replaced them, in order. */
function pairBlock(removed: readonly DiffLine[], added: readonly DiffLine[]): void {
  const matched =
    removed.length !== added.length && removed.length * added.length <= matchedLinePairs;
  let from = 0;
  for (const [index, line] of removed.entries()) {
    let at = index;
    if (matched) {
      const alike = added.slice(from).map((other) => sharedText(line.text, other.text));
      const best = Math.max(0, ...alike);
      if (best < sharedTextNeeded) continue;
      at = from + alike.indexOf(best);
      from = at + 1;
    }
    const other = added[at];
    if (!other) break;
    line.pair = other;
    other.pair = line;
  }
}

function pairReplacedLines(entries: DiffHunk["entries"]): void {
  let removed: DiffLine[] = [];
  let added: DiffLine[] = [];
  const settle = () => {
    pairBlock(removed, added);
    removed = [];
    added = [];
  };
  for (const entry of entries) {
    if (entry.kind === "remark") continue;
    if (entry.kind === "context" || (entry.kind === "removed" && added.length > 0)) settle();
    if (entry.kind === "removed") removed.push(entry);
    if (entry.kind === "added") added.push(entry);
  }
  settle();
}

/** Reads the hunk whose header is at `at` and returns it with the index of the line after it. */
function readHunk(
  lines: readonly string[],
  at: number,
  match: RegExpExecArray,
): { hunk: DiffHunk; next: number } {
  const oldStart = Number(match[1]);
  const newStart = Number(match[3]);
  let oldLeft = Number(match[2] ?? 1);
  let newLeft = Number(match[4] ?? 1);
  let oldNumber = oldStart;
  let newNumber = newStart;
  const entries: DiffHunk["entries"] = [];
  let next = at + 1;
  // The header's counts, not the text, say where a hunk ends: a removed line reading `-- x` is
  // written `--- x`, exactly like the next file's header.
  for (; next < lines.length; next += 1) {
    const line = lines[next] ?? "";
    const text = line.slice(1);
    if (line.startsWith("\\")) {
      entries.push({ kind: "remark", text: text.trim() });
    } else if (line.startsWith("-") && oldLeft > 0) {
      entries.push({ kind: "removed", newNumber: null, oldNumber, pair: null, text });
      oldNumber += 1;
      oldLeft -= 1;
    } else if (line.startsWith("+") && newLeft > 0) {
      entries.push({ kind: "added", newNumber, oldNumber: null, pair: null, text });
      newNumber += 1;
      newLeft -= 1;
      // Some tools strip a blank context line's leading space.
    } else if ((line.startsWith(" ") || line === "") && oldLeft > 0 && newLeft > 0) {
      entries.push({ kind: "context", newNumber, oldNumber, pair: null, text });
      oldNumber += 1;
      newNumber += 1;
      oldLeft -= 1;
      newLeft -= 1;
    } else break;
  }
  pairReplacedLines(entries);
  return { hunk: { entries, header: lines[at]?.trimEnd() ?? "", newStart, oldStart }, next };
}

function statusOf({ copied, newPath, oldPath }: FileDraft): PatchFile["status"] {
  if (oldPath === null) return "added";
  if (newPath === null) return "removed";
  if (oldPath === newPath) return "modified";
  return copied ? "copied" : "renamed";
}

function finish(file: FileDraft): PatchFile[] {
  const path = file.newPath ?? file.oldPath;
  if (path === null) return [];
  const count = (kind: DiffLine["kind"]) =>
    file.hunks.reduce(
      (total, hunk) => total + hunk.entries.filter((entry) => entry.kind === kind).length,
      0,
    );
  return [
    {
      added: count("added"),
      binary: file.binary,
      hunks: file.hunks,
      modes:
        file.oldMode !== null && file.newMode !== null
          ? { new: file.newMode, old: file.oldMode }
          : null,
      oldPath: file.oldPath,
      path,
      removed: count("removed"),
      status: statusOf(file),
    },
  ];
}

export function parseUnifiedDiff(patch: string): PatchFile[] {
  const lines = patch.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const files: FileDraft[] = [];
  const start = (file: FileDraft) => {
    files.push(file);
    return file;
  };
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]?.replace(/\r$/, "") ?? "";
    const file = files.at(-1);
    const match = hunkHeader.exec(line);
    if (match && file) {
      const { hunk, next } = readHunk(lines, at, match);
      file.hunks.push(hunk);
      at = next;
      continue;
    }
    const after = lines[at + 1]?.replace(/\r$/, "") ?? "";
    if (line.startsWith("diff --git ")) {
      start(draft(gitHeaderPaths(line.slice("diff --git ".length))));
    } else if (line.startsWith("--- ") && after.startsWith("+++ ")) {
      const target = !file || file.named || file.hunks.length > 0 ? start(draft()) : file;
      Object.assign(target, namePair(readPath(line.slice(4)), readPath(after.slice(4))));
      target.named = true;
      at += 1;
    } else if (file) {
      readMetadata(file, line);
    }
    at += 1;
  }
  return files.flatMap(finish);
}
