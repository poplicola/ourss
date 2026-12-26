import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, ExternalLink, Globe, Link2, Loader2, Rss, Share2, X } from 'lucide-react';
import {
  discover as discoverApi,
  social as socialApi,
  type ExternalArticleReadResult,
} from '../lib/api';
import { useAuthStore } from '../store/useStore';
import { communityOrigin } from '../lib/community';
import { copyLink } from '../lib/native';
import { parseAtMentions } from '../utils/mentions';
import { decodeHtmlEntities } from '../utils/decodeHtml';
import { openExternalLink } from '../utils/openExternalLink';
import MentionAutocomplete from './MentionAutocomplete';
import toast from 'react-hot-toast';

export interface ShareLinkPreload {
  url: string;
  title?: string | null;
  excerpt?: string | null;
  domain?: string | null;
  siteName?: string | null;
  readingMinutes?: number | null;
  hasRss?: boolean;
  feedTitle?: string | null;
  isInteractiveApp?: boolean;
  readerUnavailable?: boolean;
}

interface ShareLinkModalProps {
  isOpen: boolean;
  initialUrl?: string;
  onClose: () => void;
  /** Optional preloaded link preview (e.g. when opened from ExternalArticleDrawer). */
  preload?: ShareLinkPreload | null;
  /** Called after a successful share with the created share payload. */
  onShared?: (share: any) => void;
}

function normalizeUrlInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function hostFromUrl(raw: string): string {
  try {
    return new URL(raw).hostname.replace(/^www\./, '');
  } catch {
    return raw;
  }
}

export default function ShareLinkModal({
  isOpen,
  onClose,
  initialUrl = '',
  preload = null,
  onShared,
}: ShareLinkModalProps) {
  const navigate = useNavigate();
  const token = useAuthStore((s) => s.token)!;
  const user = useAuthStore((s) => s.user);

  const [urlInput, setUrlInput] = useState('');
  const [preview, setPreview] = useState<ShareLinkPreload | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [blockedFallback, setBlockedFallback] = useState(false);
  const [fallbackTitle, setFallbackTitle] = useState('');
  const [note, setNote] = useState('');
  const [noteCursor, setNoteCursor] = useState(0);
  const [isPublic, setIsPublic] = useState(user?.defaultPublicShares ?? false);
  const [submitting, setSubmitting] = useState(false);
  const [alreadySharedArticleId, setAlreadySharedArticleId] = useState<string | null>(null);
  const [users, setUsers] = useState<any[]>([]);

  const noteTextareaRef = useRef<HTMLTextAreaElement>(null);
  const previewSeqRef = useRef(0);

  // Reset state whenever modal opens or preload changes
  useEffect(() => {
    if (!isOpen) return;
    setPreviewing(false);
    setSubmitError(null);
    setPreviewError(null);
    setBlockedFallback(false);
    setAlreadySharedArticleId(null);
    setNote('');
    setNoteCursor(0);
    setIsPublic(user?.defaultPublicShares ?? false);

    if (preload?.url) {
      setUrlInput(preload.url);
      setPreview(preload);
      setFallbackTitle('');
      setBlockedFallback(Boolean(preload.readerUnavailable || preload.isInteractiveApp || !preload.title?.trim()));
    } else {
      setUrlInput(initialUrl);
      setPreview(null);
      setFallbackTitle('');
      if (initialUrl) void fetchPreview(initialUrl);
    }
    return () => { previewSeqRef.current++; };
  }, [isOpen, preload, initialUrl, user?.defaultPublicShares]);

  // Load community users for @mentions
  useEffect(() => {
    if (!isOpen || !token || users.length > 0) return;
    socialApi
      .getAllUsers(token)
      .then((allUsers) => setUsers(allUsers))
      .catch(() => {
        // Mentions are optional
      });
  }, [isOpen, token, users.length]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  async function fetchPreview(raw: string) {
    const normalized = normalizeUrlInput(raw);
    if (!normalized) {
      setPreviewError('Enter a valid web address (e.g. https://example.com/post).');
      return;
    }

    const seq = ++previewSeqRef.current;
    setPreviewing(true);
    setSubmitError(null);
    setPreviewError(null);
    setBlockedFallback(false);
    setAlreadySharedArticleId(null);

    try {
      const res: ExternalArticleReadResult = await discoverApi.readArticle(token, normalized);
      if (seq !== previewSeqRef.current) return;
      setPreview({
        url: normalized,
        title: res.title,
        excerpt: res.excerpt,
        domain: res.domain,
        siteName: res.siteName,
        readingMinutes: res.readingMinutes,
        hasRss: Boolean(res.feedUrl || res.craft?.hasRss),
        feedTitle: res.feedTitle,
        isInteractiveApp: Boolean(res.isInteractiveApp || !res.contentHtml?.trim()),
        readerUnavailable: false,
      });
      const missingTitle = !res.title?.trim() || res.title.trim() === res.domain;
      setBlockedFallback(Boolean(missingTitle || res.isInteractiveApp || !res.contentHtml?.trim()));
      setFallbackTitle('');
    } catch (err: any) {
      if (seq !== previewSeqRef.current) return;
      const upstream = err?.upstreamStatus;
      const unavailable =
        (err?.code === 'UPSTREAM_HTTP_ERROR' && ([401, 403, 429].includes(upstream) || upstream >= 500)) ||
        err?.code === 'UNSUPPORTED_CONTENT_TYPE' ||
        (err?.code === 'READER_FETCH_REJECTED' && err.message === 'Outbound request timed out');
      if (unavailable) {
        setBlockedFallback(true);
        setPreview({ url: normalized, readerUnavailable: true });
      } else {
        setPreview(null);
        setPreviewError(err instanceof Error ? err.message : 'Could not fetch this link.');
      }
    } finally {
      if (seq === previewSeqRef.current) setPreviewing(false);
    }
  }

  function handleSelectMention(username: string, startIndex: number, endIndex: number) {
    const next = note.substring(0, startIndex) + `@${username} ` + note.substring(endIndex);
    setNote(next);
    const nextCursor = startIndex + username.length + 2;
    setNoteCursor(nextCursor);
    if (noteTextareaRef.current) {
      noteTextareaRef.current.focus();
      setTimeout(() => {
        noteTextareaRef.current?.setSelectionRange(nextCursor, nextCursor);
      }, 0);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || !normalizedUrl) return;
    const targetUrl = normalizedUrl;
    const metadataTitle = preview?.title?.trim();
    const usableTitle = metadataTitle && metadataTitle !== preview?.domain && metadataTitle !== targetUrl
      ? decodeHtmlEntities(metadataTitle).slice(0, 300)
      : undefined;

    setSubmitting(true);
    setSubmitError(null);
    setPreviewError(null);
    setAlreadySharedArticleId(null);

    try {
      const cleanNote = note.trim() || undefined;
      const mentions = cleanNote ? parseAtMentions(cleanNote).map((m) => m.username) : [];
      const share = await socialApi.shareLink(token, {
        url: targetUrl,
        note: cleanNote,
        isPublic,
        mentions: mentions.length > 0 ? mentions : undefined,
        fallbackTitle: fallbackTitle.trim() || usableTitle,
        fallbackExcerpt: preview?.excerpt?.trim().slice(0, 1000) || undefined,
      });

      const confirmation = isPublic ? 'Shared to the Table and publicly' : 'Shared to the Table';
      if (share?.id) {
        const permalink = `${communityOrigin()}/s/${share.id}`;
        toast(
          (t) => (
            <span className="flex items-center gap-3">
              <span>{confirmation}</span>
              <button
                type="button"
                onClick={() => {
                  toast.dismiss(t.id);
                  void copyLink(permalink)
                    .then(() => {
                      toast.success(isPublic ? 'Public link copied' : 'Link copied (members only)');
                    })
                    .catch(() => toast.error('Could not copy link'));
                }}
                className="btn btn-ink min-h-0 py-1 px-2 whitespace-nowrap"
              >
                Copy link
              </button>
            </span>
          ),
          { duration: 7000, id: `shared-${share.id}` }
        );
      } else {
        toast.success(confirmation);
      }
      onShared?.(share);
      onClose();
    } catch (err: any) {
      if (err?.status === 409 && err?.articleId) {
        setAlreadySharedArticleId(err.articleId);
        setPreviewError('You have already shared this link.');
      } else {
        setSubmitError(err instanceof Error ? err.message : 'Failed to share link.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const normalizedUrl = normalizeUrlInput(urlInput);
  const isPreloaded = Boolean(preload?.url);
  const canSubmit = !submitting && !previewing && Boolean(normalizedUrl) && !previewError;

  return createPortal(
    <div
      className="fixed inset-0 z-[80] bg-black/50 flex items-center justify-center p-3 sm:p-4 backdrop-animate"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-link-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-canvas border border-edge w-full max-w-lg max-h-[92dvh] flex flex-col modal-animate"
      >
        <div className="px-5 h-12 flex items-center justify-between border-b border-edge shrink-0">
          <span id="share-link-modal-title" className="kicker text-ink flex items-center gap-2">
            <Link2 className="w-3.5 h-3.5 stroke-[1.75]" aria-hidden="true" />
            Share a link to the Table
          </span>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 -mr-2 flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-sunken transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-5 py-4 space-y-4 overflow-y-auto">
          {!isPreloaded && (
            <div>
              <label htmlFor="shareLinkUrl" className="label">
                Link
              </label>
              <div className="flex gap-2">
                <input
                  id="shareLinkUrl"
                  type="text"
                  inputMode="url"
                  spellCheck={false}
                  autoComplete="off"
                  value={urlInput}
                  onChange={(e) => {
                    const value = e.target.value;
                    previewSeqRef.current++;
                    setPreviewing(false);
                    setFallbackTitle('');
                    setUrlInput(value);
                    setPreview(null);
                    setSubmitError(null);
                    setPreviewError(null);
                    setBlockedFallback(false);
                    setAlreadySharedArticleId(null);
                    if ((e.nativeEvent as InputEvent).inputType === 'insertFromPaste' && normalizeUrlInput(value)) {
                      void fetchPreview(value);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !preview && urlInput.trim() && !previewing) {
                      e.preventDefault();
                      void fetchPreview(urlInput);
                    }
                  }}
                  placeholder="Paste a link…"
                  className="field field-mono text-sm flex-1 min-w-0"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => void fetchPreview(urlInput)}
                  disabled={!urlInput.trim() || previewing}
                  className="btn shrink-0"
                >
                  {previewing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Checking…</span>
                    </>
                  ) : (
                    <span>Preview</span>
                  )}
                </button>
              </div>
              <p className="text-xs text-ink-muted mt-1.5">
                Works with any article or project page — no RSS feed needed.
              </p>
            </div>
          )}

          {/* Clean page preview card */}
          {preview && !blockedFallback && (
            <div className="border border-edge bg-surface-sunken px-3.5 py-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="kicker text-ink flex items-center gap-1.5 min-w-0">
                  <span className="truncate">{preview.domain || hostFromUrl(preview.url)}</span>
                  {preview.readingMinutes && preview.readingMinutes > 0 ? (
                    <span className="text-ink-muted">· {preview.readingMinutes} min</span>
                  ) : preview.isInteractiveApp ? (
                    <span className="text-ink-muted">· Web page</span>
                  ) : null}
                </span>
                <span
                  className={`kicker inline-flex items-center gap-1 ${
                    preview.hasRss ? 'text-pine' : 'text-ink-muted'
                  }`}
                >
                  {preview.hasRss ? (
                    <>
                      <Rss className="w-3 h-3 stroke-[1.75]" aria-hidden="true" />
                      <span>RSS feed detected</span>
                    </>
                  ) : (
                    <>
                      <Globe className="w-3 h-3 stroke-[1.75]" aria-hidden="true" />
                      <span>One-off page</span>
                    </>
                  )}
                </span>
              </div>
              <div className="text-[15px] font-semibold text-ink leading-snug">
                {decodeHtmlEntities(preview.title || preview.domain || preview.url)}
              </div>
              {preview.excerpt && (
                <p className="text-xs text-ink-secondary leading-relaxed line-clamp-2">
                  {decodeHtmlEntities(preview.excerpt)}
                </p>
              )}
              <div className="pt-1">
                <a
                  href={preview.url}
                  onClick={(e) => {
                    e.preventDefault();
                    openExternalLink(preview.url);
                  }}
                  className="kicker text-ink-muted hover:text-ink inline-flex items-center gap-1"
                >
                  <span className="truncate max-w-[260px] normal-case tracking-normal">
                    {preview.url}
                  </span>
                  <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                </a>
              </div>
            </div>
          )}

          {blockedFallback && (
            <div>
              <p role="status" className="mb-2 text-sm text-ink-secondary">Preview unavailable. You can still share this link.</p>
              <label htmlFor="shareLinkFallbackTitle" className="label">
                Title (optional)
              </label>
              <input
                id="shareLinkFallbackTitle"
                type="text"
                value={fallbackTitle}
                onChange={(e) => setFallbackTitle(e.target.value)}
                placeholder="What is this page?"
                className="field text-sm"
                maxLength={300}
              />
            </div>
          )}

          {(previewError || submitError) && (
            <div className="flex items-start gap-2.5 px-3 py-2.5 border border-edge bg-surface-sunken text-sm text-ink-secondary">
              <AlertCircle className="w-4 h-4 text-signal shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p role="alert">{previewError || submitError}</p>
                {alreadySharedArticleId && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate(`/article/${alreadySharedArticleId}`);
                    }}
                    className="kicker text-ink underline underline-offset-2 hover:text-accent-600"
                  >
                    View conversation
                  </button>
                )}
              </div>
            </div>
          )}

          <div>
            <label htmlFor="shareLinkNote" className="label">
              Note (optional)
            </label>
            <div className="relative">
              <textarea
                ref={noteTextareaRef}
                id="shareLinkNote"
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  setNoteCursor(e.target.selectionStart);
                }}
                onSelect={(e) => setNoteCursor(e.currentTarget.selectionStart)}
                onKeyUp={(e) => setNoteCursor(e.currentTarget.selectionStart)}
                placeholder="What caught your attention?"
                rows={3}
                className="field resize-none"
                maxLength={1000}
                autoFocus={isPreloaded}
              />
              <MentionAutocomplete
                text={note}
                cursorPosition={noteCursor}
                users={users}
                onSelectMention={handleSelectMention}
                textareaRef={noteTextareaRef}
              />
            </div>
            <div className="stamp mt-1">{note.length} / 1000</div>
          </div>

          <p className="text-sm text-ink-secondary">
            {isPublic ? 'Anyone can see this share · Included in your public RSS feed' : 'Community members only'}
          </p>

          <label htmlFor="shareLinkIsPublic" className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              role="switch"
              id="shareLinkIsPublic"
              checked={isPublic}
              onChange={(e) => setIsPublic(e.target.checked)}
              className="sr-only peer"
            />
            <span className={`switch peer-focus-visible:ring-2 ${isPublic ? 'is-on' : ''}`} aria-hidden />
            <span className="text-sm text-ink-secondary">
              Also share publicly
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="btn btn-quiet max-[360px]:!px-2">
              Cancel
            </button>
            <button type="submit" disabled={!canSubmit} className="btn btn-accent whitespace-nowrap max-[360px]:!px-2">
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Sharing…</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5 max-[360px]:hidden" />
                  <span>Share to Table</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
