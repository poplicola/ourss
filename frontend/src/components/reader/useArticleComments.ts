import { useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import toast from 'react-hot-toast';
import { comments as commentsApi } from '../../lib/api';
import { trackEvent } from '../../lib/analytics';
import { parseAtMentions } from '../../utils/mentions';
import type { Article, DiscussionItem } from './types';
import type { ThreadControlsProps } from './DiscussionThread';

interface UseArticleCommentsOptions {
  article: Article | null;
  setArticle: Dispatch<SetStateAction<Article | null>>;
  token: string;
  userId: string;
  users: any[];
  anchors: Map<string, Range>;
  onSubscribed: () => void;
  onNavigateUser: (userId: string) => void;
  onShowPassage: (commentId: string) => void;
}

export function useArticleComments({
  article,
  setArticle,
  token,
  userId,
  users,
  anchors,
  onSubscribed,
  onNavigateUser,
  onShowPassage,
}: UseArticleCommentsOptions) {
  const [submittingComment, setSubmittingComment] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
  // Replying under a comment: which thread, and the draft
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');

  // Post a comment. With a quote it is about that passage; without, the whole piece.
  async function submitComment(text: string, quote?: string, parentId?: string): Promise<boolean> {
    if (!article || !text.trim()) return false;

    setSubmittingComment(true);

    try {
      const commentData: {
        articleId: string;
        content: string;
        quote?: string;
        parentId?: string;
        mentions?: string[];
      } = {
        articleId: article.id,
        content: text.trim(),
      };
      if (quote) commentData.quote = quote;
      if (parentId) commentData.parentId = parentId;

      const mentions = parseAtMentions(text);
      if (mentions.length > 0) {
        commentData.mentions = mentions.map((m) => m.username);
      }

      const newComment = await commentsApi.create(token, commentData);
      trackEvent('comment_create');

      setArticle((prev) => (prev ? { ...prev, comments: [...prev.comments, newComment] } : prev));
      onSubscribed();
      toast.success('Comment added');
      return true;
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : 'Failed to add comment');
      return false;
    } finally {
      setSubmittingComment(false);
    }
  }

  async function handleSubmitReply(e: React.FormEvent, threadId: string) {
    e.preventDefault();
    if (await submitComment(replyText, undefined, threadId)) {
      setReplyingTo(null);
      setReplyText('');
    }
  }

  function handleMentionClick(username: string) {
    const target = users.find((u) => u.username === username);
    if (target) {
      onNavigateUser(target.id);
    }
  }

  function handleEditComment(commentId: string, currentText: string) {
    setEditingCommentId(commentId);
    setEditingCommentText(currentText);
  }

  function handleCancelEdit() {
    setEditingCommentId(null);
    setEditingCommentText('');
  }

  async function handleSaveEdit(commentId: string) {
    if (!editingCommentText.trim()) return;

    try {
      const updatedComment = await commentsApi.update(token, commentId, editingCommentText.trim());

      setArticle((prev) =>
        prev
          ? {
              ...prev,
              comments: prev.comments.map((comment) =>
                comment.id === commentId ? updatedComment : comment
              ),
            }
          : prev
      );

      setEditingCommentId(null);
      setEditingCommentText('');
      toast.success('Comment updated');
    } catch {
      toast.error('Failed to update comment');
    }
  }

  async function handleDeleteComment(commentId: string) {
    try {
      await commentsApi.delete(token, commentId);

      setArticle((prev) =>
        prev
          ? {
              ...prev,
              comments: prev.comments.filter(
                (comment) => comment.id !== commentId && comment.parentId !== commentId
              ),
            }
          : prev
      );

      setShowDeleteConfirm(null);
      toast.success('Comment deleted');
    } catch {
      toast.error('Failed to delete comment');
    }
  }

  // Replies, oldest first, under the comment they answer
  const repliesByThread = useMemo(() => {
    const threads = new Map<string, DiscussionItem[]>();
    (article?.comments ?? []).forEach((comment) => {
      if (!comment.parentId) return;
      const replies = threads.get(comment.parentId) ?? [];
      replies.push({
        id: comment.id,
        type: 'comment',
        content: comment.content,
        links: comment.links,
        createdAt: comment.createdAt,
        user: comment.user,
      });
      threads.set(comment.parentId, replies);
    });
    threads.forEach((replies) =>
      replies.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    );
    return threads;
  }, [article?.comments]);

  const replyCount = Array.from(repliesByThread.values()).reduce((n, replies) => n + replies.length, 0);

  // Top-level comments and share notes, newest first
  const discussion = useMemo(() => {
    if (!article) return [];
    const items: DiscussionItem[] = [
      ...article.comments
        .filter((comment) => !comment.parentId)
        .map((comment) => ({
          id: comment.id,
          type: 'comment' as const,
          content: comment.content,
          quote: comment.quote,
          links: comment.links,
          createdAt: comment.createdAt,
          user: comment.user,
        })),
      ...article.shares
        .filter((share) => share.note)
        .map((share) => ({
          id: share.id,
          type: 'share' as const,
          content: share.note!,
          createdAt: share.createdAt,
          user: share.user,
          isPublic: share.isPublic,
        })),
    ];
    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return items;
  }, [article]);

  const threadControls: ThreadControlsProps = {
    currentUserId: userId,
    offlineCopy: article?.offlineCopy,
    anchors,
    repliesByThread,
    editingCommentId,
    editingCommentText,
    replyingTo,
    replyText,
    submittingComment,
    onNavigateUser,
    onMentionClick: handleMentionClick,
    onShowPassage,
    onStartEdit: handleEditComment,
    onChangeEditText: setEditingCommentText,
    onCancelEdit: handleCancelEdit,
    onSaveEdit: handleSaveEdit,
    onRequestDelete: setShowDeleteConfirm,
    onStartReply: (threadId) => {
      setReplyingTo(threadId);
      setReplyText('');
    },
    onChangeReplyText: setReplyText,
    onCancelReply: () => {
      setReplyingTo(null);
      setReplyText('');
    },
    onSubmitReply: handleSubmitReply,
  };

  return {
    submittingComment,
    showDeleteConfirm,
    setShowDeleteConfirm,
    setReplyingTo,
    submitComment,
    handleDeleteComment,
    repliesByThread,
    replyCount,
    discussion,
    threadControls,
  };
}
