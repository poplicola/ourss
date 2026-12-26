import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Loader2, Pin, Plus, X } from 'lucide-react';
import {
  lenses as lensesApi,
  type PinnedLensArticle,
  type ProvenanceBadge,
  type SavedLens,
} from '../lib/api';
import {
  useAuthStore,
  useLensesStore,
  useSearchFacetsStore,
} from '../store/useStore';
import toast from 'react-hot-toast';

export interface PinnableArticle {
  url: string;
  title: string;
  excerpt?: string | null;
  author?: string | null;
  siteName?: string | null;
  siteUrl?: string | null;
  feedUrl?: string | null;
  publishedAt?: string | null;
  badges?: ProvenanceBadge[];
}

interface PinToLensButtonProps {
  article: PinnableArticle;
  compact?: boolean;
  /** On narrow mobile (<640px), renders short "Pin"/"Pinned" while keeping full label on sm+. */
  responsiveCompact?: boolean;
  align?: 'left' | 'right';
  placement?: 'down' | 'up';
  label?: string;
  initialPinnedLensName?: string | null;
  onPinned?: (pin: PinnedLensArticle, lens: SavedLens) => void;
  className?: string;
}

function normalizeUrlKey(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/\/+$/, '').toLowerCase();
}

interface MenuCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

export default function PinToLensButton({
  article,
  compact = false,
  responsiveCompact = false,
  align = 'left',
  placement = 'down',
  label,
  initialPinnedLensName = null,
  onPinned,
  className = '',
}: PinToLensButtonProps) {
  const token = useAuthStore((s) => s.token);
  const myLenses = useLensesStore((s) => s.mine);
  const lensesLoaded = useLensesStore((s) => s.loaded);
  const pinnedByUrl = useLensesStore((s) => s.pinnedByUrl);
  const setLenses = useLensesStore((s) => s.setLenses);
  const addLens = useLensesStore((s) => s.addLens);
  const updateLens = useLensesStore((s) => s.updateLens);
  const registerPin = useLensesStore((s) => s.registerPin);
  const invalidateFacets = useSearchFacetsStore((s) => s.invalidate);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const [loadingLenses, setLoadingLenses] = useState(false);
  const [note, setNote] = useState('');
  const [pinningLensId, setPinningLensId] = useState<string | null>(null);
  const [localPinnedLensName, setLocalPinnedLensName] = useState<string | null>(null);

  const storePinnedRef = pinnedByUrl[normalizeUrlKey(article.url)];
  const pinnedLensName = localPinnedLensName || initialPinnedLensName || storePinnedRef?.lensName || null;

  // Quick inline "+ New Lens & pin" state
  const [showNewForm, setShowNewForm] = useState(false);
  const [newLensName, setNewLensName] = useState('');
  const [newLensShared, setNewLensShared] = useState(false);
  const [creatingAndPinning, setCreatingAndPinning] = useState(false);

  // Fetch user's lenses lazily if store hasn't loaded yet
  useEffect(() => {
    if (!open || lensesLoaded || !token) return;
    let cancelled = false;
    setLoadingLenses(true);
    lensesApi
      .getAll(token)
      .then((res) => {
        if (!cancelled) setLenses(res.mine, res.community);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingLenses(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, lensesLoaded, token, setLenses]);

  // Auto-open new lens form when user has no lenses yet
  useEffect(() => {
    if (open && lensesLoaded && myLenses.length === 0) {
      setShowNewForm(true);
    }
  }, [open, lensesLoaded, myLenses.length]);

  // Position floating portal cleanly inside viewport bounds
  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }

    function updatePosition() {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const width = Math.min(300, vw - margin * 2);

      let left = align === 'right' ? rect.right - width : rect.left;
      left = Math.max(margin, Math.min(left, vw - width - margin));

      const spaceBelow = vh - rect.bottom - margin;
      const spaceAbove = rect.top - margin;
      const openUp = placement === 'up' || (spaceBelow < 240 && spaceAbove > spaceBelow);

      if (openUp) {
        setCoords({
          bottom: Math.max(margin, vh - rect.top + 6),
          left,
          width,
          maxHeight: Math.max(180, Math.min(vh * 0.7, rect.top - margin - 12)),
        });
      } else {
        setCoords({
          top: Math.min(vh - 180, rect.bottom + 6),
          left,
          width,
          maxHeight: Math.max(180, Math.min(vh * 0.7, vh - rect.bottom - margin - 12)),
        });
      }
    }

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, align, placement]);

  // Close on outside click or Escape
  useEffect(() => {
    if (!open) return;

    function handleMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [open]);

  async function handlePinToLens(lens: SavedLens) {
    if (!token || pinningLensId) return;
    setPinningLensId(lens.id);
    try {
      const pin = await lensesApi.pinArticle(token, lens.id, {
        url: article.url,
        title: article.title,
        excerpt: article.excerpt ?? null,
        author: article.author ?? null,
        siteName: article.siteName ?? null,
        siteUrl: article.siteUrl ?? null,
        feedUrl: article.feedUrl ?? null,
        publishedAt: article.publishedAt ?? null,
        note: note.trim() || null,
        badges: article.badges || [],
      });
      updateLens(lens.id, {
        _count: { pins: (lens._count?.pins ?? 0) + 1 },
      });
      registerPin(lens.id, lens.name, pin.url || article.url, pin.id);
      setLocalPinnedLensName(lens.name);
      setNote('');
      setOpen(false);
      toast.success(`Pinned to "${lens.name}"`);
      onPinned?.(pin, lens);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not pin article');
    } finally {
      setPinningLensId(null);
    }
  }

  async function handleCreateAndPin(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !newLensName.trim() || creatingAndPinning) return;
    const trimmedName = newLensName.trim();
    setCreatingAndPinning(true);
    try {
      const created = await lensesApi.create(token, {
        name: trimmedName,
        query: trimmedName,
        cadence: 'lens',
        isShared: newLensShared,
      });
      addLens(created);
      invalidateFacets();

      const pin = await lensesApi.pinArticle(token, created.id, {
        url: article.url,
        title: article.title,
        excerpt: article.excerpt ?? null,
        author: article.author ?? null,
        siteName: article.siteName ?? null,
        siteUrl: article.siteUrl ?? null,
        feedUrl: article.feedUrl ?? null,
        publishedAt: article.publishedAt ?? null,
        note: note.trim() || null,
        badges: article.badges || [],
      });
      updateLens(created.id, {
        _count: { pins: 1 },
      });
      registerPin(created.id, created.name, pin.url || article.url, pin.id);
      setLocalPinnedLensName(created.name);
      setNote('');
      setNewLensName('');
      setNewLensShared(false);
      setShowNewForm(false);
      setOpen(false);
      toast.success(`Created "${created.name}" & pinned essay`);
      onPinned?.(pin, created);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create Lens & pin');
    } finally {
      setCreatingAndPinning(false);
    }
  }

  const fullText =
    pinnedLensName
      ? compact
        ? 'Pinned'
        : `Pinned in ${pinnedLensName}`
      : label || (compact ? 'Pin' : 'Pin to Lens');
  const shortText = pinnedLensName ? 'Pinned' : 'Pin';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`hw-touch inline-flex items-center justify-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.06em] border transition-colors whitespace-nowrap shrink-0 ${
          compact
            ? 'px-2.5 py-1.5 lg:py-1 lg:px-2'
            : responsiveCompact
            ? 'px-2.5 sm:px-3 py-1.5'
            : 'px-3 py-1.5'
        } ${
          pinnedLensName
            ? 'border-pine text-pine bg-canvas hover:bg-surface-sunken'
            : 'border-edge-subtle bg-canvas text-ink hover:border-ink hover:bg-surface-sunken'
        } ${className}`}
        title={pinnedLensName ? `Pinned in ${pinnedLensName} — click to pin to another Lens` : 'Pin outside article to a Lens'}
      >
        {pinnedLensName ? (
          <Check className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <Pin className="w-3.5 h-3.5 shrink-0" />
        )}
        {responsiveCompact ? (
          <>
            <span className="sm:hidden">{shortText}</span>
            <span className="hidden sm:inline truncate max-w-[14rem]">{fullText}</span>
          </>
        ) : (
          <span className="truncate max-w-[14rem]">{fullText}</span>
        )}
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            data-pin-lens-menu="true"
            role="dialog"
            aria-label="Pin article to Lens"
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="fixed z-[80] bg-canvas border border-edge switchboard-sheet modal-animate flex flex-col"
            style={{
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
            }}
          >
            {/* Header */}
            <div className="flex items-center justify-between pl-3 pr-0.5 h-11 lg:h-10 border-b border-edge bg-surface-sunken shrink-0">
              <span className="kicker text-ink">PIN TO LENS</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-11 h-11 lg:w-9 lg:h-9 flex items-center justify-center text-ink-muted hover:text-ink"
                aria-label="Close pin menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Optional 1-line note */}
            <div className="p-2.5 border-b border-edge-subtle bg-canvas shrink-0">
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note for this reading table…"
                maxLength={280}
                className="field text-[16px] lg:text-xs py-1.5"
              />
            </div>

            {/* User's lenses */}
            <div className="overflow-y-auto divide-y divide-edge-subtle flex-1 min-h-0">
              {loadingLenses ? (
                <div className="px-3 py-4 flex items-center gap-2 kicker">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Loading your Lenses…
                </div>
              ) : myLenses.length > 0 ? (
                myLenses.map((lens) => {
                  const busy = pinningLensId === lens.id;
                  const pinCount = lens._count?.pins ?? 0;
                  return (
                    <button
                      key={lens.id}
                      type="button"
                      disabled={Boolean(pinningLensId)}
                      onClick={() => handlePinToLens(lens)}
                      className="w-full min-h-[44px] lg:min-h-[38px] px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-surface-sunken transition-colors disabled:opacity-50"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-ink truncate">
                          <span className="font-mono text-ink-muted mr-1.5">
                            {lens.isShared ? '◇' : '#'}
                          </span>
                          {lens.name}
                        </div>
                        {pinCount > 0 && (
                          <div className="kicker text-[10px]">
                            {pinCount} pinned
                          </div>
                        )}
                      </div>
                      {busy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-ink-muted shrink-0" />
                      ) : (
                        <Plus className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                      )}
                    </button>
                  );
                })
              ) : (
                <div className="px-3 py-2.5 text-xs text-ink-muted">
                  Start your first Lens below to collect essays on a topic.
                </div>
              )}
            </div>

            {/* Quick inline "+ New Lens & pin" */}
            <div className="border-t border-edge bg-surface-sunken shrink-0">
              {!showNewForm ? (
                <button
                  type="button"
                  onClick={() => setShowNewForm(true)}
                  className="w-full min-h-[44px] lg:min-h-[38px] px-3 py-2 flex items-center gap-1.5 kicker text-accent-600 hover:bg-canvas transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Lens &amp; pin
                </button>
              ) : (
                <form onSubmit={handleCreateAndPin} className="p-2.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="kicker text-ink">NEW LENS &amp; PIN</span>
                    {myLenses.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowNewForm(false)}
                        className="hw-touch inline-flex items-center px-1 kicker hover:text-ink"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={newLensName}
                    onChange={(e) => setNewLensName(e.target.value)}
                    placeholder="Lens name (e.g. Repair & Craft)"
                    maxLength={80}
                    required
                    autoFocus
                    className="field text-[16px] lg:text-xs py-1.5"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <label className="hw-touch inline-flex items-center gap-1.5 text-xs text-ink-secondary cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={newLensShared}
                        onChange={(e) => setNewLensShared(e.target.checked)}
                        className="accent-[var(--ink)]"
                      />
                      Reading Table
                    </label>
                    <button
                      type="submit"
                      disabled={creatingAndPinning || !newLensName.trim()}
                      className="btn btn-ink hw-touch min-h-0 py-1.5 px-3 text-[11px]"
                    >
                      {creatingAndPinning ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin" />
                          Saving…
                        </>
                      ) : (
                        'Create & pin'
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
