import OneTimeHint from './OneTimeHint';
import { HINT_READER } from '../lib/firstRun';
import { safeHtml } from '../lib/safeHtml';
import { useEffect, useState, useRef, useMemo } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  useAuthStore,
  useArticlesStore,
  useLikedArticlesStore,
  useFeedsStore,
  useFoldersStore,
  useFeedPreviewStore,
} from '../store/useStore';
import { articles as articlesApi, social as socialApi } from '../lib/api';
import { trackEvent } from '../lib/analytics';
import { isTextInputEvent } from '../utils/isTextInputEvent';
import { isClipFeedUrl } from '../utils/clipFeed';
import { paintHighlight } from '../utils/quoteAnchor';
import MarginNotes from './MarginNotes';
import PassageMarkers from './PassageMarkers';
import toast from 'react-hot-toast';
import { readingMinutes, type Article, type Share } from './reader/types';
import ArticleToolbar from './reader/ArticleToolbar';
import ArticleBody from './reader/ArticleBody';
import ArticleShareDialog from './reader/ArticleShareDialog';
import ArticleCommentsSection, {
  DeleteCommentDialog,
  DiscussionThread,
  PassageCommentsSheet,
  QuoteCommentModal,
} from './reader/ArticleCommentsSection';
import { usePassageHighlights } from './reader/usePassageHighlights';
import { useArticleComments } from './reader/useArticleComments';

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
  const [searchParams, setSearchParams] = useSearchParams();
  const [showActions, setShowActions] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareInitialNote, setShareInitialNote] = useState('');
  const [users, setUsers] = useState<any[]>([]);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [checkingSubscription, setCheckingSubscription] = useState(true);

  const articleContentRef = useRef<HTMLDivElement | null>(null);
  const articleContainerRef = useRef<HTMLDivElement>(null);
  const articleBodyRef = useRef<HTMLElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const clearReplyRef = useRef<() => void>(() => {});

  useEffect(() => setShowActions(false), [id]);

  useEffect(() => {
    if (searchParams.get('share') !== '1') return;
    setShowShareModal(true);
    const next = new URLSearchParams(searchParams);
    next.delete('share');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // Sanitized once per article, so the rendered text nodes stay put between renders
  const contentHtml = useMemo(() => safeHtml((article?.content || '').trim()), [article?.content]);

  const {
    highlightPopover,
    setHighlightPopover,
    quoteDraft,
    anchors,
    marginFits,
    coarsePointer,
    sheetThreadIds,
    pulseQuoteRef,
    keyboardInset,
    commentOnQuote,
    closeQuoteDraft,
    showPassage,
    openPassageSheet,
    closePassageSheet,
    handleContentClick,
  } = usePassageHighlights({
    id,
    article,
    loading,
    contentHtml,
    searchParams,
    articleContentRef,
    articleBodyRef,
    measureRef,
    onClearReply: () => clearReplyRef.current(),
  });

  const {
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
  } = useArticleComments({
    article,
    setArticle,
    token,
    userId: user.id,
    users,
    anchors,
    onSubscribed: () => setIsSubscribed(true),
    onNavigateUser: (userId) => navigate(`/user/${userId}`),
    onShowPassage: showPassage,
  });

  clearReplyRef.current = () => setReplyingTo(null);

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
        scrollableContainers.forEach((container) => {
          container.scrollTop = 0;
        });

        if (!data.isRead) {
          void articlesApi
            .markRead(token, data.id)
            .then(() => {
              updateArticle(data.id, { isRead: true });
              setArticle((prev) => (prev ? { ...prev, isRead: true } : prev));
              decrementFeedUnreadCount(data.feed.id);
              const parentFolder = folders.find((f) =>
                f.subscriptions?.some((sub) => sub.feed?.id === data.feed.id)
              );
              if (parentFolder) {
                decrementFolderUnreadCount(parentFolder.id);
              }
            })
            .catch((error) => {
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
  const currentIndex = currentArticleList.findIndex((a) => a.id === id);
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
  }, [
    navigate,
    nextArticle,
    previousArticle,
    currentContext,
    showShareModal,
    quoteDraft,
    sheetThreadIds,
    showDeleteConfirm,
  ]);

  function shareWithQuote() {
    if (!highlightPopover) return;
    setShareInitialNote(`> ${highlightPopover.text}\n\n`);
    setShowShareModal(true);
    setHighlightPopover(null);
    window.getSelection()?.removeAllRanges();
  }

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

  async function handleSubmitQuoteComment(text: string) {
    if (!quoteDraft) return;
    pulseQuoteRef.current = quoteDraft;
    if (await submitComment(text, quoteDraft)) closeQuoteDraft();
    else pulseQuoteRef.current = null;
  }

  function handleShareCreated(newShare: Share) {
    setArticle((prev) => (prev ? { ...prev, shares: [newShare, ...prev.shares] } : prev));
  }

  function handleShareMadePublic(shareId: string) {
    setArticle((prev) =>
      prev
        ? {
            ...prev,
            shares: prev.shares.map((s) => (s.id === shareId ? { ...s, isPublic: true } : s)),
          }
        : prev
    );
  }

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
  const position = currentIndex >= 0 ? `${currentIndex + 1} of ${displayTotalCount}` : null;
  const positionHint =
    currentIndex >= 0
      ? `Article ${currentIndex + 1} of ${displayTotalCount}${totalArticleCount !== null ? ' unread' : ''} in the list you came from`
      : undefined;

  // Passage comments sit in the margin when it fits; everything else is the list below
  const marginItems = marginFits
    ? discussion.filter((item) => item.type === 'comment' && anchors.has(item.id))
    : [];
  const marginIds = new Set(marginItems.map((item) => item.id));
  const listItems = discussion.filter((item) => !marginIds.has(item.id));
  // Without a margin, passage comments get a count in the gutter and open in a sheet
  const passageItems = marginFits
    ? []
    : discussion.filter((item) => item.type === 'comment' && anchors.has(item.id));
  const sheetItems = sheetThreadIds
    ? passageItems.filter((item) => sheetThreadIds.includes(item.id))
    : [];
  const sheetCount = sheetItems.reduce(
    (n, item) => n + 1 + (repliesByThread.get(item.id)?.length ?? 0),
    0
  );

  return (
    <div
      ref={articleContainerRef}
      className="article-reader min-w-0 w-full flex-1 flex flex-col bg-canvas"
      style={{ touchAction: 'pan-y' }}
    >
      {/* Mono toolbar with shared borders */}
      <ArticleToolbar
        article={article}
        token={token}
        userId={user.id}
        liked={liked}
        showActions={showActions}
        isSubscribed={isSubscribed}
        checkingSubscription={checkingSubscription}
        hasPrevious={hasPrevious}
        hasNext={hasNext}
        previousArticle={previousArticle}
        nextArticle={nextArticle}
        position={position}
        positionHint={positionHint}
        onBack={() => navigate(-1)}
        onToggleLike={handleToggleLike}
        onToggleActions={() => setShowActions((value) => !value)}
        onOpenShare={() => setShowShareModal(true)}
        onToggleSubscription={handleToggleSubscription}
        onShareMadePublic={handleShareMadePublic}
        onNavigateArticle={(articleId) => navigate(`/article/${articleId}`)}
      />

      {article.offlineCopy && (
        <p className="px-4 py-2 text-sm text-ink-secondary border-b border-edge">
          Reading downloaded text. Read changes will sync when connected. Discussion needs a connection.
        </p>
      )}
      {/* An article opened at a comment scrolls straight down to it, past this. Save the tip for a plain open. */}
      {!article.offlineCopy && !searchParams.get('comment') && (
        <OneTimeHint hint={HINT_READER}>
          {coarsePointer
            ? 'Press and hold a passage to select it. Then you can comment on it or share it with a note.'
            : 'Select a passage to comment on it or share it with a note.'}
        </OneTimeHint>
      )}

      {/* Calm reading measure: gently centered when there are no margin notes; left-rail when margin notes sit beside the text */}
      <article
        ref={articleBodyRef}
        className="pl-4 pr-4 lg:pl-12 lg:pr-8 py-8 lg:py-10"
        style={sheetItems.length > 0 ? { paddingBottom: '55vh' } : undefined}
      >
        <div
          ref={measureRef}
          className={`measure-prose relative ${marginItems.length === 0 ? 'lg:mx-auto' : ''}`}
        >
          <MarginNotes
            containerRef={measureRef}
            onHover={(range) => paintHighlight('ourss-comment-quote-active', range ? [range] : [])}
            notes={marginItems.map((item) => ({
              id: item.id,
              range: anchors.get(item.id)!,
              node: <DiscussionThread item={item} compact controls={threadControls} />,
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

          <ArticleBody
            article={article}
            contentHtml={contentHtml}
            hasContent={hasContent}
            showHero={showHero}
            minutes={minutes}
            previewFeedUrl={previewFeedUrl}
            hasMatchedSubscription={Boolean(matchedSubscription)}
            coarsePointer={coarsePointer}
            highlightPopover={highlightPopover}
            articleContentRef={articleContentRef}
            onOpenFeedPreview={openFeedPreview}
            onContentClick={handleContentClick}
            onCommentOnQuote={commentOnQuote}
            onShareWithQuote={shareWithQuote}
          />

          {/* Discussion */}
          <ArticleCommentsSection
            discussionCount={discussion.length}
            replyCount={replyCount}
            marginCount={marginItems.length}
            passageCount={passageItems.length}
            listItems={listItems}
            users={users}
            submittingComment={submittingComment}
            controls={threadControls}
            onSubmitComment={(text) => submitComment(text)}
          />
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
        {position && (
          <span className="tool h-12 text-ink-muted" title={positionHint}>
            {position}
          </span>
        )}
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
        <DeleteCommentDialog
          onCancel={() => setShowDeleteConfirm(null)}
          onConfirm={() => handleDeleteComment(showDeleteConfirm)}
        />
      )}

      {/* Comments on a passage, opened from the text */}
      {sheetItems.length > 0 && (
        <PassageCommentsSheet
          items={sheetItems}
          count={sheetCount}
          keyboardInset={keyboardInset}
          controls={threadControls}
          onClose={closePassageSheet}
        />
      )}

      {/* Comment on a passage */}
      {quoteDraft && (
        <QuoteCommentModal
          quoteDraft={quoteDraft}
          keyboardInset={keyboardInset}
          users={users}
          submittingComment={submittingComment}
          onClose={closeQuoteDraft}
          onSubmit={handleSubmitQuoteComment}
        />
      )}

      {/* Share */}
      {showShareModal && (
        <ArticleShareDialog
          articleId={article.id}
          token={token}
          user={user}
          users={users}
          initialNote={shareInitialNote}
          onShareCreated={handleShareCreated}
          onClose={() => {
            setShowShareModal(false);
            setShareInitialNote('');
          }}
        />
      )}
    </div>
  );
}
