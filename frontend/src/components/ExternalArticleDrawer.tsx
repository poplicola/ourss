import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  ExternalLink,
  Eye,
  Globe,
  Loader2,
  MessageSquare,
  RefreshCw,
  Share2,
  X,
} from 'lucide-react';
import {
  discover as discoverApi,
  lenses as lensesApi,
  type ExternalArticleReadResult,
  type ProvenanceBadge,
} from '../lib/api';
import {
  useAuthStore,
  useExternalArticleStore,
  useFeedPreviewStore,
  useFeedsStore,
  useLensesStore,
} from '../store/useStore';
import { safeHtml } from '../lib/safeHtml';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { formatAge } from '../utils/age';
import { openExternalLink } from '../utils/openExternalLink';
import ProvenanceBadges, { normalizeProvenanceBadges } from './ProvenanceBadges';
import PinToLensButton, { type PinnableArticle } from './PinToLensButton';
import ShareLinkModal from './ShareLinkModal';

function extractDomain(rawUrl: string | null | undefined): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

function normalizeUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/\/+$/, '').toLowerCase();
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B HTML`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB HTML`;
  return `${(kb / 1024).toFixed(1)} MB HTML`;
}

function buildCraftReceipt(data: ExternalArticleReadResult): string[] {
  const parts: string[] = [];
  if (data.craft) {
    const size = formatByteSize(data.craft.htmlBytes);
    if (size) parts.push(size);
    if (typeof data.craft.trackerCount === 'number') {
      parts.push(
        `${data.craft.trackerCount} ${data.craft.trackerCount === 1 ? 'tracker' : 'trackers'}`
      );
    }
  }
  if (data.readingMinutes > 0) {
    parts.push(`${data.readingMinutes} min read`);
  }
  if (data.craft?.rssSinceYear) {
    parts.push(`RSS since ${data.craft.rssSinceYear}`);
  } else if (data.craft?.hasRss || data.feedUrl) {
    parts.push('RSS feed');
  }
  return parts;
}

const EXCLUDE_TELEMETRY_BADGES: Array<ProvenanceBadge['kind']> = ['craft', 'rss'];

export default function ExternalArticleDrawer() {
  const navigate = useNavigate();
  const token = useAuthStore((s) => s.token);
  const target = useExternalArticleStore((s) => s.article);
  const closeArticle = useExternalArticleStore((s) => s.closeArticle);
  const openPreview = useFeedPreviewStore((s) => s.openPreview);
  const subscribedFeeds = useFeedsStore((s) => s.feeds);
  const myLenses = useLensesStore((s) => s.mine);
  const pinnedByUrl = useLensesStore((s) => s.pinnedByUrl);
  const hydratedPinLensIds = useLensesStore((s) => s.hydratedPinLensIds);
  const registerPins = useLensesStore((s) => s.registerPins);

  const [data, setData] = useState<ExternalArticleReadResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [showShareModal, setShowShareModal] = useState(false);

  // Fetch readable article body & page-craft receipt, passing fallback title/excerpt
  useEffect(() => {
    if (!target?.url || !token) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);

    discoverApi
      .readArticle(token, target.url, {
        fallbackTitle: target.title,
        fallbackExcerpt: target.excerpt,
      })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Could not extract readable text from this page'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [target?.url, target?.title, target?.excerpt, token, retryCount]);

  // Hydrate existing pin URLs once per lens (only for user's lenses with _count.pins > 0)
  // so opening an already-pinned article directly from Discover shows "Pinned in <Lens> ✓".
  useEffect(() => {
    if (!target?.url || !token) return;
    const unhydrated = myLenses.filter(
      (l) => (l._count?.pins ?? 0) > 0 && !hydratedPinLensIds[l.id]
    );
    if (unhydrated.length === 0) return;

    let cancelled = false;
    Promise.all(
      unhydrated.slice(0, 6).map((lens) =>
        lensesApi
          .getArticles(token, lens.id, { limit: 1 })
          .then((res) => {
            if (!cancelled) {
              registerPins(lens.id, lens.name, res.pinnedArticles ?? []);
            }
          })
          .catch(() => {})
      )
    );

    return () => {
      cancelled = true;
    };
  }, [target?.url, token, myLenses, hydratedPinLensIds, registerPins]);

  // Close on Escape (unless FeedPreviewDrawer or ShareLinkModal is currently stacked on top)
  useEffect(() => {
    if (!target) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        if (useFeedPreviewStore.getState().previewUrl || showShareModal) return;
        e.preventDefault();
        e.stopPropagation();
        closeArticle();
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [target, closeArticle, showShareModal]);

  // Deduplicated trust/origin provenance badges ONLY (craft & rss live exclusively on the telemetry line below)
  const originBadges = useMemo<ProvenanceBadge[]>(() => {
    const combined = [...(target?.badges || []), ...(data?.badges || [])];
    return normalizeProvenanceBadges(combined, EXCLUDE_TELEMETRY_BADGES);
  }, [target?.badges, data?.badges]);

  // Full badges (for pinning to a Lens)
  const pinBadges = useMemo<ProvenanceBadge[]>(() => {
    const combined = [...(target?.badges || []), ...(data?.badges || [])];
    return normalizeProvenanceBadges(combined);
  }, [target?.badges, data?.badges]);

  const subscribedFeedSet = useMemo(() => {
    const set = new Set<string>();
    for (const sub of subscribedFeeds) {
      if (sub.feed?.url) set.add(normalizeUrl(sub.feed.url));
    }
    return set;
  }, [subscribedFeeds]);

  if (!target || !token) return null;

  const domain = data?.domain || extractDomain(target.url);
  const headline = decodeHtmlEntities(data?.title || target.title || domain);
  const siteName = decodeHtmlEntities(data?.siteName || target.siteName || domain);
  const rawByline = data?.byline || target.author || null;
  const decodedByline = rawByline ? decodeHtmlEntities(rawByline).trim() : null;
  // Suppress duplicate byline when author equals siteName or domain (e.g. Robin Sloan · Robin Sloan)
  const showByline =
    Boolean(decodedByline) &&
    decodedByline!.toLowerCase() !== siteName.trim().toLowerCase() &&
    decodedByline!.toLowerCase() !== domain.trim().toLowerCase();

  const publishedAt = data?.publishedAt || target.publishedAt || null;
  const discussionUrl = data?.discussionUrl || target.discussionUrl || null;
  const explicitFeedUrl = data?.feedUrl || target.feedUrl || null;
  const feedPreviewTarget =
    explicitFeedUrl || (data?.craft?.hasRss ? data?.siteUrl || target.siteUrl || target.url : null);
  const isSubscribed =
    Boolean(data?.isSubscribed) ||
    (Boolean(explicitFeedUrl) && subscribedFeedSet.has(normalizeUrl(explicitFeedUrl)));
  const sourceUrl = data?.canonicalUrl || target.url;
  const craftParts = data ? buildCraftReceipt(data) : [];
  const isInteractiveOrEmpty = Boolean(
    data && (data.isInteractiveApp || !data.contentHtml?.trim())
  );
  const preservedExcerpt = data?.excerpt || target.excerpt || null;

  const existingPinRef =
    pinnedByUrl[normalizeUrl(sourceUrl)] || pinnedByUrl[normalizeUrl(target.url)] || null;

  const pinnableArticle: PinnableArticle = {
    url: sourceUrl,
    title: data?.title || target.title || domain,
    excerpt: preservedExcerpt,
    author: decodedByline,
    siteName,
    siteUrl: data?.siteUrl || target.siteUrl || null,
    feedUrl: explicitFeedUrl,
    publishedAt,
    badges: pinBadges,
  };

  function handleProseClick(e: React.MouseEvent<HTMLDivElement>) {
    const anchor = (e.target as HTMLElement | null)?.closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href');
    if (!href) return;
    try {
      const resolved = new URL(href, sourceUrl).href;
      e.preventDefault();
      openExternalLink(resolved);
    } catch {
      // let non-HTTP links behave normally
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex justify-end bg-black/50 backdrop-animate"
      onClick={closeArticle}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Outside article: ${headline}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl h-dvh bg-canvas border-l border-edge flex flex-col safe-area-top safe-area-bottom modal-animate"
      >
        {/* Top bar */}
        <div className="flex items-center justify-between h-12 pl-5 pr-1 border-b border-edge shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="kicker text-ink shrink-0">OUTSIDE ARTICLE</span>
            {domain && (
              <span className="kicker normal-case tracking-normal truncate">
                {domain}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={closeArticle}
            className="w-11 h-11 flex items-center justify-center bg-transparent text-ink-muted hover:text-ink hover:bg-surface-sunken focus:bg-transparent focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink shrink-0"
            aria-label="Close outside article"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable reading surface */}
        <div className="flex-1 overflow-y-auto overflow-x-hidden min-h-0">
          {/* Compact Provenance Receipt Strip: row 1 = trust/origin badges, row 2 = deterministic craft telemetry (no orphaned middots) */}
          {(originBadges.length > 0 || craftParts.length > 0 || loading) && (
            <div className="px-4 sm:px-5 py-2 bg-surface-sunken border-b border-edge space-y-1.5">
              {originBadges.length > 0 && (
                <ProvenanceBadges badges={originBadges} max={4} />
              )}
              {craftParts.length > 0 ? (
                <div className="kicker text-ink-secondary flex flex-wrap items-center gap-x-3 gap-y-1">
                  {craftParts.map((part) => (
                    <span key={part} className="whitespace-nowrap">
                      {part}
                    </span>
                  ))}
                </div>
              ) : loading ? (
                <div className="kicker flex items-center gap-1.5">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Fetching clean text &amp; page receipt…
                </div>
              ) : null}
            </div>
          )}

          {/* Article header + body (generous pb-16 so last line descenders never kiss the sticky footer) */}
          <div className="px-4 sm:px-6 pt-4 pb-16 sm:pt-6">
            <header className="max-w-prose pb-3.5 border-b border-edge-subtle">
              <div className="kicker flex flex-wrap items-center gap-x-3 gap-y-0.5 mb-1.5">
                <span className="text-ink">{siteName}</span>
                {showByline && <span>{decodedByline}</span>}
                {publishedAt && <span>{formatAge(publishedAt)}</span>}
              </div>
              <h1 className="text-2xl sm:text-[28px] leading-[1.15] text-ink break-words">
                {headline}
              </h1>
            </header>

            {loading && (
              <div className="max-w-prose pt-5 space-y-4">
                {target.excerpt && (
                  <p className="text-[17px] leading-[1.7] text-ink-secondary">
                    {decodeHtmlEntities(target.excerpt)}
                  </p>
                )}
                <div className="space-y-2.5 pt-2">
                  <div className="skeleton skeleton-text" />
                  <div className="skeleton skeleton-text" />
                  <div className="skeleton skeleton-text-short" />
                  <div className="skeleton skeleton-text" />
                  <div className="skeleton skeleton-text" />
                </div>
              </div>
            )}

            {!loading && error && (
              <div className="max-w-prose pt-5 space-y-4">
                <div className="flex items-start gap-3 p-4 border border-edge bg-surface-sunken">
                  <AlertCircle className="w-4 h-4 text-signal shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="kicker text-ink mb-1">Clean reader unavailable</div>
                    <p className="text-sm text-ink-secondary break-words">{error}</p>
                    {preservedExcerpt && (
                      <p className="mt-3 pt-3 border-t border-edge-subtle text-sm text-ink-secondary leading-relaxed">
                        {decodeHtmlEntities(preservedExcerpt)}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openExternalLink(sourceUrl)}
                    className="btn btn-ink hw-touch"
                  >
                    Open original page
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setRetryCount((n) => n + 1)}
                    className="btn hw-touch"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry
                  </button>
                </div>
              </div>
            )}

            {!loading && data && (
              <div className="external-reader-body max-w-prose pt-4 sm:pt-5">
                {!isInteractiveOrEmpty ? (
                  <div
                    onClick={handleProseClick}
                    className="article-content break-words overflow-x-hidden"
                    dangerouslySetInnerHTML={{ __html: safeHtml(data.contentHtml) }}
                  />
                ) : (
                  <div className="p-5 border border-edge bg-surface-sunken space-y-3.5">
                    <div className="kicker text-pine flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 shrink-0" />
                      <span>INTERACTIVE WEB TOOL</span>
                    </div>
                    <p className="text-[16px] leading-relaxed text-ink">
                      This link is an interactive web tool rather than a long-form article.
                    </p>
                    {preservedExcerpt && (
                      <p className="text-sm leading-relaxed text-ink-secondary border-t border-edge-subtle pt-3">
                        {decodeHtmlEntities(preservedExcerpt)}
                      </p>
                    )}
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => openExternalLink(sourceUrl)}
                        className="btn btn-ink hw-touch whitespace-nowrap"
                      >
                        <span>Open {domain}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Single-row compact sticky action footer (<=56px, zero wrapping even at 393px iPhone) */}
        <div className="px-3 sm:px-5 py-2 border-t border-edge bg-canvas shrink-0 flex flex-nowrap items-center justify-between gap-1.5 sm:gap-2 min-h-[52px]">
          <div className="flex flex-nowrap items-center gap-1.5 sm:gap-2 min-w-0">
            <PinToLensButton
              article={pinnableArticle}
              placement="up"
              align="left"
              responsiveCompact
              label="Pin to Lens"
              initialPinnedLensName={existingPinRef?.lensName ?? null}
            />
            <button
              type="button"
              onClick={() => setShowShareModal(true)}
              className="hw-touch inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.05em] px-2.5 sm:px-3 py-1.5 border border-edge bg-canvas text-ink hover:bg-surface-sunken transition-colors whitespace-nowrap shrink-0"
              title="Share this page to Friends"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Share</span>
            </button>
            {feedPreviewTarget && (
              <button
                type="button"
                onClick={() => openPreview(feedPreviewTarget)}
                className={`hw-touch inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.05em] px-2.5 sm:px-3 py-1.5 border transition-colors whitespace-nowrap shrink-0 ${
                  isSubscribed
                    ? 'border-pine text-pine bg-canvas hover:bg-surface-sunken'
                    : 'btn-connect'
                }`}
                title={
                  data?.feedTitle
                    ? `Preview ${data.feedTitle}`
                    : 'Inspect this site’s RSS feed & connect'
                }
              >
                {isSubscribed ? (
                  <>
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span className="sm:hidden">Feed</span>
                    <span className="hidden sm:inline">Connected · Feed</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span className="sm:hidden">Feed</span>
                    <span className="hidden sm:inline">Preview feed</span>
                  </>
                )}
              </button>
            )}
          </div>

          <div className="flex flex-nowrap items-center gap-1 sm:gap-2 shrink-0">
            {discussionUrl && (
              <button
                type="button"
                onClick={() => openExternalLink(discussionUrl)}
                className="hw-touch inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-[0.05em] px-2 sm:px-2.5 py-1.5 text-ink-secondary hover:text-ink hover:bg-surface-sunken transition-colors whitespace-nowrap shrink-0"
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
                <span>Thread</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </button>
            )}
            <button
              type="button"
              onClick={() => openExternalLink(sourceUrl)}
              className="hw-touch inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-[0.05em] px-2 sm:px-2.5 py-1.5 text-ink-secondary hover:text-ink hover:bg-surface-sunken transition-colors whitespace-nowrap shrink-0"
            >
              <span>Source</span>
              <ExternalLink className="w-3 h-3 shrink-0" />
            </button>
          </div>
        </div>
      </aside>
      <ShareLinkModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        preload={{
          url: sourceUrl,
          title: data?.title || target.title || domain,
          excerpt: preservedExcerpt,
          domain,
          siteName,
          readingMinutes: data?.readingMinutes ?? null,
          hasRss: Boolean(explicitFeedUrl || data?.craft?.hasRss),
          feedTitle: data?.feedTitle ?? null,
          isInteractiveApp: isInteractiveOrEmpty,
          readerUnavailable: Boolean(error),
        }}
        onShared={(share) => {
          closeArticle();
          if (share?.article?.id) {
            navigate(`/article/${share.article.id}`);
          } else {
            navigate('/friends');
          }
        }}
      />
    </div>
  );
}
