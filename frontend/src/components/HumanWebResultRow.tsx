import type { ReactNode } from 'react';
import { BookOpen, Check, ExternalLink, Eye, MessageSquare } from 'lucide-react';
import type {
  HumanWebArticle,
  PinnedLensArticle,
  SavedLens,
} from '../lib/api';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { formatAge, stamp } from '../utils/age';
import { openExternalLink } from '../utils/openExternalLink';
import ProvenanceBadges from './ProvenanceBadges';
import PinToLensButton from './PinToLensButton';

export interface HumanWebResultRowProps {
  article: HumanWebArticle;
  index: number;
  isSubscribed?: boolean;
  onRead: (article: HumanWebArticle) => void;
  onPreviewFeed?: (feedUrl: string) => void;
  /** Optional custom pin slot (e.g., 1-click "Pin to this Lens" for LensView owners) */
  pinControl?: ReactNode;
  onPinned?: (pin: PinnedLensArticle, lens: SavedLens) => void;
}

const COMMON_TLD_RE =
  /\.(com|org|net|io|dev|co|edu|gov|me|info|xyz|uk|de|fr|nl|ca|au|jp|ch|se|no|fi|es|it|br|in|app|site|blog|page|world|space|tech|online|social|press|pub|club|news|journal|studio|design|art|work|systems|network|earth|life|today|digital|cloud|media|ink|sh|ai|cc|tv|fm|gg|to|ly|is|be|at|pl|cz|nz|za|sg|hk|tw|kr|eu|us|invalid)$/i;

function normalizeForMatch(raw: string | null | undefined): string {
  if (!raw) return '';
  const stripped = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '')
    .replace(COMMON_TLD_RE, '');
  return stripped.replace(/[^a-z0-9]+/g, '');
}

/**
 * Deduplicates siteName / domain / title so a domain or slug never repeats 2–3x
 * on the same Human Web card.
 */
export function buildHumanWebMetaHeader(
  article: Pick<HumanWebArticle, 'title' | 'domain' | 'siteName'>
): {
  primarySite: string | null;
  secondaryDomain: string | null;
} {
  const titleNorm = normalizeForMatch(decodeHtmlEntities(article.title));
  const domainClean = (article.domain || '').trim().replace(/^www\./i, '');
  const domainNorm = normalizeForMatch(domainClean);
  const siteClean = decodeHtmlEntities((article.siteName || '').trim());
  const siteNorm = normalizeForMatch(siteClean);

  const siteIsDistinctFromTitle = Boolean(siteNorm) && siteNorm !== titleNorm;
  const siteIsDistinctFromDomain =
    Boolean(siteClean) &&
    siteClean.toLowerCase() !== domainClean.toLowerCase() &&
    siteNorm !== domainNorm;

  const domainIsDistinctFromTitle = Boolean(domainNorm) && domainNorm !== titleNorm;

  if (siteClean && siteIsDistinctFromTitle && siteIsDistinctFromDomain) {
    return {
      primarySite: siteClean,
      secondaryDomain: domainClean || null,
    };
  }

  if (domainClean && domainIsDistinctFromTitle) {
    return {
      primarySite: domainClean,
      secondaryDomain: null,
    };
  }

  if (siteClean && siteIsDistinctFromTitle) {
    return {
      primarySite: siteClean,
      secondaryDomain: null,
    };
  }

  return {
    primarySite: null,
    secondaryDomain: null,
  };
}

export default function HumanWebResultRow({
  article,
  index,
  isSubscribed = false,
  onRead,
  onPreviewFeed,
  pinControl,
  onPinned,
}: HumanWebResultRowProps) {
  const { primarySite, secondaryDomain } = buildHumanWebMetaHeader(article);
  const decodedTitle = decodeHtmlEntities(article.title);
  const decodedAuthor = article.author ? decodeHtmlEntities(article.author).trim() : null;
  const authorNorm = normalizeForMatch(decodedAuthor);
  const primaryNorm = normalizeForMatch(primarySite);
  const domainNorm = normalizeForMatch(article.domain);
  const siteNorm = normalizeForMatch(article.siteName);
  // Suppress duplicate byline when author equals siteName / primarySite / domain
  const showAuthor =
    Boolean(decodedAuthor) &&
    decodedAuthor!.toLowerCase() !== (primarySite || '').trim().toLowerCase() &&
    decodedAuthor!.toLowerCase() !== (article.domain || '').trim().toLowerCase() &&
    authorNorm !== primaryNorm &&
    authorNorm !== domainNorm &&
    authorNorm !== siteNorm;

  const hasMetaParts = Boolean(primarySite || secondaryDomain || showAuthor || article.publishedAt);
  const hasFeed = Boolean(article.feedUrl);
  const numStamp = stamp(index);

  return (
    <article className="grid grid-cols-1 sm:grid-cols-[4.25rem_1fr] lg:grid-cols-[4.5rem_1fr] border-b border-edge-subtle last:border-b-0 hover:bg-surface-sunken transition-colors">
      {/* Desktop/tablet left gutter index column; reclaimed on <640px mobile */}
      <div className="hidden sm:flex items-start pl-2.5 lg:pl-3 pr-2 py-3.5 border-r border-edge-subtle">
        <span className="stamp">{numStamp}</span>
      </div>

      <div className="min-w-0 px-4 sm:pl-3 lg:pl-4 sm:pr-4 py-3 sm:py-3.5 space-y-1.5 sm:space-y-2">
        {/* Top line: inline № 001 on mobile + provenance receipts (+ DIRECTORY SITE tag) */}
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="stamp sm:hidden mr-0.5">{numStamp}</span>
          <ProvenanceBadges badges={article.badges} max={4} />
          {article.isDomainCard && (
            <span
              className="provenance-chip provenance-chip--craft"
              title="Directory domain entry — inspect site or open original page"
            >
              Directory site
            </span>
          )}
        </div>

        {/* Deduplicated site / domain / author / age metadata (clean gap spacing, zero orphan middots) */}
        {hasMetaParts && (
          <div className="kicker flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
            {primarySite && (
              <span className="text-ink-secondary normal-case tracking-normal break-all">
                {primarySite}
              </span>
            )}
            {secondaryDomain && (
              <span className="normal-case tracking-normal break-all">
                {secondaryDomain}
              </span>
            )}
            {showAuthor && <span>{decodedAuthor}</span>}
            {article.publishedAt && <span>{formatAge(article.publishedAt)}</span>}
          </div>
        )}

        {/* Headline -> opens in-app clean reader */}
        <h2 className="font-sans text-[17px] font-semibold leading-snug tracking-normal text-ink max-w-2xl">
          <button
            type="button"
            onClick={() => onRead(article)}
            className="text-left hover:text-accent-600 break-words"
          >
            {decodedTitle}
          </button>
        </h2>

        {article.excerpt && (
          <p className="text-sm text-ink-secondary line-clamp-2 leading-relaxed max-w-2xl">
            {decodeHtmlEntities(article.excerpt)}
          </p>
        )}

        {/* Balanced action row: bordered primary controls + paired external links (never orphans THREAD ↗ alone) */}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 sm:gap-2 pt-0.5">
          <div className="inline-flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              data-open-web-read="true"
              onClick={() => onRead(article)}
              className="btn btn-connect hw-touch min-h-0 py-1.5 px-2.5 sm:px-3 text-[11px]"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Read
            </button>

            {pinControl !== undefined ? (
              pinControl
            ) : (
              <PinToLensButton
                article={{
                  url: article.url,
                  title: article.title,
                  excerpt: article.excerpt,
                  author: article.author,
                  siteName: article.siteName,
                  siteUrl: article.siteUrl,
                  feedUrl: article.feedUrl,
                  publishedAt: article.publishedAt,
                  badges: article.badges,
                }}
                responsiveCompact
                align="left"
                onPinned={onPinned}
              />
            )}

            {hasFeed && onPreviewFeed && (
              isSubscribed ? (
                <button
                  type="button"
                  onClick={() => onPreviewFeed(article.feedUrl!)}
                  className="hw-touch inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.06em] px-2.5 py-1.5 border border-pine text-pine hover:bg-canvas whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" />
                  Connected
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onPreviewFeed(article.feedUrl!)}
                  className="hw-touch inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.06em] px-2.5 py-1.5 border border-edge-subtle bg-canvas text-ink-secondary hover:border-ink hover:text-ink transition-colors whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span className="sm:hidden">Feed</span>
                  <span className="hidden sm:inline">Preview feed</span>
                </button>
              )
            )}
          </div>

          <div className="inline-flex items-center gap-3 flex-nowrap shrink-0">
            <button
              type="button"
              onClick={() => openExternalLink(article.url)}
              className="inline-flex items-center gap-1 kicker text-ink-secondary hover:text-ink py-1.5 min-h-[36px] sm:min-h-0 px-0.5 whitespace-nowrap"
            >
              Source
              <ExternalLink className="w-3 h-3" />
            </button>

            {article.discussionUrl && (
              <button
                type="button"
                onClick={() => openExternalLink(article.discussionUrl!)}
                className="inline-flex items-center gap-1 kicker text-ink-secondary hover:text-ink py-1.5 min-h-[36px] sm:min-h-0 px-0.5 whitespace-nowrap"
              >
                <MessageSquare className="w-3 h-3" />
                Thread
                <ExternalLink className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
