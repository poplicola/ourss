import { Loader2, MessageSquare, Users } from 'lucide-react';
import type {
  SavedLens,
  SearchArticleResult,
  SearchPersonResult,
} from '../../lib/api';
import { safeHtml } from '../../lib/safeHtml';
import { communityAssetUrl } from '../../lib/community';
import { decodeHtmlEntities } from '../../utils/decodeHtml';
import { formatAge } from '../../utils/age';
import { formatLensSchedule } from './searchSyntax';

export interface ArticlesResultsSectionProps {
  articles: SearchArticleResult[];
  total: number;
  hasMore: boolean;
  searching: boolean;
  startIndex: number;
  activeResultIdx: number;
  onHoverIndex: (idx: number) => void;
  onOpenArticle: (articleId: string) => void;
  onLoadMore: () => void;
}

export function ArticlesResultsSection({
  articles,
  total,
  hasMore,
  searching,
  startIndex,
  activeResultIdx,
  onHoverIndex,
  onOpenArticle,
  onLoadMore,
}: ArticlesResultsSectionProps) {
  if (articles.length === 0) return null;

  return (
    <section className="border-b border-edge-subtle">
      <div className="px-4 py-2 bg-surface-sunken border-b border-edge-subtle flex items-center justify-between">
        <span className="kicker text-ink">
          ARTICLES & PASSAGES · {total}
        </span>
        {searching && <Loader2 className="w-3 h-3 animate-spin text-ink-muted" />}
      </div>
      {articles.map((article, idx) => {
        const myIdx = startIndex + idx;
        const isAct = myIdx === activeResultIdx;
        const firstComment = article.matchingComments?.[0];
        return (
          <button
            key={article.id}
            type="button"
            onClick={() => onOpenArticle(article.id)}
            onMouseEnter={() => onHoverIndex(myIdx)}
            className={`w-full text-left px-4 py-3 border-b border-edge-subtle last:border-b-0 border-l-2 ${
              isAct
                ? 'switchboard-row-active'
                : 'border-l-transparent hover:bg-surface-sunken'
            }`}
          >
            <div className="kicker flex items-center gap-2">
              <span className="truncate">{article.feed.title}</span>
              {article.publishedAt && <span>· {formatAge(article.publishedAt)}</span>}
              {article._count.comments > 0 && (
                <span className="inline-flex items-center gap-0.5 text-accent-600 ml-auto shrink-0">
                  <MessageSquare className="w-3 h-3" />
                  {article._count.comments}
                </span>
              )}
            </div>
            <div className="text-[15px] font-semibold text-ink leading-snug line-clamp-1 mt-0.5">
              {decodeHtmlEntities(article.title)}
            </div>
            {article.matchSnippet ? (
              <div
                className="search-snippet text-xs text-ink-secondary line-clamp-2 mt-1 leading-relaxed"
                dangerouslySetInnerHTML={{ __html: safeHtml(article.matchSnippet) }}
              />
            ) : article.excerpt ? (
              <div className="text-xs text-ink-muted line-clamp-1 mt-1">
                {decodeHtmlEntities(article.excerpt)}
              </div>
            ) : null}
            {firstComment && (
              <div className="mt-1.5 pl-2.5 border-l-2 border-accent text-xs text-ink-secondary line-clamp-1">
                <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-muted mr-1.5">
                  {firstComment.user.displayName || `@${firstComment.user.username}`}
                </span>
                {firstComment.quote ? `“${firstComment.quote}” — ` : ''}
                {firstComment.content}
              </div>
            )}
          </button>
        );
      })}
      {hasMore && (
        <button
          type="button"
          className="w-full min-h-11 text-sm font-semibold text-pine hover:bg-surface-sunken"
          disabled={searching}
          onClick={onLoadMore}
        >
          More articles
        </button>
      )}
    </section>
  );
}

export interface PeopleLensesResultsSectionProps {
  people: SearchPersonResult[];
  lenses: SavedLens[];
  peopleStartIndex: number;
  lensesStartIndex: number;
  activeResultIdx: number;
  onHoverIndex: (idx: number) => void;
  onOpenPerson: (personId: string) => void;
  onSeePersonFeeds: (username: string) => void;
  onOpenLens: (lensId: string) => void;
}

export function PeopleLensesResultsSection({
  people,
  lenses,
  peopleStartIndex,
  lensesStartIndex,
  activeResultIdx,
  onHoverIndex,
  onOpenPerson,
  onSeePersonFeeds,
  onOpenLens,
}: PeopleLensesResultsSectionProps) {
  if (people.length === 0 && lenses.length === 0) return null;

  return (
    <section className="border-b border-edge-subtle">
      <div className="px-4 py-2 bg-surface-sunken border-b border-edge-subtle">
        <span className="kicker text-ink">
          PEOPLE & LENSES · {people.length + lenses.length}
        </span>
      </div>
      {people.map((person, idx) => {
        const myIdx = peopleStartIndex + idx;
        const isAct = myIdx === activeResultIdx;
        return (
          <div
            key={person.id}
            onMouseEnter={() => onHoverIndex(myIdx)}
            className={`flex items-center gap-3 px-4 py-2.5 border-b border-edge-subtle last:border-b-0 border-l-2 ${
              isAct
                ? 'switchboard-row-active'
                : 'border-l-transparent hover:bg-surface-sunken'
            }`}
          >
            <button
              type="button"
              onClick={() => onOpenPerson(person.id)}
              className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
            >
              {person.avatar ? (
                <img
                  src={communityAssetUrl(person.avatar)}
                  alt={person.username}
                  className="w-6 h-6 rounded-full object-cover avatar-duotone shrink-0"
                />
              ) : (
                <span className="w-6 h-6 rounded-full bg-ink text-paper font-mono text-[10px] font-semibold flex items-center justify-center shrink-0">
                  {(person.displayName || person.username)[0]?.toUpperCase()}
                </span>
              )}
              <div className="min-w-0">
                <div className="text-sm font-semibold text-ink truncate">
                  {person.displayName || person.username}
                </div>
                <div className="kicker">
                  @{person.username} · {person.feedCount} feed{person.feedCount === 1 ? '' : 's'}
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onSeePersonFeeds(person.username)}
              className="btn min-h-0 py-1 px-2 text-[11px] shrink-0"
            >
              <Users className="w-3 h-3" />
              See feeds
            </button>
          </div>
        );
      })}

      {lenses.map((lens, idx) => {
        const myIdx = lensesStartIndex + idx;
        const isAct = myIdx === activeResultIdx;
        return (
          <button
            key={lens.id}
            type="button"
            onMouseEnter={() => onHoverIndex(myIdx)}
            onClick={() => onOpenLens(lens.id)}
            className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left border-b border-edge-subtle last:border-b-0 border-l-2 ${
              isAct
                ? 'switchboard-row-active'
                : 'border-l-transparent hover:bg-surface-sunken'
            }`}
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold text-ink truncate">
                <span className="font-mono text-ink-muted mr-1.5">
                  {lens.isShared ? '◇' : '#'}
                </span>
                {lens.name}
              </div>
              <div className="text-xs text-ink-muted truncate mt-0.5">
                {lens.description || lens.query}
              </div>
            </div>
            <span className="kicker shrink-0">
              {lens.isShared && !lens.isMine && lens.user
                ? `by @${lens.user.username}`
                : formatLensSchedule(lens.cadence)}
            </span>
          </button>
        );
      })}
    </section>
  );
}
