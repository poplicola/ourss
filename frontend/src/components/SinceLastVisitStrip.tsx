import { Link } from 'react-router-dom';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { formatAge } from '../utils/age';

export interface FriendsRecapHighlight {
  articleId: string;
  latestCommentId?: string;
  shareId: string | null;
  title: string;
  feedTitle: string;
  kind: 'share' | 'discussion';
  actorName: string;
  actorUsername: string;
  note: string | null;
  commentCount: number;
  at: string;
}

export interface FriendsRecapData {
  lastVisitAt: string | null;
  newSharesCount: number;
  newCommentsCount: number;
  highlights: FriendsRecapHighlight[];
}

interface SinceLastVisitStripProps {
  recap: FriendsRecapData | null;
  onDismiss: () => void;
  onShowAll?: () => void;
}

// Prefer a complete thought. If a long note has no short opening sentence,
// let the article title stand alone instead of cutting off a friend's words.
function excerpt(note: string | null, limit: number) {
  const text = note?.trim();
  if (!text || text.length <= limit) return text;
  return text.slice(0, limit).match(/^.{1,}[.!?。！？][”’"]?(?=\s)/su)?.[0];
}

export default function SinceLastVisitStrip({ recap, onDismiss, onShowAll }: SinceLastVisitStripProps) {
  if (!recap?.lastVisitAt || !recap.highlights.length) return null;

  const items = recap.highlights.slice(0, 3);
  const { newSharesCount: shares, newCommentsCount: notes } = recap;
  const summary = [
    formatAge(recap.lastVisitAt).toLowerCase(),
    shares && `${shares} share${shares === 1 ? '' : 's'}`,
    notes && `${notes} note${notes === 1 ? '' : 's'}`,
  ].filter(Boolean).join(' · ');

  return (
    <section
      aria-label="Since your last visit"
      data-friends-recap
      className="border-b border-edge bg-canvas px-4 lg:px-6 pt-4 pb-2"
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-4">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-xl font-semibold tracking-tight text-ink">Since you were last here</h2>
          <span className="text-xs text-ink-muted">{summary}</span>
        </div>
      </header>
      <ol className={`grid gap-5 my-4 [overflow-wrap:anywhere] ${
        items.length > 1 ? 'lg:grid-cols-2 lg:gap-x-8' : ''
      }`}>
        {items.map((item, index) => {
          const lead = index === 0;
          const discussion = item.kind === 'discussion';
          const anchor = discussion && item.latestCommentId
            ? `?comment=${encodeURIComponent(item.latestCommentId)}` : '';
          const quote = excerpt(item.note, lead ? 190 : 130);
          return (
            <li key={item.articleId} className={lead && items.length > 1
              ? 'min-w-0 lg:row-span-2 lg:border-r lg:border-edge-subtle lg:pr-8'
              : 'min-w-0'}>
              <Link
                to={`/article/${encodeURIComponent(item.articleId)}${anchor}`}
                onClick={event => {
                  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onDismiss();
                }}
                className="group block max-w-list focus-visible:outline-offset-4"
              >
                <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-ink-muted">
                  <span className="text-sm font-semibold text-pine">{item.actorName}</span>
                  <span>{discussion ? 'commented' : 'shared'} · {formatAge(item.at).toLowerCase()}</span>
                  {discussion && item.commentCount > 1 && <span>· {item.commentCount} comments</span>}
                  <span aria-hidden="true" className="ml-auto font-mono text-[11px]">0{index + 1}</span>
                </div>
                {quote && (
                  <p className={lead
                    ? 'mt-2 text-lg lg:text-xl leading-relaxed text-ink'
                    : 'mt-1 text-[15px] leading-normal text-ink-secondary'}>
                    &ldquo;{quote}&rdquo;
                  </p>
                )}
                <p className={`mt-1.5 underline decoration-edge-subtle underline-offset-4 group-hover:text-accent group-hover:decoration-current ${
                  quote ? 'text-sm text-ink-secondary' : 'text-base font-medium text-ink'
                }`}>
                  {decodeHtmlEntities(item.title)}
                </p>
              </Link>
            </li>
          );
        })}
      </ol>
      <footer className="flex flex-wrap items-center justify-between gap-x-4">
        {onShowAll && (
          <a
            href="#friends-conversations"
            onClick={onShowAll}
            className="inline-flex min-h-10 items-center text-sm text-pine hover:underline underline-offset-4"
          >
            All conversations <span aria-hidden="true" className="ml-2">↓</span>
          </a>
        )}
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-9 text-xs text-ink-muted underline underline-offset-4 decoration-edge-subtle hover:text-accent hover:decoration-current"
        >
          Mark caught up
        </button>
      </footer>
    </section>
  );
}
