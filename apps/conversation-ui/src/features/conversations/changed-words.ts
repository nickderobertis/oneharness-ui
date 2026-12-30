import type { DiffLine } from "./unified-diff";

/** A run of a line's characters, from `start` up to `end`. */
export interface TextRange {
  end: number;
  start: number;
}

const wordPattern = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
const longestComparedLine = 2_000;
/** Bounds the comparison of two lines, whose cost is the product of their word counts. */
const comparedWordPairs = 60_000;
/** Below this share of text in common the lines are different lines, not edits of each other. */
export const sharedTextNeeded = 0.3;

const none: readonly TextRange[] = [];

/** Which words of each side are not in their longest common subsequence. */
function unsharedWords(before: readonly string[], after: readonly string[]) {
  const width = after.length + 1;
  const lengths = new Uint32Array((before.length + 1) * width);
  const at = (row: number, column: number) => lengths[row * width + column] ?? 0;
  for (let row = before.length - 1; row >= 0; row -= 1)
    for (let column = after.length - 1; column >= 0; column -= 1)
      lengths[row * width + column] =
        before[row] === after[column]
          ? at(row + 1, column + 1) + 1
          : Math.max(at(row + 1, column), at(row, column + 1));
  const oldChanged = before.map(() => true);
  const newChanged = after.map(() => true);
  let row = 0;
  let column = 0;
  while (row < before.length && column < after.length) {
    if (before[row] === after[column]) {
      oldChanged[row] = false;
      newChanged[column] = false;
      row += 1;
      column += 1;
    } else if (at(row + 1, column) >= at(row, column + 1)) row += 1;
    else column += 1;
  }
  return { newChanged, oldChanged };
}

/** Joins changed words into ranges, taking in the space between two of them. */
function changedRanges(words: readonly string[], changed: readonly boolean[]): TextRange[] {
  const ranges: TextRange[] = [];
  let offset = 0;
  for (const [index, word] of words.entries()) {
    const joins = word.trim() === "" && changed[index - 1] === true && changed[index + 1] === true;
    const last = ranges.at(-1);
    if (changed[index] || joins) {
      if (last?.end === offset) last.end += word.length;
      else ranges.push({ end: offset + word.length, start: offset });
    }
    offset += word.length;
  }
  return ranges;
}

const textLength = (words: readonly string[]) => words.join("").replace(/\s/g, "").length;

function compareWords(before: string, after: string) {
  if (Math.max(before.length, after.length) > longestComparedLine) return null;
  const oldWords: string[] = before.match(wordPattern) ?? [];
  const newWords: string[] = after.match(wordPattern) ?? [];
  if (oldWords.length * newWords.length > comparedWordPairs) return null;
  const { newChanged, oldChanged } = unsharedWords(oldWords, newWords);
  const shared = textLength(oldWords.filter((_, index) => !oldChanged[index]));
  const longest = Math.max(textLength(oldWords), textLength(newWords));
  return { newChanged, newWords, oldChanged, oldWords, share: longest > 0 ? shared / longest : 1 };
}

/** The share of two lines' text, spaces aside, that is in both, or 0 when it is too long to tell. */
export function sharedText(before: string, after: string): number {
  return compareWords(before, after)?.share ?? 0;
}

function compareLines(before: string, after: string) {
  const words = compareWords(before, after);
  if (!words || words.share < sharedTextNeeded) return { added: none, removed: none };
  return {
    added: changedRanges(words.newWords, words.newChanged),
    removed: changedRanges(words.oldWords, words.oldChanged),
  };
}

const compared = new WeakMap<DiffLine, readonly TextRange[]>();

/** The words of a replaced line that differ from the line it replaced, or was replaced by. */
export function changedWords(line: DiffLine): readonly TextRange[] {
  if (!line.pair) return none;
  const known = compared.get(line);
  if (known) return known;
  const [before, after] = line.kind === "removed" ? [line, line.pair] : [line.pair, line];
  const ranges = compareLines(before.text, after.text);
  compared.set(before, ranges.removed);
  compared.set(after, ranges.added);
  return line.kind === "removed" ? ranges.removed : ranges.added;
}
