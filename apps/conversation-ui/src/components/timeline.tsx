"use client";

import { ChevronDown, ChevronUp, Circle, MapPin, RotateCcw } from "lucide-react";
import {
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type WheelEvent,
} from "react";
import { revealHorizontally } from "./reveal-horizontally";
import { crosshairReadout, timelineAxisTicks } from "./timeline-axis";
import { cn } from "./utils";

export interface TimelineLane {
  id: string;
  label: string;
}

export interface TimelineItem<Payload = unknown> {
  /** Drawn on the item's bar while the lanes are expanded, cut to the bar's width. */
  caption?: string;
  turnId?: string;
  toolCallId?: string;
  eventIndex?: number;
  duration?: number | null;
  end?: number | null;
  id: string;
  /** Legacy category name. Prefer laneId for new consumers. */
  kind?: string;
  label: string;
  laneId?: string;
  /** Retained for compatibility with v1 items. */
  parent?: string | null;
  payload: Payload;
  start: number;
  status?: string | null;
}

export interface TimelineMarker<Payload = unknown> {
  at: number;
  /** Shown beside the marker while it is hovered or focused. */
  detail?: string;
  icon?: ReactNode;
  id: string;
  label: string;
  payload: Payload;
  status?: string | null;
}

/** What the pointer resolves to over the plot, and that entry's rendered bar or marker glyph. */
export interface TimelineHover<Payload = unknown> {
  element: HTMLElement;
  entry: TimelineItem<Payload> | TimelineMarker<Payload>;
}

export interface TimelineProps<Payload> {
  axis?: { origin: number };
  cursor?: number | null;
  crosshair?: boolean;
  ticks?: { minSpacingPx?: number };
  expanded?: boolean;
  /** Rendered under the plot, inside the timeline's own card. */
  footer?: ReactNode;
  getFailureExcerpt?: (item: TimelineItem<Payload>) => string | null | undefined;
  items: readonly TimelineItem<Payload>[];
  label?: string;
  lanes?: readonly TimelineLane[];
  markers?: readonly TimelineMarker<Payload>[];
  onExpandedChange?: (expanded: boolean) => void;
  /**
   * Called whenever the entry the pointer resolves to over the plot changes: the item or marker
   * under the pointer, otherwise the one nearest it horizontally. Called with `null` once the
   * pointer leaves the plot.
   */
  onHover?: (hover: TimelineHover<Payload> | null) => void;
  onRangeChange?: (range: [number, number]) => void;
  onSelect?: (entry: TimelineItem<Payload> | TimelineMarker<Payload>) => void;
  range?: readonly [number, number];
  selectedId?: string | null;
}

type Range = { end: number; start: number };
type TimelineView = {
  axis: RefObject<HTMLDivElement | null>;
  /** The inset box the bars, markers and ticks are laid out across. */
  track: RefObject<HTMLDivElement | null>;
  brushStart: (clientX: number) => void;
  finishBrush: (clientX: number) => void;
  range: Range;
  reset: () => void;
  viewChanged: boolean;
  zoom: (clientX: number, deltaY: number) => void;
};
const laneColors: readonly [string, string, string, string, string, string, string] = [
  "bg-spectrum-blue",
  "bg-spectrum-green",
  "bg-spectrum-orange",
  "bg-spectrum-violet",
  "bg-spectrum-red",
  "bg-spectrum-indigo",
  "bg-spectrum-yellow",
];
const implicitLaneId = "__timeline_implicit_lane__";
// React warns of a layout effect while rendering on a server, where there is nothing to measure.
const useBeforePaintEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
/**
 * The plot's horizontal inset, a public CSS custom property the stylesheet registers with a 12px
 * initial value; the fallback holds for a consumer that renders without that stylesheet.
 */
const plotInset = "var(--timeline-plot-inset-x, 12px)";

/** Stable FNV-1a hashing makes color independent of render and item order. */
export function timelineLaneColor(laneId: string): (typeof laneColors)[number] {
  let hash = 2_166_136_261;
  for (const character of laneId) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16_777_619);
  }
  return laneColors[(hash >>> 0) % laneColors.length] ?? laneColors[0];
}

function itemLane(item: TimelineItem): string {
  return item.laneId ?? implicitLaneId;
}

function itemEnd(item: TimelineItem): number {
  if (typeof item.end === "number" && Number.isFinite(item.end)) return item.end;
  if (typeof item.duration === "number" && Number.isFinite(item.duration))
    return item.start + item.duration;
  return item.start;
}

function formatDuration(value: number): string {
  if (value < 1_000) return `${Math.round(value)} ms`;
  if (value < 60_000) return `${(value / 1_000).toFixed(1)} s`;
  return `${(value / 60_000).toFixed(1)} min`;
}

function formatTime(value: number): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? String(value) : date.toISOString();
}

function detailText<Payload>(item: TimelineItem<Payload>, failure?: string | null): string {
  const end = itemEnd(item);
  const parts = [
    item.label,
    `Lane: ${itemLane(item)}`,
    `Status: ${item.status ?? "unknown"}`,
    `Start: ${formatTime(item.start)}`,
  ];
  if (end > item.start)
    parts.push(`End: ${formatTime(end)}`, `Duration: ${formatDuration(end - item.start)}`);
  else parts.push("Duration: not recorded");
  if (item.status === "failed" && failure?.trim())
    parts.push(`Failure: ${failure.trim().slice(0, 160)}`);
  return parts.join(" · ");
}

type HoverCandidate<Payload> = {
  distance: number;
  entry: TimelineItem<Payload> | TimelineMarker<Payload>;
  key: string;
  marker: boolean;
};

const itemKey = (item: TimelineItem) => `item:${item.id}`;
const markerKey = (marker: TimelineMarker) => `marker:${marker.id}`;

/**
 * Resolves the pointer to one rendered entry and reports changes through `onHover`. An entry
 * directly under the pointer wins; otherwise the nearest in time does, and on a tie markers win
 * over the marker row (where their glyphs sit) and bars win everywhere else.
 */
function useTimelineHover<Payload>(
  items: readonly TimelineItem<Payload>[],
  markers: readonly TimelineMarker<Payload>[],
  range: Range,
  onHover: ((hover: TimelineHover<Payload> | null) => void) | undefined,
) {
  const elements = useRef(new Map<string, HTMLElement>());
  const resolvedKey = useRef<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const register = useCallback((key: string, element: HTMLElement | null) => {
    if (element) elements.current.set(key, element);
    else elements.current.delete(key);
  }, []);
  const report = (key: string | null, entry: TimelineHover<Payload>["entry"] | null) => {
    if (key === resolvedKey.current) return;
    resolvedKey.current = key;
    setHoveredKey(key);
    const element = key === null ? undefined : elements.current.get(key);
    onHover?.(entry && element ? { element, entry } : null);
  };
  const resolve = (time: number, target: EventTarget, inMarkerRow: boolean) => {
    const candidates: HoverCandidate<Payload>[] = [
      ...items.flatMap((item) => {
        const end = itemEnd(item);
        if (end < range.start || item.start > range.end) return [];
        const distance = time < item.start ? item.start - time : time > end ? time - end : 0;
        return [{ distance, entry: item, key: itemKey(item), marker: false }];
      }),
      ...markers.flatMap((marker) =>
        marker.at < range.start || marker.at > range.end
          ? []
          : [
              {
                distance: Math.abs(marker.at - time),
                entry: marker,
                key: markerKey(marker),
                marker: true,
              },
            ],
      ),
    ];
    const under =
      target instanceof Element ? target.closest<HTMLElement>("[data-timeline-entry]") : null;
    const direct = candidates.find((candidate) => elements.current.get(candidate.key) === under);
    const nearest = candidates.reduce<HoverCandidate<Payload> | null>((best, candidate) => {
      if (!best || candidate.distance < best.distance) return candidate;
      if (
        candidate.distance === best.distance &&
        candidate.marker === inMarkerRow &&
        best.marker !== inMarkerRow
      )
        return candidate;
      return best;
    }, null);
    const chosen = direct ?? nearest;
    report(chosen?.key ?? null, chosen?.entry ?? null);
  };
  return { hoveredKey, leave: () => report(null, null), register, resolve };
}

function useTimelineView(
  fullRange: Range,
  controlledRange: readonly [number, number] | undefined,
  onRangeChange: ((range: [number, number]) => void) | undefined,
): TimelineView {
  const [view, setView] = useState<Range | null>(null);
  const [brushOrigin, setBrushOrigin] = useState<number | null>(null);
  const axis = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const controlled =
    controlledRange && controlledRange[1] > controlledRange[0]
      ? { end: controlledRange[1], start: controlledRange[0] }
      : null;
  const range = controlled ?? view ?? fullRange;
  const rangeDuration = Math.max(1, range.end - range.start);
  const change = (next: Range) => {
    onRangeChange?.([next.start, next.end]);
    if (!controlledRange) setView(next);
  };
  const coordinate = (clientX: number) => {
    const bounds = track.current?.getBoundingClientRect();
    const width = bounds?.width || 1_000;
    return (
      range.start +
      Math.min(1, Math.max(0, (clientX - (bounds?.left ?? 0)) / width)) * rangeDuration
    );
  };

  return {
    axis,
    brushStart: (clientX) => setBrushOrigin(coordinate(clientX)),
    finishBrush: (clientX) => {
      if (brushOrigin === null) return;
      const end = coordinate(clientX);
      if (Math.abs(end - brushOrigin) >= rangeDuration * 0.02)
        change({ end: Math.max(end, brushOrigin), start: Math.min(end, brushOrigin) });
      setBrushOrigin(null);
    },
    range,
    track,
    reset: () => {
      onRangeChange?.([fullRange.start, fullRange.end]);
      if (!controlledRange) setView(null);
    },
    viewChanged: range.start !== fullRange.start || range.end !== fullRange.end,
    zoom: (clientX, deltaY) => {
      const anchor = coordinate(clientX);
      const factor = deltaY < 0 ? 0.75 : 1.25;
      const fullDuration = Math.max(1, fullRange.end - fullRange.start);
      const nextDuration = Math.min(
        fullDuration,
        Math.max(fullDuration / 100, rangeDuration * factor),
      );
      const ratio = (anchor - range.start) / rangeDuration;
      let start = anchor - nextDuration * ratio;
      start = Math.max(fullRange.start, Math.min(start, fullRange.end - nextDuration));
      change({ end: start + nextDuration, start });
    },
  };
}

export function Timeline<Payload>({
  axis: axisOptions,
  cursor,
  crosshair = true,
  ticks,
  expanded = false,
  footer,
  getFailureExcerpt,
  items,
  label = "Timeline",
  lanes,
  markers = [],
  onExpandedChange,
  onHover,
  onRangeChange,
  onSelect,
  range: controlledRange,
  selectedId,
}: TimelineProps<Payload>) {
  const instanceId = useId();
  const [plotWidth, setPlotWidth] = useState(1_000);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const validItems = useMemo(() => items.filter((item) => Number.isFinite(item.start)), [items]);
  const validMarkers = useMemo(
    () => markers.filter((marker) => Number.isFinite(marker.at)),
    [markers],
  );
  const renderedLanes = useMemo<TimelineLane[]>(() => {
    if (lanes) return [...lanes];
    const ids = [...new Set(validItems.map(itemLane))];
    return ids.map((id) => ({ id, label: id === implicitLaneId ? "Events" : id }));
  }, [lanes, validItems]);
  const fullRange = useMemo<Range>(() => {
    const times = [
      ...validItems.flatMap((item) => [item.start, itemEnd(item)]),
      ...validMarkers.map((marker) => marker.at),
    ];
    if (times.length === 0) return { end: 1, start: 0 };
    const start = Math.min(...times);
    const rawEnd = Math.max(...times);
    return { end: rawEnd > start ? rawEnd : start + 1, start };
  }, [validItems, validMarkers]);
  const timelineView = useTimelineView(fullRange, controlledRange, onRangeChange);
  const { axis, range, track } = timelineView;
  const hover = useTimelineHover(validItems, validMarkers, range, onHover);
  const hasEvents = validItems.length > 0 || validMarkers.length > 0;
  // Measured before paint, so no frame lays the axis out for the 1,000px default: a tick placed
  // for that width overshoots the real track's edge once its percentage is applied to it.
  useBeforePaintEffect(() => {
    if (!hasEvents) return;
    const element = track.current;
    if (!element) return;
    const measure = () => setPlotWidth(element.getBoundingClientRect().width || 1_000);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [track, hasEvents]);
  useEffect(() => {
    const plot = axis.current;
    const selected = selectedId ? plot?.querySelector('[data-selected="true"]') : null;
    if (plot && selected) revealHorizontally(selected, plot);
  }, [axis, selectedId]);
  const rangeDuration = Math.max(1, range.end - range.start);
  const position = (value: number) => ((value - range.start) / rangeDuration) * 100;
  const rows = expanded ? renderedLanes : [{ id: "overlay", label: "All events" }];
  const origin = axisOptions?.origin ?? fullRange.start;

  const spacing = ticks?.minSpacingPx;
  const minSpacingPx =
    spacing !== undefined && Number.isFinite(spacing) && spacing > 0 ? spacing : 0;
  const axisTicks = useMemo(
    () =>
      timelineAxisTicks({
        minSpacingPx,
        origin,
        range: { end: range.end, start: range.start },
        width: plotWidth,
      }),
    [minSpacingPx, origin, plotWidth, range.end, range.start],
  );
  const hoverTime = hoverRatio === null ? null : range.start + hoverRatio * rangeDuration;
  const readout =
    hoverTime === null ? null : crosshairReadout(hoverTime, origin, rangeDuration / plotWidth);

  const renderItem = (item: TimelineItem<Payload>) => {
    const end = itemEnd(item);
    if (end < range.start || item.start > range.end) return null;
    const left = Math.max(0, position(Math.max(item.start, range.start)));
    const width = Math.max(0.8, position(Math.min(end, range.end)) - left);
    const point = end <= item.start;
    const tooltipId = `timeline-detail-${instanceId}-${item.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    const color = timelineLaneColor(itemLane(item));
    return (
      <div className="absolute inset-y-0" key={item.id} style={{ left: `${left}%` }}>
        <button
          aria-describedby={tooltipId}
          aria-label={`${item.label}, ${point ? "point event" : "span"}`}
          aria-pressed={selectedId === item.id}
          aria-current={selectedId === item.id ? "true" : undefined}
          data-turn-id={item.turnId}
          data-tool-call-id={item.toolCallId}
          data-event-index={item.eventIndex}
          data-timeline-entry=""
          data-timeline-hovered={hover.hoveredKey === itemKey(item) ? "true" : undefined}
          className={cn(
            "absolute top-0 h-5 border-2 border-card shadow-sm hover:opacity-80 focus-visible:z-20",
            point ? "w-5 -translate-x-1/2 rounded-full" : "min-w-1 rounded-md",
            selectedId === item.id && "ring-2 ring-foreground ring-offset-1",
            color,
          )}
          data-lane-color={color}
          data-selected={selectedId === item.id ? "true" : "false"}
          data-timeline-shape={point ? "point" : "span"}
          onBlur={() => setActive(null)}
          onClick={(event) => {
            event.stopPropagation();
            setActive(item.id);
            onSelect?.(item);
          }}
          onFocus={() => setActive(item.id)}
          onMouseEnter={() => setActive(item.id)}
          onMouseLeave={() => setActive(null)}
          ref={(element) => hover.register(itemKey(item), element)}
          style={{ width: point ? undefined : `${width}cqw` }}
          type="button"
        >
          {point ? (
            <Circle aria-hidden="true" className="m-auto size-2 fill-current text-white" />
          ) : expanded && item.caption ? (
            <span className="block overflow-hidden">
              <span className="block w-fit max-w-full truncate rounded-sm bg-card px-1 text-[10px] leading-4 text-card-foreground">
                {item.caption}
              </span>
            </span>
          ) : null}
        </button>
        <span
          className={cn(
            "pointer-events-none absolute z-30 w-80 rounded-md bg-popover px-2.5 py-2 text-[10px] text-popover-foreground shadow-lg",
            active === item.id ? "block" : "sr-only",
          )}
          id={tooltipId}
          role={active === item.id ? "tooltip" : undefined}
          style={{ top: "1.4rem" }}
        >
          {detailText(item, getFailureExcerpt?.(item))}
        </span>
      </div>
    );
  };

  return (
    <section aria-label={label} className="timeline rounded-xl border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div aria-label="Timeline legend" className="flex flex-wrap gap-3" role="list">
          {renderedLanes.map((lane) => (
            <span
              className="flex items-center gap-1.5 text-[10px] text-muted-foreground"
              key={lane.id}
              role="listitem"
            >
              <span
                aria-hidden="true"
                className={cn("size-2 rounded-full", timelineLaneColor(lane.id))}
              />
              {lane.label}
            </span>
          ))}
        </div>
        <div className="flex gap-1">
          <button
            aria-label={expanded ? "Collapse timeline" : "Expand timeline"}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] text-muted-foreground hover:bg-muted"
            onClick={() => onExpandedChange?.(!expanded)}
            type="button"
          >
            {expanded ? (
              <ChevronUp aria-hidden="true" className="size-3" />
            ) : (
              <ChevronDown aria-hidden="true" className="size-3" />
            )}
            {expanded ? "Collapse" : "Expand"}
          </button>
          <button
            aria-label="Reset timeline zoom"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] text-muted-foreground hover:bg-muted disabled:opacity-40"
            disabled={!timelineView.viewChanged}
            onClick={timelineView.reset}
            type="button"
          >
            <RotateCcw aria-hidden="true" className="size-3" /> Reset zoom
          </button>
        </div>
      </div>
      {validItems.length === 0 && validMarkers.length === 0 ? (
        <p className="m-0 text-xs text-muted-foreground">No timeline events recorded.</p>
      ) : (
        <div
          aria-label="Timeline plot. Scroll to zoom or drag to select a range."
          className="relative touch-none select-none overflow-hidden rounded-lg border bg-muted/40 pb-3 pt-7"
          onPointerMove={(event) => {
            // Ratios are of the inset track, which the bars, the axis and the crosshair share.
            const bounds = (track.current ?? event.currentTarget).getBoundingClientRect();
            const ratio = Math.min(
              1,
              Math.max(0, (event.clientX - bounds.left) / (bounds.width || 1_000)),
            );
            setHoverRatio(ratio);
            const gridTop = bounds.top;
            hover.resolve(
              range.start + ratio * rangeDuration,
              event.target,
              event.clientY < gridTop,
            );
          }}
          onPointerLeave={() => {
            setHoverRatio(null);
            hover.leave();
          }}
          onPointerDown={(event: PointerEvent<HTMLDivElement>) =>
            timelineView.brushStart(event.clientX)
          }
          onPointerUp={(event: PointerEvent<HTMLDivElement>) =>
            timelineView.finishBrush(event.clientX)
          }
          onWheel={(event: WheelEvent<HTMLDivElement>) => {
            event.preventDefault();
            timelineView.zoom(event.clientX, event.deltaY);
          }}
          ref={axis}
          style={{ paddingInline: plotInset }}
        >
          {crosshair && readout !== null ? (
            <div
              aria-label="Timeline crosshair"
              className="pointer-events-none absolute inset-y-0 z-30 w-0.5 -translate-x-1/2 bg-foreground shadow-[0_0_0_1px_var(--card)]"
              style={{
                left: `calc(${plotInset} + ${hoverRatio ?? 0} * (100% - 2 * ${plotInset}))`,
              }}
            >
              <span
                className="absolute top-0 flex flex-col items-center whitespace-nowrap rounded-sm border bg-popover px-1 text-[10px] leading-3 text-popover-foreground shadow-sm"
                style={{ transform: (hoverRatio ?? 0) > 0.5 ? "translateX(-100%)" : undefined }}
              >
                <span>{readout.clock}</span>
                <span>{readout.offset}</span>
              </span>
            </div>
          ) : null}
          <div className="relative grid gap-2" ref={track} style={{ containerType: "inline-size" }}>
            {rows.map((lane) => (
              <div
                className="relative h-6 border-b border-border/60"
                data-lane-id={lane.id}
                data-testid="timeline-lane"
                key={lane.id}
              >
                {expanded ? <span className="sr-only">{lane.label}</span> : null}
                {(expanded
                  ? validItems.filter((item) => itemLane(item) === lane.id)
                  : validItems
                ).map(renderItem)}
              </div>
            ))}
            {validMarkers.map((marker) => {
              if (marker.at < range.start || marker.at > range.end) return null;
              const detailId = `timeline-detail-${instanceId}-marker-${marker.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
              const activeMarker = active === markerKey(marker);
              return (
                <div
                  className={cn(
                    "pointer-events-none absolute inset-y-0 z-20",
                    activeMarker && "z-40",
                  )}
                  key={marker.id}
                  style={{ left: `${position(marker.at)}%` }}
                >
                  <span
                    className="absolute inset-y-0 w-px bg-foreground/60"
                    data-testid="timeline-marker-line"
                  />
                  <button
                    aria-describedby={marker.detail ? detailId : undefined}
                    aria-label={`${marker.label}, marker`}
                    aria-pressed={selectedId === marker.id}
                    className={cn(
                      "pointer-events-auto absolute bottom-full left-1/2 mb-1 flex size-5 -translate-x-1/2 items-center justify-center rounded-full bg-card text-foreground shadow",
                      selectedId === marker.id && "ring-2 ring-foreground",
                    )}
                    data-selected={selectedId === marker.id ? "true" : "false"}
                    data-timeline-entry=""
                    data-timeline-hovered={
                      hover.hoveredKey === markerKey(marker) ? "true" : undefined
                    }
                    onBlur={() => setActive(null)}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelect?.(marker);
                    }}
                    onFocus={() => setActive(markerKey(marker))}
                    onMouseEnter={() => setActive(markerKey(marker))}
                    onMouseLeave={() => setActive(null)}
                    ref={(element) => hover.register(markerKey(marker), element)}
                    type="button"
                  >
                    {marker.icon ?? <MapPin aria-hidden="true" className="size-3" />}
                  </button>
                  {marker.detail ? (
                    <span
                      className={cn(
                        "absolute top-1 w-64 rounded-md bg-popover px-2.5 py-2 text-[10px] text-popover-foreground shadow-lg [overflow-wrap:anywhere]",
                        activeMarker ? "block" : "sr-only",
                        position(marker.at) > 50 ? "right-1" : "left-1",
                      )}
                      id={detailId}
                      role={activeMarker ? "tooltip" : undefined}
                    >
                      {marker.detail}
                    </span>
                  ) : null}
                </div>
              );
            })}
            {typeof cursor === "number" &&
            Number.isFinite(cursor) &&
            cursor >= range.start &&
            cursor <= range.end ? (
              <span
                aria-label="Timeline cursor"
                className="pointer-events-none absolute inset-y-0 z-10 w-px bg-primary"
                data-testid="timeline-cursor"
                style={{ left: `${position(cursor)}%` }}
              />
            ) : null}
          </div>
          <ol
            aria-label="Timeline axis"
            className="relative m-0 mt-2 h-6 list-none p-0 font-mono text-[9px] leading-3 text-subtle"
            data-testid="timeline-axis"
            data-timeline-axis
          >
            {axisTicks.map((tick) => (
              <li
                className="absolute top-0 flex flex-col items-center whitespace-nowrap"
                data-tick-time={tick.value}
                key={tick.value}
                style={
                  tick.alignment === "start"
                    ? { left: 0 }
                    : tick.alignment === "end"
                      ? { right: 0 }
                      : { left: `${position(tick.value)}%`, transform: "translateX(-50%)" }
                }
              >
                <span>{tick.clock}</span>
                <span>{tick.offset}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {footer}
    </section>
  );
}
