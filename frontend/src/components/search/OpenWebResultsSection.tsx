import { BookOpen, Eye, Globe, Loader2 } from 'lucide-react';
import type { HumanWebArticle, OpenWebSearchResponse } from '../../lib/api';
import ProvenanceBadges from '../ProvenanceBadges';
import PinToLensButton from '../PinToLensButton';
import { buildHumanWebMetaHeader } from '../HumanWebResultRow';
import { decodeHtmlEntities } from '../../utils/decodeHtml';
import { formatAge } from '../../utils/age';

export interface OpenWebResultsSectionProps {
  cleanOpenWebQuery: string;
  openWebAttribution: string;
  openWebLoading: boolean;
  openWebError: string | null;
  openWebResults: OpenWebSearchResponse | null;
  openWebHits: HumanWebArticle[];
  startIndex: number;
  activeResultIdx: number;
  onHoverIndex: (idx: number) => void;
  onOpenArticle: (item: HumanWebArticle) => void;
  onPreviewFeed: (feedUrl: string) => void;
  onOpenInDiscover: () => void;
}

export default function OpenWebResultsSection({
  cleanOpenWebQuery,
  openWebAttribution,
  openWebLoading,
  openWebError,
  openWebResults,
  openWebHits,
  startIndex,
  activeResultIdx,
  onHoverIndex,
  onOpenArticle,
  onPreviewFeed,
  onOpenInDiscover,
}: OpenWebResultsSectionProps) {
  const totalOpenWebCount =
    openWebResults?.totalAvailable ?? openWebResults?.articles.length ?? 0;
  const hasMoreInDiscover =
    Boolean(openWebResults?.totalAvailable) &&
    (openWebResults?.totalAvailable ?? 0) > openWebHits.length;

  return (
    <section className="border-b border-edge-subtle">
      <div className="px-4 py-2 bg-surface-sunken border-b border-edge-subtle flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="kicker text-pine flex items-center gap-1.5">
            <Globe className="w-3 h-3 shrink-0" />
            <span>
              BEYOND YOUR FEEDS · HUMAN WEB
              {totalOpenWebCount > 0 ? ` · ${totalOpenWebCount}` : ''}
            </span>
          </div>
          <div className="kicker text-[10px] truncate mt-0.5">
            {openWebAttribution}
          </div>
        </div>
        {openWebLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-pine shrink-0" />}
      </div>

      {cleanOpenWebQuery.length < 2 ? (
        <div className="px-4 py-4 text-xs text-ink-muted">
          Type at least 2 characters to search Marginalia, Kagi Small Web, Are.na &amp; your 2-hop graph.
        </div>
      ) : openWebLoading && openWebHits.length === 0 ? (
        <div className="px-4 py-5 flex items-center gap-2 kicker">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          Scouting the human web…
        </div>
      ) : openWebError ? (
        <div className="px-4 py-4 text-xs text-ink-secondary">
          {openWebError}
        </div>
      ) : openWebHits.length === 0 ? (
        <div className="px-4 py-4 text-xs text-ink-muted">
          No human-web matches for <span className="font-mono text-ink">{cleanOpenWebQuery}</span>.
        </div>
      ) : (
        <div>
          {openWebHits.map((item, idx) => {
            const myIdx = startIndex + idx;
            const isAct = myIdx === activeResultIdx;
            const openThisArticle = () => onOpenArticle(item);
            const { primarySite, secondaryDomain } = buildHumanWebMetaHeader(item);
            const hasMetaLine = Boolean(primarySite || secondaryDomain || item.publishedAt);
            return (
              <div
                key={item.id}
                onMouseEnter={() => onHoverIndex(myIdx)}
                className={`px-4 py-3 border-b border-edge-subtle last:border-b-0 border-l-2 space-y-2 ${
                  isAct
                    ? 'switchboard-row-active'
                    : 'border-l-transparent hover:bg-surface-sunken'
                }`}
              >
                <div
                  className="min-w-0 cursor-pointer"
                  onClick={openThisArticle}
                >
                  {hasMetaLine && (
                    <div className="kicker flex flex-wrap items-center gap-x-2 gap-y-0.5 mb-1">
                      {primarySite && (
                        <span className="normal-case tracking-normal text-ink-secondary truncate">
                          {primarySite}
                        </span>
                      )}
                      {secondaryDomain && (
                        <span className="normal-case tracking-normal text-ink-muted truncate">
                          {primarySite ? '· ' : ''}
                          {secondaryDomain}
                        </span>
                      )}
                      {item.publishedAt && (
                        <span>
                          {primarySite || secondaryDomain ? '· ' : ''}
                          {formatAge(item.publishedAt)}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="text-[14px] font-semibold text-ink leading-snug line-clamp-2">
                    {decodeHtmlEntities(item.title)}
                  </div>
                  {item.excerpt && (
                    <div className="text-xs text-ink-secondary line-clamp-2 mt-0.5 leading-relaxed">
                      {decodeHtmlEntities(item.excerpt)}
                    </div>
                  )}
                </div>

                {(item.badges.length > 0 || item.isDomainCard) && (
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <ProvenanceBadges badges={item.badges} max={3} />
                    {item.isDomainCard && (
                      <span className="provenance-chip provenance-chip--craft">
                        Directory site
                      </span>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <button
                    type="button"
                    data-open-web-read="true"
                    onClick={openThisArticle}
                    className="btn btn-connect hw-touch min-h-0 py-1 px-2.5 text-[11px]"
                  >
                    <BookOpen className="w-3 h-3" />
                    Read
                  </button>
                  <PinToLensButton
                    article={{
                      url: item.url,
                      title: item.title,
                      excerpt: item.excerpt,
                      author: item.author,
                      siteName: item.siteName,
                      siteUrl: item.siteUrl,
                      feedUrl: item.feedUrl,
                      publishedAt: item.publishedAt,
                      badges: item.badges,
                    }}
                    compact
                    align="left"
                  />
                  {item.feedUrl && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPreviewFeed(item.feedUrl!);
                      }}
                      className="btn btn-preview hw-touch min-h-0 py-1 px-2 text-[11px]"
                    >
                      <Eye className="w-3 h-3" />
                      Preview feed
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {cleanOpenWebQuery.length >= 2 && (
        <div className="sticky bottom-0 left-0 right-0 z-10">
          <div
            className="h-8 -mt-8 pointer-events-none"
            style={{
              background:
                'linear-gradient(to top, var(--paper) 12%, color-mix(in srgb, var(--paper) 85%, transparent) 55%, transparent 100%)',
            }}
            aria-hidden="true"
          />
          <div className="px-4 py-2 bg-surface-sunken border-t border-edge">
            <button
              type="button"
              onClick={onOpenInDiscover}
              className="hw-touch inline-flex items-center gap-1.5 kicker text-pine hover:underline underline-offset-2"
            >
              {hasMoreInDiscover
                ? `See all ${totalOpenWebCount} Human Web results in Discover →`
                : totalOpenWebCount > 0
                ? 'See all Human Web results in Discover →'
                : 'Open full Human Web view in Discover →'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
