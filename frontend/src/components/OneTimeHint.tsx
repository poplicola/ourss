import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { claimHint } from '../lib/firstRun';
import { inDemo } from './DemoGate';

interface OneTimeHintProps {
  /** Storage key from lib/firstRun. */
  hint: string;
  children: React.ReactNode;
}

/**
 * A single line that explains a feature at the place it first appears. It shows
 * the first time this browser reaches that place and never again; it stays up
 * until the reader closes it or leaves the page. Mount it only where it will be
 * in view, since mounting is what uses it up.
 */
export default function OneTimeHint({ hint, children }: OneTimeHintProps) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    // A demo guest can't comment or share, so the hints would point at things that fail.
    if (!inDemo() && claimHint(hint)) setShown(true);
  }, [hint]);

  if (!shown) return null;

  return (
    <div className="one-time-hint" role="note">
      <span className="kicker text-accent-600 shrink-0">Tip</span>
      <span className="flex-1 min-w-0">{children}</span>
      <button onClick={() => setShown(false)} className="p-1 -mr-1 text-ink-muted hover:text-ink shrink-0" aria-label="Dismiss tip">
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
