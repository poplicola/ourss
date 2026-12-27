import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { communityAssetUrl } from '../../lib/community';
import MentionAutocomplete from '../MentionAutocomplete';
import type { DiscussionItem } from './types';
import DiscussionThread, { type ThreadControlsProps } from './DiscussionThread';

export { DiscussionThread, type ThreadControlsProps };

export interface DeleteCommentDialogProps {
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteCommentDialog({ onCancel, onConfirm }: DeleteCommentDialogProps) {
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-canvas border border-edge w-full max-w-md mx-4">
        <div className="px-5 h-12 flex items-center border-b border-edge">
          <span className="kicker text-ink">Delete comment</span>
        </div>
        <p className="px-5 py-4 text-ink-secondary">
          This removes the comment for everyone. It can't be undone.
        </p>
        <div className="flex justify-end gap-2 px-5 pb-5">
          <button onClick={onCancel} className="btn btn-quiet">
            Cancel
          </button>
          <button onClick={onConfirm} className="btn btn-danger">
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}

export interface PassageCommentsSheetProps {
  items: DiscussionItem[];
  count: number;
  keyboardInset: number;
  controls: ThreadControlsProps;
  onClose: () => void;
}

export function PassageCommentsSheet({
  items,
  count,
  keyboardInset,
  controls,
  onClose,
}: PassageCommentsSheetProps) {
  return (
    <div
      className="passage-sheet"
      style={{ bottom: keyboardInset }}
      role="dialog"
      aria-label="Comments on this passage"
    >
      <div className="flex items-center justify-between pl-4 border-b border-edge shrink-0">
        <span className="kicker text-ink">
          {count === 1 ? '1 comment' : `${count} comments`} on this passage
        </span>
        <button
          onClick={onClose}
          className="w-11 h-11 flex items-center justify-center text-ink-muted hover:text-ink"
          aria-label="Close comments"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="passage-sheet-body">
        {items.map((item) => (
          <div key={item.id} className="py-4 border-t border-edge-subtle first:border-t-0">
            {/* With one passage open it is on screen above the sheet, so it isn't repeated here */}
            <DiscussionThread item={item} compact={false} showQuote={items.length > 1} controls={controls} />
          </div>
        ))}
      </div>
    </div>
  );
}

export interface QuoteCommentModalProps {
  quoteDraft: string;
  keyboardInset: number;
  users: any[];
  submittingComment: boolean;
  onClose: () => void;
  onSubmit: (text: string) => Promise<void>;
}

export function QuoteCommentModal({
  quoteDraft,
  keyboardInset,
  users,
  submittingComment,
  onClose,
  onSubmit,
}: QuoteCommentModalProps) {
  const [quoteCommentText, setQuoteCommentText] = useState('');
  const [quoteCursorPosition, setQuoteCursorPosition] = useState(0);
  const quoteTextareaRef = useRef<HTMLTextAreaElement>(null);

  function handleSelectQuoteMention(username: string, startIndex: number, endIndex: number) {
    const newText =
      quoteCommentText.substring(0, startIndex) + `@${username} ` + quoteCommentText.substring(endIndex);
    setQuoteCommentText(newText);
    const newCursorPosition = startIndex + username.length + 2;
    setQuoteCursorPosition(newCursorPosition);
    if (quoteTextareaRef.current) {
      quoteTextareaRef.current.focus();
      setTimeout(() => {
        quoteTextareaRef.current?.setSelectionRange(newCursorPosition, newCursorPosition);
      }, 0);
    }
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    await onSubmit(quoteCommentText);
  }

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50"
      style={{ paddingBottom: keyboardInset }}
    >
      <div className="bg-canvas border-t sm:border border-edge w-full sm:max-w-md sm:mx-4 safe-area-bottom">
        <div className="px-5 h-12 flex items-center justify-between border-b border-edge">
          <span className="kicker text-ink">Comment on this passage</span>
          <button onClick={onClose} className="p-1 text-ink-muted hover:text-ink" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="px-5 py-4 space-y-4">
          <span className="comment-quote bg-accent-50 pr-3 py-2 [overflow-wrap:anywhere] line-clamp-2 sm:line-clamp-4">
            {quoteDraft}
          </span>
          <div className="relative">
            <textarea
              ref={quoteTextareaRef}
              value={quoteCommentText}
              onChange={(e) => {
                setQuoteCommentText(e.target.value);
                setQuoteCursorPosition(e.target.selectionStart);
              }}
              onSelect={(e) => setQuoteCursorPosition(e.currentTarget.selectionStart)}
              onKeyUp={(e) => setQuoteCursorPosition(e.currentTarget.selectionStart)}
              placeholder="What do you make of it? @username to mention someone."
              aria-label="Your comment"
              rows={3}
              className="field resize-none text-base lg:text-[15px] leading-relaxed border-edge-subtle focus:border-accent"
              maxLength={5000}
              autoFocus
            />
            <MentionAutocomplete
              text={quoteCommentText}
              cursorPosition={quoteCursorPosition}
              users={users}
              onSelectMention={handleSelectQuoteMention}
              textareaRef={quoteTextareaRef}
            />
          </div>
          <p className="text-[13px] leading-relaxed text-ink-muted">
            Everyone on this server sees it beside the passage, and the piece is listed on the Table.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="btn btn-quiet">
              Cancel
            </button>
            <button
              type="submit"
              disabled={!quoteCommentText.trim() || submittingComment}
              className="btn btn-ink"
            >
              {submittingComment ? 'Posting…' : 'Post comment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export interface ArticleCommentsSectionProps {
  discussionCount: number;
  replyCount: number;
  marginCount: number;
  passageCount: number;
  listItems: DiscussionItem[];
  users: any[];
  submittingComment: boolean;
  controls: ThreadControlsProps;
  onSubmitComment: (text: string) => Promise<boolean>;
}

export default function ArticleCommentsSection({
  discussionCount,
  replyCount,
  marginCount,
  passageCount,
  listItems,
  users,
  submittingComment,
  controls,
  onSubmitComment,
}: ArticleCommentsSectionProps) {
  const [commentText, setCommentText] = useState('');
  const [commentCursorPosition, setCommentCursorPosition] = useState(0);
  const commentTextareaRef = useRef<HTMLTextAreaElement>(null);

  function handleSelectCommentMention(username: string, startIndex: number, endIndex: number) {
    const newText =
      commentText.substring(0, startIndex) + `@${username} ` + commentText.substring(endIndex);
    setCommentText(newText);
    const newCursorPosition = startIndex + username.length + 2;
    setCommentCursorPosition(newCursorPosition);
    if (commentTextareaRef.current) {
      commentTextareaRef.current.focus();
      setTimeout(() => {
        commentTextareaRef.current?.setSelectionRange(newCursorPosition, newCursorPosition);
      }, 0);
    }
  }

  async function handleSubmitComment(e: React.FormEvent) {
    e.preventDefault();
    if (await onSubmitComment(commentText)) setCommentText('');
  }

  return (
    <section className="mt-14 border-t border-edge pt-8">
      <h2 className="flex items-baseline gap-2 text-lg font-semibold text-ink mb-1">
        Discussion{' '}
        <span className="font-mono text-xs font-normal text-ink-muted">
          {discussionCount + replyCount}
        </span>
      </h2>
      <p className="text-sm text-ink-muted mb-5 leading-relaxed">
        Select any passage above to comment on it.
        {marginCount > 0 && (
          <> {marginCount === 1 ? '1 comment sits' : `${marginCount} comments sit`} beside the text.</>
        )}
        {passageCount > 0 && <> Tap a highlighted passage to read its comments.</>}
      </p>

      <form onSubmit={handleSubmitComment} className="mb-7">
        <div className="relative">
          <textarea
            ref={commentTextareaRef}
            value={commentText}
            onChange={(e) => {
              setCommentText(e.target.value);
              setCommentCursorPosition(e.target.selectionStart);
            }}
            onSelect={(e) => setCommentCursorPosition(e.currentTarget.selectionStart)}
            onKeyUp={(e) => setCommentCursorPosition(e.currentTarget.selectionStart)}
            aria-label="Comment on the whole piece"
            placeholder="What stood out to you? Mention someone with @username."
            rows={3}
            className="field resize-none text-base lg:text-[15px] leading-relaxed border-edge-subtle focus:border-accent"
          />
          <MentionAutocomplete
            text={commentText}
            cursorPosition={commentCursorPosition}
            users={users}
            onSelectMention={handleSelectCommentMention}
            textareaRef={commentTextareaRef}
          />
        </div>
        <div className="flex flex-col items-end sm:flex-row sm:items-center justify-between gap-3 mt-3">
          <p className="text-[13px] leading-relaxed text-ink-muted">
            Everyone on this server sees comments, and the piece is listed on the Table.
          </p>
          <button
            type="submit"
            disabled={!commentText.trim() || submittingComment}
            className="btn btn-ink flex-shrink-0 whitespace-nowrap"
          >
            {submittingComment ? 'Posting…' : 'Post comment'}
          </button>
        </div>
      </form>

      <div>
        {listItems.map((item) => (
          <div
            key={`${item.type}-${item.id}`}
            id={`discussion-${item.type}-${item.id}`}
            className="flex gap-2.5 sm:gap-3.5 py-6 border-t border-edge-subtle"
          >
            <div className="flex-shrink-0">
              {item.user.avatar ? (
                <img
                  src={communityAssetUrl(item.user.avatar)}
                  alt={item.user.username}
                  className="w-8 h-8 rounded-full object-cover avatar-duotone"
                />
              ) : (
                <div className="w-8 h-8 rounded-full bg-ink text-canvas flex items-center justify-center font-mono text-xs">
                  {item.user.username[0].toUpperCase()}
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0">
              <DiscussionThread item={item} compact={false} controls={controls} />
            </div>
          </div>
        ))}

        {discussionCount === 0 && <p className="text-sm text-ink-muted py-2">No comments yet.</p>}
      </div>
    </section>
  );
}
