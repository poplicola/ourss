import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { useKeyboardInset } from '../../hooks/useKeyboardInset';
import { buildQuoteIndex, cleanQuote, findQuoteRange, paintHighlight } from '../../utils/quoteAnchor';
import { MARGIN_NOTES_MIN_PX, scrollerOf, type Article } from './types';
import type { HighlightPopoverState } from './ArticleBody';

interface UsePassageHighlightsOptions {
  id: string | undefined;
  article: Article | null;
  loading: boolean;
  contentHtml: string;
  searchParams: URLSearchParams;
  articleContentRef: MutableRefObject<HTMLDivElement | null>;
  articleBodyRef: MutableRefObject<HTMLElement | null>;
  measureRef: MutableRefObject<HTMLDivElement | null>;
  onClearReply: () => void;
}

export function usePassageHighlights({
  id,
  article,
  loading,
  contentHtml,
  searchParams,
  articleContentRef,
  articleBodyRef,
  measureRef,
  onClearReply,
}: UsePassageHighlightsOptions) {
  const onClearReplyRef = useRef(onClearReply);
  onClearReplyRef.current = onClearReply;

  const [highlightPopover, setHighlightPopover] = useState<HighlightPopoverState | null>(null);
  // Commenting on a passage: the quote being commented on
  const [quoteDraft, setQuoteDraft] = useState<string | null>(null);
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

  useEffect(() => {
    setQuoteDraft(null);
    setSheetThreadIds(null);
  }, [id]);

  // Highlight-to-share popover
  useEffect(() => {
    function readSelection(): HighlightPopoverState | null {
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
  }, [id, coarsePointer, articleContentRef]);

  function commentOnQuote() {
    if (!highlightPopover) return;
    setQuoteDraft(cleanQuote(highlightPopover.text));
    setHighlightPopover(null);
    window.getSelection()?.removeAllRanges();
  }

  function closeQuoteDraft() {
    setQuoteDraft(null);
  }

  // Bring a comment's passage into view and mark it for a moment
  function showPassage(commentId: string) {
    const range = anchors.get(commentId);
    if (!range) return;
    const el = range.startContainer.parentElement;
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    paintHighlight('ourss-comment-quote-active', [range]);
    setTimeout(() => {
      if (!sheetThreadIdsRef.current) paintHighlight('ourss-comment-quote-active', []);
    }, 2000);
  }

  // Open the comments on one or more passages in the bottom sheet, with the passage still in view above it
  function openPassageSheet(threadIds: string[]) {
    const ranges = threadIds
      .map((threadId) => anchors.get(threadId))
      .filter((range): range is Range => !!range);
    if (ranges.length === 0) return;
    setSheetThreadIds(threadIds);
    onClearReplyRef.current();
    paintHighlight('ourss-comment-quote-active', ranges);
    const rect = ranges[0].getBoundingClientRect();
    const clearTop = 120; // the header and toolbar
    if (rect.top < clearTop || rect.bottom > window.innerHeight * 0.4) {
      scrollerOf(ranges[0].startContainer.parentElement).scrollBy({
        top: rect.top - clearTop,
        behavior: 'smooth',
      });
    }
  }

  function closePassageSheet() {
    setSheetThreadIds(null);
    onClearReplyRef.current();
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePassageSheet();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sheetThreadIds]);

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
      const open = openIds
        .map((threadId) => next.get(threadId))
        .filter((range): range is Range => !!range);
      if (open.length > 0) paintHighlight('ourss-comment-quote-active', open);
      else setSheetThreadIds(null);
    } else if (pulseQuoteRef.current) {
      const posted = quotedComments.find(
        (comment) => comment.quote === pulseQuoteRef.current && next.has(comment.id)
      );
      if (posted) {
        pulseQuoteRef.current = null;
        paintHighlight('ourss-comment-quote-active', [next.get(posted.id)!]);
        setTimeout(() => {
          if (!sheetThreadIdsRef.current) paintHighlight('ourss-comment-quote-active', []);
        }, 2000);
      }
    }
    return () => {
      paintHighlight('ourss-comment-quote', []);
      paintHighlight('ourss-comment-quote-active', []);
    };
  }, [quotedComments, contentHtml, loading, articleContentRef]);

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
    if (anchors.has(threadId)) {
      if (marginFits) showPassage(threadId);
      else openPassageSheet([threadId]);
    } else {
      document
        .getElementById(`discussion-comment-${threadId}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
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
  }, [loading, id, articleBodyRef, measureRef]);

  return {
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
  };
}
