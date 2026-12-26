import { useLayoutEffect, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

export interface MarginNote {
  id: string;
  range: Range;      // the passage this note is about
  node: ReactNode;   // what to show
}

interface MarginNotesProps {
  notes: MarginNote[];
  // The positioned box the notes hang off (the reading column)
  containerRef: RefObject<HTMLElement | null>;
  onHover: (range: Range | null) => void;
}

const NOTE_GAP_PX = 12;

/**
 * Comments in the right margin, each level with the passage it is about.
 * Two notes about nearby passages stack instead of overlapping.
 */
export default function MarginNotes({ notes, containerRef, onHover }: MarginNotesProps) {
  const noteEls = useRef<Record<string, HTMLDivElement | null>>({});
  const [tops, setTops] = useState<Record<string, number>>({});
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

    const wanted = notes
      .map((note) => ({ id: note.id, top: note.range.getBoundingClientRect().top - containerTop }))
      .sort((a, b) => a.top - b.top);

    const next: Record<string, number> = {};
    let previousBottom = -Infinity;
    for (const item of wanted) {
      const top = Math.round(Math.max(item.top, previousBottom + NOTE_GAP_PX));
      next[item.id] = top;
      previousBottom = top + (noteEls.current[item.id]?.offsetHeight ?? 0);
    }

    const changed = Object.keys(next).length !== Object.keys(tops).length
      || Object.keys(next).some((id) => next[id] !== tops[id]);
    if (changed) setTops(next);
  });

  if (notes.length === 0) return null;

  return (
    <aside className="margin-notes" aria-label="Comments on passages">
      {notes.map((note) => (
        <div
          key={note.id}
          ref={(el) => { noteEls.current[note.id] = el; }}
          className="margin-note"
          style={{ top: tops[note.id] ?? 0, visibility: note.id in tops ? 'visible' : 'hidden' }}
          onMouseEnter={() => onHover(note.range)}
          onMouseLeave={() => onHover(null)}
        >
          {note.node}
        </div>
      ))}
    </aside>
  );
}
