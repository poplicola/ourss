import { useRef, useState } from 'react';
import { Share2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { social as socialApi } from '../../lib/api';
import { trackEvent } from '../../lib/analytics';
import { communityOrigin } from '../../lib/community';
import { copyLink } from '../../lib/native';
import { parseAtMentions } from '../../utils/mentions';
import MentionAutocomplete from '../MentionAutocomplete';
import type { Share } from './types';

export interface ArticleShareDialogProps {
  articleId: string;
  token: string;
  user: {
    id: string;
    username: string;
    displayName?: string | null;
    avatar?: string | null;
    defaultPublicShares?: boolean;
  };
  users: any[];
  initialNote: string;
  onShareCreated: (share: Share) => void;
  onClose: () => void;
}

export default function ArticleShareDialog({
  articleId,
  token,
  user,
  users,
  initialNote,
  onShareCreated,
  onClose,
}: ArticleShareDialogProps) {
  const [shareNote, setShareNote] = useState(initialNote);
  const [isPublicShare, setIsPublicShare] = useState(user?.defaultPublicShares ?? false);
  const [submittingShare, setSubmittingShare] = useState(false);
  const [shareCursorPosition, setShareCursorPosition] = useState(0);
  const shareTextareaRef = useRef<HTMLTextAreaElement>(null);

  function handleSelectMention(username: string, startIndex: number, endIndex: number) {
    const newText = shareNote.substring(0, startIndex) + `@${username} ` + shareNote.substring(endIndex);
    setShareNote(newText);
    const newCursorPosition = startIndex + username.length + 2;
    setShareCursorPosition(newCursorPosition);
    if (shareTextareaRef.current) {
      shareTextareaRef.current.focus();
      setTimeout(() => {
        shareTextareaRef.current?.setSelectionRange(newCursorPosition, newCursorPosition);
      }, 0);
    }
  }

  async function handleShare(e: React.FormEvent) {
    e.preventDefault();
    setSubmittingShare(true);

    try {
      const shareData: any = {
        articleId,
        note: shareNote.trim() || undefined,
        isPublic: isPublicShare,
      };

      if (shareNote.trim()) {
        const mentions = parseAtMentions(shareNote);
        if (mentions.length > 0) {
          shareData.mentions = mentions.map((m) => m.username);
        }
      }

      const createdShare = await socialApi.share(token, shareData);
      trackEvent('article_share');

      onShareCreated({
        id: createdShare.id,
        note: createdShare.note,
        isPublic: Boolean(createdShare.isPublic),
        createdAt: createdShare.createdAt || new Date().toISOString(),
        user: createdShare.user || {
          id: user.id,
          username: user.username,
          displayName: user.displayName ?? null,
          avatar: user.avatar ?? null,
        },
      });
      onClose();

      if (createdShare?.id) {
        const permalink = `${communityOrigin()}/s/${createdShare.id}`;
        const pub = Boolean(createdShare.isPublic);
        toast(
          (t) => (
            <span className="flex items-center gap-3">
              <span>{pub ? 'Shared publicly' : 'Shared on the Table'}</span>
              <button
                type="button"
                onClick={() => {
                  toast.dismiss(t.id);
                  void copyLink(permalink)
                    .then(() => {
                      toast.success(pub ? 'Public link copied' : 'Link copied (members only)');
                    })
                    .catch(() => toast.error('Could not copy link'));
                }}
                className="btn btn-ink min-h-0 py-1 px-2 whitespace-nowrap"
              >
                Copy link
              </button>
            </span>
          ),
          { duration: 7000, id: `shared-${createdShare.id}` }
        );
      } else {
        toast.success('Shared');
      }
    } catch (error: any) {
      if (error?.message === 'You have already shared this article') {
        toast('Already shared. Delete the earlier share to share again.', { duration: 4000 });
      } else {
        toast.error('Failed to share article');
      }
    } finally {
      setSubmittingShare(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Share with friends"
        className="bg-canvas border border-edge w-full max-w-md mx-4"
      >
        <div className="px-5 h-12 flex items-center border-b border-edge">
          <span className="kicker text-ink">Share with friends</span>
        </div>

        <form onSubmit={handleShare} className="px-5 py-4 space-y-4">
          <div>
            <label htmlFor="shareNote" className="label">
              Note · optional
            </label>
            <div className="relative">
              <textarea
                ref={shareTextareaRef}
                id="shareNote"
                value={shareNote}
                onChange={(e) => {
                  setShareNote(e.target.value);
                  setShareCursorPosition(e.target.selectionStart);
                }}
                onSelect={(e) => setShareCursorPosition(e.currentTarget.selectionStart)}
                onKeyUp={(e) => setShareCursorPosition(e.currentTarget.selectionStart)}
                placeholder="Why this one? @username to mention someone."
                rows={3}
                className="field resize-none"
                maxLength={1000}
                autoFocus
              />
              <MentionAutocomplete
                text={shareNote}
                cursorPosition={shareCursorPosition}
                users={users}
                onSelectMention={handleSelectMention}
                textareaRef={shareTextareaRef}
              />
            </div>
            <div className="stamp mt-1">{shareNote.length} / 1000</div>
          </div>

          <p className="text-sm text-ink-secondary">
            Community shares are visible to all members. Choose Public to publish this recommendation on the web and in RSS.
          </p>
          <label htmlFor="isPublic" className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              id="isPublic"
              checked={isPublicShare}
              onChange={(e) => setIsPublicShare(e.target.checked)}
              className="sr-only"
            />
            <span className={`switch ${isPublicShare ? 'is-on' : ''}`} aria-hidden />
            <span className="text-sm text-ink-secondary">
              Public — also publish outside this community
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="btn btn-quiet">
              Cancel
            </button>
            <button type="submit" disabled={submittingShare} className="btn btn-accent">
              <Share2 className="w-3.5 h-3.5" />
              {submittingShare ? 'Sharing…' : 'Share'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
