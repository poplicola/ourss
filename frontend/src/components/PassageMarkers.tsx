import { useLayoutEffect, useEffect, useState, type RefObject } from 'react';

export interface PassageMarker {
  id: string;     // the comment thread
  range: Range;   // the passage it is about
  count: number;  // the comment plus its replies
}

interface PassageMarkersProps {
  markers: PassageMarker[];
  // The positioned box the markers hang off (the reading column)
  containerRef: RefObject<HTMLElement | null>;
  onOpen: (threadIds: string[]) => void;
}

interface PlacedMarker {
  top: number;
  ids: string[];
  count: number;
}

// Passages that start within this many pixels of each other share one marker.
const SAME_LINE_PX = 12;

/**
 * On a screen with no room for margin notes, a small count sits in the right
 * gutter beside each commented passage. Tapping it opens those comments.
 */
export default function PassageMarkers({ markers, containerRef, onOpen }: PassageMarkersProps) {
  const [placed, setPlaced] = useState<PlacedMarker[]>([]);
  const [, setLayoutTick] = useState(0);

  // Images loading and window resizes move the passages; lay out again when they do.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const relayout = () => setLayoutTick((n) => n + 1);
    const observer = new ResizeObserver(relayout);
    observer.observe(container);
    window.addEventListener('resize', relayout);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', relayout);
    };
  }, [containerRef]);

  // Runs after every render; only sets state when a position actually changed.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const containerTop = container.getBoundingClientRect().top;

    const wanted = markers
      .map((marker) => {
        const firstLine = marker.range.getClientRects()[0] ?? marker.range.getBoundingClientRect();
        return { id: marker.id, count: marker.count, top: Math.round(firstLine.top - containerTop) };
      })
      .sort((a, b) => a.top - b.top);

    const next: PlacedMarker[] = [];
    for (const item of wanted) {
      const last = next[next.length - 1];
      if (last && item.top - last.top < SAME_LINE_PX) {
        last.ids.push(item.id);
        last.count += item.count;
      } else {
        next.push({ top: item.top, ids: [item.id], count: item.count });
      }
    }

    const same = next.length === placed.length
      && next.every((item, i) => item.top === placed[i].top && item.count === placed[i].count && item.ids.join() === placed[i].ids.join());
    if (!same) setPlaced(next);
  });

  if (markers.length === 0) return null;

  return (
    <>
      {placed.map((marker) => (
        <button
          key={marker.ids.join('-')}
          type="button"
          className="passage-marker"
          style={{ top: marker.top }}
          onClick={() => onOpen(marker.ids)}
          aria-label={marker.count === 1 ? 'Read 1 comment on this passage' : `Read ${marker.count} comments on this passage`}
        >
          <span>{marker.count}</span>
        </button>
      ))}
    </>
  );
}
