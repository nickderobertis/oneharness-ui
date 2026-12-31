"use client";

import { useEffect, useRef } from "react";
import { revealHorizontally } from "@/components/reveal-horizontally";
import { cn } from "@/components/utils";
import type { UntimedEntry } from "../conversation-timeline";

function countText(entries: readonly UntimedEntry[]): string {
  const calls = entries.filter((entry) => entry.payload.type === "tool").length;
  const changes = entries.length - calls;
  const parts = [
    ...(calls > 0 ? [`${calls} tool ${calls === 1 ? "call" : "calls"}`] : []),
    ...(changes > 0 ? [`${changes} file ${changes === 1 ? "change" : "changes"}`] : []),
  ];
  return `${parts.join(" and ")} with no recorded time`;
}

/** What the timeline cannot place, in recorded order on one line that scrolls sideways. */
export function UntimedEntries({
  entries,
  onSelect,
  selectedId,
}: {
  entries: readonly UntimedEntry[];
  onSelect: (entry: UntimedEntry) => void;
  selectedId: string | undefined;
}) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const selected = selectedId ? list.current?.querySelector('[data-selected="true"]') : null;
    if (list.current && selected) revealHorizontally(selected, list.current);
  }, [selectedId]);
  if (entries.length === 0) return null;
  const text = countText(entries);
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]">
      <p className="m-0 text-muted-foreground">{text}</p>
      <ol
        aria-label={text}
        className="m-0 flex min-w-40 flex-1 list-none gap-1.5 overflow-x-auto p-1"
        ref={list}
      >
        {entries.map((entry) => {
          const selected = selectedId === entry.id;
          return (
            <li className="shrink-0" key={entry.id}>
              <button
                aria-current={selected ? "true" : undefined}
                aria-pressed={selected}
                className={cn(
                  "flex max-w-60 items-center gap-1.5 rounded-md border bg-card px-1.5 py-0.5 text-card-foreground hover:bg-accent hover:text-accent-foreground",
                  selected && "ring-2 ring-foreground",
                )}
                data-event-index={entry.eventIndex}
                data-selected={selected ? "true" : "false"}
                data-tool-call-id={entry.toolCallId}
                data-turn-id={entry.payload.turn.id}
                onClick={() => onSelect(entry)}
                title={entry.summary || undefined}
                type="button"
              >
                <span className="shrink-0 font-medium">{entry.label}</span>
                {entry.summary ? (
                  <span className="truncate font-mono text-[10px] text-muted-foreground">
                    {entry.summary}
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
