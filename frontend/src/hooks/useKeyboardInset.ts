import { useEffect, useState } from 'react';

/**
 * How many pixels the on-screen keyboard covers at the bottom of the page.
 * A sheet pinned to the bottom adds this so it sits on top of the keyboard.
 * Zero when there is no keyboard, or when the page itself shrinks to make room.
 */
export function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) {
      setInset(0);
      return;
    }
    const measure = () => {
      const covered = window.innerHeight - viewport.height - viewport.offsetTop;
      setInset(covered > 40 ? Math.round(covered) : 0);
    };
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
    };
  }, [active]);

  return inset;
}
