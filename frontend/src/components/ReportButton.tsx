import { useLayoutEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Flag, MoreHorizontal, X } from 'lucide-react';
import { communityFetch } from '../lib/community';
import { useAuthStore } from '../store/useStore';

interface ReportButtonProps {
  targetType: 'user' | 'share' | 'comment';
  targetId: string;
  label?: string;
  variant?: 'overflow' | 'inline';
  className?: string;
}

export default function ReportButton({
  targetType,
  targetId,
  label = 'Report',
  variant = targetType === 'user' ? 'inline' : 'overflow',
  className = '',
}: ReportButtonProps) {
  const token = useAuthStore(state => state.token);
  const [menuOpen, setMenuOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const inputId = useId();
  const menuRef = useRef<HTMLDivElement | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!menuOpen || !trigger || !menu) return;

    // The portal escapes scrolling notes and sheets. Track the visible viewport
    // as the reader scrolls, zooms or opens the on-screen keyboard.
    const viewport = window.visualViewport;
    const position = () => {
      const anchor = trigger.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + 8;
      const top = (viewport?.offsetTop ?? 0) + 8;
      const right = left + (viewport?.width ?? window.innerWidth) - 16;
      const bottom = top + (viewport?.height ?? window.innerHeight) - 16;
      menu.style.maxWidth = `${right - left}px`;
      menu.style.maxHeight = `${bottom - top}px`;
      const { width, height } = menu.getBoundingClientRect();
      const below = anchor.bottom + 4;
      const y = below + height <= bottom ? below : anchor.top - height - 4;
      menu.style.left = `${Math.max(left, Math.min(anchor.right - width, right - width))}px`;
      menu.style.top = `${Math.max(top, Math.min(y, bottom - height))}px`;
    };
    const dismissOutside = (event: Event) => {
      const target = event.target as Node;
      if (!trigger.contains(target) && !menu.contains(target)) setMenuOpen(false);
    };
    // Dismiss when a scrolling ancestor hides the trigger entirely.
    const visibility = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) setMenuOpen(false);
    });
    visibility.observe(trigger);
    position();
    menu.querySelector('button')?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    window.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    return () => {
      visibility.disconnect();
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
    };
  }, [menuOpen]);

  function closeDialog() {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  if (!token) return null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (busy || reason.trim().length < 5) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await communityFetch('/api/moderation/reports', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetType, targetId, reason: reason.trim() }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Your report could not be sent.');
      setReason('');
      setMessage('Your report was sent to this community’s moderators.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Your report could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {variant === 'overflow' ? (
        <div className={`inline-flex items-center ${className}`}>
          <button
            type="button"
            ref={triggerRef}
            data-report-overflow="true"
            onClick={(event) => {
              event.stopPropagation();
              setMenuOpen((prev) => !prev);
            }}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={`More actions for this ${targetType}`}
            title="More actions"
            className="inline-flex items-center justify-center w-11 h-11 lg:w-8 lg:h-8 text-ink-faint hover:text-ink-secondary hover:bg-surface-sunken aria-expanded:bg-surface-sunken transition-colors"
          >
            <MoreHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          {menuOpen && createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label={`Actions for this ${targetType}`}
              onKeyDown={event => {
                event.stopPropagation();
                if (event.key === 'Escape' || event.key === 'Tab') {
                  if (event.key === 'Escape') event.preventDefault();
                  setMenuOpen(false);
                  triggerRef.current?.focus({ preventScroll: true });
                }
              }}
              onClick={(event) => event.stopPropagation()}
              className="fixed z-[99] w-max overflow-auto bg-canvas border border-edge"
            >
              <button
                type="button"
                role="menuitem"
                onClick={(event) => {
                  event.stopPropagation();
                  setMenuOpen(false);
                  setOpen(true);
                  setMessage('');
                }}
                className="w-full flex min-h-11 items-center gap-2 px-3 py-2 text-left text-[13px] text-ink-secondary hover:bg-surface-sunken hover:text-ink transition-colors focus-visible:-outline-offset-2"
              >
                <Flag className="w-3 h-3 text-ink-muted shrink-0" aria-hidden="true" />
                <span>Report {targetType}</span>
              </button>
            </div>,
            document.body
          )}
        </div>
      ) : (
        <button
          type="button"
          ref={triggerRef}
          className={`inline-flex items-center min-h-11 lg:min-h-0 px-1 lg:px-0 kicker uppercase text-ink-muted hover:text-ink hover:underline underline-offset-2 transition-colors ${className}`}
          onClick={event => {
            event.stopPropagation();
            setOpen(true);
            setMessage('');
          }}
          aria-label={`Report ${targetType}`}
        >
          {label}
        </button>
      )}
      {open && createPortal(
        <div
          className="fixed inset-0 bg-black/45 z-[100] flex items-center justify-center p-4 backdrop-animate"
          onClick={event => {
            event.stopPropagation();
            if (!busy) closeDialog();
          }}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === 'Escape' && !busy) closeDialog();
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${inputId}-title`}
            onClick={event => event.stopPropagation()}
            className="bg-canvas border border-edge max-w-lg w-full modal-animate"
          >
            <div className="px-5 h-12 flex items-center justify-between border-b border-edge">
              <h2 id={`${inputId}-title`} className="kicker text-ink">
                Report this {targetType}
              </h2>
              <button
                type="button"
                disabled={busy}
                onClick={closeDialog}
                className="p-1 text-ink-muted hover:text-ink"
                aria-label="Close report dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5">
              <p className="text-sm text-ink-secondary mb-4 leading-relaxed">
                Describe the concern. Your report goes to this community’s moderators and includes the selected {targetType}.
              </p>
              <form onSubmit={submit} className="space-y-3">
                <label htmlFor={inputId} className="label">Reason</label>
                <textarea
                  id={inputId}
                  className="field w-full resize-none"
                  autoFocus
                  value={reason}
                  onChange={event => setReason(event.target.value)}
                  minLength={5}
                  maxLength={2000}
                  rows={4}
                  required
                />
                <div className="flex gap-2 justify-end pt-1">
                  <button
                    type="button"
                    className="btn btn-quiet"
                    disabled={busy}
                    onClick={closeDialog}
                  >
                    Close
                  </button>
                  <button className="btn btn-ink" disabled={busy || reason.trim().length < 5}>
                    Send report
                  </button>
                </div>
              </form>
              {message && (
                <p className="text-sm text-ink-secondary mt-4 pt-3 border-t border-edge-subtle" role="status">
                  {message}
                </p>
              )}
            </div>
          </section>
        </div>,
        document.body
      )}
    </>
  );
}
