import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Plus, Search, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { discover as discoverApi, feeds as feedsApi, type DirectoryFeedItem, type HumanWebArticle } from '../lib/api';
import { dailyPicks, feedKey, pageUrl, publications, type Publication } from '../lib/discovery';
import {
  useAuthStore, useExternalArticleStore, useFeedPreviewStore, useFeedsStore, useSearchFacetsStore,
} from '../store/useStore';
import HumanWebResultRow from '../components/HumanWebResultRow';
import ShareLinkModal from '../components/ShareLinkModal';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { openExternalLink } from '../utils/openExternalLink';

const heading = 'font-sans text-lg font-semibold leading-snug tracking-normal';
const quiet = 'inline-flex min-h-11 items-center gap-2 text-sm font-medium text-ink-muted hover:text-ink hover:underline';
const more = 'min-h-11 w-full text-sm font-medium text-accent hover:underline';

function followedKeys() {
  return new Set(useFeedsStore.getState().feeds.map(sub => feedKey(sub.feed.url)));
}

function refresh() {
  useSearchFacetsStore.getState().invalidate();
  window.dispatchEvent(new CustomEvent('feeds-refreshed'));
}

function FeaturedHeadline({ token, url }: { token: string; url: string }) {
  const [title, setTitle] = useState('');
  const preview = useFeedPreviewStore(s => s.openPreview);
  useEffect(() => {
    let active = true;
    discoverApi.preview(token, url).then(result => {
      const post = result.recentPosts.find(item => item.title?.trim());
      if (active && post) setTitle(decodeHtmlEntities(post.title.trim()));
    }).catch(() => { /* A missing preview should leave the publication usable. */ });
    return () => { active = false; };
  }, [token, url]);

  if (!title) return null;
  return (
    <button onClick={() => preview(url)}
      className="mt-3 block min-h-11 w-full border-t border-edge-subtle pt-2 text-left text-sm leading-5 text-ink">
      <span className="line-clamp-2">
        <span className="mr-2 text-ink-muted">Latest</span>
        <span className="font-medium underline decoration-edge-subtle underline-offset-4 hover:decoration-current">{title}</span>
      </span>
    </button>
  );
}

function Blog({ row, featured, showPreview }: {
  row: Publication;
  featured?: boolean;
  showPreview?: boolean;
}) {
  const token = useAuthStore(s => s.token)!;
  const preview = useFeedPreviewStore(s => s.openPreview);
  const connected = useFeedsStore(s => s.feeds.some(sub => feedKey(sub.feed.url) === row.key));
  const [pending, setPending] = useState(false);
  const following = connected || row.isSubscribed;

  async function undo(id: string, toastId: string) {
    toast.dismiss(toastId);
    try {
      await feedsApi.unsubscribe(token, id);
      const store = useFeedsStore.getState();
      store.setFeeds(store.feeds.filter(sub => sub.id !== id));
      refresh();
    } catch {
      toast.error('Couldn’t undo follow');
    }
  }

  async function follow() {
    setPending(true);
    try {
      const subscription = await feedsApi.subscribe(token, { url: row.url, cadence: 'today' });
      const store = useFeedsStore.getState();
      store.setFeeds([...store.feeds.filter(sub => sub.id !== subscription.id), subscription]);
      refresh();
      toast(t => (
        <span className="flex items-center gap-3">
          Following {row.title}
          <button className="font-semibold underline" onClick={() => void undo(subscription.id, t.id)}>Undo</button>
        </span>
      ), { duration: 7000 });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Couldn’t follow this blog');
    } finally {
      setPending(false);
    }
  }

  return (
    <article style={featured ? { backgroundColor: 'color-mix(in srgb, var(--pine) var(--tint), transparent)' } : undefined}
      className={featured
      ? 'bg-pine/[0.06] dark:bg-pine/15 [--tint:6%] dark:[--tint:15%] px-5 py-4'
      : 'border-b border-edge-subtle py-3 sm:py-4'}>
      <div className="flex items-center justify-between gap-2">
        <h3 className={featured
          ? 'min-w-0 font-serif text-[24px] sm:text-[27px] leading-snug'
          : 'min-w-0 font-sans text-[17px] font-semibold leading-snug tracking-normal'}>
          <button onClick={() => preview(row.url)} className="block max-w-full text-left hover:underline underline-offset-4">
            <span className="line-clamp-2">{row.title}</span>
          </button>
        </h3>
        <button disabled={following || pending} aria-busy={pending} onClick={follow}
          className="inline-flex min-h-[44px] min-w-[90px] shrink-0 whitespace-nowrap items-center justify-end gap-1 text-sm font-semibold text-pine enabled:hover:underline">
          {following ? <>Following <Check size={15} /></> : <><Plus size={15} />Follow</>}
        </button>
      </div>
      <p className="line-clamp-2 text-sm leading-[21px] text-ink-secondary">{row.description || row.host}</p>
      {row.credit && <p className="mt-1.5 line-clamp-2 text-[13px] leading-5 text-ink-muted">{row.credit}</p>}
      {featured && <FeaturedHeadline token={token} url={row.url} />}
      {showPreview && <button className={quiet} onClick={() => preview(row.url)}>Preview</button>}
    </article>
  );
}

function Landing({ token, userId }: { token: string; userId: string }) {
  // Refresh on a new local day, keeping the list stationary during follow and undo.
  const [day, setDay] = useState(() => new Date().toDateString());
  useEffect(() => {
    function checkDay() {
      if (!document.hidden) setDay(new Date().toDateString());
    }
    const timer = window.setInterval(checkDay, 60000);
    document.addEventListener('visibilitychange', checkDay);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkDay);
    };
  }, []);
  const [rows, setRows] = useState<Publication[]>();
  useEffect(() => {
    let active = true;
    async function load() {
      const [popular, footnotes, neighborhood] = await Promise.all([
        discoverApi.popular(token, 40).catch(() => null),
        discoverApi.footnotes(token).catch(() => null),
        discoverApi.neighborhood(token, undefined, 40).catch(() => null),
      ]);
      if (!active) return;
      const candidates = [
        ...(popular?.feeds ?? []), ...(footnotes?.sources ?? []), ...(neighborhood?.sites ?? []),
      ];
      const followed = followedKeys();
      const community = publications(candidates, followed);
      const directory: DirectoryFeedItem[] = [];
      const needed = 3 - community.filter(p => !p.isSubscribed).length;
      let fallback: Publication[] = [];
      while (active && fallback.filter(p => !p.isSubscribed).length < needed) {
        const page = await discoverApi.directory(token, { offset: directory.length, limit: 100 }).catch(() => null);
        if (!page?.feeds.length) break;
        directory.push(...page.feeds);
        fallback = publications([...candidates, ...directory], followed).slice(community.length);
        if (!page.hasMore) break;
      }
      if (active) setRows(dailyPicks(userId, community, fallback));
    }
    void load();
    return () => { active = false; };
  }, [token, userId, day]);

  return (
    <section className="mt-5 sm:mt-7">
      {rows && <h2 className={heading + ' mb-3'}>{rows.some(row => row.credit) ? 'Community picks' : 'Worth reading'}</h2>}
      {!rows && <p role="status">Loading…</p>}
      {rows?.length === 0 && <p className="text-sm text-ink-muted">No new picks today.</p>}
      {rows?.map((row, i) => <Blog key={row.key} row={row} featured={i === 0} />)}
      <Link to="/discover?browse=1" aria-label="Browse blogs by topic"
        className="group mt-2 flex min-h-11 w-full items-center justify-between gap-3 py-3 text-sm text-pine">
        <span>
          <span className="font-semibold underline-offset-4 group-hover:underline">Browse blogs by topic</span>
          <span className="mt-1 block text-[13px] text-ink-muted">Typography · Books · Science</span>
        </span>
        <ArrowRight size={17} aria-hidden />
      </Link>
    </section>
  );
}

function PageCard({ url }: { url: URL }) {
  const [sharing, setSharing] = useState(false);
  const navigate = useNavigate();
  return (
    <section className="border border-edge-subtle px-5 py-4">
      <h2 className={heading}>{url.hostname}</h2>
      <p className="line-clamp-2 text-sm text-ink-muted">{url.href}</p>
      <div className="mt-2 flex flex-wrap gap-x-6">
        <button className={quiet} onClick={() => openExternalLink(url.href)}>Open page</button>
        <button className={quiet} onClick={() => setSharing(true)}>Share a link</button>
      </div>
      <ShareLinkModal isOpen={sharing} initialUrl={url.href} onClose={() => setSharing(false)}
        onShared={share => toast(t => (
          <span className="flex items-center gap-3">
            Link shared
            <button className="font-semibold underline" onClick={() => {
              toast.dismiss(t.id);
              navigate('/friends');
            }}>View on Table</button>
          </span>
        ), { id: 'shared-' + share.id, duration: 7000 })} />
    </section>
  );
}

function Results({ token, query, source }: { token: string; query: string; source: string }) {
  const sequence = useRef(0);
  const [blogs, setBlogs] = useState<Publication[] | null>();
  const [essays, setEssays] = useState<HumanWebArticle[] | null>();
  const [allBlogs, setAllBlogs] = useState(false);
  const [allEssays, setAllEssays] = useState(false);
  const read = useExternalArticleStore(s => s.openArticle);
  const preview = useFeedPreviewStore(s => s.openPreview);
  const url = pageUrl(query);
  const href = url?.href;

  useEffect(() => {
    const current = ++sequence.current;
    discoverApi.resolve(token, href || query).then(result => {
      if (current !== sequence.current) return;
      const host = href && new URL(href).hostname.replace(/^www\./, '');
      const matches = href ? result.candidates.filter(c =>
        c.source === 'site' || c.source === 'platform' ||
        pageUrl(c.siteUrl || c.url)?.hostname.replace(/^www\./, '') === host
      ) : result.candidates;
      setBlogs(publications(matches, new Set(), !href));
    }).catch(() => {
      if (current === sequence.current) setBlogs(null);
    });
    if (!href) {
      discoverApi.openWeb(token, query.slice(0, 300), source, 30).then(result => {
        if (current === sequence.current) setEssays(result.articles);
      }).catch(() => {
        if (current === sequence.current) setEssays(null);
      });
    }
    return () => { sequence.current++; };
  }, [token, query, source, href]);

  const loading = blogs === undefined || (!url && essays === undefined);
  return (
    <div className="mt-5 space-y-6">
      {!!blogs?.length && (
        <section>
          <h2 className={heading}>Blogs</h2>
          {blogs.slice(0, allBlogs || url ? undefined : 3).map(row =>
            <Blog key={row.key} row={row} showPreview={!!url} />)}
          {!url && !allBlogs && blogs.length > 3 &&
            <button className={more} onClick={() => setAllBlogs(true)}>More results</button>}
        </section>
      )}
      {url && blogs?.length === 0 && <PageCard url={url} />}
      {!!essays?.length && (
        <section>
          <h2 className={heading}>Web essays</h2>
          {essays.slice(0, allEssays ? undefined : 3).map((article, index) =>
            <HumanWebResultRow key={article.id} article={article} index={index}
              isSubscribed={article.isSubscribed} onRead={read} onPreviewFeed={preview} />)}
          {!allEssays && essays.length > 3 &&
            <button className={more} onClick={() => setAllEssays(true)}>More results</button>}
        </section>
      )}
      {loading && <p role="status" className="text-sm text-ink-muted">Searching…</p>}
      {!loading && !blogs?.length && !essays?.length && (!url || blogs === null) &&
        <p role="status">{blogs === null || essays === null ? 'Couldn’t complete the search.' : 'No results found.'}</p>}
    </div>
  );
}

function Browse({ token, topic }: { token: string; topic: string }) {
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Awaited<ReturnType<typeof discoverApi.directory>>>();
  const [error, setError] = useState(false);
  const loading = !data || (offset > 0 && offset >= data.feeds.length);
  useEffect(() => {
    let active = true;
    discoverApi.directory(token, { topic, limit: topic ? 30 : 1, offset }).then(page => {
      if (active) setData(previous => ({
        ...page, feeds: [...(previous?.feeds.slice(0, offset) ?? []), ...page.feeds],
      }));
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [token, topic, offset]);

  return (
    <section className="mt-2">
      <Link className={quiet} to={topic ? '/discover?browse=1' : '/discover'}>
        <ArrowLeft size={15} />{topic ? 'All topics' : 'Discover'}
      </Link>
      <h2 className={heading + ' mb-3 first-letter:uppercase'}>{topic || 'Browse blogs by topic'}</h2>
      {topic ? (
        <>
          {publications(data?.feeds ?? []).map(row => <Blog key={row.key} row={row} />)}
          {data?.hasMore && !error &&
            <button disabled={loading} className={more} onClick={() => setOffset(data.feeds.length)}>Load more blogs</button>}
          {data?.feeds.length === 0 && <p>No blogs found.</p>}
        </>
      ) : (
        <ul className="grid grid-cols-2 gap-x-6">
          {data?.topics.map(({ topic: name }) => (
            <li key={name} className="border-b border-edge-subtle">
              <Link className="block py-3 text-sm font-medium first-letter:uppercase hover:underline"
                to={'/discover?topic=' + encodeURIComponent(name)}>{name}</Link>
            </li>
          ))}
        </ul>
      )}
      {error ? <p role="alert">Couldn’t load the directory.</p> : loading && <p role="status">Loading…</p>}
    </section>
  );
}

export default function DiscoverFeeds() {
  const token = useAuthStore(s => s.token)!;
  const userId = useAuthStore(s => s.user?.id);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = params.get('tab');
  const query = params.get('q')?.trim() || '';
  const source = params.get('source') || 'all';
  const topic = params.get('topic') || '';
  const browse = params.get('browse') === '1' || !!topic;
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(query);
  const text = draft.trim();

  useEffect(() => {
    if (!tab) return;
    const search = query ? '?q=' + encodeURIComponent(query) : '';
    let destination = '/discover';
    if (tab === 'tables') destination = '/lenses/shared' + search;
    if (['directory', 'packs', 'browse'].includes(tab)) destination += '?browse=1';
    if (tab === 'openweb' || tab === 'web') {
      if (query) destination += search + (params.has('source') ? '&source=' + encodeURIComponent(source) : '');
      else input.current?.focus();
    }
    navigate(destination, { replace: true });
  }, [tab, query, params, source, navigate]);

  useEffect(() => { setDraft(query); }, [query, topic, browse, tab]);

  useEffect(() => {
    if (tab || text === query) return;
    const timer = window.setTimeout(() => setParams(text ? { q: text } : {}, { replace: true }), 250);
    return () => window.clearTimeout(timer);
  }, [tab, text, query, setParams]);

  function clear() {
    setDraft('');
    if (query) setParams({}, { replace: true });
    input.current?.focus();
  }

  return (
    <main className="min-w-0 bg-canvas px-4 pt-3 text-ink [overflow-wrap:anywhere] lg:px-6 lg:pt-4">
      {/* This rule is mounted only while Discover supplies its own full search field. */}
      <style>{'.mobile-header button[aria-label="Search your articles"] { display: none; }'}</style>
      <div className="max-w-[720px]">
        <h1 className="sr-only">Discover</h1>
        <form role="search" className="flex h-12 items-center border border-edge-subtle focus-within:border-ink"
          onSubmit={event => {
            event.preventDefault();
            if (text && text !== query) setParams({ q: text }, { replace: true });
          }}>
          <Search size={18} aria-hidden className="mx-3 shrink-0 text-ink-muted" />
          <input type="search" name="q" id="discover-rich-input" ref={input} value={draft} aria-label="Search topics, blogs, or paste a URL"
            placeholder="Search topics, blogs, or paste a URL…" autoComplete="off" autoCapitalize="none"
            className="h-full min-w-0 flex-1 appearance-none [&::-webkit-search-cancel-button]:hidden bg-transparent pr-2 text-base placeholder:text-sm placeholder:text-ink-muted focus:outline-none sm:text-sm"
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => { if (event.key === 'Escape') clear(); }} />
          {draft && <button type="button" className="grid h-11 w-11 place-items-center" onClick={clear}
            aria-label="Clear search"><X size={18} /></button>}
        </form>
        {userId && !tab && (text !== query ? null : query ? (
          <Results key={JSON.stringify([userId, query, source])} token={token} query={query} source={source} />
        ) : browse ? (
          <Browse key={topic} token={token} topic={topic} />
        ) : (
          <Landing key={userId} token={token} userId={userId} />
        ))}
      </div>
    </main>
  );
}
