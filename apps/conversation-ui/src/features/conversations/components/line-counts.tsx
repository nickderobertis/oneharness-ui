/** `+12 -3`, spelled out for a screen reader. A count that is not known is left out. */
export function LineCounts({
  added,
  removed,
}: {
  added: number | undefined;
  removed: number | undefined;
}) {
  if (added === undefined && removed === undefined) return null;
  return (
    <span className="inline-flex shrink-0 gap-1.5 font-mono font-semibold tabular-nums">
      {added === undefined ? null : (
        <span className="text-success">
          +{added}
          <span className="sr-only"> lines added</span>
        </span>
      )}
      {removed === undefined ? null : (
        <span className="text-destructive">
          -{removed}
          <span className="sr-only"> lines removed</span>
        </span>
      )}
    </span>
  );
}
