import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, ExternalLink, Check, Loader2, ArrowRight, AlertCircle, ChevronRight } from 'lucide-react';
import {
  useAuthStore,
  useFeedPreviewStore,
  useFeedsStore,
  useFoldersStore,
  useSearchFacetsStore,
  useArticlesStore,
} from '../store/useStore';
import {
  discover as discoverApi,
  feeds as feedsApi,
  folders as foldersApi,
  type FeedCadence,
  type FeedPreviewResult,
} from '../lib/api';
import { communityAssetUrl } from '../lib/community';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { formatAge, stamp } from '../utils/age';
import { getFeedHealthIssue } from '../utils/feedHealth';
import toast from 'react-hot-toast';

const CADENCE_OPTIONS: Array<{
  value: FeedCadence;
  label: string;
  summary: string;
}> = [
  {
    value: 'today',
    label: 'TODAY',
    summary: 'Lands in your daily paged stream.',
  },
  {
    value: 'lens',
    label: 'LENS ONLY',
    summary: 'Out of Today; read via Lenses or feed view.',
  },
  {
    value: 'digest',
    label: 'SUNDAY DIGEST',
    summary: 'Quiet; folded into your weekly digest.',
  },
];

function isSyntheticHost(host: string): boolean {
  return /\.invalid$/i.test(host.trim());
}

function displayHost(rawUrl: string | null | undefined): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, '');
  } catch {
    return rawUrl;
  }
}

export default function FeedPreviewDrawer() {
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token);
  const currentUser = useAuthStore((state) => state.user);
  const previewUrl = useFeedPreviewStore((state) => state.previewUrl);
  const closePreview = useFeedPreviewStore((state) => state.closePreview);
  const feeds = useFeedsStore((state) => state.feeds);
  const setFeeds = useFeedsStore((state) => state.setFeeds);
  const setSelectedFeedId = useFeedsStore((state) => state.setSelectedFeedId);
  const setSelectedFolderId = useFeedsStore((state) => state.setSelectedFolderId);
  const setFilter = useArticlesStore((state) => state.setFilter);
  const setBucket = useArticlesStore((state) => state.setBucket);
  const folders = useFoldersStore((state) => state.folders);
  const setFolders = useFoldersStore((state) => state.setFolders);
  const invalidateFacets = useSearchFacetsStore((state) => state.invalidate);

  const [preview, setPreview] = useState<FeedPreviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cadence, setCadence] = useState<FeedCadence>('today');
  const [initialCadence, setInitialCadence] = useState<FeedCadence>('today');
  const [folderId, setFolderId] = useState<string>('');
  const [initialFolderId, setInitialFolderId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [retryingFeed, setRetryingFeed] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  // Load preview whenever previewUrl opens or retries
  useEffect(() => {
    if (!previewUrl || !token) {
      setPreview(null);
      setError(null);
      setConfirmDisconnect(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setConfirmDisconnect(false);

    discoverApi
      .preview(token, previewUrl)
      .then((data) => {
        if (cancelled) return;
        setPreview(data);
        const loadedCadence = (
          data.currentCadence === 'today' ||
          data.currentCadence === 'lens' ||
          data.currentCadence === 'digest'
            ? data.currentCadence
            : 'today'
        ) as FeedCadence;
        setCadence(loadedCadence);
        setInitialCadence(loadedCadence);

        // Match existing subscription's folder if subscribed
        const existingSub = data.subscriptionId
          ? feeds.find((f) => f.id === data.subscriptionId)
          : data.feedId
          ? feeds.find((f) => f.feed.id === data.feedId)
          : undefined;
        const loadedFolder = existingSub?.folderId || '';
        setFolderId(loadedFolder);
        setInitialFolderId(loadedFolder);
      })
      .catch((err) => {
        if (cancelled) return;
        setPreview(null);
        setError(err instanceof Error ? err.message : 'Unable to preview feed');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [previewUrl, token, retryCount]);

  // Close on Escape
  useEffect(() => {
    if (!previewUrl) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePreview();
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [previewUrl, closePreview]);

  if (!previewUrl || !token) return null;

  async function refreshSidebarData() {
    if (!token) return;
    const [feedsData, foldersData] = await Promise.all([
      feedsApi.getAll(token),
      foldersApi.getAll(token).catch(() => folders),
    ]);
    setFeeds(feedsData);
    setFolders(foldersData);
    invalidateFacets();
    window.dispatchEvent(new CustomEvent('feeds-refreshed'));
  }

  async function handleConnect() {
    if (!token || !previewUrl) return;
    const targetUrl = preview?.url || previewUrl;
    setSaving(true);
    try {
      const sub = await feedsApi.subscribe(token, {
        url: targetUrl,
        cadence,
        ...(folderId ? { folderId } : {}),
      });
      await refreshSidebarData();
      setPreview((prev) =>
        prev
          ? {
              ...prev,
              feedId: sub?.feed?.id || prev.feedId,
              isSubscribed: true,
              subscriptionId: sub?.id || prev.subscriptionId,
              currentCadence: cadence,
            }
          : prev
      );
      setInitialCadence(cadence);
      setInitialFolderId(folderId);
      toast.success(`Connected · ${cadence.toUpperCase()}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to connect feed');
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdate() {
    if (!token || !preview?.subscriptionId) return;
    setSaving(true);
    try {
      await feedsApi.update(token, preview.subscriptionId, {
        cadence,
        folderId: folderId || null,
      });
      await refreshSidebarData();
      setPreview((prev) =>
        prev ? { ...prev, currentCadence: cadence } : prev
      );
      setInitialCadence(cadence);
      setInitialFolderId(folderId);
      toast.success('Changes saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update feed');
    } finally {
      setSaving(false);
    }
  }

  async function handleDisconnect() {
    const subId = preview?.subscriptionId || matchedSubscription?.id;
    if (!token || !subId) return;
    setSaving(true);
    try {
      await feedsApi.unsubscribe(token, subId);
      await refreshSidebarData();
      setPreview((prev) =>
        prev
          ? {
              ...prev,
              isSubscribed: false,
              subscriptionId: null,
              currentCadence: null,
            }
          : prev
      );
      setConfirmDisconnect(false);
      toast.success('Feed disconnected');
      if (!preview) closePreview();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to disconnect feed');
    } finally {
      setSaving(false);
    }
  }

  async function handleRetryFeedFetch() {
    const targetFeedId = preview?.feedId || matchedSubscription?.feed.id;
    if (!token || !targetFeedId) return;
    setRetryingFeed(true);
    try {
      const res = await feedsApi.refresh(token, targetFeedId);
      await refreshSidebarData();
      setRetryCount((n) => n + 1);
      toast.success(
        res.articlesAdded > 0
          ? `Feed updated · ${res.articlesAdded} new`
          : 'Feed fetched cleanly'
      );
    } catch (err) {
      await refreshSidebarData().catch(() => {});
      toast.error(err instanceof Error ? err.message : 'Feed is still unreachable');
    } finally {
      setRetryingFeed(false);
    }
  }

  const matchedSubscription =
    (preview?.subscriptionId ? feeds.find((f) => f.id === preview.subscriptionId) : undefined) ||
    (preview?.feedId ? feeds.find((f) => f.feed.id === preview.feedId) : undefined) ||
    feeds.find((f) => f.feed.url === previewUrl);
  const feedIssue = getFeedHealthIssue(matchedSubscription?.feed, { includeSingleFailure: true });

  function handleOpenInReader() {
    if (!preview?.feedId) return;
    setSelectedFeedId(preview.feedId);
    setSelectedFolderId(null);
    setFilter('all');
    setBucket(null);
    closePreview();
    navigate('/read');
  }

  // Place the logged-in user first as "You" when they already follow this feed
  const rawReaders = preview?.communityReaders || [];
  const readerNames = currentUser
    ? [
        ...rawReaders.filter((r) => r.id === currentUser.id),
        ...rawReaders.filter((r) => r.id !== currentUser.id),
      ]
    : rawReaders;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-animate"
      onClick={closePreview}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Feed preview"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg h-dvh bg-canvas border-l border-edge flex flex-col safe-area-top safe-area-bottom modal-animate"
      >
        {/* Top bar */}
        <div className="flex items-center justify-between h-12 pl-5 pr-1 border-b border-edge shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="kicker text-ink">FEED PREVIEW</span>
            {preview?.cadenceLabel && (
              <span className="kicker truncate">· {preview.cadenceLabel}</span>
            )}
            {preview?.isSubscribed && (
              <span className="font-mono text-[10px] uppercase tracking-[0.08em] px-1.5 py-0.5 bg-ink text-paper shrink-0">
                Connected
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={closePreview}
            className="w-11 h-11 flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-sunken shrink-0"
            aria-label="Close preview"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto">
          {loading && (
            <div className="p-6 space-y-5">
              <div className="flex items-center gap-2 kicker">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Inspecting feed…
              </div>
              <div className="space-y-2">
                <div className="skeleton skeleton-title" />
                <div className="skeleton skeleton-text" />
                <div className="skeleton skeleton-text-short" />
              </div>
              <div className="border-t border-edge-subtle pt-4 space-y-3">
                <div className="skeleton skeleton-text" />
                <div className="skeleton skeleton-text" />
                <div className="skeleton skeleton-text" />
              </div>
            </div>
          )}

          {!loading && error && (
            <div className="p-6 space-y-4">
              {matchedSubscription && (
                <div>
                  <h2 className="text-2xl leading-tight text-ink">
                    {decodeHtmlEntities(matchedSubscription.title || matchedSubscription.feed.title)}
                  </h2>
                  {feedIssue?.lastSuccessLabel && (
                    <div className="mt-1 kicker">{feedIssue.lastSuccessLabel}</div>
                  )}
                </div>
              )}
              <div className="flex items-start gap-3 p-4 border border-signal bg-surface-sunken">
                <AlertCircle className="w-4 h-4 text-signal shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="kicker text-signal mb-1">
                    {matchedSubscription ? `Feed not updating · ${feedIssue?.code || 'ERR'}` : 'Preview unavailable'}
                  </div>
                  <p className="text-sm text-ink-secondary break-words">
                    {feedIssue?.summary || error}
                  </p>
                  {feedIssue?.detail && feedIssue.detail !== feedIssue.summary && (
                    <p className="font-mono text-[11px] text-ink-muted mt-1 break-words">{feedIssue.detail}</p>
                  )}
                  <p className="kicker normal-case tracking-normal mt-2 break-all">{previewUrl}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {matchedSubscription ? (
                  <>
                    <button
                      type="button"
                      onClick={handleRetryFeedFetch}
                      disabled={retryingFeed || saving}
                      className="btn btn-ink"
                    >
                      {retryingFeed ? (
                        <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Retrying…</>
                      ) : (
                        'Retry fetch now'
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleDisconnect}
                      disabled={saving || retryingFeed}
                      className="btn btn-disconnect"
                    >
                      {saving ? 'Disconnecting…' : 'Disconnect'}
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setRetryCount((n) => n + 1)}
                      className="btn"
                    >
                      Retry preview
                    </button>
                    <button
                      type="button"
                      onClick={handleConnect}
                      disabled={saving}
                      className="btn btn-ink"
                    >
                      {saving ? 'Connecting…' : 'Connect directly'}
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {!loading && preview && (
            <div>
              {/* Identity header */}
              <div className="px-5 py-5 border-b border-edge">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-2xl leading-tight text-ink">
                      {decodeHtmlEntities(preview.title || displayHost(preview.url))}
                    </h2>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 kicker">
                      {preview.siteUrl &&
                        (isSyntheticHost(displayHost(preview.siteUrl)) ? (
                          <span className="normal-case tracking-normal text-ink-muted">
                            {displayHost(preview.siteUrl)}
                          </span>
                        ) : (
                          <a
                            href={preview.siteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-accent-600 hover:underline underline-offset-2 normal-case tracking-normal"
                          >
                            {displayHost(preview.siteUrl)}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        ))}
                    </div>
                    {(preview.postCount > 0 || preview.lastPostAt) && (
                      <div className="mt-1 kicker">
                        {preview.postCount > 0 && (
                          <span>{preview.postCount} recent posts</span>
                        )}
                        {preview.postCount > 0 && preview.lastPostAt && <span> · </span>}
                        {preview.lastPostAt && (
                          <span>Latest {formatAge(preview.lastPostAt)}</span>
                        )}
                      </div>
                    )}
                  </div>
                  {preview.isSubscribed && preview.feedId && (
                    <button
                      type="button"
                      onClick={handleOpenInReader}
                      className="btn btn-preview min-h-0 py-1.5 px-2.5 text-[11px] shrink-0"
                    >
                      Open feed <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {preview.description && (
                  <p className="mt-3 text-sm text-ink-secondary leading-relaxed">
                    {decodeHtmlEntities(preview.description)}
                  </p>
                )}

                {preview.isSubscribed && feedIssue && (
                  <div className="mt-4 flex items-start justify-between gap-3 p-3 border border-signal bg-surface-sunken">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <AlertCircle className="w-4 h-4 text-signal shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="kicker text-signal">
                          Feed not updating · {feedIssue.code}
                        </div>
                        <p className="text-xs text-ink-secondary mt-0.5 break-words">
                          {feedIssue.summary}
                          {feedIssue.lastSuccessLabel ? ` · ${feedIssue.lastSuccessLabel}` : ''}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleRetryFeedFetch}
                      disabled={retryingFeed}
                      className="btn min-h-0 py-1 px-2 text-[11px] shrink-0"
                    >
                      {retryingFeed ? 'Retrying…' : 'Retry'}
                    </button>
                  </div>
                )}
              </div>

              {/* Community overlap */}
              <div className="px-5 py-3.5 border-b border-edge-subtle bg-surface-sunken">
                {readerNames.length > 0 ? (
                  <div className="flex items-center gap-3">
                    <div className="flex -space-x-1.5 shrink-0">
                      {readerNames.slice(0, 5).map((reader) =>
                        reader.avatar ? (
                          <img
                            key={reader.id}
                            src={communityAssetUrl(reader.avatar)}
                            alt={reader.displayName || reader.username}
                            className="w-6 h-6 rounded-full object-cover avatar-duotone border border-paper"
                          />
                        ) : (
                          <span
                            key={reader.id}
                            className="w-6 h-6 rounded-full bg-ink text-paper font-mono text-[10px] font-semibold flex items-center justify-center border border-paper"
                          >
                            {(reader.displayName || reader.username)[0]?.toUpperCase()}
                          </span>
                        )
                      )}
                    </div>
                    <div className="text-xs text-ink-secondary leading-snug">
                      <span className="kicker text-pine mr-1.5">READ HERE BY</span>
                      {readerNames.slice(0, 4).map((r, idx) => {
                        const isMe = Boolean(currentUser && r.id === currentUser.id);
                        return (
                          <span key={r.id}>
                            {idx > 0 && ', '}
                            {isMe ? (
                              <span className="font-semibold text-ink">You</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  closePreview();
                                  navigate(`/user/${r.id}`);
                                }}
                                className="font-semibold text-ink hover:text-accent-600 underline-offset-2 hover:underline"
                              >
                                {r.displayName || `@${r.username}`}
                              </button>
                            )}
                          </span>
                        );
                      })}
                      {readerNames.length > 4 && (
                        <span className="text-ink-muted"> +{readerNames.length - 4} more</span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="kicker">New to this community — no members follow it yet</div>
                )}
              </div>

              {/* Recent posts */}
              <div className="border-b border-edge">
                <div className="px-5 py-2.5 border-b border-edge-subtle flex items-center justify-between">
                  <span className="kicker text-ink">RECENT DISPATCHES</span>
                  <span className="kicker">{preview.recentPosts.length} sampled</span>
                </div>
                {preview.recentPosts.length === 0 ? (
                  <div className="px-5 py-5 text-sm text-ink-muted">
                    No recent items returned in this feed snapshot.
                  </div>
                ) : (
                  <div>
                    {preview.recentPosts.slice(0, 5).map((post, idx) => (
                      <div
                        key={post.id || post.url || idx}
                        className="px-5 py-3 border-b border-edge-subtle last:border-b-0 hover:bg-surface-sunken"
                      >
                        <div className="flex items-center justify-between gap-2 kicker mb-0.5">
                          <span>{stamp(idx)}</span>
                          {post.publishedAt && <span>{formatAge(post.publishedAt)}</span>}
                        </div>
                        {post.id ? (
                          <button
                            type="button"
                            onClick={() => {
                              closePreview();
                              navigate(`/article/${post.id}`);
                            }}
                            className="text-left text-[15px] font-semibold text-ink hover:text-accent-600 leading-snug block"
                          >
                            {decodeHtmlEntities(post.title)}
                          </button>
                        ) : (
                          <a
                            href={post.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[15px] font-semibold text-ink hover:text-accent-600 leading-snug inline-flex items-baseline gap-1.5"
                          >
                            <span>{decodeHtmlEntities(post.title)}</span>
                            <ExternalLink className="w-3 h-3 shrink-0 text-ink-muted" />
                          </a>
                        )}
                        {post.excerpt && (
                          <p className="mt-1 text-xs text-ink-secondary line-clamp-2 leading-relaxed">
                            {decodeHtmlEntities(post.excerpt)}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Cadence selector */}
              <div className="px-5 py-5 space-y-4">
                <div>
                  <div className="label">DELIVERY CADENCE</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 border border-edge">
                    {CADENCE_OPTIONS.map((opt, i) => {
                      const active = cadence === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setCadence(opt.value)}
                          aria-pressed={active}
                          className={`text-left p-3 transition-colors ${
                            i > 0 ? 'border-t sm:border-t-0 sm:border-l border-edge' : ''
                          } ${
                            active
                              ? 'bg-ink text-paper'
                              : 'bg-canvas text-ink hover:bg-surface-sunken'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-mono text-[11px] font-semibold tracking-[0.08em]">
                              {opt.label}
                            </span>
                            {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </div>
                          <p
                            className={`mt-1 text-xs leading-snug ${
                              active ? 'text-paper/80' : 'text-ink-muted'
                            }`}
                          >
                            {opt.summary}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Folder selector */}
                {folders.length > 0 && (
                  <div>
                    <label htmlFor="preview-folder-select" className="label">
                      FOLDER (OPTIONAL)
                    </label>
                    <select
                      id="preview-folder-select"
                      value={folderId}
                      onChange={(e) => setFolderId(e.target.value)}
                      className="field text-sm py-1.5"
                    >
                      <option value="">Unfiled</option>
                      {folders.map((folder) => (
                        <option key={folder.id} value={folder.id}>
                          {folder.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Collapsible raw RSS feed URL tucked cleanly out of prime hero real estate */}
                <details className="group pt-1 border-t border-edge-subtle">
                  <summary className="list-none cursor-pointer inline-flex items-center gap-1 kicker hover:text-ink select-none">
                    <ChevronRight className="w-3 h-3 transition-transform group-open:rotate-90" />
                    Feed address
                  </summary>
                  <div className="mt-1.5 font-mono text-[11px] text-ink-muted break-all bg-surface-sunken px-2.5 py-1.5 border border-edge-subtle">
                    {preview.url}
                  </div>
                </details>
              </div>
            </div>
          )}
        </div>

        {/* Sticky action footer */}
        {!loading && preview && (
          <div className="px-5 py-3.5 border-t border-edge bg-canvas shrink-0">
            {preview.isSubscribed ? (
              <div className="space-y-2">
                {confirmDisconnect ? (
                  <div className="flex items-center justify-between gap-2 p-2.5 border border-signal bg-surface-sunken">
                    <span className="text-xs text-ink">Disconnect from this feed?</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmDisconnect(false)}
                        className="btn btn-quiet min-h-0 py-1 px-2 text-[11px]"
                      >
                        Keep
                      </button>
                      <button
                        type="button"
                        onClick={handleDisconnect}
                        disabled={saving}
                        className="btn btn-disconnect min-h-0 py-1 px-2.5 text-[11px]"
                      >
                        {saving ? 'Removing…' : 'Disconnect'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleUpdate}
                      disabled={saving || (cadence === initialCadence && folderId === initialFolderId)}
                      className={
                        cadence !== initialCadence || folderId !== initialFolderId
                          ? 'btn btn-ink flex-1'
                          : 'btn flex-1 border-pine/45 bg-canvas text-pine !opacity-100 cursor-default'
                      }
                    >
                      {saving ? (
                        <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…</>
                      ) : cadence !== initialCadence || folderId !== initialFolderId ? (
                        'Save changes'
                      ) : (
                        <><Check className="w-3.5 h-3.5" /> Saved</>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDisconnect(true)}
                      disabled={saving}
                      className="btn btn-disconnect"
                    >
                      Disconnect
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleConnect}
                  disabled={saving}
                  className="btn btn-ink flex-1"
                >
                  {saving ? (
                    <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Connecting…</>
                  ) : (
                    `Connect · ${cadence.toUpperCase()}`
                  )}
                </button>
                <button
                  type="button"
                  onClick={closePreview}
                  className="btn btn-quiet"
                >
                  Close
                </button>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
