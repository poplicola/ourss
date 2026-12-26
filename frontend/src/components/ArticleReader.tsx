import OneTimeHint from './OneTimeHint';
import { HINT_READER } from '../lib/firstRun';
import ReportButton from './ReportButton';
import { copyLink } from '../lib/native';
import OfflineActions from './OfflineActions';
import { safeHtml } from '../lib/safeHtml';
import { communityAssetUrl, communityOrigin } from '../lib/community';
import { useEffect, useLayoutEffect, useState, useRef, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import { ArrowLeft, ExternalLink, Link2, Share2, Edit3, Trash2, Heart, ChevronLeft, ChevronRight, ChevronDown, Bell, BellRing, MessageSquare, CornerDownRight, X } from 'lucide-react';
import { useAuthStore, useArticlesStore, useLikedArticlesStore, useFeedsStore, useFoldersStore, useFeedPreviewStore } from '../store/useStore';
import { articles as articlesApi, comments as commentsApi, social as socialApi } from '../lib/api';
import { trackEvent } from '../lib/analytics';
import MentionAutocomplete from './MentionAutocomplete';
import { parseAtMentions } from '../utils/mentions';
import { renderMentionsAsLinks } from '../utils/renderMentions';
import { openExternalLink, safeExternalUrl } from '../utils/openExternalLink';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { formatAge } from '../utils/age';
import { isTextInputEvent } from '../utils/isTextInputEvent';
import { isClipFeedUrl } from '../utils/clipFeed';
import { buildQuoteIndex, cleanQuote, findQuoteRange, paintHighlight } from '../utils/quoteAnchor';
import MarginNotes from './MarginNotes';
import PassageMarkers from './PassageMarkers';
import { useKeyboardInset } from '../hooks/useKeyboardInset';
import CommentLinkEmbed from './CommentLinkEmbed';
import toast from 'react-hot-toast';

interface Article {
  id: string;
  title: string;
  content: string | null;
  excerpt?: string | null;
  url: string;
  author?: string | null;
  imageUrl?: string | null;
  publishedAt?: string;
  isLiked: boolean;
  isRead?: boolean;
  offlineCopy?: boolean;
  feed: {
    id: string;
    title: string;
    url?: string;
    siteUrl?: string | null;
  };
  _count: {
    likes: number;
  };
  comments: Array<{
    id: string;
    content: string;
    quote?: string | null;
    parentId?: string | null;
    links?: string | null;
    createdAt: string;
    user: {
      id: string;
      username: string;
      displayName: string | null;
      avatar: string | null;
    };
  }>;
  shares: Array<{
    id: string;
    note?: string;
    isPublic: boolean;
    createdAt: string;
    user: {
      id: string;
      username: string;
      displayName: string | null;
      avatar: string | null;
    };
  }>;
}

interface DiscussionItem {
  id: string;
  type: 'comment' | 'share';
  content: string;
  quote?: string | null;
  links?: string | null;
  createdAt: string;
  user: { id: string; username: string; displayName: string | null; avatar: string | null };
  isPublic?: boolean;
}

// What scrolls the page around an element: the nearest scrolling box, or the window
function scrollerOf(el: Element | null): Element | Window {
  for (let node = el; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node;
  }
  return window;
}

// Room the margin notes need to the right of the reading column
const MARGIN_NOTES_MIN_PX = 272;

function readingMinutes(html: string): number {
  const text = html.replace(/<[^>]+>/g, ' ');
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 230));
}

export default function ArticleReader() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token)!;
  const user = useAuthStore((state) => state.user)!;
  const updateArticle = useArticlesStore((state) => state.updateArticle);
  const articles = useArticlesStore((state) => state.articles);
  const sharedArticles = useArticlesStore((state) => state.sharedArticles);
  const currentContext = useArticlesStore((state) => state.currentContext);
  const filter = useArticlesStore((state) => state.filter);
  const feeds = useFeedsStore((state) => state.feeds);
  const selectedFeedId = useFeedsStore((state) => state.selectedFeedId);
  const selectedFolderId = useFeedsStore((state) => state.selectedFolderId);
  const decrementFeedUnreadCount = useFeedsStore((state) => state.decrementUnreadCount);
  const folders = useFoldersStore((state) => state.folders);
  const decrementFolderUnreadCount = useFoldersStore((state) => state.decrementUnreadCount);
  const openFeedPreview = useFeedPreviewStore((state) => state.openPreview);
  const { addLikedArticle, removeLikedArticle, isArticleLiked } = useLikedArticlesStore();
  const [article, setArticle] = useState<Article | null>(null);
  const [totalArticleCount, setTotalArticleCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [commentText, setCommentText] = useState('');
  const [submittingComment, setSubmittingComment] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [showActions, setShowActions] = useState(false);
  useEffect(() => setShowActions(false), [id]);
  useEffect(() => { setQuoteDraft(null); setQuoteCommentText(''); setSheetThreadIds(null); }, [id]);
  const [showShareModal, setShowShareModal] = useState(false);

  useEffect(() => {
    if (searchParams.get('share') !== '1') return;
    setShowShareModal(true);
    const next = new URLSearchParams(searchParams);
    next.delete('share');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);
  const [shareNote, setShareNote] = useState('');
  const [highlightPopover, setHighlightPopover] = useState<{ x: number; y: number; text: string } | null>(null);
  const articleContentRef = useRef<HTMLDivElement | null>(null);
  const [isPublicShare, setIsPublicShare] = useState(user?.defaultPublicShares ?? false);
  const [submittingShare, setSubmittingShare] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingCommentText, setEditingCommentText] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [shareCursorPosition, setShareCursorPosition] = useState(0);
  const [commentCursorPosition, setCommentCursorPosition] = useState(0);
  const shareTextareaRef = useRef<HTMLTextAreaElement>(null);
  const commentTextareaRef = useRef<HTMLTextAreaElement>(null);
  const articleContainerRef = useRef<HTMLDivElement>(null);
  const articleBodyRef = useRef<HTMLElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  // Commenting on a passage: the quote being commented on, and the draft
  const [quoteDraft, setQuoteDraft] = useState<string | null>(null);
  const [quoteCommentText, setQuoteCommentText] = useState('');
  const [quoteCursorPosition, setQuoteCursorPosition] = useState(0);
  // Replying under a comment: which thread, and the draft
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const quoteTextareaRef = useRef<HTMLTextAreaElement>(null);
  // Where each quoted comment's passage sits in the rendered article
  const [anchors, setAnchors] = useState<Map<string, Range>>(new Map());
  const [marginFits, setMarginFits] = useState(false);
  // A finger, not a mouse: the phone shows its own Copy menu above a selection
  const [coarsePointer] = useState(() => window.matchMedia?.('(pointer: coarse)').matches ?? false);
  // With no room for margin notes, tapping a commented passage opens its comments in a sheet
  const [sheetThreadIds, setSheetThreadIds] = useState<string[] | null>(null);
  const sheetThreadIdsRef = useRef<string[] | null>(null);
  sheetThreadIdsRef.current = sheetThreadIds;
  // The passage just commented on, so it can be marked once it is found in the text
  const pulseQuoteRef = useRef<string | null>(null);
  const keyboardInset = useKeyboardInset(!!quoteDraft || !!sheetThreadIds);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [checkingSubscription, setCheckingSubscription] = useState(true);

  useEffect(() => {
    async function loadArticle() {
      if (!id) return;

      setLoading(true);

      try {
        const data = await articlesApi.getOne(token, id);
        setArticle(data);
        setLoading(false);
        trackEvent('article_read');

        if (data.isLiked) {
          addLikedArticle(data.id);
        }

        window.scrollTo(0, 0);
        const scrollableContainers = document.querySelectorAll('.overflow-y-auto');
        scrollableContainers.forEach(container => {
          container.scrollTop = 0;
        });

        if (!data.isRead) {
          void articlesApi.markRead(token, data.id).then(() => {
            updateArticle(data.id, { isRead: true });
            setArticle(prev => prev ? { ...prev, isRead: true } : prev);
            decrementFeedUnreadCount(data.feed.id);
            const parentFolder = folders.find(f =>
              f.subscriptions?.some(sub => sub.feed?.id === data.feed.id)
            );
            if (parentFolder) {
              decrementFolderUnreadCount(parentFolder.id);
            }
          }).catch((error) => {
            console.error('Failed to mark article as read:', error);
          });
        }
      } catch (error) {
        console.error('Failed to load article:', error);
        toast.error(error instanceof Error ? error.message : 'Failed to load article');
        navigate('/read');
      } finally {
        setLoading(false);
      }
    }

    loadArticle();
  }, [id, token, navigate, addLikedArticle, updateArticle]);

  // True total for the position counter (unread view only)
  useEffect(() => {
    async function fetchTotalCount() {
      if (currentContext !== 'articles' || filter !== 'unread') {
        setTotalArticleCount(null);
        return;
      }
      try {
        const { count } = await articlesApi.getUnreadCount(
          token,
          selectedFeedId || undefined,
          selectedFolderId || undefined
        );
        setTotalArticleCount(count);
      } catch (error) {
        console.error('Failed to fetch total article count:', error);
        setTotalArticleCount(null);
      }
    }
    fetchTotalCount();
  }, [token, currentContext, filter, selectedFeedId, selectedFolderId]);

  useEffect(() => {
    if (articleContainerRef.current) {
      articleContainerRef.current.scrollTop = 0;
    }
  }, [id]);

  useEffect(() => {
    async function loadUsers() {
      try {
        const allUsers = await socialApi.getAllUsers(token);
        setUsers(allUsers);
      } catch (error) {
        console.error('Failed to load users for mentions:', error);
      }
    }

    loadUsers();
  }, [token]);

  // Highlight-to-share popover
  useEffect(() => {
    function readSelection(): { x: number; y: number; text: string } | null {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !articleContentRef.current) return null;
      const content = articleContentRef.current;
      let range = selection.getRangeAt(0);
      if (!content.contains(range.startContainer)) return null;
      let text = selection.toString().trim();
      // Triple-clicking the last paragraph ends the selection just past the article.
      // Keep the part that is inside it.
      if (!content.contains(range.endContainer)) {
        range = range.cloneRange();
        range.setEnd(content, content.childNodes.length);
        text = range.toString().trim();
      }
      if (text.length < 8) return null;
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top, text };
    }

    let settle: number | undefined;
    function handleSelectionChange() {
      window.clearTimeout(settle);
      const next = readSelection();
      if (!coarsePointer) {
        setHighlightPopover(next);
        return;
      }
      // On a phone the selection changes many times while the handles are dragged,
      // and tapping our bar can clear the selection before the tap lands.
      // Wait for it to settle before showing the bar, and a little longer before hiding it.
      settle = window.setTimeout(() => setHighlightPopover(next), next ? 250 : 400);
    }

    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      window.clearTimeout(settle);
      document.removeEventListener('selectionchange', handleSelectionChange);
    };
  }, [id, coarsePointer]);

  function commentOnQuote() {
    if (!highlightPopover) return;
    setQuoteDraft(cleanQuote(highlightPopover.text));
    setQuoteCommentText('');
    setHighlightPopover(null);
    window.getSelection()?.removeAllRanges();
  }

  function closeQuoteDraft() {
    setQuoteDraft(null);
    setQuoteCommentText('');
  }

  // Bring a comment's passage into view and mark it for a moment
  function showPassage(commentId: string) {
    const range = anchors.get(commentId);
    if (!range) return;
    const el = range.startContainer.parentElement;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    paintHighlight('ourss-comment-quote-active', [range]);
    setTimeout(() => { if (!sheetThreadIdsRef.current) paintHighlight('ourss-comment-quote-active', []); }, 2000);
  }

  // Open the comments on one or more passages in the bottom sheet, with the passage still in view above it
  function openPassageSheet(threadIds: string[]) {
    const ranges = threadIds.map((threadId) => anchors.get(threadId)).filter((range): range is Range => !!range);
    if (ranges.length === 0) return;
    setSheetThreadIds(threadIds);
    setReplyingTo(null);
    paintHighlight('ourss-comment-quote-active', ranges);
    const rect = ranges[0].getBoundingClientRect();
    const clearTop = 120; // the header and toolbar
    if (rect.top < clearTop || rect.bottom > window.innerHeight * 0.4) {
      scrollerOf(ranges[0].startContainer.parentElement).scrollBy({ top: rect.top - clearTop, behavior: 'smooth' });
    }
  }

  function closePassageSheet() {
    setSheetThreadIds(null);
    setReplyingTo(null);
    paintHighlight('ourss-comment-quote-active', []);
  }

  // A tap on a tinted passage opens its comments. Only where they aren't already beside the text.
  function handleContentClick(e: React.MouseEvent) {
    if (marginFits || anchors.size === 0) return;
    if ((e.target as HTMLElement).closest('a, button')) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) return;
    const { clientX: x, clientY: y } = e;
    const hits: string[] = [];
    anchors.forEach((range, threadId) => {
      const inside = Array.from(range.getClientRects()).some(
        (rect) => x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 2
      );
      if (inside) hits.push(threadId);
    });
    if (hits.length > 0) openPassageSheet(hits);
  }

  useEffect(() => {
    if (!sheetThreadIds) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closePassageSheet(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sheetThreadIds]);

  function shareWithQuote() {
    if (!highlightPopover) return;
    setShareNote(`> ${highlightPopover.text}\n\n`);
    setShowShareModal(true);
    setHighlightPopover(null);
    window.getSelection()?.removeAllRanges();
  }

  useEffect(() => {
    async function checkSubscription() {
      if (!id) return;

      setCheckingSubscription(true);
      try {
        const { subscribed } = await articlesApi.getSubscription(token, id);
        setIsSubscribed(subscribed);
      } catch (error) {
        console.error('Failed to check subscription status:', error);
      } finally {
        setCheckingSubscription(false);
      }
    }

    checkSubscription();
  }, [id, token]);

  const currentArticleList = currentContext === 'shared' ? sharedArticles : articles;
  const currentIndex = currentArticleList.findIndex(a => a.id === id);
  const hasPrevious = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < currentArticleList.length - 1;
  const displayTotalCount = totalArticleCount !== null ? totalArticleCount : currentArticleList.length;
  const previousArticle = hasPrevious ? currentArticleList[currentIndex - 1] : null;
  const nextArticle = hasNext ? currentArticleList[currentIndex + 1] : null;

  useEffect(() => {
    function handleKeyPress(e: KeyboardEvent) {
      if (isTextInputEvent(e)) {
        return;
      }
      if (
        useFeedPreviewStore.getState().previewUrl ||
        showShareModal ||
        quoteDraft ||
        sheetThreadIds ||
        showDeleteConfirm
      ) {
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'j':
          e.preventDefault();
          if (nextArticle) {
            navigate(`/article/${nextArticle.id}`);
          }
          break;
        case 'k':
          e.preventDefault();
          if (previousArticle) {
            navigate(`/article/${previousArticle.id}`);
          }
          break;
        case 's':
          e.preventDefault();
          setShowShareModal(true);
          break;
        case 'escape':
          e.preventDefault();
          navigate(-1);
          break;
      }
    }

    window.addEventListener('keydown', handleKeyPress);
    return () => window.removeEventListener('keydown', handleKeyPress);
  }, [navigate, nextArticle, previousArticle, currentContext, showShareModal, quoteDraft, sheetThreadIds, showDeleteConfirm]);

  async function handleToggleLike() {
    if (!article) return;

    try {
      const liked = isArticleLiked(article.id);
      if (liked) {
        await articlesApi.unlike(token, article.id);
        removeLikedArticle(article.id);
      } else {
        await articlesApi.like(token, article.id);
        addLikedArticle(article.id);
        trackEvent('article_like');
      }
      setArticle({ ...article, isLiked: !liked });
      updateArticle(article.id, { isLiked: !liked });
    } catch {
      toast.error('Failed to update article');
    }
  }

  async function handleToggleSubscription() {
    if (!article) return;

    try {
      if (isSubscribed) {
        await articlesApi.unsubscribe(token, article.id);
        setIsSubscribed(false);
        toast.success('Comment notifications off');
      } else {
        await articlesApi.subscribe(token, article.id);
        setIsSubscribed(true);
        toast.success('Comment notifications on');
      }
    } catch {
      toast.error('Failed to update subscription');
    }
  }

  // Post a comment. With a quote it is about that passage; without, the whole piece.
  async function submitComment(text: string, quote?: string, parentId?: string): Promise<boolean> {
    if (!article || !text.trim()) return false;

    setSubmittingComment(true);

    try {
      const commentData: { articleId: string; content: string; quote?: string; parentId?: string; mentions?: string[] } = {
        articleId: article.id,
        content: text.trim(),
      };
      if (quote) commentData.quote = quote;
      if (parentId) commentData.parentId = parentId;

      const mentions = parseAtMentions(text);
      if (mentions.length > 0) {
        commentData.mentions = mentions.map(m => m.username);
      }

      const newComment = await commentsApi.create(token, commentData);
      trackEvent('comment_create');

      setArticle({
        ...article,
        comments: [...article.comments, newComment],
      });
      setIsSubscribed(true);
      toast.success('Comment added');
      return true;
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : 'Failed to add comment');
      return false;
    } finally {
      setSubmittingComment(false);
    }
  }

  async function handleSubmitComment(e: React.FormEvent) {
    e.preventDefault();
    if (await submitComment(commentText)) setCommentText('');
  }

  async function handleSubmitReply(e: React.FormEvent, threadId: string) {
    e.preventDefault();
    if (await submitComment(replyText, undefined, threadId)) {
      setReplyingTo(null);
      setReplyText('');
    }
  }

  async function handleSubmitQuoteComment(e: React.FormEvent) {
    e.preventDefault();
    if (!quoteDraft) return;
    pulseQuoteRef.current = quoteDraft;
    if (await submitComment(quoteCommentText, quoteDraft)) closeQuoteDraft();
    else pulseQuoteRef.current = null;
  }

  async function handleShare(e: React.FormEvent) {
    e.preventDefault();
    if (!article) return;

    setSubmittingShare(true);

    try {
      const shareData: any = {
        articleId: article.id,
        note: shareNote.trim() || undefined,
        isPublic: isPublicShare,
      };

      if (shareNote.trim()) {
        const mentions = parseAtMentions(shareNote);
        if (mentions.length > 0) {
          shareData.mentions = mentions.map(m => m.username);
        }
      }

      const createdShare = await socialApi.share(token, shareData);
      trackEvent('article_share');

      setArticle((prev) =>
        prev
          ? {
              ...prev,
              shares: [
                {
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
                },
                ...prev.shares,
              ],
            }
          : prev
      );
      setShowShareModal(false);
      setShareNote('');
      setIsPublicShare(user?.defaultPublicShares ?? false);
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

  function handleSelectQuoteMention(username: string, startIndex: number, endIndex: number) {
    const newText = quoteCommentText.substring(0, startIndex) + `@${username} ` + quoteCommentText.substring(endIndex);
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

  function handleSelectCommentMention(username: string, startIndex: number, endIndex: number) {
    const newText = commentText.substring(0, startIndex) + `@${username} ` + commentText.substring(endIndex);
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

  function handleMentionClick(username: string) {
    const target = users.find(u => u.username === username);
    if (target) {
      navigate(`/user/${target.id}`);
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

      if (article) {
        setArticle({
          ...article,
          comments: article.comments.map(comment =>
            comment.id === commentId ? updatedComment : comment
          ),
        });
      }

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

      if (article) {
        setArticle({
          ...article,
          comments: article.comments.filter(comment => comment.id !== commentId && comment.parentId !== commentId),
        });
      }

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
      replies.push({ id: comment.id, type: 'comment', content: comment.content, links: comment.links, createdAt: comment.createdAt, user: comment.user });
      threads.set(comment.parentId, replies);
    });
    threads.forEach((replies) => replies.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()));
    return threads;
  }, [article?.comments]);
  const replyCount = Array.from(repliesByThread.values()).reduce((n, replies) => n + replies.length, 0);

  // Top-level comments and share notes, newest first
  const discussion = useMemo(() => {
    if (!article) return [];
    const items: DiscussionItem[] = [
      ...article.comments.filter(comment => !comment.parentId).map(comment => ({
        id: comment.id,
        type: 'comment' as const,
        content: comment.content,
        quote: comment.quote,
        links: comment.links,
        createdAt: comment.createdAt,
        user: comment.user,
      })),
      ...article.shares
        .filter(share => share.note)
        .map(share => ({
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

  // Sanitized once per article, so the rendered text nodes stay put between renders
  const contentHtml = useMemo(() => safeHtml((article?.content || '').trim()), [article?.content]);

  // Find each quoted comment's passage in the rendered article and tint it
  const quotedComments = useMemo(
    () => (article?.comments ?? []).filter((comment) => comment.quote),
    [article?.comments]
  );
  useLayoutEffect(() => {
    const root = articleContentRef.current;
    const next = new Map<string, Range>();
    if (root && quotedComments.length > 0) {
      const index = buildQuoteIndex(root);
      quotedComments.forEach((comment) => {
        const range = findQuoteRange(index, comment.quote!);
        if (range) next.set(comment.id, range);
      });
    }
    setAnchors(next);
    paintHighlight('ourss-comment-quote', Array.from(next.values()));
    // Keep the open sheet's passage marked, or mark the passage that was just commented on
    const openIds = sheetThreadIdsRef.current;
    if (openIds) {
      const open = openIds.map((threadId) => next.get(threadId)).filter((range): range is Range => !!range);
      if (open.length > 0) paintHighlight('ourss-comment-quote-active', open);
      else setSheetThreadIds(null);
    } else if (pulseQuoteRef.current) {
      const posted = quotedComments.find((comment) => comment.quote === pulseQuoteRef.current && next.has(comment.id));
      if (posted) {
        pulseQuoteRef.current = null;
        paintHighlight('ourss-comment-quote-active', [next.get(posted.id)!]);
        setTimeout(() => { if (!sheetThreadIdsRef.current) paintHighlight('ourss-comment-quote-active', []); }, 2000);
      }
    }
    return () => {
      paintHighlight('ourss-comment-quote', []);
      paintHighlight('ourss-comment-quote-active', []);
    };
  }, [quotedComments, contentHtml, loading]);

  // Arriving from the Table with ?comment=<id>: show that comment once.
  // A passage comment scrolls to its passage; any other goes to the discussion list.
  const jumpedToCommentRef = useRef<string | null>(null);
  useEffect(() => {
    const commentId = searchParams.get('comment');
    if (!commentId || loading || !article) return;
    if (jumpedToCommentRef.current === commentId) return;
    const comment = article.comments?.find((item) => item.id === commentId);
    if (!comment) return;
    // A reply lives in its thread, so go to the comment it sits under.
    const threadId = comment.parentId ?? comment.id;
    const thread = article.comments?.find((item) => item.id === threadId);
    // Wait for the passage lookup above when the thread has a quote to find.
    if (thread?.quote && anchors.size === 0) return;
    jumpedToCommentRef.current = commentId;
    if (anchors.has(threadId)) { if (marginFits) showPassage(threadId); else openPassageSheet([threadId]); }
    else document.getElementById(`discussion-comment-${threadId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, loading, article, anchors, quotedComments]);

  // Notes go in the margin only when there is room beside a left-rail reading column.
  // Compute from body width + left padding so centering when 0 notes never oscillates marginFits.
  useLayoutEffect(() => {
    const body = articleBodyRef.current;
    const measure = measureRef.current;
    if (!body || !measure) return;
    const check = () => {
      const padLeft = parseFloat(getComputedStyle(body).paddingLeft) || 0;
      const room = body.clientWidth - padLeft - measure.getBoundingClientRect().width;
      setMarginFits(room >= MARGIN_NOTES_MIN_PX);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(body);
    return () => observer.disconnect();
  }, [loading, id]);

  if (loading) {
    return (
      <div className="pl-4 lg:pl-12 py-10">
        <span className="kicker">Loading…</span>
      </div>
    );
  }

  if (!article) {
    return (
      <div className="pl-4 lg:pl-12 py-10 max-w-prose">
        <div className="kicker mb-1">Not found</div>
        <p className="text-ink-secondary mb-3">This article could not be loaded.</p>
        <button onClick={() => navigate('/read')} className="btn">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Read
        </button>
      </div>
    );
  }

  const content = (article.content || '').trim();
  const hasContent = content.length > 0;
  const liked = isArticleLiked(article.id);
  const minutes = hasContent ? readingMinutes(content) : null;
  const showHero = !!article.imageUrl && !content.includes(article.imageUrl);
  const matchedSubscription = feeds.find((f) => f.feed.id === article.feed.id);
  const isClippedLink = isClipFeedUrl(article.feed.url);
  const previewFeedUrl = isClippedLink
    ? null
    : article.feed.url || matchedSubscription?.feed.url || article.feed.siteUrl || null;
  // "12 of 169" when the list context is known; otherwise the cell is hidden
  const position = currentIndex >= 0
    ? `${currentIndex + 1} of ${displayTotalCount}`
    : null;
  const positionHint = currentIndex >= 0
    ? `Article ${currentIndex + 1} of ${displayTotalCount}${totalArticleCount !== null ? ' unread' : ''} in the list you came from`
    : undefined;

  // Passage comments sit in the margin when it fits; everything else is the list below
  const marginItems = marginFits ? discussion.filter((item) => item.type === 'comment' && anchors.has(item.id)) : [];
  const marginIds = new Set(marginItems.map((item) => item.id));
  const listItems = discussion.filter((item) => !marginIds.has(item.id));
  // Without a margin, passage comments get a count in the gutter and open in a sheet
  const passageItems = marginFits ? [] : discussion.filter((item) => item.type === 'comment' && anchors.has(item.id));
  const sheetItems = sheetThreadIds ? passageItems.filter((item) => sheetThreadIds.includes(item.id)) : [];
  const sheetCount = sheetItems.reduce((n, item) => n + 1 + (repliesByThread.get(item.id)?.length ?? 0), 0);

  // Name line, controls, and the comment itself. Shared by the margin and the list.
  function renderDiscussionBody(
    item: DiscussionItem,
    compact: boolean,
    showQuote = !compact,
    isReply = false
  ) {
    return (
      <>
        <div className={`flex items-center justify-between gap-2 mb-1 ${isReply && !compact ? 'min-h-6' : 'min-h-8'}`}>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
            <button
              type="button"
              onClick={() => navigate(`/user/${item.user.id}`)}
              className={`text-left font-semibold text-ink hover:text-accent transition-colors [overflow-wrap:anywhere] ${compact || isReply ? 'text-[13px]' : 'text-sm'}`}
            >
              {item.user.displayName || item.user.username}
            </button>
            {item.type === 'share' && <span className="text-xs text-ink-muted">shared{item.isPublic ? ' publicly' : ''}</span>}
            <time dateTime={item.createdAt} className="font-mono text-[11px] text-ink-muted whitespace-nowrap">
              {formatAge(item.createdAt).toLowerCase()}
            </time>
          </div>

          {item.user.id !== user.id && (
            <ReportButton targetType={item.type} targetId={item.id} variant="overflow" className="shrink-0" />
          )}
          {item.type === 'comment' && item.user.id === user.id && (
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => handleEditComment(item.id, item.content)}
                className="p-1 text-ink-faint hover:text-ink transition-colors"
                title="Edit comment"
                aria-label="Edit comment"
              >
                <Edit3 className="w-3.5 h-3.5 stroke-[1.75]" />
              </button>
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(item.id)}
                className="p-1 text-ink-faint hover:text-signal transition-colors"
                title="Delete comment"
                aria-label="Delete comment"
              >
                <Trash2 className="w-3.5 h-3.5 stroke-[1.75]" />
              </button>
            </div>
          )}
        </div>

        {showQuote && item.quote && (
          anchors.has(item.id) ? (
            <button
              type="button"
              onClick={() => showPassage(item.id)}
              className="comment-quote bg-accent-50 pr-3 py-2 [overflow-wrap:anywhere] line-clamp-3 hover:bg-accent-100 hover:text-ink transition-colors"
              title="Show this passage"
            >
              {item.quote}
            </button>
          ) : (
            <span className="comment-quote bg-accent-50 pr-3 py-2 [overflow-wrap:anywhere] line-clamp-3">{item.quote}</span>
          )
        )}

        {item.type === 'comment' && editingCommentId === item.id ? (
          <div className="space-y-2">
            <textarea
              value={editingCommentText}
              onChange={(e) => setEditingCommentText(e.target.value)}
              className="field resize-none text-base lg:text-[15px]"
              rows={3}
              maxLength={5000}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={handleCancelEdit} className={`btn btn-quiet ${compact ? 'min-h-0 py-1 px-2' : ''}`}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleSaveEdit(item.id)}
                disabled={!editingCommentText.trim()}
                className={`btn btn-ink ${compact ? 'min-h-0 py-1 px-2' : ''}`}
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className={`text-ink-secondary whitespace-pre-wrap [overflow-wrap:anywhere] ${compact ? 'text-[13px] leading-[1.55]' : isReply ? 'text-[14.5px] leading-[1.6]' : 'text-[15px] leading-[1.65]'}`}>
              {renderMentionsAsLinks(item.content, handleMentionClick)}
            </p>
            {item.type === 'comment' && item.links && (
              <CommentLinkEmbed links={JSON.parse(item.links)} />
            )}
          </>
        )}
      </>
    );
  }

  // A comment with the replies under it and a way to add one at the foot of the thread.
  // Share notes have no replies.
  function renderThread(item: DiscussionItem, compact: boolean, showQuote = !compact) {
    if (item.type !== 'comment') return renderDiscussionBody(item, compact, showQuote);

    const replies = repliesByThread.get(item.id) ?? [];
    const open = replyingTo === item.id;
    const canReply = !open && !article?.offlineCopy;

    return (
      <div>
        {renderDiscussionBody(item, compact, showQuote)}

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
                  {renderDiscussionBody(reply, compact, false, true)}
                </div>
              </div>
            ))}
          </div>
        )}

        {canReply && (
          <div className={replies.length > 0 ? (compact ? 'mt-2.5 pl-3' : 'mt-3 pl-3.5 sm:pl-4') : 'mt-2.5'}>
            <button
              type="button"
              onClick={() => { setReplyingTo(item.id); setReplyText(''); }}
              className="inline-flex min-h-11 lg:min-h-8 items-center gap-1.5 px-2.5 border border-transparent bg-surface-sunken text-[13px] font-semibold text-pine hover:border-pine focus-visible:border-pine transition-colors"
            >
              <CornerDownRight className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Reply</span>
            </button>
          </div>
        )}

        {open && (
          <form
            onSubmit={(e) => handleSubmitReply(e, item.id)}
            className={`mt-3 space-y-2 ${replies.length > 0 ? (compact ? 'pl-3' : 'pl-3.5 sm:pl-4') : ''}`}
          >
            <textarea
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setReplyingTo(null); setReplyText(''); } }}
              placeholder={`Reply to ${item.user.displayName || item.user.username}…`}
              aria-label="Reply to this comment"
              className="field resize-none text-base lg:text-[15px]"
              rows={2}
              maxLength={5000}
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setReplyingTo(null); setReplyText(''); }} className={`btn btn-quiet ${compact ? 'min-h-0 py-1 px-2' : ''}`}>
                Cancel
              </button>
              <button type="submit" disabled={!replyText.trim() || submittingComment} className={`btn btn-ink ${compact ? 'min-h-0 py-1 px-2' : ''}`}>
                {submittingComment ? 'Posting…' : 'Reply'}
              </button>
            </div>
          </form>
        )}
      </div>
    );
  }

  return (
    <div ref={articleContainerRef} className="article-reader min-w-0 w-full flex-1 flex flex-col bg-canvas" style={{ touchAction: 'pan-y' }}>
      {/* Mono toolbar with shared borders */}
      <div className="article-toolbar sticky top-0 z-10 flex flex-wrap items-stretch border-b border-edge bg-canvas">
        <button onClick={() => navigate(-1)} className="tool" title="Back (Esc)">
          <ArrowLeft className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Back</span>
        </button>
        <button onClick={handleToggleLike} className={`tool ${liked ? 'is-on' : ''}`} title="Like (l)" aria-label={liked ? 'Unlike article' : 'Like article'} aria-pressed={liked}>
          <Heart className="w-3.5 h-3.5" fill={liked ? 'currentColor' : 'none'} />
          <span>{liked ? 'Liked' : 'Like'}</span>
        </button>
        <button
          type="button"
          className={`tool article-actions-toggle ${showActions ? 'is-on' : ''}`}
          aria-expanded={showActions}
          aria-controls="article-actions"
          onClick={() => setShowActions(value => !value)}
        >
          <span>Actions</span>
          <ChevronDown
            className={`hidden lg:inline-block w-3.5 h-3.5 transition-transform ${showActions ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
        <div id="article-actions" className={`article-actions ${showActions ? 'is-open' : ''}`}>
        <OfflineActions article={article} />
        {(() => {
          const myShare = article.shares.find((s) => s.user.id === user.id);
          const targetShare = myShare || article.shares[0];
          const ourssUrl = targetShare
            ? `${communityOrigin()}/s/${targetShare.id}`
            : `${communityOrigin()}/article/${article.id}`;
          const isPub = Boolean(targetShare?.isPublic);
          const canFlipPublic = Boolean(myShare && !myShare.isPublic);
          return (
            <button
              type="button"
              className="tool"
              onClick={() => {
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
                                    setArticle((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            shares: prev.shares.map((s) =>
                                              s.id === ownId ? { ...s, isPublic: true } : s
                                            ),
                                          }
                                        : prev
                                    );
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
              }}
              title={isPub ? 'Copy public ourss link' : 'Copy ourss link to this item'}
            >
              <Link2 className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" />
              <span>Copy link</span>
            </button>
          );
        })()}
        <button onClick={() => setShowShareModal(true)} disabled={article.offlineCopy} className="tool" title="Share with community (s)" aria-label="Share article">
          <Share2 className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" /> <span>Share</span>
        </button>
        <button
          type="button"
          onClick={handleToggleSubscription}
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
          onClick={(e) => { e.preventDefault(); openExternalLink(article.url); }}
          className="tool"
          title="Open the source"
        >
          <span>Source</span> <ExternalLink className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" />
        </a>
        </div>
        <span className="flex-1" />
        <button
          onClick={() => previousArticle && navigate(`/article/${previousArticle.id}`)}
          disabled={!hasPrevious}
          className="tool border-l border-edge"
          title={hasPrevious ? `Previous: ${previousArticle?.title}` : 'No previous article'}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
        {position && <span className="tool article-position text-ink-muted" title={positionHint}>{position}</span>}
        <button
          onClick={() => nextArticle && navigate(`/article/${nextArticle.id}`)}
          disabled={!hasNext}
          className="tool border-r-0"
          title={hasNext ? `Next: ${nextArticle?.title}` : 'No next article'}
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {article.offlineCopy && <p className="px-4 py-2 text-sm text-ink-secondary border-b border-edge">Reading downloaded text. Read changes will sync when connected. Discussion needs a connection.</p>}
      {/* An article opened at a comment scrolls straight down to it, past this. Save the tip for a plain open. */}
      {!article.offlineCopy && !searchParams.get('comment') && (
        <OneTimeHint hint={HINT_READER}>
          {coarsePointer
            ? 'Press and hold a passage to select it. Then you can comment on it or share it with a note.'
            : 'Select a passage to comment on it or share it with a note.'}
        </OneTimeHint>
      )}

      {/* Calm reading measure: gently centered when there are no margin notes; left-rail when margin notes sit beside the text */}
      <article ref={articleBodyRef} className="pl-4 pr-4 lg:pl-12 lg:pr-8 py-8 lg:py-10" style={sheetItems.length > 0 ? { paddingBottom: '55vh' } : undefined}>
        <div ref={measureRef} className={`measure-prose relative ${marginItems.length === 0 ? 'lg:mx-auto' : ''}`}>
          <MarginNotes
            containerRef={measureRef}
            onHover={(range) => paintHighlight('ourss-comment-quote-active', range ? [range] : [])}
            notes={marginItems.map((item) => ({
              id: item.id,
              range: anchors.get(item.id)!,
              node: renderThread(item, true),
            }))}
          />
          <PassageMarkers
            containerRef={measureRef}
            onOpen={openPassageSheet}
            markers={passageItems.map((item) => ({
              id: item.id,
              range: anchors.get(item.id)!,
              count: 1 + (repliesByThread.get(item.id)?.length ?? 0),
            }))}
          />
          <div className="kicker uppercase mb-3 flex flex-wrap items-center gap-x-1.5 gap-y-1">
            {previewFeedUrl ? (
              <button
                type="button"
                onClick={() => openFeedPreview(previewFeedUrl)}
                title="Preview feed & delivery cadence"
                className="uppercase text-ink hover:text-accent-600 hover:underline underline-offset-4 transition-colors"
              >
                {article.feed.title}
              </button>
            ) : (
              <span className="text-ink">{article.feed.title}</span>
            )}
            {previewFeedUrl && !matchedSubscription && !article.offlineCopy && (
              <button
                type="button"
                onClick={() => openFeedPreview(previewFeedUrl)}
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
              onClick={(e) => { e.preventDefault(); openExternalLink(article.url); }}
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
              onClick={handleContentClick}
              dangerouslySetInnerHTML={{ __html: contentHtml }}
            />
          ) : (
            <div ref={articleContentRef}>
              {article.excerpt && (
                <p className="article-content">{article.excerpt}</p>
              )}
              <p className="kicker border-t border-edge-subtle pt-3 mt-4">
                {article.excerpt && 'Full text is unavailable here. '}
                <a
                  href={safeExternalUrl(article.url)}
                  onClick={(e) => { e.preventDefault(); openExternalLink(article.url); }}
                  className="text-accent-600 hover:underline underline-offset-2"
                >
                  Open the original article ↗
                </a>
              </p>
            </div>
          )}

          {highlightPopover && coarsePointer && (
            <div className="selection-bar" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
              {!article.offlineCopy && (
                <button type="button" onClick={commentOnQuote}>
                  <MessageSquare className="w-4 h-4" />
                  Comment
                </button>
              )}
              <button type="button" onClick={shareWithQuote}>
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
                  onClick={commentOnQuote}
                  className="flex items-center gap-1.5 px-3 py-1.5 kicker text-canvas hover:bg-ink-secondary border-r border-ink-secondary"
                >
                  <MessageSquare className="w-3 h-3" />
                  Comment
                </button>
              )}
              <button
                onClick={shareWithQuote}
                className="flex items-center gap-1.5 px-3 py-1.5 kicker text-canvas hover:bg-ink-secondary"
              >
                <Share2 className="w-3 h-3" />
                Share with quote
              </button>
            </div>
          )}

          {/* Discussion */}
          <section className="mt-14 border-t border-edge pt-8">
            <h2 className="flex items-baseline gap-2 text-lg font-semibold text-ink mb-1">
              Discussion <span className="font-mono text-xs font-normal text-ink-muted">{discussion.length + replyCount}</span>
            </h2>
            <p className="text-sm text-ink-muted mb-5 leading-relaxed">
              Select any passage above to comment on it.
              {marginItems.length > 0 && <> {marginItems.length === 1 ? '1 comment sits' : `${marginItems.length} comments sit`} beside the text.</>}
              {passageItems.length > 0 && <> Tap a highlighted passage to read its comments.</>}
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
                <p className="text-[13px] leading-relaxed text-ink-muted">Everyone on this server sees comments, and the piece is listed on the Table.</p>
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
                <div key={`${item.type}-${item.id}`} id={`discussion-${item.type}-${item.id}`} className="flex gap-2.5 sm:gap-3.5 py-6 border-t border-edge-subtle">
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
                    {renderThread(item, false)}
                  </div>
                </div>
              ))}

              {discussion.length === 0 && (
                <p className="text-sm text-ink-muted py-2">No comments yet.</p>
              )}
            </div>
          </section>
        </div>
      </article>

      {/* Prev / next */}
      <div className="border-t border-edge flex items-stretch">
        <button
          onClick={() => previousArticle && navigate(`/article/${previousArticle.id}`)}
          disabled={!hasPrevious}
          className="tool h-12 pl-4 lg:pl-12"
        >
          <ChevronLeft className="w-3.5 h-3.5" /> Previous
        </button>
        {position && <span className="tool h-12 text-ink-muted" title={positionHint}>{position}</span>}
        <button
          onClick={() => nextArticle && navigate(`/article/${nextArticle.id}`)}
          disabled={!hasNext}
          className="tool h-12"
        >
          Next <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Delete comment */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-canvas border border-edge w-full max-w-md mx-4">
            <div className="px-5 h-12 flex items-center border-b border-edge">
              <span className="kicker text-ink">Delete comment</span>
            </div>
            <p className="px-5 py-4 text-ink-secondary">
              This removes the comment for everyone. It can't be undone.
            </p>
            <div className="flex justify-end gap-2 px-5 pb-5">
              <button onClick={() => setShowDeleteConfirm(null)} className="btn btn-quiet">
                Cancel
              </button>
              <button onClick={() => handleDeleteComment(showDeleteConfirm)} className="btn btn-danger">
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Comments on a passage, opened from the text */}
      {sheetItems.length > 0 && (
        <div className="passage-sheet" style={{ bottom: keyboardInset }} role="dialog" aria-label="Comments on this passage">
          <div className="flex items-center justify-between pl-4 border-b border-edge shrink-0">
            <span className="kicker text-ink">
              {sheetCount === 1 ? '1 comment' : `${sheetCount} comments`} on this passage
            </span>
            <button onClick={closePassageSheet} className="w-11 h-11 flex items-center justify-center text-ink-muted hover:text-ink" aria-label="Close comments">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="passage-sheet-body">
            {sheetItems.map((item) => (
              <div key={item.id} className="py-4 border-t border-edge-subtle first:border-t-0">
                {/* With one passage open it is on screen above the sheet, so it isn't repeated here */}
                {renderThread(item, false, sheetItems.length > 1)}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Comment on a passage */}
      {quoteDraft && (
        <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center z-50" style={{ paddingBottom: keyboardInset }}>
          <div className="bg-canvas border-t sm:border border-edge w-full sm:max-w-md sm:mx-4 safe-area-bottom">
            <div className="px-5 h-12 flex items-center justify-between border-b border-edge">
              <span className="kicker text-ink">Comment on this passage</span>
              <button onClick={closeQuoteDraft} className="p-1 text-ink-muted hover:text-ink" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitQuoteComment} className="px-5 py-4 space-y-4">
              <span className="comment-quote bg-accent-50 pr-3 py-2 [overflow-wrap:anywhere] line-clamp-2 sm:line-clamp-4">{quoteDraft}</span>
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
              <p className="text-[13px] leading-relaxed text-ink-muted">Everyone on this server sees it beside the passage, and the piece is listed on the Table.</p>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={closeQuoteDraft} className="btn btn-quiet">
                  Cancel
                </button>
                <button type="submit" disabled={!quoteCommentText.trim() || submittingComment} className="btn btn-ink">
                  {submittingComment ? 'Posting…' : 'Post comment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Share */}
      {showShareModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div role="dialog" aria-modal="true" aria-label="Share with friends" className="bg-canvas border border-edge w-full max-w-md mx-4">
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

              <p className="text-sm text-ink-secondary">Community shares are visible to all members. Choose Public to publish this recommendation on the web and in RSS.</p>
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
                <button
                  type="button"
                  onClick={() => {
                    setShowShareModal(false);
                    setShareNote('');
                    setIsPublicShare(user?.defaultPublicShares ?? false);
                  }}
                  className="btn btn-quiet"
                >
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
      )}
    </div>
  );
}
