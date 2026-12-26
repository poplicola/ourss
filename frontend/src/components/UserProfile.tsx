import ReportButton from './ReportButton';
import BlockMemberButton from './BlockMemberButton';
import { communityAssetUrl } from '../lib/community';
import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Heart, ExternalLink, Trash2, Check, Eye, Plus, Loader2 } from 'lucide-react';
import {
  useAuthStore,
  useArticlesStore,
  useLikedArticlesStore,
  useFeedsStore,
  useFeedPreviewStore,
  useLensesStore,
  useSearchFacetsStore,
} from '../store/useStore';
import {
  social as socialApi,
  articles as articlesApi,
  discover as discoverApi,
  feeds as feedsApi,
  lenses as lensesApi,
  type PopularFeedItem,
} from '../lib/api';
import { openExternalLink } from '../utils/openExternalLink';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { formatAge, stamp } from '../utils/age';
import toast from 'react-hot-toast';

interface UserProfileData {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
  bio: string | null;
}

interface SharedArticle {
  id: string;
  note?: string;
  isPublic: boolean;
  createdAt: string;
  user: UserProfileData;
  article: {
    id: string;
    title: string;
    excerpt?: string;
    url: string;
    imageUrl?: string;
    publishedAt?: string;
    feed: {
      id?: string;
      title: string;
      url?: string;
    };
    _count: {
      comments: number;
      shares: number;
    };
  };
}

function normalizeUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/\/+$/, '').toLowerCase();
}

function displayHost(rawUrl: string | null | undefined): string {
  if (!rawUrl) return '';
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./, '').toLowerCase();
    if (!host || host.endsWith('.invalid') || host.endsWith('.example') || host === 'localhost') {
      return '';
    }
    return host;
  } catch {
    return '';
  }
}

export default function UserProfile() {
  const { userId } = useParams<{ userId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const token = useAuthStore((state) => state.token)!;
  const authUser = useAuthStore((state) => state.user)!;
  const updateArticle = useArticlesStore((state) => state.updateArticle);
  const { addLikedArticle, removeLikedArticle, isArticleLiked } = useLikedArticlesStore();
  const subscribedFeeds = useFeedsStore((state) => state.feeds);
  const setFeeds = useFeedsStore((state) => state.setFeeds);
  const openFeedPreview = useFeedPreviewStore((state) => state.openPreview);
  const myLenses = useLensesStore((state) => state.mine);
  const communityLenses = useLensesStore((state) => state.community);
  const lensesLoaded = useLensesStore((state) => state.loaded);
  const setLenses = useLensesStore((state) => state.setLenses);
  const invalidateFacets = useSearchFacetsStore((state) => state.invalidate);

  const [user, setUser] = useState<UserProfileData | null>(null);
  const [sharedArticles, setSharedArticles] = useState<SharedArticle[]>([]);
  const [loading, setLoading] = useState(true);
  const [memberFeeds, setMemberFeeds] = useState<PopularFeedItem[]>([]);
  const [loadingFeeds, setLoadingFeeds] = useState(false);
  const [feedsLoaded, setFeedsLoaded] = useState(false);
  const [connectingUrls, setConnectingUrls] = useState<Set<string>>(new Set());
  const [showUnshareConfirm, setShowUnshareConfirm] = useState<string | null>(null);

  const activeTab: 'shared' | 'feeds' = searchParams.get('tab') === 'feeds' ? 'feeds' : 'shared';

  function selectTab(next: 'shared' | 'feeds') {
    setSearchParams(next === 'feeds' ? { tab: 'feeds' } : {}, { replace: true });
  }

  useEffect(() => {
    async function loadUserShares() {
      if (!userId) return;

      setLoading(true);
      setMemberFeeds([]);
      setFeedsLoaded(false);
      try {
        const data = await socialApi.getUserShares(token, userId);
        setUser(data.user);
        setSharedArticles(data.shares);

        // Populate liked articles store from user shares
        data.shares.forEach(share => {
          if (share.article.isLiked) {
            addLikedArticle(share.article.id);
          }
        });
      } catch {
        toast.error('Failed to load user shares');
        navigate('/');
      } finally {
        setLoading(false);
      }
    }

    loadUserShares();
  }, [userId, token, navigate, addLikedArticle]);

  // Load feeds this member reads via discover.readBy
  useEffect(() => {
    if (!user?.username) return;
    let cancelled = false;
    setLoadingFeeds(true);
    discoverApi
      .readBy(token, user.username)
      .then((res) => {
        if (cancelled) return;
        setMemberFeeds(Array.isArray(res?.feeds) ? res.feeds : []);
        setFeedsLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setMemberFeeds([]);
        setFeedsLoaded(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingFeeds(false);
      });
    return () => { cancelled = true; };
  }, [token, user?.username]);

  // Ensure lenses store is populated if navigating directly to a user profile
  useEffect(() => {
    if (lensesLoaded) return;
    let cancelled = false;
    lensesApi
      .getAll(token)
      .then((res) => {
        if (!cancelled && res && Array.isArray(res.mine) && Array.isArray(res.community)) {
          setLenses(res.mine, res.community);
        }
      })
      .catch(() => {
        // Optional enrichment
      });
    return () => { cancelled = true; };
  }, [token, lensesLoaded, setLenses]);

  const subscribedFeedIds = useMemo(
    () => new Set(subscribedFeeds.map((f) => f.feed.id)),
    [subscribedFeeds]
  );

  const subscribedFeedUrls = useMemo(
    () => new Set(subscribedFeeds.map((f) => normalizeUrl(f.feed.url))),
    [subscribedFeeds]
  );

  const feedUrlById = useMemo(() => {
    const map = new Map<string, string>();
    subscribedFeeds.forEach((f) => map.set(f.feed.id, f.feed.url));
    memberFeeds.forEach((f) => { if (!map.has(f.id)) map.set(f.id, f.url); });
    return map;
  }, [subscribedFeeds, memberFeeds]);

  // Shared Reading Tables authored by this member
  const memberTables = useMemo(() => {
    if (!user) return [];
    const seen = new Set<string>();
    return [...myLenses, ...communityLenses].filter((lens) => {
      if (!lens.isShared || lens.userId !== user.id) return false;
      if (seen.has(lens.id)) return false;
      seen.add(lens.id);
      return true;
    });
  }, [user, myLenses, communityLenses]);

  function isFeedConnected(feed: PopularFeedItem): boolean {
    return (
      subscribedFeedIds.has(feed.id) ||
      subscribedFeedUrls.has(normalizeUrl(feed.url)) ||
      (subscribedFeeds.length === 0 && feed.isSubscribed)
    );
  }

  async function handleConnectFeed(feed: PopularFeedItem) {
    const urlKey = normalizeUrl(feed.url);
    if (connectingUrls.has(urlKey)) return;
    setConnectingUrls((prev) => new Set(prev).add(urlKey));
    try {
      await feedsApi.subscribe(token, { url: feed.url, cadence: 'today' });
      const freshFeeds = await feedsApi.getAll(token);
      setFeeds(freshFeeds);
      invalidateFacets();
      window.dispatchEvent(new CustomEvent('feeds-refreshed'));
      setMemberFeeds((prev) =>
        prev.map((item) => (item.id === feed.id ? { ...item, isSubscribed: true } : item))
      );
      toast.success(`Connected to ${feed.title}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to connect feed');
    } finally {
      setConnectingUrls((prev) => {
        const next = new Set(prev);
        next.delete(urlKey);
        return next;
      });
    }
  }

  async function handleToggleLike(articleId: string, isLiked: boolean) {
    try {
      if (isLiked) {
        await articlesApi.unlike(token, articleId);
        removeLikedArticle(articleId);
      } else {
        await articlesApi.like(token, articleId);
        addLikedArticle(articleId);
      }

      // Update the article in the shared articles list
      setSharedArticles(prev =>
        prev.map(share =>
          share.article.id === articleId
            ? { ...share, article: { ...share.article, isLiked: !isLiked } }
            : share
        )
      );

      // Also update the global articles store if the article exists there
      updateArticle(articleId, { isLiked: !isLiked });
    } catch {
      toast.error('Failed to update article');
    }
  }

  async function handleUnshare(shareId: string) {
    try {
      await socialApi.deleteShare(token, shareId);
      setSharedArticles(prev => prev.filter(share => share.id !== shareId));
      setShowUnshareConfirm(null);
      toast.success('Article unshared');
    } catch {
      toast.error('Failed to unshare article');
    }
  }

  if (loading) {
    return (
      <div className="pl-4 lg:pl-6 py-10">
        <span className="kicker">Loading…</span>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="pl-4 lg:pl-6 pr-4 py-10 max-w-list">
        <div className="kicker mb-1">Not found</div>
        <p className="text-ink-secondary mb-4">That user doesn't exist.</p>
        <button onClick={() => navigate('/users')} className="btn">Go back</button>
      </div>
    );
  }

  return (
    <div className="min-h-full bg-canvas page-transition">
      {/* Toolbar */}
      <div className="sticky top-0 z-10 flex items-center border-b border-edge bg-canvas">
        <button
          type="button"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/users'))}
          className="tool"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back
        </button>
        <span className="flex-1" />
        {user.id !== authUser.id && (
          <div className="flex items-center gap-1 pr-2 lg:pr-4 shrink-0">
            <span className="[&>button]:border-0 [&>button]:px-2.5 [&>button]:py-0 [&>button]:min-h-[2.75rem] [&>button]:text-[11px] [&>button]:tracking-[0.08em] [&>button]:text-ink-muted [&>button:hover]:text-ink [&>button:hover]:bg-surface-sunken">
              <BlockMemberButton userId={user.id} username={user.username} />
            </span>
            <span className="h-3.5 w-px bg-edge-subtle" aria-hidden="true" />
            <ReportButton
              targetType="user"
              targetId={user.id}
              label="Report member"
              className="!px-2.5 !min-h-[2.75rem] hover:bg-surface-sunken hover:!no-underline"
            />
          </div>
        )}
      </div>

      {/* Header */}
      <div className="flex items-start gap-4 pl-4 lg:pl-6 pr-4 pt-8 pb-5 border-b border-edge-subtle">
        {user.avatar ? (
          <img
            src={communityAssetUrl(user.avatar)}
            alt={user.username}
            className="w-14 h-14 rounded-full object-cover avatar-duotone flex-shrink-0"
          />
        ) : (
          <div className="w-14 h-14 rounded-full bg-ink text-paper flex items-center justify-center font-display font-extrabold text-xl flex-shrink-0">
            {user.username[0].toUpperCase()}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="kicker mb-1">
            @{user.username} · {sharedArticles.length} shared
            {feedsLoaded && <> · {memberFeeds.length} {memberFeeds.length === 1 ? 'feed' : 'feeds'}</>}
            {memberTables.length > 0 && <> · {memberTables.length} {memberTables.length === 1 ? 'lens' : 'lenses'}</>}
          </div>
          <h1 className="text-3xl">{user.displayName || user.username}</h1>
          {user.bio && (
            <p className="text-ink-secondary mt-2 max-w-prose leading-relaxed">{user.bio}</p>
          )}
        </div>
      </div>

      {/* Shared lenses authored by this member */}
      {memberTables.length > 0 && (
        <div className="px-4 lg:px-6 py-3.5 border-b border-edge-subtle bg-surface-sunken">
          <div className="kicker text-ink mb-2">
            Shared lenses · {memberTables.length}
          </div>
          <div
            className={
              memberTables.length === 1
                ? 'max-w-2xl'
                : 'grid grid-cols-1 xl:grid-cols-2 gap-2.5 max-w-5xl'
            }
          >
            {memberTables.map((table) => (
              <button
                key={table.id}
                type="button"
                onClick={() => navigate(`/lens/${table.id}`)}
                className="w-full max-w-2xl text-left px-4 py-3 border border-edge-subtle bg-canvas hover:border-edge hover:bg-surface-sunken transition-colors min-w-0 block"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-ink truncate">
                    <span className="font-mono text-accent-600 mr-1.5" aria-hidden="true">◇</span>
                    {table.name}
                  </span>
                  <span className="kicker shrink-0">Open →</span>
                </div>
                {table.description && (
                  <p className="mt-1 text-xs text-ink-secondary leading-relaxed line-clamp-2">
                    {table.description}
                  </p>
                )}
                <div className="mt-1.5 font-mono text-[11px] text-ink-muted truncate">
                  {table.query}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Field-Lab 2-tab rail: Shared | Feeds */}
      <div className="rail bg-canvas" role="tablist" aria-label={`${user.displayName || user.username} profile sections`}>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'shared'}
          onClick={() => selectTab('shared')}
          className={`rail-tab ${activeTab === 'shared' ? 'is-active' : ''}`}
        >
          Shared · {sharedArticles.length}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'feeds'}
          onClick={() => selectTab('feeds')}
          className={`rail-tab ${activeTab === 'feeds' ? 'is-active' : ''}`}
        >
          Feeds{feedsLoaded ? ` · ${memberFeeds.length}` : ''}
        </button>
        <span className="rail-spacer" />
        <span className="kicker self-center px-4 hidden sm:inline text-ink-muted">
          {activeTab === 'feeds' ? `What @${user.username} reads` : `Shared by @${user.username}`}
        </span>
      </div>

      {/* Shared articles tab */}
      {activeTab === 'shared' && (
        <div>
          {sharedArticles.length === 0 ? (
            <div className="pl-4 lg:pl-6 pr-4 py-10 max-w-list">
              <div className="kicker mb-1">Empty</div>
              <p className="text-ink-secondary">Nothing shared yet.</p>
            </div>
          ) : (
            sharedArticles.map((share, index) => {
              const liked = isArticleLiked(share.article.id);
              const knownFeedUrl =
                share.article.feed.url ||
                (share.article.feed.id ? feedUrlById.get(share.article.feed.id) : undefined);
              return (
                <article
                  key={share.id}
                  onClick={() => navigate(`/article/${share.article.id}`)}
                  className="grid grid-cols-[3.5rem_1fr] lg:grid-cols-[4.5rem_1fr] border-b border-edge-subtle cursor-pointer hover:bg-surface-sunken"
                >
                  <div className="flex items-start pl-2 lg:pl-3 pr-2 py-3 border-r border-edge-subtle">
                    <span className="stamp">{stamp(index)}</span>
                  </div>
                  <div className="min-w-0 pl-3 lg:pl-4 pr-4 py-2.5 max-w-list">
                    <div className="kicker uppercase flex items-center gap-2">
                      <span className="truncate">
                        {knownFeedUrl ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openFeedPreview(knownFeedUrl);
                            }}
                            title="Preview feed & delivery cadence"
                            className="uppercase hover:text-accent-600 hover:underline underline-offset-2 transition-colors"
                          >
                            {share.article.feed.title}
                          </button>
                        ) : (
                          share.article.feed.title
                        )}
                        {share.article.publishedAt && <> · {formatAge(share.article.publishedAt)}</>}
                        {' · shared '}{formatAge(share.createdAt)}
                        {share.isPublic && <> · public</>}
                      </span>
                      {share.user.id === authUser.id && (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setShowUnshareConfirm(share.id); }}
                          className="ml-auto p-1 text-ink-muted hover:text-signal"
                          title="Unshare this article"
                          aria-label="Unshare this article"
                        >
                          <Trash2 className="w-3.5 h-3.5 stroke-[1.75]" />
                        </button>
                      )}
                    </div>
                    <h2 className="font-sans text-[18px] font-semibold leading-snug tracking-normal text-ink line-clamp-2">
                      {decodeHtmlEntities(share.article.title)}
                    </h2>
                    {share.note && (
                      <p className="mt-1 text-sm text-ink-secondary border-l-2 border-ink pl-3 leading-relaxed">
                        {share.note}
                      </p>
                    )}
                    {share.article.excerpt && (
                      <p className="mt-1 text-sm text-ink-secondary leading-relaxed line-clamp-2">
                        {decodeHtmlEntities(share.article.excerpt)}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 mt-2 kicker uppercase">
                      <a
                        href={share.article.url}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          openExternalLink(share.article.url);
                        }}
                        className="inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1.5 uppercase text-ink-secondary hover:text-ink transition-colors"
                      >
                        <ExternalLink className="w-3 h-3 stroke-[1.75]" aria-hidden="true" />
                        <span>Source</span>
                      </a>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); handleToggleLike(share.article.id, liked); }}
                        aria-pressed={liked}
                        className={`inline-flex min-h-11 lg:min-h-0 lg:py-0.5 items-center gap-1.5 uppercase hover:text-ink transition-colors ${liked ? 'text-accent-600' : 'text-ink-secondary'}`}
                        title={liked ? 'Unlike' : 'Like'}
                      >
                        <Heart className="w-3 h-3 stroke-[1.75]" fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
                        <span>{liked ? 'Liked' : 'Like'}</span>
                      </button>
                      {share.article._count.comments > 0 && (
                        <span className="uppercase text-ink-muted">
                          {share.article._count.comments} {share.article._count.comments === 1 ? 'comment' : 'comments'}
                        </span>
                      )}
                      {share.article._count.shares > 0 && (
                        <span className="uppercase text-ink-muted">
                          {share.article._count.shares} {share.article._count.shares === 1 ? 'share' : 'shares'}
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {/* Feeds tab: what @username reads */}
      {activeTab === 'feeds' && (
        <div>
          {loadingFeeds ? (
            <div className="pl-4 lg:pl-6 py-10 flex items-center gap-2 kicker">
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              <span>Loading feeds…</span>
            </div>
          ) : memberFeeds.length === 0 ? (
            <div className="pl-4 lg:pl-6 pr-4 py-10 max-w-list">
              <div className="kicker mb-1">No feeds</div>
              <p className="text-ink-secondary">
                @{user.username} hasn’t connected any feeds yet.
              </p>
            </div>
          ) : (
            memberFeeds.map((feed, index) => {
              const connected = isFeedConnected(feed);
              const isConnecting = connectingUrls.has(normalizeUrl(feed.url));
              const host = displayHost(feed.siteUrl || feed.url);
              return (
                <div
                  key={feed.id}
                  className="grid grid-cols-[3.5rem_1fr] lg:grid-cols-[4.5rem_1fr] border-b border-edge-subtle hover:bg-surface-sunken transition-colors"
                >
                  <div className="flex items-start pl-2 lg:pl-3 pr-2 py-3.5 border-r border-edge-subtle">
                    <span className="stamp">{stamp(index)}</span>
                  </div>
                  <div className="min-w-0 pl-3 lg:pl-4 pr-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3 max-w-4xl">
                    <div className="min-w-0 flex-1">
                      <div className="kicker flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        {host && <span className="normal-case tracking-normal text-ink-muted">{host}</span>}
                        {feed.cadenceLabel && (
                          <span>{host ? '· ' : ''}{feed.cadenceLabel}</span>
                        )}
                        {feed.lastPostAt && (
                          <span>· latest {formatAge(feed.lastPostAt)}</span>
                        )}
                        {feed.subscriberCount > 1 && (
                          <span>· {feed.subscriberCount} readers</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => openFeedPreview(feed.url)}
                        title="Preview feed & delivery cadence"
                        className="text-left font-sans text-[17px] font-semibold text-ink hover:text-accent-600 leading-snug mt-0.5 block max-w-full truncate transition-colors"
                      >
                        {decodeHtmlEntities(feed.title || host || feed.url)}
                      </button>
                      {feed.description && (
                        <p className="mt-1 text-sm text-ink-secondary line-clamp-2 leading-relaxed">
                          {decodeHtmlEntities(feed.description)}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openFeedPreview(feed.url)}
                        className="btn btn-preview min-h-0 py-1.5 px-2.5 text-[11px]"
                        title={connected ? 'Preview feed & adjust cadence' : 'Preview recent posts & cadence'}
                      >
                        <Eye className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" />
                        <span>Preview</span>
                      </button>
                      <div className="w-[7.5rem] shrink-0 flex justify-end">
                        {connected ? (
                          <span className="w-full inline-flex items-center justify-center gap-1 px-2.5 py-1.5 border border-edge-subtle bg-surface-sunken kicker text-pine">
                            <Check className="w-3 h-3 stroke-[2]" aria-hidden="true" />
                            <span>Connected</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleConnectFeed(feed)}
                            disabled={isConnecting}
                            className="btn btn-connect w-full min-h-0 py-1.5 px-2.5 text-[11px]"
                          >
                            {isConnecting ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                                <span>Connecting</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" />
                                <span>Connect</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Unshare confirmation */}
      {showUnshareConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 backdrop-animate">
          <div className="bg-canvas border border-ink p-6 w-full max-w-md mx-4 modal-animate">
            <div className="kicker mb-1">Unshare</div>
            <h3 className="text-xl mb-3">Remove this share?</h3>
            <p className="text-ink-secondary mb-6">This can't be undone.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowUnshareConfirm(null)} className="btn btn-quiet">
                Cancel
              </button>
              <button type="button" onClick={() => handleUnshare(showUnshareConfirm)} className="btn btn-danger">
                Unshare
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
