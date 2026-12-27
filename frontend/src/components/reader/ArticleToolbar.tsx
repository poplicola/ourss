import {
  ArrowLeft,
  Bell,
  BellRing,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Heart,
  Link2,
  Share2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { social as socialApi } from '../../lib/api';
import { communityOrigin } from '../../lib/community';
import { copyLink } from '../../lib/native';
import { openExternalLink, safeExternalUrl } from '../../utils/openExternalLink';
import OfflineActions from '../OfflineActions';
import type { Article } from './types';

export interface AdjacentArticleRef {
  id: string;
  title: string;
}

export interface ArticleToolbarProps {
  article: Article;
  token: string;
  userId: string;
  liked: boolean;
  showActions: boolean;
  isSubscribed: boolean;
  checkingSubscription: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
  previousArticle: AdjacentArticleRef | null;
  nextArticle: AdjacentArticleRef | null;
  position: string | null;
  positionHint?: string;
  onBack: () => void;
  onToggleLike: () => void;
  onToggleActions: () => void;
  onOpenShare: () => void;
  onToggleSubscription: () => void;
  onShareMadePublic: (shareId: string) => void;
  onNavigateArticle: (articleId: string) => void;
}

export default function ArticleToolbar({
  article,
  token,
  userId,
  liked,
  showActions,
  isSubscribed,
  checkingSubscription,
  hasPrevious,
  hasNext,
  previousArticle,
  nextArticle,
  position,
  positionHint,
  onBack,
  onToggleLike,
  onToggleActions,
  onOpenShare,
  onToggleSubscription,
  onShareMadePublic,
  onNavigateArticle,
}: ArticleToolbarProps) {
  const myShare = article.shares.find((s) => s.user.id === userId);
  const targetShare = myShare || article.shares[0];
  const ourssUrl = targetShare
    ? `${communityOrigin()}/s/${targetShare.id}`
    : `${communityOrigin()}/article/${article.id}`;
  const isPub = Boolean(targetShare?.isPublic);
  const canFlipPublic = Boolean(myShare && !myShare.isPublic);

  function handleCopyLink() {
    void copyLink(ourssUrl)
      .then(() => {
        if (isPub) {
          toast.success('Public ourss link copied');
        } else if (canFlipPublic && myShare) {
          const ownId = myShare.id;
          toast(
            (t) => (
              <span className="flex items-center gap-3">
                <span>ourss link copied (members only)</span>
                <button
                  type="button"
                  onClick={() => {
                    toast.dismiss(t.id);
                    void socialApi
                      .updateShareVisibility(token, ownId, true)
                      .then(() => {
                        onShareMadePublic(ownId);
                        toast.success('Now public — anyone with the link can view it');
                      })
                      .catch(() => toast.error('Could not update share visibility'));
                  }}
                  className="btn btn-ink min-h-0 py-1 px-2 whitespace-nowrap"
                >
                  Make public
                </button>
              </span>
            ),
            { duration: 7000, id: `copy-ourss-${ownId}` }
          );
        } else {
          toast.success('ourss link copied (members only)');
        }
      })
      .catch(() => {
        toast.error('Could not copy link.');
      });
  }

  return (
    <div className="article-toolbar sticky top-0 z-10 flex flex-wrap items-stretch border-b border-edge bg-canvas">
      <button onClick={onBack} className="tool" title="Back (Esc)">
        <ArrowLeft className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Back</span>
      </button>
      <button
        onClick={onToggleLike}
        className={`tool ${liked ? 'is-on' : ''}`}
        title="Like (l)"
        aria-label={liked ? 'Unlike article' : 'Like article'}
        aria-pressed={liked}
      >
        <Heart className="w-3.5 h-3.5" fill={liked ? 'currentColor' : 'none'} />
        <span>{liked ? 'Liked' : 'Like'}</span>
      </button>
      <button
        type="button"
        className={`tool article-actions-toggle ${showActions ? 'is-on' : ''}`}
        aria-expanded={showActions}
        aria-controls="article-actions"
        onClick={onToggleActions}
      >
        <span>Actions</span>
        <ChevronDown
          className={`hidden lg:inline-block w-3.5 h-3.5 transition-transform ${showActions ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>
      <div id="article-actions" className={`article-actions ${showActions ? 'is-open' : ''}`}>
        <OfflineActions article={article} />
        <button
          type="button"
          className="tool"
          onClick={handleCopyLink}
          title={isPub ? 'Copy public ourss link' : 'Copy ourss link to this item'}
        >
          <Link2 className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" />
          <span>Copy link</span>
        </button>
        <button
          onClick={onOpenShare}
          disabled={article.offlineCopy}
          className="tool"
          title="Share with community (s)"
          aria-label="Share article"
        >
          <Share2 className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" /> <span>Share</span>
        </button>
        <button
          type="button"
          onClick={onToggleSubscription}
          disabled={checkingSubscription}
          aria-pressed={isSubscribed}
          aria-label={isSubscribed ? 'Following comment replies' : 'Follow comment replies'}
          className={`tool ${isSubscribed ? 'is-on' : ''}`}
          title={isSubscribed ? 'Stop comment reply notifications' : 'Get notified of new comments and replies'}
        >
          {isSubscribed ? (
            <BellRing className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" />
          ) : (
            <Bell className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" />
          )}
          <span>{isSubscribed ? 'Following' : 'Follow'}</span>
        </button>
        <a
          href={safeExternalUrl(article.url)}
          onClick={(e) => {
            e.preventDefault();
            openExternalLink(article.url);
          }}
          className="tool"
          title="Open the source"
        >
          <span>Source</span> <ExternalLink className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" />
        </a>
      </div>
      <span className="flex-1" />
      <button
        onClick={() => previousArticle && onNavigateArticle(previousArticle.id)}
        disabled={!hasPrevious}
        className="tool border-l border-edge"
        title={hasPrevious ? `Previous: ${previousArticle?.title}` : 'No previous article'}
      >
        <ChevronLeft className="w-3.5 h-3.5" />
      </button>
      {position && (
        <span className="tool article-position text-ink-muted" title={positionHint}>
          {position}
        </span>
      )}
      <button
        onClick={() => nextArticle && onNavigateArticle(nextArticle.id)}
        disabled={!hasNext}
        className="tool border-r-0"
        title={hasNext ? `Next: ${nextArticle?.title}` : 'No next article'}
      >
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
