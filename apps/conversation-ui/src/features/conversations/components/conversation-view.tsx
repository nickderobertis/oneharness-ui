"use client";

import { ArrowLeft } from "lucide-react";
import { memo, type ReactNode, useCallback, useEffect, useMemo, useRef } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { usePinnedOffset } from "../hooks/use-focus-placement";
import { useInfiniteScroll } from "../hooks/use-infinite-scroll";
import { useTimelineScrollSync } from "../hooks/use-timeline-scroll-sync";
import type { Conversation, ConversationFocus, FileChangeSummary } from "../presentational-types";
import { ConversationTimeline } from "./conversation-timeline-view";
import { ReplyForm } from "./reply-form";
import { StatusBadge } from "./status-badge";
import { TurnCard } from "./turn-card";

/** Only the focused turn's props change with `focus`, so the other turns skip re-rendering. */
const MemoizedTurnCard = memo(TurnCard);

function ConversationTitle({ name }: { name: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <h1
      className="my-1 text-xl font-semibold tracking-[-.025em] focus:outline-none"
      ref={title}
      tabIndex={-1}
    >
      {name}
    </h1>
  );
}

/** The timeline pinned over the turns; it renders before them so focus placement clears it. */
function PinnedTimeline({ children }: { children: ReactNode }) {
  const pinned = useRef<HTMLDivElement>(null);
  usePinnedOffset(pinned);
  return (
    <div
      className="sticky top-0 z-1 mx-auto mb-8 max-w-[850px] bg-background/95 py-2 backdrop-blur"
      ref={pinned}
    >
      {children}
    </div>
  );
}

function LiveIndicator() {
  return (
    <p
      aria-label="Live updates on"
      className="m-0 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[.13em] text-primary"
      role="status"
    >
      <span aria-hidden="true" className="size-1.5 animate-pulse rounded-full bg-primary" />
      Live
    </p>
  );
}

export function ConversationView({
  conversation,
  continueError,
  focus,
  hasMoreTurns,
  live = false,
  loadMoreTurnsError,
  loadingMoreTurns,
  onContinue,
  onBack,
  onLoadMoreTurns,
  onOpenFileChange,
  pending,
  totalTurnCount,
}: {
  conversation: Conversation;
  continueError: Error | null;
  focus?: ConversationFocus;
  hasMoreTurns: boolean;
  live?: boolean;
  loadMoreTurnsError: Error | null;
  loadingMoreTurns: boolean;
  onContinue: (message: string) => Promise<void>;
  onBack: () => void;
  onLoadMoreTurns: () => Promise<unknown>;
  /** Called with a file change selected in the timeline, which then scrolls nowhere itself. */
  onOpenFileChange?: (change: FileChangeSummary) => void;
  pending: boolean;
  totalTurnCount: number;
}) {
  const state = pending ? "running" : conversation.state;
  const infiniteScroll = useInfiniteScroll({
    automatic: loadMoreTurnsError === null,
    hasMore: hasMoreTurns,
    loadedCount: conversation.turns.length,
    loading: loadingMoreTurns,
    onLoadMore: onLoadMoreTurns,
  });
  const scrollEntries = useMemo(
    () =>
      conversation.turns.flatMap((turn) => {
        const time = Date.parse(turn.startedAt ?? turn.timestamp);
        return Number.isFinite(time) ? [{ id: turn.id, time }] : [];
      }),
    [conversation.turns],
  );
  const scrollSync = useTimelineScrollSync(scrollEntries);
  const setScrollContainer = useCallback(
    (element: HTMLElement | null) => {
      infiniteScroll.rootRef.current = element;
      scrollSync.containerRef(element);
    },
    [infiniteScroll.rootRef, scrollSync.containerRef],
  );
  return (
    <main className="grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden max-[680px]:h-[100dvh]">
      <header className="relative z-2 flex min-h-[86px] items-center justify-between gap-3 border-b bg-background/90 px-[clamp(16px,5vw,70px)] py-3.5 backdrop-blur max-[680px]:sticky max-[680px]:top-0">
        <Button
          aria-label="Back to conversations"
          className="hidden shrink-0 max-[680px]:inline-flex"
          onClick={onBack}
          size="icon"
          type="button"
          variant="ghost"
        >
          <ArrowLeft />
        </Button>
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[10px] font-bold uppercase tracking-[.13em] text-primary">
            {conversation.harnesses.join(" · ")}
          </p>
          <ConversationTitle key={conversation.id} name={conversation.name} />
          <p
            className="m-0 max-w-[50vw] truncate font-mono text-[10px] text-subtle max-[680px]:max-w-full"
            title={conversation.project}
          >
            {conversation.project}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <StatusBadge state={state} />
          {live ? <LiveIndicator /> : null}
        </div>
      </header>
      <section
        aria-busy={loadingMoreTurns}
        aria-label="Conversation turns"
        className="min-h-0 overflow-y-auto px-[clamp(16px,7vw,94px)] pb-14 pt-9"
        ref={setScrollContainer}
      >
        <PinnedTimeline>
          <ConversationTimeline
            {...(scrollSync.cursor === undefined ? {} : { cursor: scrollSync.cursor })}
            {...(focus ? { focus } : {})}
            {...(onOpenFileChange ? { onOpenFileChange } : {})}
            onSelectTurn={scrollSync.scrollTo}
            turns={conversation.turns}
          />
        </PinnedTimeline>
        <p
          aria-label={`${conversation.turns.length} of ${totalTurnCount} turns loaded`}
          className="mx-auto mb-5 max-w-[850px] text-right text-[10px] text-subtle"
          role="status"
        >
          {conversation.turns.length < totalTurnCount
            ? `${conversation.turns.length} of ${totalTurnCount}`
            : conversation.turns.length}
        </p>
        {conversation.turns.map((turn) => (
          <div key={turn.id} ref={(element) => scrollSync.register(turn.id, element)}>
            <MemoizedTurnCard {...(focus?.turnId === turn.id ? { focus } : {})} turn={turn} />
          </div>
        ))}
        <div className="mx-auto max-w-[850px] text-center">
          {hasMoreTurns ? (
            <Button
              className="mt-3.5"
              disabled={loadingMoreTurns}
              onClick={infiniteScroll.loadMore}
              type="button"
              variant="secondary"
            >
              {loadingMoreTurns
                ? "Loading more turns…"
                : loadMoreTurnsError
                  ? "Retry loading turns"
                  : "Load more turns"}
            </Button>
          ) : (
            <p
              aria-label={`All ${totalTurnCount} turns loaded`}
              className="mt-3.5 text-center text-[11px] text-subtle"
              role="status"
            >
              All {totalTurnCount} turns loaded
            </p>
          )}
          {loadMoreTurnsError ? (
            <p
              className="mx-auto mt-3.5 max-w-md text-center text-[11px] text-destructive"
              role="alert"
            >
              Couldn’t load more turns. {loadMoreTurnsError.message}
            </p>
          ) : null}
          <div
            aria-hidden="true"
            className="pagination__sentinel"
            ref={infiniteScroll.sentinelRef}
          />
        </div>
      </section>
      <footer className="bg-gradient-to-b from-transparent via-background to-background px-[clamp(16px,7vw,94px)] pb-[max(1rem,env(safe-area-inset-bottom))] pt-6">
        {conversation.canContinue ? (
          <ReplyForm error={continueError} onSubmit={onContinue} pending={pending} />
        ) : (
          <Alert className="mx-auto max-w-[850px] bg-card" role="note">
            <AlertTitle>This session can’t be continued.</AlertTitle>
            <AlertDescription>
              The harness did not save an eligible native session handle.
            </AlertDescription>
          </Alert>
        )}
      </footer>
    </main>
  );
}
