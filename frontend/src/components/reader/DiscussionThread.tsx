import { CornerDownRight, Edit3, Trash2 } from 'lucide-react';
import { communityAssetUrl } from '../../lib/community';
import { formatAge } from '../../utils/age';
import { renderMentionsAsLinks } from '../../utils/renderMentions';
import CommentLinkEmbed from '../CommentLinkEmbed';
import ReportButton from '../ReportButton';
import type { DiscussionItem } from './types';

export interface ThreadControlsProps {
  currentUserId: string;
  offlineCopy?: boolean;
  anchors: Map<string, Range>;
  repliesByThread: Map<string, DiscussionItem[]>;
  editingCommentId: string | null;
  editingCommentText: string;
  replyingTo: string | null;
  replyText: string;
  submittingComment: boolean;
  onNavigateUser: (userId: string) => void;
  onMentionClick: (username: string) => void;
  onShowPassage: (commentId: string) => void;
  onStartEdit: (commentId: string, currentText: string) => void;
  onChangeEditText: (text: string) => void;
  onCancelEdit: () => void;
  onSaveEdit: (commentId: string) => void;
  onRequestDelete: (commentId: string) => void;
  onStartReply: (threadId: string) => void;
  onChangeReplyText: (text: string) => void;
  onCancelReply: () => void;
  onSubmitReply: (e: React.FormEvent, threadId: string) => void;
}

interface DiscussionBodyProps {
  item: DiscussionItem;
  compact: boolean;
  showQuote: boolean;
  isReply?: boolean;
  controls: ThreadControlsProps;
}

function DiscussionBody({
  item,
  compact,
  showQuote,
  isReply = false,
  controls,
}: DiscussionBodyProps) {
  const {
    currentUserId,
    anchors,
    editingCommentId,
    editingCommentText,
    onNavigateUser,
    onMentionClick,
    onShowPassage,
    onStartEdit,
    onChangeEditText,
    onCancelEdit,
    onSaveEdit,
    onRequestDelete,
  } = controls;

  return (
    <>
      <div className={`flex items-center justify-between gap-2 mb-1 ${isReply && !compact ? 'min-h-6' : 'min-h-8'}`}>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
          <button
            type="button"
            onClick={() => onNavigateUser(item.user.id)}
            className={`text-left font-semibold text-ink hover:text-accent transition-colors [overflow-wrap:anywhere] ${compact || isReply ? 'text-[13px]' : 'text-sm'}`}
          >
            {item.user.displayName || item.user.username}
          </button>
          {item.type === 'share' && (
            <span className="text-xs text-ink-muted">shared{item.isPublic ? ' publicly' : ''}</span>
          )}
          <time dateTime={item.createdAt} className="font-mono text-[11px] text-ink-muted whitespace-nowrap">
            {formatAge(item.createdAt).toLowerCase()}
          </time>
        </div>

        {item.user.id !== currentUserId && (
          <ReportButton targetType={item.type} targetId={item.id} variant="overflow" className="shrink-0" />
        )}
        {item.type === 'comment' && item.user.id === currentUserId && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onStartEdit(item.id, item.content)}
              className="p-1 text-ink-faint hover:text-ink transition-colors"
              title="Edit comment"
              aria-label="Edit comment"
            >
              <Edit3 className="w-3.5 h-3.5 stroke-[1.75]" />
            </button>
            <button
              type="button"
              onClick={() => onRequestDelete(item.id)}
              className="p-1 text-ink-faint hover:text-signal transition-colors"
              title="Delete comment"
              aria-label="Delete comment"
            >
              <Trash2 className="w-3.5 h-3.5 stroke-[1.75]" />
            </button>
          </div>
        )}
      </div>

      {showQuote &&
        item.quote &&
        (anchors.has(item.id) ? (
          <button
            type="button"
            onClick={() => onShowPassage(item.id)}
            className="comment-quote bg-accent-50 pr-3 py-2 [overflow-wrap:anywhere] line-clamp-3 hover:bg-accent-100 hover:text-ink transition-colors"
            title="Show this passage"
          >
            {item.quote}
          </button>
        ) : (
          <span className="comment-quote bg-accent-50 pr-3 py-2 [overflow-wrap:anywhere] line-clamp-3">
            {item.quote}
          </span>
        ))}

      {item.type === 'comment' && editingCommentId === item.id ? (
        <div className="space-y-2">
          <textarea
            value={editingCommentText}
            onChange={(e) => onChangeEditText(e.target.value)}
            className="field resize-none text-base lg:text-[15px]"
            rows={3}
            maxLength={5000}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onCancelEdit}
              className={`btn btn-quiet ${compact ? 'min-h-0 py-1 px-2' : ''}`}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onSaveEdit(item.id)}
              disabled={!editingCommentText.trim()}
              className={`btn btn-ink ${compact ? 'min-h-0 py-1 px-2' : ''}`}
            >
              Save
            </button>
          </div>
        </div>
      ) : (
        <>
          <p
            className={`text-ink-secondary whitespace-pre-wrap [overflow-wrap:anywhere] ${
              compact
                ? 'text-[13px] leading-[1.55]'
                : isReply
                ? 'text-[14.5px] leading-[1.6]'
                : 'text-[15px] leading-[1.65]'
            }`}
          >
            {renderMentionsAsLinks(item.content, onMentionClick)}
          </p>
          {item.type === 'comment' && item.links && <CommentLinkEmbed links={JSON.parse(item.links)} />}
        </>
      )}
    </>
  );
}

export interface DiscussionThreadProps {
  item: DiscussionItem;
  compact: boolean;
  showQuote?: boolean;
  controls: ThreadControlsProps;
}

// A comment with the replies under it and a way to add one at the foot of the thread.
// Share notes have no replies.
export default function DiscussionThread({
  item,
  compact,
  showQuote = !compact,
  controls,
}: DiscussionThreadProps) {
  if (item.type !== 'comment') {
    return <DiscussionBody item={item} compact={compact} showQuote={showQuote} controls={controls} />;
  }

  const {
    offlineCopy,
    repliesByThread,
    replyingTo,
    replyText,
    submittingComment,
    onStartReply,
    onChangeReplyText,
    onCancelReply,
    onSubmitReply,
  } = controls;

  const replies = repliesByThread.get(item.id) ?? [];
  const open = replyingTo === item.id;
  const canReply = !open && !offlineCopy;

  return (
    <div>
      <DiscussionBody item={item} compact={compact} showQuote={showQuote} controls={controls} />

      {replies.length > 0 && (
        <div
          className={
            compact
              ? 'mt-3 pl-3 border-l border-edge-subtle divide-y divide-edge-subtle'
              : 'mt-4 pl-3.5 sm:pl-4 border-l-2 border-edge-subtle divide-y divide-edge-subtle'
          }
        >
          {replies.map((reply) => (
            <div
              key={reply.id}
              className={
                compact
                  ? 'py-2.5 first:pt-0 last:pb-0'
                  : 'flex items-start gap-2.5 py-3 first:pt-0.5 last:pb-0.5'
              }
            >
              {!compact && (
                <div className="flex-shrink-0 pt-0.5">
                  {reply.user.avatar ? (
                    <img
                      src={communityAssetUrl(reply.user.avatar)}
                      alt={reply.user.username}
                      className="w-6 h-6 rounded-full object-cover avatar-duotone"
                    />
                  ) : (
                    <div className="w-6 h-6 rounded-full bg-surface-sunken border border-edge-subtle text-ink-secondary flex items-center justify-center font-mono text-[10px] font-medium">
                      {(reply.user.displayName || reply.user.username)[0].toUpperCase()}
                    </div>
                  )}
                </div>
              )}
              <div className="flex-1 min-w-0">
                <DiscussionBody item={reply} compact={compact} showQuote={false} isReply controls={controls} />
              </div>
            </div>
          ))}
        </div>
      )}

      {canReply && (
        <div className={replies.length > 0 ? (compact ? 'mt-2.5 pl-3' : 'mt-3 pl-3.5 sm:pl-4') : 'mt-2.5'}>
          <button
            type="button"
            onClick={() => onStartReply(item.id)}
            className="inline-flex min-h-11 lg:min-h-8 items-center gap-1.5 px-2.5 border border-transparent bg-surface-sunken text-[13px] font-semibold text-pine hover:border-pine focus-visible:border-pine transition-colors"
          >
            <CornerDownRight className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reply</span>
          </button>
        </div>
      )}

      {open && (
        <form
          onSubmit={(e) => onSubmitReply(e, item.id)}
          className={`mt-3 space-y-2 ${replies.length > 0 ? (compact ? 'pl-3' : 'pl-3.5 sm:pl-4') : ''}`}
        >
          <textarea
            value={replyText}
            onChange={(e) => onChangeReplyText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                onCancelReply();
              }
            }}
            placeholder={`Reply to ${item.user.displayName || item.user.username}…`}
            aria-label="Reply to this comment"
            className="field resize-none text-base lg:text-[15px]"
            rows={2}
            maxLength={5000}
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onCancelReply}
              className={`btn btn-quiet ${compact ? 'min-h-0 py-1 px-2' : ''}`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!replyText.trim() || submittingComment}
              className={`btn btn-ink ${compact ? 'min-h-0 py-1 px-2' : ''}`}
            >
              {submittingComment ? 'Posting…' : 'Reply'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
