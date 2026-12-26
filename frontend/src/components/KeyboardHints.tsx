import { useState, useEffect } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

interface KeyboardHintsProps {
  onOpenShortcuts: () => void;
}

const HINTS_EXPANDED_KEY = 'ourss-keyboard-hints-expanded';

export default function KeyboardHints({ onOpenShortcuts }: KeyboardHintsProps) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    try {
      setExpanded(localStorage.getItem(HINTS_EXPANDED_KEY) === 'true');
    } catch {
      setExpanded(false);
    }
  }, []);

  function setExpandedState(next: boolean) {
    setExpanded(next);
    try {
      localStorage.setItem(HINTS_EXPANDED_KEY, String(next));
    } catch {
      // Ignore storage errors in private mode
    }
  }

  if (!expanded) {
    return (
      <div
        className="fixed bottom-3 right-4 z-20 hidden lg:inline-flex items-stretch"
        style={{ backgroundColor: 'color-mix(in srgb, var(--paper) 95%, transparent)' }}
      >
        <button
          type="button"
          onClick={onOpenShortcuts}
          className="inline-flex items-center gap-1.5 border border-edge-subtle px-2.5 py-1 kicker text-ink-muted hover:border-edge hover:text-ink hover:bg-surface-sunken transition-colors"
          title="Keyboard shortcuts (?)"
          aria-label="Open keyboard shortcuts"
        >
          <span className="font-mono text-[11px] font-semibold text-ink-secondary">?</span>
          <span>Shortcuts</span>
        </button>
        <button
          type="button"
          onClick={() => setExpandedState(true)}
          className="inline-flex items-center justify-center border-y border-r border-edge-subtle px-1.5 py-1 text-ink-faint hover:border-edge hover:text-ink hover:bg-surface-sunken transition-colors"
          title="Pin shortcut bar"
          aria-label="Expand keyboard shortcut bar"
        >
          <ChevronUp className="w-3 h-3 stroke-[1.75]" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className="keyboard-hints hidden lg:flex animate-slide-up">
      <div className="flex items-center gap-5 flex-1 flex-wrap">
        <span>
          <kbd>j</kbd><kbd>k</kbd> move
        </span>
        <span>
          <kbd>Space</kbd> next page
        </span>
        <span>
          <kbd>Enter</kbd> open
        </span>
        <span>
          <kbd>l</kbd> like
        </span>
        <span>
          <kbd>⇧A</kbd> mark all read
        </span>
        <span>
          <kbd>/</kbd> switchboard
        </span>
        <button
          type="button"
          onClick={onOpenShortcuts}
          className="text-accent-600 hover:underline underline-offset-2 inline-flex items-center gap-1"
        >
          all shortcuts <kbd>?</kbd>
        </button>
      </div>
      <button
        type="button"
        onClick={() => setExpandedState(false)}
        className="p-1 text-ink-muted hover:text-ink transition-colors"
        title="Collapse shortcut bar"
        aria-label="Collapse keyboard shortcut bar"
      >
        <ChevronDown className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" />
      </button>
    </div>
  );
}
