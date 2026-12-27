import type { MutableRefObject } from 'react';
import { format } from 'date-fns';
import { MessageSquare, Share2 } from 'lucide-react';
import { decodeHtmlEntities } from '../../utils/decodeHtml';
import { openExternalLink, safeExternalUrl } from '../../utils/openExternalLink';
import type { Article } from './types';

export interface HighlightPopoverState {
  x: number;
  y: number;
  text: string;
}

export interface ArticleBodyProps {
  article: Article;
  contentHtml: string;
  hasContent: boolean;
  showHero: boolean;
  minutes: number | null;
  previewFeedUrl: string | null;
  hasMatchedSubscription: boolean;
  coarsePointer: boolean;
  highlightPopover: HighlightPopoverState | null;
  articleContentRef: MutableRefObject<HTMLDivElement | null>;
  onOpenFeedPreview: (url: string) => void;
  onContentClick: (e: React.MouseEvent) => void;
  onCommentOnQuote: () => void;
  onShareWithQuote: () => void;
}

export default function ArticleBody({
  article,
  contentHtml,
  hasContent,
  showHero,
  minutes,
  previewFeedUrl,
  hasMatchedSubscription,
  coarsePointer,
  highlightPopover,
  articleContentRef,
  onOpenFeedPreview,
  onContentClick,
  onCommentOnQuote,
  onShareWithQuote,
}: ArticleBodyProps) {
  return (
    <>
      <div className="kicker uppercase mb-3 flex flex-wrap items-center gap-x-1.5 gap-y-1">
        {previewFeedUrl ? (
          <button
            type="button"
            onClick={() => onOpenFeedPreview(previewFeedUrl)}
            title="Preview feed & delivery cadence"
            className="uppercase text-ink hover:text-accent-600 hover:underline underline-offset-4 transition-colors"
          >
            {article.feed.title}
          </button>
        ) : (
          <span className="text-ink">{article.feed.title}</span>
        )}
        {previewFeedUrl && !hasMatchedSubscription && !article.offlineCopy && (
          <button
            type="button"
            onClick={() => onOpenFeedPreview(previewFeedUrl)}
            title="Preview feed & delivery cadence"
            className="uppercase text-pine hover:underline underline-offset-4 transition-colors"
          >
            · Preview feed
          </button>
        )}
        {article.author && <span>· {article.author}</span>}
        {article.publishedAt && <span>· {format(new Date(article.publishedAt), 'MMM d, yyyy')}</span>}
        {minutes !== null && <span>· {minutes} min</span>}
      </div>

      <h1 className="text-[1.75rem] sm:text-[2.25rem] leading-[1.12] tracking-[-0.025em] mb-6">
        <a
          href={safeExternalUrl(article.url)}
          onClick={(e) => {
            e.preventDefault();
            openExternalLink(article.url);
          }}
          className="hover:text-accent-600 transition-colors"
        >
          {decodeHtmlEntities(article.title)}
        </a>
      </h1>

      {showHero && (
        <figure className="mb-8 border-y border-edge-subtle py-3">
          <img src={article.imageUrl!} alt="" className="block w-full h-auto" loading="lazy" />
        </figure>
      )}

      {hasContent ? (
        <div
          ref={articleContentRef}
          className="article-content"
          onClick={onContentClick}
          dangerouslySetInnerHTML={{ __html: contentHtml }}
        />
      ) : (
        <div ref={articleContentRef}>
          {article.excerpt && <p className="article-content">{article.excerpt}</p>}
          <p className="kicker border-t border-edge-subtle pt-3 mt-4">
            {article.excerpt && 'Full text is unavailable here. '}
            <a
              href={safeExternalUrl(article.url)}
              onClick={(e) => {
                e.preventDefault();
                openExternalLink(article.url);
              }}
              className="text-accent-600 hover:underline underline-offset-2"
            >
              Open the original article ↗
            </a>
          </p>
        </div>
      )}

      {highlightPopover && coarsePointer && (
        <div
          className="selection-bar"
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
        >
          {!article.offlineCopy && (
            <button type="button" onClick={onCommentOnQuote}>
              <MessageSquare className="w-4 h-4" />
              Comment
            </button>
          )}
          <button type="button" onClick={onShareWithQuote}>
            <Share2 className="w-4 h-4" />
            Share with quote
          </button>
        </div>
      )}

      {highlightPopover && !coarsePointer && (
        <div
          className="fixed z-30 -translate-x-1/2 -translate-y-full -mt-2 bg-ink text-canvas flex items-stretch"
          style={{ left: highlightPopover.x, top: highlightPopover.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          {!article.offlineCopy && (
            <button
              onClick={onCommentOnQuote}
              className="flex items-center gap-1.5 px-3 py-1.5 kicker text-canvas hover:bg-ink-secondary border-r border-ink-secondary"
            >
              <MessageSquare className="w-3 h-3" />
              Comment
            </button>
          )}
          <button
            onClick={onShareWithQuote}
            className="flex items-center gap-1.5 px-3 py-1.5 kicker text-canvas hover:bg-ink-secondary"
          >
            <Share2 className="w-3 h-3" />
            Share with quote
          </button>
        </div>
      )}
    </>
  );
}
