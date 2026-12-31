"use client";

import { type CSSProperties, Fragment, memo, type ReactNode, useRef } from "react";
import { cn } from "@/components/utils";
import { changedWords, type TextRange } from "../changed-words";
import type { CodeSegment } from "../code-highlighting";
import { type DiffRow, type DiffSection, lineSegments, tabSize } from "../diff-sections";
import { useVisibleRows } from "../hooks/use-visible-rows";

/** Every row is this tall, so a row's place follows from its number. */
const rowHeight = 20;
const signs = { added: "+", context: " ", removed: "-" } as const;

type Piece = CodeSegment & { changed: boolean };

/** Cuts highlighted code where a changed word starts or ends. */
function cutAtRanges(segments: readonly CodeSegment[], ranges: readonly TextRange[]): Piece[] {
  const pieces: Piece[] = [];
  let offset = 0;
  for (const segment of segments) {
    const end = offset + segment.text.length;
    const cuts = ranges
      .flatMap((range) => [range.start, range.end])
      .filter((cut) => cut > offset && cut < end);
    let from = offset;
    for (const to of [...cuts, end]) {
      const start = from;
      pieces.push({
        changed: ranges.some((range) => range.start <= start && to <= range.end),
        classes: segment.classes,
        text: segment.text.slice(from - offset, to - offset),
      });
      from = to;
    }
    offset = end;
  }
  return pieces;
}

function highlightedPiece({ classes, text }: CodeSegment, key: number): ReactNode {
  return classes.length === 0 ? (
    text
  ) : (
    <span className={classes[0]} key={key}>
      {highlightedPiece({ classes: classes.slice(1), text }, 0)}
    </span>
  );
}

/** Neighbouring pieces of one changed word share one mark, however the word is highlighted. */
function CodeText({
  ranges,
  segments,
}: {
  ranges: readonly TextRange[];
  segments: readonly CodeSegment[];
}) {
  const runs: { changed: boolean; pieces: Piece[] }[] = [];
  for (const piece of cutAtRanges(segments, ranges)) {
    const last = runs.at(-1);
    if (last?.changed === piece.changed) last.pieces.push(piece);
    else runs.push({ changed: piece.changed, pieces: [piece] });
  }
  return runs.map(({ changed, pieces }, index) => {
    const content = pieces.map(highlightedPiece);
    const Run = changed ? "mark" : Fragment;
    // biome-ignore lint/suspicious/noArrayIndexKey: a line's runs never move, and hold no state.
    return <Run key={index}>{content}</Run>;
  });
}

const DiffRowView = memo(function DiffRowView({
  index,
  language,
  row,
}: {
  index: number;
  language: string | null;
  row: DiffRow;
}) {
  if (row.kind !== "line")
    return (
      <div
        aria-rowindex={index + 1}
        className={cn("diff-row", row.kind === "hunk" ? "diff-row-hunk" : "diff-row-remark")}
        role="row"
      >
        <span aria-colspan={4} className="sticky left-0 px-3" role="cell">
          {row.kind === "hunk" ? row.hunk.header : row.remark.text}
        </span>
      </div>
    );
  const { hunk, line } = row;
  return (
    <div aria-rowindex={index + 1} className={`diff-row diff-row-${line.kind}`} role="row">
      <span className="diff-gutter">
        <span className="diff-number" role="cell">
          {line.oldNumber}
        </span>
        <span className="diff-number" role="cell">
          {line.newNumber}
        </span>
        <span
          aria-label={line.kind === "context" ? "unchanged" : line.kind}
          className="diff-sign"
          role="cell"
        >
          {signs[line.kind]}
        </span>
      </span>
      <span role="cell">
        <CodeText ranges={changedWords(line)} segments={lineSegments(hunk, line, language)} />
      </span>
    </div>
  );
});

/** A file's lines, of which only those near the screen are in the page. */
export function DiffLines({ initialRows, section }: { initialRows: number; section: DiffSection }) {
  const body = useRef<HTMLDivElement>(null);
  const { columns, file, language, numberDigits, rows } = section;
  const { from, to } = useVisibleRows(body, { initialRows, rowCount: rows.length, rowHeight });
  // React's style type has no entry for custom properties, so these are cast in.
  const sizes = {
    "--diff-columns": columns,
    "--diff-number-digits": numberDigits,
    "--diff-row-height": `${rowHeight}px`,
    "--diff-tab-size": tabSize,
  } as CSSProperties;
  return (
    <div
      aria-label={`Changes in ${file.path}`}
      aria-rowcount={rows.length}
      className="diff-lines"
      role="table"
      style={sizes}
      // Focusable so that arrow keys scroll its long lines sideways.
      tabIndex={0}
    >
      <div
        className="relative min-w-full"
        ref={body}
        role="rowgroup"
        style={{ height: rows.length * rowHeight }}
      >
        <div className="absolute inset-x-0" role="presentation" style={{ top: from * rowHeight }}>
          {Array.from({ length: to - from }, (_, offset) => from + offset).map((index) => {
            const row = rows[index];
            return row ? (
              <DiffRowView index={index} key={index} language={language} row={row} />
            ) : null;
          })}
        </div>
      </div>
    </div>
  );
}
