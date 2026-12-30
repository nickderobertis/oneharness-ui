import { type CodeSegment, highlightLines, languageForFile } from "./code-highlighting";
import type { FileChange, FileChangeSummary } from "./presentational-types";
import {
  type DiffHunk,
  type DiffLine,
  type DiffRemark,
  type PatchFile,
  parseUnifiedDiff,
} from "./unified-diff";

export type DiffRow =
  | { hunk: DiffHunk; kind: "hunk" }
  | { hunk: DiffHunk; kind: "line"; line: DiffLine }
  | { kind: "remark"; remark: DiffRemark };

/** One changed file as the diff view shows it. */
export interface DiffSection {
  /** The longest line's width, in characters of the monospaced code font. */
  columns: number;
  file: FileChange;
  language: string | null;
  /** Said in place of, or above, the file's lines. */
  note: string | null;
  numberDigits: number;
  rows: readonly DiffRow[];
}

/** Matches the `tab-size` the code is drawn with. */
export const tabSize = 4;

function columnCount(text: string): number {
  let columns = 0;
  for (const character of text) {
    if (character === "\t") columns += tabSize - (columns % tabSize);
    // East Asian and emoji characters take two columns in a monospaced font.
    else columns += (character.codePointAt(0) ?? 0) >= 0x1100 ? 2 : 1;
  }
  return columns;
}

function rowsOf(hunks: readonly DiffHunk[]): DiffRow[] {
  return hunks.flatMap((hunk): DiffRow[] => [
    { hunk, kind: "hunk" },
    ...hunk.entries.map(
      (entry): DiffRow =>
        entry.kind === "remark"
          ? { kind: "remark", remark: entry }
          : { hunk, kind: "line", line: entry },
    ),
  ]);
}

function rowText(row: DiffRow): string {
  if (row.kind === "hunk") return row.hunk.header;
  return row.kind === "remark" ? row.remark.text : row.line.text;
}

function noteFor(file: FileChange, patches: readonly PatchFile[]): string | null {
  if (file.omitted) return file.omitted;
  if (patches.some((patch) => patch.hunks.length > 0)) return null;
  const [patch] = patches;
  if (!patch) return "The patch holds no content for this file.";
  if (patch.binary) return "Binary file, so it has no lines to show.";
  if (patch.modes)
    return `Only the file’s mode changed, from ${patch.modes.old} to ${patch.modes.new}.`;
  if (patch.status === "renamed") return "Renamed, with no line changed.";
  if (patch.status === "copied") return "Copied, with no line changed.";
  return patch.status === "modified" ? "No line changed." : "The file is empty.";
}

function toSection(file: FileChange, patches: readonly PatchFile[]): DiffSection {
  const rows = rowsOf(patches.flatMap((patch) => patch.hunks));
  let columns = 0;
  let highestNumber = 0;
  for (const row of rows) {
    columns = Math.max(columns, columnCount(rowText(row)));
    if (row.kind === "line")
      highestNumber = Math.max(highestNumber, row.line.newNumber ?? 0, row.line.oldNumber ?? 0);
  }
  const total = (side: "added" | "removed") =>
    rows.length > 0 ? patches.reduce((sum, patch) => sum + patch[side], 0) : undefined;
  return {
    columns,
    file: {
      ...file,
      added: file.added ?? total("added"),
      removed: file.removed ?? total("removed"),
    },
    language: languageForFile(file.path),
    note: noteFor(file, patches),
    numberDigits: String(highestNumber).length,
    rows,
  };
}

/** The change's files in its own order, each with its part of the patch, then any it left out. */
export function diffSections(change: FileChangeSummary, patch: string): DiffSection[] {
  const byPath = new Map<string, PatchFile[]>();
  for (const file of parseUnifiedDiff(patch))
    byPath.set(file.path, [...(byPath.get(file.path) ?? []), file]);
  const take = (path: string | undefined) => {
    const found = path === undefined ? undefined : byPath.get(path);
    if (path !== undefined) byPath.delete(path);
    return found;
  };
  // Every exact path is matched first, so an old path cannot claim another listed file's lines.
  const exact = change.files.map((file) => take(file.path));
  const listed = change.files.map((file, index) =>
    toSection(file, exact[index] ?? take(file.oldPath) ?? []),
  );
  const unlisted = [...byPath.values()].flatMap((patches) => {
    const [first] = patches;
    if (!first) return [];
    const { oldPath, path, status } = first;
    return [
      toSection(
        { ...(oldPath !== null && oldPath !== path ? { oldPath } : {}), path, status },
        patches,
      ),
    ];
  });
  return [...listed, ...unlisted];
}

/** Lines are highlighted this many at a time, as they come near the screen. */
const highlightedTogether = 500;
const highlighted = new WeakMap<DiffHunk, Map<string, CodeSegment[][]>>();

/** A line's highlighted code, read among its own side's lines so that it parses as that file. */
export function lineSegments(
  hunk: DiffHunk,
  line: DiffLine,
  language: string | null,
): readonly CodeSegment[] {
  const side = line.kind === "removed" ? "oldNumber" : "newNumber";
  const start = side === "oldNumber" ? hunk.oldStart : hunk.newStart;
  const index = (line[side] ?? start) - start;
  const block = Math.floor(index / highlightedTogether);
  const blocks = highlighted.get(hunk) ?? new Map<string, CodeSegment[][]>();
  highlighted.set(hunk, blocks);
  const key = `${language} ${side} ${block}`;
  let segments = blocks.get(key);
  if (!segments) {
    const from = block * highlightedTogether;
    const lines = hunk.entries.flatMap((entry) =>
      entry.kind !== "remark" && entry[side] !== null ? [entry.text] : [],
    );
    segments = highlightLines(lines.slice(from, from + highlightedTogether), language);
    blocks.set(key, segments);
  }
  return segments[index % highlightedTogether] ?? [{ classes: [], text: line.text }];
}
