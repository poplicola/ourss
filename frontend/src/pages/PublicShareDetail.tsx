import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, Link2, Lock, Smartphone } from 'lucide-react';
import { social as socialApi, publicApi } from '../lib/api';
import { communityAssetUrl, communityFetch, communityOrigin, isNativeApp } from '../lib/community';
import { copyLink, makeNativeLink } from '../lib/native';
import { useAuthStore } from '../store/useStore';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { formatAge } from '../utils/age';
import { safeExternalUrl } from '../utils/openExternalLink';
import TestFlightBanner from '../components/TestFlightBanner';
import toast from 'react-hot-toast';

interface SharePermalinkData {
  id: string;
  note: string | null;
  isPublic: boolean;
  createdAt: string;
  user: {
    id: string;
    username: string;
    displayName: string | null;
    avatar: string | null;
  };
  article: {
    id: string;
    title: string;
    url: string;
    excerpt: string | null;
    author: string | null;
    imageUrl: string | null;
    publishedAt: string | null;
    feed: {
      id: string;
      title: string;
      url?: string;
      siteUrl: string | null;
    };
  };
}

interface InstanceSummary {
  name: string;
  description?: string;
  allowRegistration?: boolean;
  testflightUrl?: string | null;
}

function AppLink({ path, destination }: { path: string; destination: string }) {
  const navigate = useNavigate();
  // Native communities require HTTPS, including when previewing the page over HTTP.
  const origin = communityOrigin().replace(/^http:/, 'https:');
  let href: string;
  try {
    href = makeNativeLink(origin, path);
  } catch {
    return null;
  }
  return (
    <a href={href} aria-label="Open in ourss app"
      onClick={event => {
        if (!isNativeApp()) return;
        event.preventDefault();
        navigate(destination);
      }}
      className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-pine hover:underline underline-offset-4">
      <Smartphone size={16} aria-hidden="true" /><span>Open in ourss app</span>
    </a>
  );
}

type RelatedShare = Pick<SharePermalinkData, 'id' | 'article'>;

function RelatedReading({ share }: { share: SharePermalinkData }) {
  const [items, setItems] = useState<RelatedShare[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    const path = `/api/social/u/${encodeURIComponent(share.user.username)}`;
    void communityFetch(path, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const { shares }: { shares: RelatedShare[] } = await response.json();
        if (controller.signal.aborted) return;
        setItems(shares.filter(item =>
          item.article.id !== share.article.id && item.article.feed.id === share.article.feed.id
        ).slice(0, 2));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [share]);

  if (!items.length) return null;
  return (
    <section className="border-t border-edge-subtle py-5">
      <h2 className="font-mono font-normal text-sm tracking-normal text-pine">
        More from {decodeHtmlEntities(share.article.feed.title)}
      </h2>
      <div className="mt-3 grid sm:grid-cols-2 gap-4">
        {items.map(({ id, article }) => (
          <Link key={id} to={`/s/${encodeURIComponent(id)}`}
            className="flex items-center gap-3 font-serif text-lg leading-snug hover:text-pine">
            {article.imageUrl && (
              <img src={article.imageUrl} loading="lazy" alt="" className="w-20 h-14 shrink-0 object-cover"
                onError={event => { event.currentTarget.hidden = true; }} />
            )}
            {decodeHtmlEntities(article.title)}
          </Link>
        ))}
      </div>
    </section>
  );
}

export default function PublicShareDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const previewMode = searchParams.get('preview') === '1';
  const token = useAuthStore((s) => s.token);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  const [share, setShare] = useState<SharePermalinkData | null>(null);
  const [instance, setInstance] = useState<InstanceSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [membersOnly, setMembersOnly] = useState(false);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    setLoading(true);
    setMembersOnly(false);
    setNotFound(false);

    publicApi.getInstance().then(result => {
      if (!cancelled) setInstance(result);
    }).catch(() => undefined);

    socialApi.getShare(id, isAuthenticated ? token : null)
      .catch((error: unknown) => ({ __error: error }))
      .then(shareRes => {
        if (cancelled) return;
        if (shareRes && shareRes.__error) {
          const err = shareRes.__error;
          if (err?.status === 403 || err?.code === 'MEMBERS_ONLY') {
            setMembersOnly(true);
          } else {
            setNotFound(true);
          }
          setLoading(false);
          return;
        }

        if (isAuthenticated && shareRes.article?.id && !previewMode) {
          navigate(`/article/${shareRes.article.id}`, { replace: true });
          return;
        }

        setShare(shareRes);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [id, token, isAuthenticated, navigate, previewMode]);

  const permalink = `${communityOrigin()}/s/${encodeURIComponent(id || '')}`;
  const instanceName = instance?.name || 'ourss';

  async function handleCopyPermalink() {
    if (!share) return;
    try {
      await copyLink(permalink);
      toast.success(share.isPublic ? 'Public link copied' : 'Link copied');
    } catch {
      toast.error('Could not copy link');
    }
  }

  if (loading) {
    return (
      <main className="safe-area-top safe-area-bottom min-h-screen bg-canvas text-ink">
        <div className="pl-4 lg:pl-12 py-10">
          <span className="kicker">Loading…</span>
        </div>
      </main>
    );
  }

  const sharePath = `/s/${encodeURIComponent(id || '')}`;
  const nextPath = membersOnly || !share ? sharePath : `/article/${share.article.id}`;
  const loginPath = `/login?next=${encodeURIComponent(nextPath)}`;
  const masthead = (
    <header className="flex items-center justify-between gap-4 border-b border-edge py-2">
      <Link to={isAuthenticated ? '/friends' : '/'} className="wordmark text-2xl">
        ou<em>r</em>ss
      </Link>
      <AppLink path={nextPath} destination={isAuthenticated && !membersOnly ? nextPath : loginPath} />
    </header>
  );
  const layout = 'safe-area-top safe-area-bottom mx-auto min-h-screen max-w-[50rem] bg-canvas px-5 sm:px-10 text-ink [overflow-wrap:anywhere]';

  if (membersOnly) {
    return (
      <main className={layout}>
        {masthead}
        <section className="mx-auto my-12 sm:my-24 max-w-prose border-y border-edge py-8">
          <div className="kicker text-pine flex items-center gap-2">
            <Lock size={15} aria-hidden="true" /> Members-only share
          </div>
          <h1 className="font-serif font-bold text-4xl sm:text-5xl my-5">A private share</h1>
          <p className="text-ink-secondary text-lg leading-relaxed mb-6">
            Only members of {instanceName} can see this share. Sign in to read it and join the conversation.
          </p>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <Link to={loginPath} className="btn btn-ink min-h-12 normal-case font-sans tracking-normal text-sm">
              Sign in to read &amp; discuss
            </Link>
          </div>
        </section>
      </main>
    );
  }

  if (notFound || !share) {
    return (
      <main className="safe-area-top safe-area-bottom min-h-screen bg-canvas text-ink">
        <header className="flex items-center justify-between h-12 px-4 lg:px-12 border-b border-edge">
          <Link to="/" className="wordmark text-xl">
            ou<em>r</em>ss
          </Link>
        </header>
        <section className="px-4 lg:px-12 py-12 max-w-prose">
          <div className="kicker mb-1">Not found</div>
          <h1 className="text-2xl sm:text-3xl mb-3">This share is no longer available</h1>
          <p className="text-ink-secondary mb-6">
            It may have been unshared or made private.
          </p>
          <Link to={isAuthenticated ? '/friends' : '/'} className="btn">
            <ArrowLeft className="w-3.5 h-3.5" /> {isAuthenticated ? 'Back to Table' : 'Back to home'}
          </Link>
        </section>
      </main>
    );
  }

  const sharerName = share.user.displayName || share.user.username;
  const initials = sharerName.trim().split(/\s+/).slice(0, 2)
    .map(part => Array.from(part)[0]).join('').toUpperCase();
  const articleTitle = decodeHtmlEntities(share.article.title);
  const profile = `/u/${encodeURIComponent(share.user.username)}`;
  const source = safeExternalUrl(share.article.url);
  const publication = decodeHtmlEntities(share.article.feed.title);
  const author = decodeHtmlEntities(share.article.author || '').trim();
  const excerpt = decodeHtmlEntities(share.article.excerpt || '').trim()
    .replace(/^A (?:thoughtful|closer|brief) look at (what|why|how|where|when|who)\b/i, (_, word: string) => word[0].toUpperCase() + word.slice(1));

  return (
    <main className={layout}>
      {masthead}
      <TestFlightBanner url={instance?.testflightUrl} variant="share" className="mt-4" />
      <article className="py-6 sm:py-9">
        <header className="border-b border-edge-subtle pb-5 sm:pb-7">
          <div className="flex items-center gap-3">
            {share.user.avatar ? (
              <img src={communityAssetUrl(share.user.avatar)} alt="" className="w-11 h-11 rounded-full object-cover shrink-0" />
            ) : (
              <div aria-hidden="true" className="w-11 h-11 bg-pine text-paper grid place-items-center font-serif italic text-xl tracking-tight shrink-0">
                {initials}
              </div>
            )}
            <div>
              <Link to={profile} className="font-semibold text-lg hover:underline underline-offset-4">{sharerName}</Link>
              <div className="text-ink-muted text-sm">Shared <time dateTime={share.createdAt}>{formatAge(share.createdAt).toLowerCase()}</time></div>
            </div>
          </div>
          {share.note && (
            <blockquote className="mt-4 max-w-[50ch] font-serif italic text-xl sm:text-2xl leading-snug text-pine whitespace-pre-line [text-wrap:balance]">
              “{share.note}”
            </blockquote>
          )}
        </header>

        <section className="pt-5 sm:pt-7">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm mb-2">
            <span className="font-mono text-pine">{publication}</span>
            {author && author.toLowerCase() !== publication.trim().toLowerCase() && (
              <span className="text-ink-muted">By {author}</span>
            )}
          </div>
          <h1 className="font-serif font-bold text-[clamp(2rem,6vw,2.75rem)] leading-[1.12] tracking-[-0.022em] [text-wrap:balance]">
            <a href={source} target="_blank" rel="noopener noreferrer" className="hover:text-accent">
              {articleTitle}
            </a>
          </h1>
          {share.article.imageUrl && (
            <img key={share.article.imageUrl} src={share.article.imageUrl} alt=""
              className="mt-4 w-full max-h-36 sm:max-h-44 object-contain bg-surface-sunken border border-edge-subtle"
              onError={event => { event.currentTarget.hidden = true; }} />
          )}
          {excerpt && (
            <p className="mt-4 text-base sm:text-lg leading-relaxed text-ink-secondary [text-wrap:pretty]">
              {excerpt}
            </p>
          )}

          <div className="mt-5 flex flex-col sm:flex-row">
            <a href={source} target="_blank" rel="noopener noreferrer"
              className="btn btn-ink min-h-12 normal-case font-sans text-[15px] font-semibold tracking-normal px-6">
              Read at source <ExternalLink size={16} aria-hidden="true" />
            </a>
          </div>
        </section>
        <aside className="mt-6 sm:mt-8 border-t border-edge pt-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-1">
          <div>
            <p className="font-serif text-xl sm:text-2xl [text-wrap:balance]">
              {share.note ? 'Which passage would you share back?' : 'What stayed with you after reading?'}
            </p>
            <p className="mt-1 text-sm text-ink-muted">
              {instanceName === 'ourss' ? 'Join the conversation on ourss.' :
                <>Join the conversation on <strong className="font-medium text-ink">{instanceName}</strong>, an ourss community.</>}
            </p>
          </div>
          <Link to={isAuthenticated ? nextPath : loginPath}
            className="inline-flex items-center min-h-11 text-[15px] font-semibold text-pine underline underline-offset-4 hover:text-accent">
            {isAuthenticated ? 'Open in reader & discuss' : 'Sign in to read & discuss'}
          </Link>
        </aside>
      </article>
      {share.isPublic && <RelatedReading key={share.id} share={share} />}
      <footer className="py-2 border-t border-edge-subtle text-sm flex flex-wrap items-center gap-x-5 text-ink-muted">
        <Link to={profile} className="mr-auto inline-flex items-center min-h-11 hover:underline underline-offset-4">
          More shares by @{share.user.username} →
        </Link>
        {!isAuthenticated && instance?.allowRegistration && (
          <Link to="/register" className="inline-flex items-center min-h-11 hover:underline">Join</Link>
        )}
        <button type="button" onClick={handleCopyPermalink} className="inline-flex min-h-11 items-center gap-2 hover:underline underline-offset-4">
          <Link2 size={16} aria-hidden="true" /> Copy link
        </button>
      </footer>
    </main>
  );
}
