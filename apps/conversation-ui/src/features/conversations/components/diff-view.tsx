"use client";

import { ChevronRight, FileMinus, FilePen, FilePlus, FileSymlink, Info } from "lucide-react";
import { useCallback, useId } from "react";
import { cn } from "@/components/utils";
import type { DiffSection } from "../diff-sections";
import { fileCount } from "../file-change-text";
import { useDiffFiles } from "../hooks/use-diff-files";
import type { FileChange, FileChangeSummary } from "../presentational-types";
import { DiffLines } from "./diff-lines";
import { LineCounts } from "./line-counts";

export interface DiffViewProps {
  change: FileChangeSummary;
  /** The change as a unified diff, or `null` to show the list of files alone. */
  patch: string | null;
}

/** Rows drawn before anything is measured, shared among the first files. */
const firstRenderRows = 60;

const statusLooks: Readonly<Record<string, { icon: typeof FilePen; tone: string }>> = {
  added: { icon: FilePlus, tone: "text-success" },
  deleted: { icon: FileMinus, tone: "text-destructive" },
  removed: { icon: FileMinus, tone: "text-destructive" },
  renamed: { icon: FileSymlink, tone: "text-info" },
};

function FileStatus({ status }: { status: string }) {
  const look = Object.hasOwn(statusLooks, status) ? statusLooks[status] : undefined;
  const StatusIcon = look?.icon ?? FilePen;
  return (
    <span className={cn("flex shrink-0 items-center gap-1", look?.tone ?? "text-muted-foreground")}>
      <StatusIcon aria-hidden="true" className="size-3.5" />
      {status}
    </span>
  );
}

function FilePath({ file }: { file: FileChange }) {
  return (
    <span className="min-w-0 font-mono [overflow-wrap:anywhere]">
      {file.oldPath && file.oldPath !== file.path ? (
        <>
          <span className="text-muted-foreground">{file.oldPath}</span>
          <span aria-hidden="true"> → </span>
          <span className="sr-only"> to </span>
        </>
      ) : null}
      {file.path}
    </span>
  );
}

function FileRow({ file }: { file: FileChange }) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <FilePath file={file} />
      </span>
      <FileStatus status={file.status} />
      <LineCounts added={file.added} removed={file.removed} />
    </>
  );
}

const fileRowClassName = "flex w-full min-w-0 items-start gap-3 px-3 py-1.5 text-left text-xs";

function FileList({
  change,
  files,
  onShow,
}: {
  change: FileChangeSummary;
  files: readonly FileChange[];
  onShow: ((index: number) => void) | null;
}) {
  const unlisted = change.filesTotal - files.length;
  return (
    <>
      <ul
        aria-label="Changed files"
        className={cn("m-0 list-none p-0 py-1", onShow && "max-h-60 overflow-y-auto")}
      >
        {files.map((file, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list never reorders, and a caller may give one path twice.
          <li key={index}>
            {onShow ? (
              <button
                className={cn(fileRowClassName, "hover:bg-accent hover:text-accent-foreground")}
                onClick={() => onShow(index)}
                type="button"
              >
                <FileRow file={file} />
              </button>
            ) : (
              <div className={fileRowClassName}>
                <FileRow file={file} />
              </div>
            )}
            {!onShow && file.omitted ? (
              <p className="m-0 px-3 pb-1.5 text-xs text-muted-foreground">{file.omitted}</p>
            ) : null}
          </li>
        ))}
      </ul>
      {unlisted > 0 ? (
        <p className="m-0 px-3 pb-2 text-xs text-muted-foreground">
          and {unlisted} more not listed
        </p>
      ) : null}
    </>
  );
}

function ChangeHeader({ change }: { change: FileChangeSummary }) {
  const time = change.at ? new Date(change.at) : null;
  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2 text-xs">
      <span className="font-semibold">{fileCount(change.filesTotal)} changed</span>
      <LineCounts added={change.added} removed={change.removed} />
      {change.during ? (
        <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
          during <span className="font-mono">{change.during}</span>
        </span>
      ) : null}
      {time && !Number.isNaN(time.valueOf()) ? (
        <time className="text-muted-foreground tabular-nums" dateTime={time.toISOString()}>
          {time.toISOString().replace("T", " ").replace(/\..*/, " UTC")}
        </time>
      ) : null}
    </header>
  );
}

function Note({ children }: { children: string }) {
  return (
    <p className="m-0 flex items-start gap-2 px-3 py-2.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
      <Info aria-hidden="true" className="mt-px size-3.5 shrink-0" />
      {children}
    </p>
  );
}

function FileSection({
  folded,
  index,
  initialRows,
  onToggle,
  register,
  section,
}: {
  folded: boolean;
  index: number;
  initialRows: number;
  onToggle: () => void;
  register: ReturnType<typeof useDiffFiles>["register"];
  section: DiffSection;
}) {
  const bodyId = useId();
  const setElement = useCallback(
    (element: HTMLElement | null) => {
      const toggle = element?.querySelector<HTMLElement>("button");
      register(index, element && toggle ? { section: element, toggle } : null);
    },
    [index, register],
  );
  return (
    <section
      aria-label={section.file.path}
      className="rounded-lg border bg-card text-card-foreground"
      ref={setElement}
    >
      <h3
        className={cn(
          "sticky top-0 z-2 m-0 rounded-t-lg bg-card font-normal",
          folded ? "rounded-b-lg" : "border-b",
        )}
      >
        <button
          aria-controls={folded ? undefined : bodyId}
          aria-expanded={!folded}
          className={cn(
            fileRowClassName,
            "rounded-t-lg py-2 hover:bg-accent",
            folded && "rounded-b-lg",
          )}
          onClick={onToggle}
          type="button"
        >
          <ChevronRight
            aria-hidden="true"
            className={cn("mt-px size-3.5 shrink-0", !folded && "rotate-90")}
          />
          <FileRow file={section.file} />
        </button>
      </h3>
      {folded ? null : (
        <div id={bodyId}>
          {section.note ? <Note>{section.note}</Note> : null}
          {section.rows.length > 0 ? (
            <DiffLines initialRows={initialRows} section={section} />
          ) : null}
        </div>
      )}
    </section>
  );
}

/**
 * The full view of one change: its files with their counts, then each file's lines. It scrolls
 * with whatever ancestor scrolls it, and draws only the lines near the screen.
 */
export function DiffView({ change, patch }: DiffViewProps) {
  const { isFolded, register, sections, show, toggle } = useDiffFiles(change, patch);
  // Files it named would each say why they show no lines; a patch that named none says so here.
  const unreadable = Boolean(patch?.trim()) && sections?.length === 0;
  let rowsLeft = firstRenderRows;
  return (
    <section aria-label="File changes" className="isolate grid min-w-0 gap-3">
      <div className="min-w-0 rounded-lg border bg-card text-card-foreground">
        <ChangeHeader change={change} />
        {change.unavailable ? <Note>{change.unavailable}</Note> : null}
        {unreadable ? <Note>This patch could not be read as a unified diff.</Note> : null}
        <FileList
          change={change}
          files={sections?.map((section) => section.file) ?? change.files}
          onShow={sections ? show : null}
        />
      </div>
      {sections?.map((section, index) => {
        const initialRows = Math.min(rowsLeft, section.rows.length);
        rowsLeft -= initialRows;
        return (
          <FileSection
            folded={isFolded(index)}
            index={index}
            initialRows={initialRows}
            // biome-ignore lint/suspicious/noArrayIndexKey: files keep their place, and a caller may give one path twice.
            key={index}
            onToggle={() => toggle(index)}
            register={register}
            section={section}
          />
        );
      })}
    </section>
  );
}
