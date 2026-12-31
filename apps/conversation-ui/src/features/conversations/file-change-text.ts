import type { FileChangeSummary } from "./presentational-types";

/** How many file names a change is described with where there is no width to measure. */
export const describedNameCount = 3;

export function fileName(path: string): string {
  return path.split("/").findLast((part) => part !== "") ?? path;
}

export const fileCount = (count: number) => `${count} ${count === 1 ? "file" : "files"}`;

/** Files changed beyond the first `shown`, counting those the summary does not list. */
export function namesLeftOut(change: FileChangeSummary, shown: number): number {
  return Math.max(change.filesTotal, change.files.length) - shown;
}

function describedNames(change: FileChangeSummary): string {
  const names = change.files.slice(0, describedNameCount).map((file) => fileName(file.path));
  if (names.length === 0) return fileCount(change.filesTotal);
  const rest = namesLeftOut(change, names.length);
  return `${names.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
}

/** True when there is nothing to show of a change but the reason it could not be read. */
export function isUnreadable(change: FileChangeSummary): boolean {
  return Boolean(change.unavailable) && change.files.length === 0;
}

export function changeLabel(change: FileChangeSummary): string {
  if (isUnreadable(change)) return `File change unavailable: ${change.unavailable}`;
  return `File change: ${change.added} added, ${change.removed} removed, ${describedNames(change)}`;
}

export function changeDetail(change: FileChangeSummary): string {
  return [
    ...(isUnreadable(change)
      ? []
      : [`+${change.added} -${change.removed} ${describedNames(change)}`]),
    ...(change.during ? [`During ${change.during}`] : []),
    ...(change.unavailable ? [change.unavailable] : []),
  ].join(" · ");
}
