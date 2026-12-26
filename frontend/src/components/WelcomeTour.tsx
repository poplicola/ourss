import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Check, Loader2, Search, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { communityAssetUrl, communityFetch } from '../lib/community';
import { useAuthStore, useFeedsStore, useSearchFacetsStore } from '../store/useStore';
import {
  social as socialApi,
  auth as authApi,
  feeds as feedsApi,
  discover as discoverApi,
  publicApi,
  type DiscoveryCandidate,
} from '../lib/api';
import { rearmHints } from '../lib/firstRun';
import { inDemo } from './DemoGate';
import ImportFeedsButton from './ImportFeedsButton';

type OnboardingContext = Awaited<ReturnType<typeof discoverApi.onboardingContext>>;

function TableNotes({ shares, onRead }: {
  shares: OnboardingContext['recentShares'];
  onRead?: (articleId: string) => void;
}) {
  if (!shares.length) return null;
  return (
    <section className="mt-6">
      <h3 className="kicker text-pine pb-2 border-b border-edge">
        {onRead ? 'Recent notes on the table' : 'On the table right now'}
      </h3>
      {shares.map(({ id, articleId, title, feedTitle, sharer, note }) => {
        const entry = (
          <>
            <span className="block text-sm text-ink-muted">
              <strong className="text-pine font-semibold">{sharer.displayName || sharer.username}</strong>
              {' shared from '}{feedTitle}
            </span>
            <span className="flex items-baseline gap-3 mt-1 font-display text-lg leading-tight font-bold text-ink group-hover:text-accent">
              <span className={`flex-1 min-w-0 ${onRead ? '' : 'line-clamp-2'}`}>{title}</span>
              {onRead && <span aria-hidden="true" className="text-accent">→</span>}
            </span>
            {note && (
              <span className="mt-2 font-serif text-base leading-snug text-ink-secondary line-clamp-2">
                “{note}”
              </span>
            )}
          </>
        );
        return onRead ? (
          <button key={id} type="button" onClick={() => onRead(articleId)}
            className="group block w-full text-left py-4 border-b border-edge-subtle hover:bg-surface-sunken">
            {entry}
          </button>
        ) : (
          <article key={id} className="py-4 border-b border-edge-subtle">{entry}</article>
        );
      })}
    </section>
  );
}

interface Member {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
  bio: string | null;
  _count?: { shares: number; comments: number };
}

interface PopularFeed {
  id: string;
  url: string;
  title: string;
  description: string | null;
  subscriberCount: number;
}

interface StarterPack {
  id: string;
  name: string;
  description: string;
  icon: string;
  feeds: Array<{ url: string; title: string }>;
}

const STEPS = 3;
const POPULAR_SHOWN = 8;
const MEMBERS_SHOWN = 6;
const SEARCH_RESULTS_SHOWN = 6;
const SEARCH_DEBOUNCE_MS = 250;
const QUICK_TOPICS = ['Design', 'Localism', 'Craft'] as const;
// How long the feeds screen waits on a follow before moving on and letting it finish behind.
const SLOW_FOLLOW_MS = 4000;

function normalizeUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '').toLowerCase();
}

function isHttpUrl(raw: string | null | undefined): raw is string {
  return Boolean(raw && /^https?:\/\//i.test(raw.trim()));
}

function displayHost(rawUrl: string | null | undefined): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** One checkbox row in the feed picker. */
function PickRow({ checked, locked, onToggle, title, detail, meta, note }: {
  checked: boolean;
  locked?: boolean;
  onToggle: () => void;
  title: string;
  detail?: string | null;
  meta?: string;
  note?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={locked}
      onClick={onToggle}
      className={`w-full min-h-11 flex items-start gap-3 px-3 py-2.5 text-left border-b border-edge-subtle last:border-b-0 transition-colors ${
        locked ? 'bg-surface-sunken cursor-default' : checked ? 'bg-surface-sunken' : 'hover:bg-surface-sunken'
      }`}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 inline-flex items-center justify-center w-4 h-4 border flex-shrink-0 ${
          checked
            ? locked
              ? 'border-pine bg-pine'
              : 'border-ink bg-ink'
            : 'border-ink bg-canvas'
        }`}
      >
        {checked && <Check className="w-3 h-3 text-paper" strokeWidth={2.75} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-ink leading-snug">{title}</span>
        {note && <span className="block mt-1 font-serif text-base leading-snug text-ink-secondary">“{note}”</span>}
        {detail && <span className="block text-sm text-ink-secondary line-clamp-2 mt-0.5">{detail}</span>}
      </span>
      {meta && (
        <span
          className={`font-mono text-[11px] leading-[1.4] tracking-[0.08em] uppercase font-medium max-w-[32%] text-right mt-0.5 shrink-0 ${
            locked ? 'text-pine' : 'text-ink-secondary'
          }`}
        >
          {meta}
        </span>
      )}
    </button>
  );
}

interface WelcomeTourProps {
  onOpenChange?: (open: boolean) => void;
}

/**
 * What a new member sees once, the first time they reach the reader: what this
 * place is, a way to follow some feeds so the list isn't empty, and who else is
 * here. There is no menu item for it: adding ?welcome=1 to the address replays it
 * (and the one-time hints) for a member who wants another look.
 */
export default function WelcomeTour({ onOpenChange }: WelcomeTourProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const token = useAuthStore((state) => state.token)!;
  const user = useAuthStore((state) => state.user);
  const myFeeds = useFeedsStore((state) => state.feeds);
  const setFeeds = useFeedsStore((state) => state.setFeeds);

  const [open, setOpen] = useState(false);
  const [replayed, setReplayed] = useState(false);
  const [step, setStep] = useState(0);
  const [instance, setInstance] = useState<Awaited<ReturnType<typeof publicApi.getInstance>>>();
  const [context, setContext] = useState<OnboardingContext>();
  const [popular, setPopular] = useState<PopularFeed[]>([]);
  const [packs, setPacks] = useState<StarterPack[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [memberTotal, setMemberTotal] = useState(0);
  const [pickedFeeds, setPickedFeeds] = useState<Set<string>>(new Set());
  const [pickedPacks, setPickedPacks] = useState<Set<string>>(new Set());
  const [pickedTitles, setPickedTitles] = useState<Record<string, string>>({});
  const [following, setFollowing] = useState(false);

  // Screen 2 discovery search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<DiscoveryCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchSeqRef = useRef(0);

  const primaryRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  function resetSearch() {
    searchSeqRef.current += 1;
    setSearchQuery('');
    setSearchResults([]);
    setSearching(false);
    setSearchError(null);
  }

  // First visit: the account has not seen it. A demo guest never does.
  useEffect(() => {
    if (user && !user.hasSeenWelcomeTour && !inDemo()) setOpen(true);
  }, [user?.id, user?.hasSeenWelcomeTour]);

  // Replay: ?welcome=1 on any reader address. The parameter is dropped right away
  // so a reload doesn't bring the welcome back.
  const replayAsked = searchParams.has('welcome');
  useEffect(() => {
    if (!replayAsked || !user) return;
    if (!inDemo()) {
      rearmHints();
      // An account that hasn't finished its first welcome still gets that one, recorded as seen.
      setReplayed(!!user.hasSeenWelcomeTour);
      setStep(0);
      setPickedFeeds(new Set());
      setPickedPacks(new Set());
      setPickedTitles({});
      resetSearch();
      setOpen(true);
    }
    setSearchParams((params) => {
      const next = new URLSearchParams(params);
      next.delete('welcome');
      return next;
    }, { replace: true });
  }, [replayAsked, user?.id]);

  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);

  // Everything the three screens show. Each piece is optional: a failed request
  // leaves its part of the screen out instead of blocking the welcome.
  useEffect(() => {
    if (!open) return;
    let active = true;
    const headers = { Authorization: `Bearer ${token}` };
    setContext(undefined);
    setInstance(undefined);
    discoverApi.onboardingContext(token)
      .then((data) => { if (active) setContext(data); })
      .catch(() => undefined);
    publicApi.getInstance()
      .then((instance) => { if (active) setInstance(instance); })
      .catch(() => undefined);
    communityFetch('/api/discover/popular', { headers })
      .then((response) => (response.ok ? response.json() : { feeds: [] }))
      .then((data) => { if (active) setPopular(data.feeds || []); })
      .catch(() => undefined);
    communityFetch('/api/discover/starter-packs', { headers })
      .then((response) => (response.ok ? response.json() : { starterPacks: [] }))
      .then((data) => { if (active) setPacks(data.starterPacks || []); })
      .catch(() => undefined);
    socialApi.getAllUsers(token)
      .then((users: Member[]) => {
        if (!active) return;
        const activity = (member: Member) => (member._count?.shares || 0) + (member._count?.comments || 0);
        const others = users.filter((member) => member.id !== user?.id);
        setMemberTotal(others.length);
        setMembers(others.sort((a, b) => activity(b) - activity(a)).slice(0, MEMBERS_SHOWN));
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [open, token, user?.id]);

  // Debounced live discovery search on Screen 2 ("Pick feeds").
  useEffect(() => {
    if (!open || step !== 1) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      searchSeqRef.current += 1;
      setSearchResults([]);
      setSearching(false);
      setSearchError(null);
      return;
    }

    const seq = ++searchSeqRef.current;
    setSearching(true);
    setSearchError(null);

    const timer = window.setTimeout(() => {
      discoverApi
        .resolve(token, trimmed)
        .then((res) => {
          if (seq !== searchSeqRef.current) return;
          const seen = new Set<string>();
          const unique: DiscoveryCandidate[] = [];
          for (const candidate of res.candidates || []) {
            const targetUrl = candidate.feedUrl || candidate.url;
            if (!isHttpUrl(targetUrl)) continue;
            const norm = normalizeUrl(targetUrl);
            if (seen.has(norm)) continue;
            seen.add(norm);
            unique.push(candidate);
            if (unique.length >= SEARCH_RESULTS_SHOWN) break;
          }
          setSearchResults(unique);
        })
        .catch(() => {
          if (seq !== searchSeqRef.current) return;
          setSearchResults([]);
          setSearchError('Could not search right now. Pick from below or try another term.');
        })
        .finally(() => {
          if (seq === searchSeqRef.current) setSearching(false);
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [open, step, searchQuery, token]);

  // While the welcome is up, keys belong to it: the reading list behind it has
  // shortcuts (Space, Shift+A) that would otherwise act on articles nobody can see.
  // Tab stays inside the dialog for the same reason.
  useEffect(() => {
    if (!open) return;
    function shield(event: KeyboardEvent) {
      if (event.key === 'Escape') closeRef.current();
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement && dialogRef.current?.contains(event.target)) {
        event.preventDefault();
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const controls = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]):not([type=hidden])')
        );
        const first = controls[0];
        const last = controls[controls.length - 1];
        const inside = dialogRef.current.contains(document.activeElement);
        if (first && (!inside || (event.shiftKey ? document.activeElement === first : document.activeElement === last))) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
      event.stopPropagation();
    }
    window.addEventListener('keydown', shield, true);
    return () => window.removeEventListener('keydown', shield, true);
  }, [open]);

  useEffect(() => {
    if (open) primaryRef.current?.focus();
  }, [open, step]);

  const followedUrls = useMemo(() => new Set(myFeeds.map((feed) => feed.feed.url)), [myFeeds]);
  const followedNormalized = useMemo(
    () => new Set(myFeeds.map((feed) => normalizeUrl(feed.feed.url))),
    [myFeeds]
  );
  const pickedNormalized = useMemo(
    () => new Set(Array.from(pickedFeeds).map(normalizeUrl)),
    [pickedFeeds]
  );

  // Feeds picked one by one plus every feed of a picked pack, minus what is already followed.
  const urlsToFollow = useMemo(() => {
    const byNorm = new Map<string, string>();
    const add = (url: string) => {
      if (!isHttpUrl(url)) return;
      const norm = normalizeUrl(url);
      if (followedUrls.has(url) || followedNormalized.has(norm)) return;
      if (!byNorm.has(norm)) byNorm.set(norm, url);
    };
    pickedFeeds.forEach(add);
    packs
      .filter((pack) => pickedPacks.has(pack.id))
      .forEach((pack) => pack.feeds.forEach((feed) => add(feed.url)));
    return Array.from(byNorm.values());
  }, [pickedFeeds, pickedPacks, packs, followedUrls, followedNormalized]);

  function toggle(set: Set<string>, update: (next: Set<string>) => void, key: string) {
    const next = new Set(set);
    if (next.has(key)) next.delete(key); else next.add(key);
    update(next);
  }

  function togglePickedUrl(url: string, title?: string) {
    const norm = normalizeUrl(url);
    const next = new Set(pickedFeeds);
    let removed = false;
    for (const existing of next) {
      if (normalizeUrl(existing) === norm) {
        next.delete(existing);
        removed = true;
      }
    }
    if (!removed) {
      next.add(url);
      if (title) {
        setPickedTitles((prev) => (prev[url] ? prev : { ...prev, [url]: title }));
      }
    }
    setPickedFeeds(next);
  }

  function applyTopicChip(topic: string) {
    if (searchQuery.trim().toLowerCase() === topic.toLowerCase()) {
      resetSearch();
    } else {
      setSearchQuery(topic);
    }
  }

  function close(goTo?: string) {
    setOpen(false);
    setStep(0);
    resetSearch();
    if (goTo) navigate(goTo);
    if (replayed) {
      setReplayed(false);
      return;
    }
    // Remember on the account that it was seen, so it never opens by itself again.
    // The local copy is only updated once the server has it: if the request fails,
    // the welcome opens again on the next visit and gets another chance to be recorded.
    authApi.markWelcomeTourSeen(token)
      .then(() => {
        const current = useAuthStore.getState().user;
        if (current && current.id === user?.id) useAuthStore.getState().updateUser({ ...current, hasSeenWelcomeTour: true });
      })
      .catch((error) => {
        console.error('Failed to mark welcome as seen:', error);
      });
  }

  // The key shield above is set up once per opening; it reaches the current close() through this.
  const closeRef = useRef(close);
  closeRef.current = close;

  // Follows the picked feeds. Resolves true when the server took them, false when it refused.
  // New feeds are fetched one at a time on the server, so a few starter packs can take a while.
  async function follow(urls: string[]): Promise<boolean> {
    try {
      const response = await communityFetch('/api/discover/bulk-subscribe', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ feedUrls: urls }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        toast.error(body?.error ? `Couldn't follow those feeds: ${body.error}` : "Couldn't follow those feeds. Try again.");
        return false;
      }
      const { summary } = await response.json();
      if (summary.subscribed > 0) {
        toast.success(`Following ${summary.subscribed} feed${summary.subscribed === 1 ? '' : 's'}`);
      }
      if (summary.errors > 0) {
        toast.error(`${summary.errors} feed${summary.errors === 1 ? '' : 's'} couldn't be followed. Try again later from Discover feeds.`);
      }
      try {
        setFeeds(await feedsApi.getAll(token));
        useSearchFacetsStore.getState().invalidate();
      } catch {
        // The feeds were followed; the sidebar catches up on the next load.
      }
      // The article list reloads when it hears this
      window.dispatchEvent(new Event('feeds-refreshed'));
      return true;
    } catch {
      toast.error("Couldn't follow those feeds. Check your connection and try again.");
      return false;
    }
  }

  async function followAndContinue() {
    if (urlsToFollow.length === 0) {
      resetSearch();
      setStep(2);
      return;
    }
    setFollowing(true);
    const work = follow(urlsToFollow);
    const outcome = await Promise.race([
      work,
      new Promise<'slow'>((resolve) => window.setTimeout(() => resolve('slow'), SLOW_FOLLOW_MS)),
    ]);
    setFollowing(false);
    // A quick refusal keeps the picks on screen to try again.
    if (outcome === false) return;
    if (outcome === 'slow') {
      toast('Still following your feeds. They will show up in your list in a moment.');
    }
    setPickedFeeds(new Set());
    setPickedPacks(new Set());
    setPickedTitles({});
    resetSearch();
    setStep(2);
  }

  if (!open) return null;

  const instanceName = (context?.instanceName || instance?.name || 'ourss').replace(/\bourss\b/gi, 'ourss');
  const description = (context?.instanceDescription || instance?.description)?.replace(/\bourss\b/gi, 'ourss');
  const shares = context?.recentShares ?? [];
  const hostPicks = context?.hostPicks ?? [];
  const hostUrls = new Set(hostPicks.map(({ url }) => normalizeUrl(url)));
  const availablePicks = hostPicks.filter(({ url }) => !followedNormalized.has(normalizeUrl(url)));
  const allPicked = availablePicks.every(({ url }) => pickedNormalized.has(normalizeUrl(url)));

  function toggleHostPicks() {
    const next = new Set([...pickedFeeds].filter((url) => !hostUrls.has(normalizeUrl(url))));
    if (!allPicked) availablePicks.forEach(({ url }) => next.add(url));
    setPickedFeeds(next);
  }

  const shelfUrls = new Set(hostUrls);
  const popularShown: PopularFeed[] = [];
  for (const feed of popular) {
    const key = normalizeUrl(feed.url);
    if (shelfUrls.has(key)) continue;
    shelfUrls.add(key);
    popularShown.push(feed);
    if (popularShown.length === POPULAR_SHOWN) break;
  }
  const extraPickedFromSearch = [...pickedFeeds].filter(
    (url) => !shelfUrls.has(normalizeUrl(url)) && !followedNormalized.has(normalizeUrl(url))
  );

  const followCount = urlsToFollow.length;
  const hasSearchQuery = searchQuery.trim().length > 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center sm:p-4 backdrop-animate">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        className="welcome-tour [overflow-wrap:anywhere] min-w-0 bg-canvas border-t sm:border border-edge w-full sm:max-w-xl flex flex-col overflow-hidden modal-animate"
      >
        {/* Subtle 3-step hairline progress */}
        <div className="grid grid-cols-3 h-[2px] bg-edge-subtle shrink-0" aria-hidden="true">
          {Array.from({ length: STEPS }).map((_, idx) => (
            <div
              key={idx}
              className={idx <= step ? 'bg-pine transition-colors duration-150' : 'bg-transparent'}
            />
          ))}
        </div>

        <div className="flex items-center justify-between pl-5 pr-2 h-12 border-b border-edge shrink-0">
          <span className="kicker text-ink">Welcome · {step + 1} / {STEPS}</span>
          <button type="button" onClick={() => close()} className="btn btn-quiet min-h-0 py-1 px-3">
            Skip
          </button>
        </div>

        <div className="relative flex-1 min-h-0 flex flex-col">
        <div key={step} className="flex-1 min-h-0 px-5 sm:px-7 pt-6 pb-8 overflow-y-auto overscroll-contain">
          {step === 0 && (
            <>
              <h2 id="welcome-title" className="font-display text-2xl sm:text-[1.75rem] font-extrabold tracking-[-0.02em] leading-tight text-ink mb-3">
                Welcome to <span className="text-pine">{instanceName}</span>.
              </h2>
              {description && <p className="text-base leading-relaxed text-ink-secondary mb-3">{description}</p>}
              <p className="text-[15px] leading-relaxed text-ink-secondary">
                Read the sites you love in one place. When a passage stays with you, share it with the group and tell them why.
              </p>
              <TableNotes shares={shares.slice(0, 2)} />
            </>
          )}

          {step === 1 && (
            <>
              <h2 id="welcome-title" className="font-display text-2xl sm:text-[1.75rem] font-extrabold tracking-[-0.02em] leading-tight text-ink mb-2">
                Pick a few things to read.
              </h2>
              <p className="text-[15px] leading-relaxed text-ink-secondary max-w-prose">
                Follow a site to get its new posts in your reading list. You can change your picks anytime.
              </p>

              {hostPicks.length > 0 && (
                <section className="mt-6 border-t-2 border-pine bg-surface-sunken">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-2 border-b border-edge-subtle">
                    <h3 className="font-display text-lg font-bold text-pine">Recommended by your host</h3>
                    {availablePicks.length > 0 && (
                      <button type="button" className="text-sm font-semibold text-accent underline underline-offset-4 min-h-10"
                        onClick={toggleHostPicks}>
                        {allPicked ? 'Clear host picks' : 'Select all host picks'}
                      </button>
                    )}
                  </div>
                  {hostPicks.map(({ url, title, note }) => {
                    const key = normalizeUrl(url);
                    const mine = followedNormalized.has(key);
                    return (
                      <PickRow key={key} title={title} note={note} detail={note ? undefined : displayHost(url)}
                        checked={mine || pickedNormalized.has(key)} locked={mine}
                        meta={mine ? 'Following' : undefined} onToggle={() => togglePickedUrl(url, title)} />
                    );
                  })}
                </section>
              )}

              {/* Lightweight topic or site discovery search */}
              <section className="mt-5">
                <label htmlFor="welcome-feed-search" className="kicker block mb-1.5">
                  Search by topic or paste a site
                </label>
                <div className="flex items-center gap-2 border border-edge bg-canvas px-3 focus-within:outline focus-within:outline-2 focus-within:outline-[var(--accent)] focus-within:outline-offset-[-1px]">
                  {searching ? (
                    <Loader2 className="w-4 h-4 text-ink-muted shrink-0 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
                  )}
                  <input
                    ref={searchInputRef}
                    id="welcome-feed-search"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Design or kottke.org"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    className="w-full min-w-0 min-h-11 py-2 bg-transparent text-[16px] sm:text-[15px] text-ink placeholder:text-ink-faint focus:outline-none"
                  />
                  {hasSearchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        resetSearch();
                        searchInputRef.current?.focus();
                      }}
                      className="p-1.5 text-ink-muted hover:text-ink shrink-0"
                      aria-label="Clear search"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Quick topic chips */}
                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  <span className="kicker mr-1">Try:</span>
                  {QUICK_TOPICS.map((topic) => {
                    const active = searchQuery.trim().toLowerCase() === topic.toLowerCase();
                    return (
                      <button
                        key={topic}
                        type="button"
                        onClick={() => applyTopicChip(topic)}
                        aria-pressed={active}
                        className={`font-mono text-[11px] uppercase tracking-[0.06em] px-2.5 py-1 border transition-colors ${
                          active
                            ? 'bg-ink text-paper border-ink'
                            : 'bg-canvas text-ink-secondary border-edge-subtle hover:border-edge hover:text-ink'
                        }`}
                      >
                        {topic}
                      </button>
                    );
                  })}
                </div>

                {/* Live resolved candidates (only rendered while searching / query active) */}
                {hasSearchQuery && (
                  <div className="mt-3">
                    {searching && searchResults.length === 0 ? (
                      <div className="border border-edge-subtle px-3 py-3 text-sm text-ink-muted">
                        Searching feeds for "{searchQuery.trim()}"…
                      </div>
                    ) : searchError ? (
                      <div className="border border-edge-subtle px-3 py-3 text-sm text-ink-secondary">
                        {searchError}
                      </div>
                    ) : searchResults.length > 0 ? (
                      <div className="border border-edge">
                        {searchResults.map((candidate) => {
                          const targetUrl = candidate.feedUrl || candidate.url;
                          const norm = normalizeUrl(targetUrl);
                          const mine =
                            candidate.isSubscribed ||
                            followedUrls.has(targetUrl) ||
                            followedNormalized.has(norm);
                          const host = displayHost(candidate.siteUrl || targetUrl);
                          const meta = mine
                            ? 'Following'
                            : candidate.cadenceLabel
                              ? candidate.cadenceLabel
                              : candidate.subscriberCount && candidate.subscriberCount > 0
                                ? `${candidate.subscriberCount} reader${candidate.subscriberCount === 1 ? '' : 's'}`
                                : candidate.platform
                                  ? candidate.platform.toUpperCase()
                                  : host || undefined;
                          return (
                            <PickRow
                              key={candidate.id || targetUrl}
                              checked={mine || pickedNormalized.has(norm)}
                              locked={mine}
                              onToggle={() => togglePickedUrl(targetUrl, candidate.title)}
                              title={candidate.title}
                              detail={candidate.description || host || null}
                              meta={meta}
                            />
                          );
                        })}
                      </div>
                    ) : (
                      <div className="border border-edge-subtle px-3 py-3 text-sm text-ink-muted">
                        No feeds matched "{searchQuery.trim()}". Try a broader topic or paste a full site address.
                      </div>
                    )}
                  </div>
                )}

                {/* Custom search picks kept visible if the user clears the search box */}
                {!hasSearchQuery && extraPickedFromSearch.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="kicker">Picked:</span>
                    {extraPickedFromSearch.map((url) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() => togglePickedUrl(url)}
                        className="inline-flex items-center gap-1.5 px-2 py-1 border border-edge-subtle bg-surface-sunken text-xs text-ink max-w-full"
                        title={`Remove ${pickedTitles[url] || url}`}
                      >
                        <span className="truncate max-w-[14rem]">{pickedTitles[url] || displayHost(url) || url}</span>
                        <X className="w-3 h-3 text-ink-muted shrink-0" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {popularShown.length > 0 && (() => {
                const alreadyCount = popularShown.filter((f) => followedUrls.has(f.url) || followedNormalized.has(normalizeUrl(f.url))).length;
                return (
                <section className="mt-4">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="kicker">People here follow</span>
                    <span className="kicker text-pine">
                      {alreadyCount > 0 ? `${alreadyCount} following` : `${popularShown.length} feeds`}
                      {followCount > 0 ? ` · ${followCount} picked` : ''}
                    </span>
                  </div>
                  <div className="border-y border-edge">
                    {popularShown.map((feed) => {
                      const norm = normalizeUrl(feed.url);
                      const mine = followedUrls.has(feed.url) || followedNormalized.has(norm);
                      return (
                        <PickRow
                          key={feed.id}
                          checked={mine || pickedNormalized.has(norm)}
                          locked={mine}
                          onToggle={() => togglePickedUrl(feed.url, feed.title)}
                          title={feed.title}
                          detail={feed.description}
                          meta={mine ? 'Following' : `${feed.subscriberCount} reader${feed.subscriberCount === 1 ? '' : 's'}`}
                        />
                      );
                    })}
                  </div>
                </section>
                );
              })()}

              {packs.length > 0 && (
                <section className="mt-5">
                  <div className="kicker mb-1.5">Starter packs</div>
                  <div className="border border-edge">
                    {packs.map((pack) => (
                      <PickRow
                        key={pack.id}
                        checked={pickedPacks.has(pack.id)}
                        onToggle={() => toggle(pickedPacks, setPickedPacks, pack.id)}
                        title={pack.name}
                        detail={pack.description}
                        meta={`${pack.feeds.length} feeds`}
                      />
                    ))}
                  </div>
                </section>
              )}

              <section className="mt-5 pt-4 pb-5 border-t border-edge-subtle">
                <div className="kicker mb-1">Coming from another reader?</div>
                <p className="text-sm text-ink-secondary mb-2.5">
                  Export your subscriptions there as an OPML file and bring them all over at once.
                </p>
                <ImportFeedsButton className="btn min-h-0 py-1.5 px-3" />
              </section>
            </>
          )}

          {step === 2 && (
            <>
              <h2 id="welcome-title" className="font-display text-2xl sm:text-[1.75rem] font-extrabold tracking-[-0.02em] leading-tight text-ink mb-3">
                Meet the group.
              </h2>
              {members.length > 0 ? (
                <>
                  <p className="text-[15px] leading-relaxed text-ink-secondary max-w-prose">
                    {memberTotal > members.length ? 'A few of the readers here' : 'Your fellow readers'} share articles and notes in Friends.
                  </p>
                  <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-4 border-t border-edge">
                    {members.map((member) => (
                      <div key={member.id} className="flex items-start gap-3 py-3 border-b border-edge-subtle min-w-0">
                        {member.avatar ? (
                          <img
                            src={communityAssetUrl(member.avatar)}
                            alt=""
                            className="w-9 h-9 rounded-full object-cover flex-shrink-0 avatar-duotone"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-full bg-ink text-canvas flex items-center justify-center font-mono text-sm flex-shrink-0">
                            {(member.displayName?.[0] || member.username[0]).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-[15px] font-semibold text-ink leading-snug truncate">
                            {member.displayName || member.username}
                          </div>
                          {member.bio ? (
                            <div className="text-sm text-ink-secondary line-clamp-2">{member.bio}</div>
                          ) : (
                            <div className="kicker">@{member.username}</div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-[15px] leading-relaxed text-ink-secondary max-w-prose">
                  Friends is where the group shares articles and talks about them. You can invite someone from Settings.
                </p>
              )}
              <TableNotes shares={shares} onRead={(id) => close(`/article/${encodeURIComponent(id)}`)} />
            </>
          )}
        </div>
        </div>

        <div className="welcome-tour-actions flex flex-wrap items-center gap-2 px-5 pt-3 border-t border-edge bg-canvas shrink-0">
          {step > 0 && (
            <button type="button" onClick={() => setStep(step - 1)} disabled={following} className="btn">
              Back
            </button>
          )}
          {step === 2 && members.length > 0 && (
            <button type="button" onClick={() => close('/read')} className="btn ml-auto">
              Start reading
            </button>
          )}
          <button
            ref={primaryRef}
            type="button"
            onClick={step === 0 ? () => setStep(1) : step === 1 ? followAndContinue : () => close(members.length > 0 ? '/friends' : '/read')}
            disabled={following}
            className={`btn btn-ink order-first w-full sm:order-none sm:w-auto ${step === 2 && members.length > 0 ? '' : 'sm:ml-auto'}`}
          >
            {step === 0 && 'Next'}
            {step === 1 && (following
              ? 'Following…'
              : followCount > 0
                ? `Follow ${followCount} feed${followCount === 1 ? '' : 's'}`
                : 'Next')}
            {step === 2 && (members.length > 0 ? "See what they've shared" : 'Start reading')}
          </button>
        </div>
      </div>
    </div>
  );
}
