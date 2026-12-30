"use client";

import { FileDiff } from "lucide-react";
import { cn } from "@/components/utils";
import { changeDetail, fileCount, fileName, isUnreadable, namesLeftOut } from "../file-change-text";
import {
  leftOutSamples,
  leftOutText,
  measuredNameLimit,
  nameSeparator,
  useFittingNames,
} from "../hooks/use-fitting-names";
import type { FileChangeSummary } from "../presentational-types";
import { LineCounts } from "./line-counts";

export interface FileChangeLineProps {
  change: FileChangeSummary;
  onOpen?: (change: FileChangeSummary) => void;
}

function FittingNames({ change }: { change: FileChangeSummary }) {
  const names = change.files.slice(0, measuredNameLimit).map((file) => fileName(file.path));
  const total = namesLeftOut(change, 0);
  const { fitting, room, ruler } = useFittingNames(names.length, total, names.join("\n"));
  const leftOut = total - fitting;
  return (
    <span className="relative flex min-w-0 flex-1 whitespace-pre font-mono tabular-nums" ref={room}>
      <span className="min-w-0 truncate text-foreground">
        {names.slice(0, fitting).join(nameSeparator)}
      </span>
      {leftOut > 0 ? (
        <span className="shrink-0 text-muted-foreground">{leftOutText(leftOut)}</span>
      ) : null}
      <span aria-hidden="true" className="absolute size-0 overflow-hidden">
        <span className="invisible inline-block" ref={ruler}>
          {names.map((name, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two changed files can share a name, and the ruler holds no state.
            <span className="inline-block" key={index}>
              {name}
            </span>
          ))}
          <span className="inline-block">{nameSeparator}</span>
          {leftOutSamples(total).map((sample) => (
            <span className="inline-block" key={sample}>
              {leftOutText(sample)}
            </span>
          ))}
        </span>
      </span>
    </span>
  );
}

/** One change on one line: its counts, as many file names as fit, and how many are left out. */
export function FileChangeLine({ change, onOpen }: FileChangeLineProps) {
  const className =
    "flex w-full min-w-0 items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-left text-xs text-card-foreground";
  const content = (
    <>
      <FileDiff aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
      {isUnreadable(change) ? (
        <span className="min-w-0 truncate text-muted-foreground">{change.unavailable}</span>
      ) : (
        <>
          <LineCounts added={change.added} removed={change.removed} />
          {change.files.length > 0 ? (
            <FittingNames change={change} />
          ) : (
            <span className="text-muted-foreground">{fileCount(change.filesTotal)}</span>
          )}
        </>
      )}
    </>
  );
  if (!onOpen)
    return (
      <div className={className} title={changeDetail(change)}>
        {content}
      </div>
    );
  return (
    <button
      className={cn(className, "hover:bg-accent hover:text-accent-foreground")}
      onClick={() => onOpen(change)}
      title={changeDetail(change)}
      type="button"
    >
      {content}
    </button>
  );
}
