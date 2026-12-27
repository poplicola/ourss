import { CommunityLensLinks } from '../pages/SharedLenses';
import { RefreshFeedsButton } from './Sidebar';
import ImportFeedsButton from './ImportFeedsButton';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useSwipeable } from 'react-swipeable';
import { ChevronRight, X, Plus, Trash, Pencil, FolderPlus, SlidersHorizontal } from 'lucide-react';
import {
  useAuthStore,
  useFeedsStore,
  useArticlesStore,
  useFoldersStore,
  useLensesStore,
  useFeedPreviewStore,
  useSearchFacetsStore,
} from '../store/useStore';
import { feeds as feedsApi, folders as foldersApi, type FeedCadence } from '../lib/api';
import { trackEvent } from '../lib/analytics';
import { getFeedHealthIssue } from '../utils/feedHealth';
import toast from 'react-hot-toast';

interface MobileFeedDrawerProps {
  isOpen: boolean;
  onClose: () => void;
}

const FOLDER_GLYPHS = ['▲', '■', '●', '◆'];
const UNFILED_KEY = '__unfiled__';

export default function MobileFeedDrawer({ isOpen, onClose }: MobileFeedDrawerProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const token = useAuthStore((state) => state.token)!;
  const feeds = useFeedsStore((state) => state.feeds);
  const selectedFeedId = useFeedsStore((state) => state.selectedFeedId);
  const selectedFolderId = useFeedsStore((state) => state.selectedFolderId);
  const setSelectedFeedId = useFeedsStore((state) => state.setSelectedFeedId);
  const setSelectedFolderId = useFeedsStore((state) => state.setSelectedFolderId);
  const setFilter = useArticlesStore((state) => state.setFilter);
  const setBucket = useArticlesStore((state) => state.setBucket);
  const folders = useFoldersStore((state) => state.folders);
  const setFolders = useFoldersStore((state) => state.setFolders);
  const myLenses = useLensesStore((state) => state.mine) ?? [];
  const communityLenses = useLensesStore((state) => state.community) ?? [];
  const invalidateFacets = useSearchFacetsStore((state) => state.invalidate);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [lensesExpanded, setLensesExpanded] = useState(true);
  const [showAddFeed, setShowAddFeed] = useState(false);
  const [feedUrl, setFeedUrl] = useState('');
  const [addCadence, setAddCadence] = useState<FeedCadence>('today');
  const [subscribing, setSubscribing] = useState(false);
  const [detectedFeeds, setDetectedFeeds] = useState<Array<{ url: string; title: string; description?: string }>>([]);
  const [detectingFeeds, setDetectingFeeds] = useState(false);
  const [selectedFeedUrl, setSelectedFeedUrl] = useState('');
  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [editingFolder, setEditingFolder] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
  const [showUnsubscribeConfirm, setShowUnsubscribeConfirm] = useState<string | null>(null);
  const addFolder = useFoldersStore((state) => state.addFolder);
  const updateFolder = useFoldersStore((state) => state.updateFolder);
  const removeFolder = useFoldersStore((state) => state.removeFolder);

  useEffect(() => {
    async function loadFolders() {
      try {
        const foldersData = await foldersApi.getAll(token);
        setFolders(foldersData);
      } catch (error) {
        console.error('Failed to load folders:', error);
      }
    }

    loadFolders();
  }, [token, setFolders]);

  useEffect(() => {
    if (!isOpen) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [isOpen, onClose]);

  // Open the folder that holds the current selection
  useEffect(() => {
    if (selectedFolderId) {
      setExpandedFolders((prev) => new Set(prev).add(selectedFolderId));
      return;
    }
    if (!selectedFeedId) return;
    const parent = folders.find((folder) =>
      folder.subscriptions?.some((sub: any) => sub.feed?.id === selectedFeedId)
    );
    setExpandedFolders((prev) => new Set(prev).add(parent ? parent.id : UNFILED_KEY));
  }, [selectedFeedId, selectedFolderId, folders]);

  const cadenceBySubscriptionId = useMemo(() => {
    const map = new Map<string, FeedCadence | string>();
    feeds.forEach((f) => {
      if (f.cadence) map.set(f.id, f.cadence);
    });
    return map;
  }, [feeds]);

  const swipeHandlers = useSwipeable({
    onSwipedLeft: () => onClose(),
    trackMouse: false,
  });

  function handleBackdropClick(e: React.MouseEvent) {
    if (e.target === e.currentTarget) {
      onClose();
    }
  }

  const feedsInFolders = new Set<string>();
  folders.forEach(folder => {
    folder.subscriptions?.forEach((sub: any) => feedsInFolders.add(sub.id));
  });
  const unfiledFeeds = feeds.filter(feed => !feedsInFolders.has(feed.id));
  const totalLenses = myLenses.length + communityLenses.length;
  const onRead = location.pathname === '/read';


  function toggleFolder(folderId: string) {
    setExpandedFolders(prev => {
      const newSet = new Set(prev);
      if (newSet.has(folderId)) {
        newSet.delete(folderId);
      } else {
        newSet.add(folderId);
      }
      return newSet;
    });
  }

  function openRead() {
    setFilter('unread');
    setBucket('today');
    navigate('/read');
    onClose();
  }

  function handleFeedClick(feedId: string) {
    setSelectedFeedId(feedId);
    setSelectedFolderId(null);
    openRead();
  }

  function handleFolderClick(folderId: string) {
    setExpandedFolders(prev => new Set(prev).add(folderId));
    setSelectedFolderId(folderId);
    setSelectedFeedId(null);
    openRead();
  }

  function handleAllClick() {
    setSelectedFeedId(null);
    setSelectedFolderId(null);
    openRead();
  }

  function handleDiscoverClick() {
    navigate('/discover');
    onClose();
  }

  function handleLensClick(lensId: string) {
    navigate(`/lens/${lensId}`);
    onClose();
  }

  async function handleDetectFeeds() {
    if (!feedUrl.trim()) return;

    setDetectingFeeds(true);
    setDetectedFeeds([]);

    try {
      const result = await feedsApi.detect(token, feedUrl.trim());
      setDetectedFeeds(result.feeds);

      if (result.feeds.length === 0) {
        toast.error('No RSS feeds found at this URL');
      } else if (result.feeds.length === 1) {
        setSelectedFeedUrl(result.feeds[0].url);
      }
    } catch {
      toast.error('Failed to detect feeds');
      setDetectedFeeds([]);
    } finally {
      setDetectingFeeds(false);
    }
  }

  async function handleAddFeed(e: React.FormEvent) {
    e.preventDefault();
    setSubscribing(true);

    const urlToSubscribe = selectedFeedUrl || feedUrl;

    try {
      await feedsApi.subscribe(token, { url: urlToSubscribe, cadence: addCadence });
      trackEvent('feed_subscribe');
      toast.success(addCadence === 'today' ? 'Feed subscribed' : `Feed subscribed · ${addCadence.toUpperCase()}`);
      setFeedUrl('');
      setSelectedFeedUrl('');
      setDetectedFeeds([]);
      setAddCadence('today');
      setShowAddFeed(false);

      const feedsData = await feedsApi.getAll(token);
      useFeedsStore.getState().setFeeds(feedsData);
      invalidateFacets();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to subscribe');
    } finally {
      setSubscribing(false);
    }
  }

  async function handleCreateFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!newFolderName.trim()) return;

    setCreatingFolder(true);
    try {
      const folder = await foldersApi.create(token, { name: newFolderName.trim() });
      addFolder(folder);
      invalidateFacets();
      setNewFolderName('');
      setShowCreateFolder(false);
      toast.success('Folder created');
    } catch {
      toast.error('Failed to create folder');
    } finally {
      setCreatingFolder(false);
    }
  }

  async function handleEditFolder(folderId: string, newName: string) {
    try {
      const updatedFolder = await foldersApi.update(token, folderId, { name: newName });
      updateFolder(folderId, updatedFolder);
      setEditingFolder(null);
      setEditingFolderName('');
      toast.success('Folder renamed');
    } catch {
      toast.error('Failed to rename folder');
    }
  }

  async function handleDeleteFolder(folderId: string) {
    try {
      await foldersApi.delete(token, folderId);
      removeFolder(folderId);
      setShowDeleteConfirm(null);
      toast.success('Folder deleted');
      const feedsData = await feedsApi.getAll(token);
      useFeedsStore.getState().setFeeds(feedsData);
    } catch {
      toast.error('Failed to delete folder');
    }
  }

  async function handleUnsubscribe(subscriptionId: string) {
    try {
      await feedsApi.unsubscribe(token, subscriptionId);
      toast.success('Unsubscribed');
      setShowUnsubscribeConfirm(null);
      const feedsData = await feedsApi.getAll(token);
      useFeedsStore.getState().setFeeds(feedsData);
      invalidateFacets();
    } catch {
      toast.error('Failed to unsubscribe');
    }
  }

  if (!isOpen) return null;

  function FeedRow({ subscription }: { subscription: any }) {
    const isSelected = onRead && selectedFeedId === subscription.feed.id;
    const hasUnread = (subscription.unreadCount ?? 0) > 0;
    const cadence = subscription.cadence ?? cadenceBySubscriptionId.get(subscription.id);
    const cadenceBadge = cadence && cadence !== 'today'
      ? String(cadence).toUpperCase()
      : null;
    const feedTitle = subscription.title || subscription.feed.title;
    const feedIssue = getFeedHealthIssue(subscription.feed);

    return (
      <div>
        <div className={`flex items-stretch border-b border-edge-subtle ${
          isSelected ? 'bg-ink text-canvas' : 'text-ink-secondary'
        }`}>
          <button
            type="button"
            onClick={() => handleFeedClick(subscription.feed.id)}
            className="flex-1 min-w-0 min-h-11 text-left flex items-start gap-2 pl-6 pr-1.5 py-2.5"
          >
            <span className={`stamp mt-[3px] ${isSelected ? 'text-canvas' : ''} ${hasUnread ? '' : 'opacity-0'}`} aria-label="unread">
              {subscription.unreadCount ?? 0}
            </span>
            <span className="flex-1 min-w-0 text-[14px] leading-snug line-clamp-2">{feedTitle}</span>
            {feedIssue && (
              <span
                className={`font-mono text-[10px] uppercase tracking-[0.06em] px-1.5 py-0.5 mt-[2px] border shrink-0 ${
                  isSelected ? 'border-current text-canvas opacity-90' : 'border-signal text-signal'
                }`}
                title={[feedIssue.summary, feedIssue.lastSuccessLabel].filter(Boolean).join(' · ')}
              >
                {feedIssue.code}
              </span>
            )}
            {cadenceBadge && (
              <span
                className={`font-mono text-[10px] uppercase tracking-[0.06em] px-1.5 py-0.5 mt-[2px] border shrink-0 ${
                  isSelected ? 'border-current text-canvas opacity-85' : 'border-edge-subtle text-ink-muted'
                }`}
                title={`Cadence: ${cadenceBadge}`}
              >
                {cadenceBadge}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
              useFeedPreviewStore.getState().openPreview(subscription.feed.url);
            }}
            className={`min-w-11 min-h-11 flex items-center justify-center shrink-0 ${
              isSelected ? 'text-canvas opacity-85' : 'text-ink-muted hover:text-ink'
            }`}
            aria-label={`Preview ${feedTitle}`}
            title="Preview & cadence"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowUnsubscribeConfirm(subscription.id)}
            className={`min-w-11 min-h-11 flex items-center justify-center shrink-0 ${
              isSelected ? 'text-canvas opacity-85' : 'text-ink-faint hover:text-signal'
            }`}
            aria-label="Unsubscribe"
          >
            <Trash className="w-4 h-4" />
          </button>
        </div>
        {showUnsubscribeConfirm === subscription.id && (
          <div className="p-3 border-b border-edge-subtle bg-surface-sunken">
            <p className="text-sm text-ink-secondary mb-2">Unsubscribe from "{subscription.feed.title}"?</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => handleUnsubscribe(subscription.id)} className="btn btn-danger flex-1 min-h-11">
                Unsubscribe
              </button>
              <button type="button" onClick={() => setShowUnsubscribeConfirm(null)} className="btn btn-quiet min-h-11">
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <div
        className="lg:hidden fixed inset-0 bg-black/50 z-40"
        onClick={handleBackdropClick}
      />

      <div
        {...swipeHandlers}
        role="dialog"
        aria-modal="true"
        aria-label="Feeds and navigation"
        className="lg:hidden fixed top-0 left-0 bottom-0 safe-area-top safe-area-bottom w-80 max-w-[85vw] bg-canvas border-r border-edge z-50 flex flex-col"
      >
        <div className="flex items-center justify-between h-12 pl-4 border-b border-edge shrink-0">
          <span className="kicker text-ink">Feeds</span>
          <div className="flex items-stretch h-full">
            <RefreshFeedsButton className="min-w-11 flex items-center justify-center text-ink-secondary" />
            <button
              type="button"
              onClick={() => { setShowCreateFolder(!showCreateFolder); setShowAddFeed(false); }}
              className="min-w-11 px-3 border-l border-edge text-ink-secondary flex items-center justify-center"
              aria-label="New folder"
            >
              <FolderPlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => { setShowAddFeed(!showAddFeed); setShowCreateFolder(false); }}
              className="min-h-11 px-3 border-l border-edge text-ink flex items-center gap-1.5 kicker"
            >
              <Plus className="w-4 h-4" />
              Add feed
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-w-11 px-3 border-l border-edge text-ink-secondary flex items-center justify-center"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto pb-20">
          {showCreateFolder && (
            <form onSubmit={handleCreateFolder} className="p-3 border-b border-edge space-y-2">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Folder name"
                className="field"
                maxLength={100}
                autoFocus
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={creatingFolder || !newFolderName.trim()}
                  className="btn btn-ink flex-1 min-h-11"
                >
                  {creatingFolder ? 'Creating…' : 'Create folder'}
                </button>
                <button
                  type="button"
                  onClick={() => { setShowCreateFolder(false); setNewFolderName(''); }}
                  className="btn btn-quiet min-h-11"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {showAddFeed && (
            <div className="p-3 border-b border-edge space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={feedUrl}
                  onChange={(e) => {
                    setFeedUrl(e.target.value);
                    setDetectedFeeds([]);
                    setSelectedFeedUrl('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && feedUrl.trim() && !detectingFeeds) {
                      e.preventDefault();
                      handleDetectFeeds();
                    }
                  }}
                  placeholder="example.com"
                  aria-label="Site or feed address"
                  className="field"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={handleDetectFeeds}
                  disabled={!feedUrl.trim() || detectingFeeds}
                  className="btn min-h-11"
                >
                  {detectingFeeds ? '…' : 'Find'}
                </button>
              </div>

              {detectedFeeds.length > 0 && (
                <div className="border border-edge-subtle">
                  {detectedFeeds.map((feed) => (
                    <label key={feed.url} className="flex items-start gap-2 p-2.5 min-h-11 border-b border-edge-subtle last:border-b-0 cursor-pointer">
                      <input
                        type="radio"
                        name="selectedFeed"
                        value={feed.url}
                        checked={selectedFeedUrl === feed.url}
                        onChange={(e) => setSelectedFeedUrl(e.target.value)}
                        className="mt-1 accent-[var(--ink)]"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-ink line-clamp-2">{feed.title}</div>
                        <div className="kicker normal-case tracking-normal truncate">{feed.url}</div>
                      </div>
                    </label>
                  ))}
                </div>
              )}

              <div className="flex items-stretch border border-edge-subtle bg-canvas" role="group" aria-label="Feed cadence">
                {(['today', 'lens', 'digest'] as FeedCadence[]).map((cad, idx) => (
                  <button
                    key={cad}
                    type="button"
                    onClick={() => setAddCadence(cad)}
                    aria-pressed={addCadence === cad}
                    className={`flex-1 min-h-11 font-mono text-[11px] uppercase tracking-[0.06em] ${
                      idx > 0 ? 'border-l border-edge-subtle' : ''
                    } ${addCadence === cad ? 'bg-ink text-paper' : 'text-ink-muted'}`}
                  >
                    {cad}
                  </button>
                ))}
              </div>

              <form onSubmit={handleAddFeed} className="flex gap-2">
                <button
                  type="submit"
                  disabled={subscribing || (!selectedFeedUrl && !feedUrl.trim())}
                  className="btn btn-ink flex-1 min-h-11"
                >
                  {subscribing ? 'Adding…' : 'Add feed'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddFeed(false);
                    setFeedUrl('');
                    setSelectedFeedUrl('');
                    setDetectedFeeds([]);
                    setAddCadence('today');
                  }}
                  className="btn btn-quiet min-h-11"
                >
                  Cancel
                </button>
              </form>
              <button
                type="button"
                onClick={handleDiscoverClick}
                className="kicker text-ink underline underline-offset-2 min-h-11 flex items-center"
              >
                Or browse starter packs →
              </button>
            </div>
          )}

          {/* Primary drawer navigation */}
          <nav aria-label="Drawer navigation" className="border-b border-edge">
            <button
              type="button"
              onClick={handleAllClick}
              aria-current={onRead && !selectedFeedId && !selectedFolderId ? 'page' : undefined}
              className={`w-full min-h-11 text-left px-4 py-2.5 text-sm font-semibold border-b border-edge-subtle flex items-center justify-between ${
                onRead && !selectedFeedId && !selectedFolderId ? 'bg-ink text-canvas' : 'text-ink hover:bg-surface-sunken'
              }`}
            >
              <span>All feeds</span>
              {feeds.length > 0 && (
                <span className={`stamp ${onRead && !selectedFeedId && !selectedFolderId ? 'text-canvas opacity-80' : ''}`}>
                  {feeds.length}
                </span>
              )}
            </button>
          </nav>

          {/* Lenses & Reading Tables */}
          <section aria-label="Lenses" className="border-b border-edge">
            <div className="flex items-stretch border-b border-edge-subtle">
              <button
                type="button"
                onClick={() => setLensesExpanded((prev) => !prev)}
                aria-expanded={lensesExpanded}
                className="flex-1 min-w-0 min-h-11 flex items-center gap-1.5 pl-3 pr-2 text-left"
              >
                <ChevronRight className={`w-4 h-4 text-ink-muted shrink-0 transition-transform duration-100 ${lensesExpanded ? 'rotate-90' : ''}`} />
                <span className="kicker truncate">
                  Lenses{totalLenses > 0 ? ` · ${totalLenses}` : ''}
                </span>
              </button>
            </div>

            {lensesExpanded && (
              <div>
                {totalLenses === 0 ? (
                  <div className="px-4 py-3 text-xs text-ink-muted">
                    Save a search as a lens to return to it later.
                  </div>
                ) : (
                  <>
                    {myLenses.map((lens) => {
                      const active = location.pathname === `/lens/${lens.id}`;
                      return (
                        <button
                          key={lens.id}
                          type="button"
                          onClick={() => handleLensClick(lens.id)}
                          aria-current={active ? 'page' : undefined}
                          className={`w-full min-h-11 flex items-center gap-2.5 pl-[14px] pr-3 py-2.5 text-left border-b border-edge-subtle last:border-b-0 border-l-2 ${
                            active
                              ? 'bg-surface-sunken text-ink font-semibold border-l-accent'
                              : 'text-ink-secondary hover:bg-surface-sunken border-l-transparent'
                          }`}
                          title={lens.query}
                        >
                          <span className="font-mono text-[11px] text-ink-muted shrink-0" aria-hidden="true">
                            {lens.isShared ? '◇' : '#'}
                          </span>
                          <span className="text-[14px] leading-snug truncate flex-1">{lens.name}</span>
                          {lens.isShared && (
                            <span className="font-mono text-[10px] uppercase tracking-[0.06em] px-1.5 py-0.5 border border-edge-subtle text-ink-muted shrink-0">
                              SHARED
                            </span>
                          )}
                        </button>
                      );
                    })}
                    <CommunityLensLinks onOpen={onClose} />
                  </>
                )}
              </div>
            )}
          </section>

          {/* Folders & Feeds */}
          <div className="flex items-center justify-between px-4 h-9 border-b border-edge-subtle bg-surface-sunken">
            <span className="kicker">Folders &amp; feeds</span>
            {feeds.length > 0 && <span className="stamp">{feeds.length}</span>}
          </div>

          {folders.map((folder, index) => {
            const expanded = expandedFolders.has(folder.id);
            const isSelected = onRead && selectedFolderId === folder.id;
            const hasUnread = (folder.unreadCount ?? 0) > 0;
            return (
              <div key={folder.id}>
                <div className={`flex items-stretch border-b border-edge-subtle ${isSelected ? 'bg-ink text-canvas' : 'text-ink'}`}>
                  <button
                    type="button"
                    onClick={() => toggleFolder(folder.id)}
                    className={`min-w-11 min-h-11 flex items-center justify-center shrink-0 ${isSelected ? 'text-canvas' : 'text-ink-muted'}`}
                    aria-expanded={expanded}
                    aria-label={expanded ? 'Collapse' : 'Expand'}
                  >
                    <ChevronRight className={`w-4 h-4 transition-transform duration-100 ${expanded ? 'rotate-90' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFolderClick(folder.id)}
                    className="flex-1 min-w-0 min-h-11 flex items-start gap-2 pr-1.5 py-2.5 text-left"
                  >
                    <span className={`font-mono text-[10px] mt-[4px] ${isSelected ? 'text-canvas' : 'text-ink-muted'}`} aria-hidden>
                      {FOLDER_GLYPHS[index % FOLDER_GLYPHS.length]}
                    </span>
                    <span className="text-[14px] font-semibold leading-snug line-clamp-2 flex-1">{folder.name}</span>
                    {hasUnread && !expanded && <span className={`stamp mt-[3px] ${isSelected ? 'text-canvas' : ''}`}>{folder.unreadCount}</span>}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setEditingFolder(folder.id); setEditingFolderName(folder.name); }}
                    className={`min-w-11 min-h-11 flex items-center justify-center shrink-0 ${isSelected ? 'text-canvas opacity-85' : 'text-ink-faint'}`}
                    aria-label="Rename folder"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowDeleteConfirm(folder.id)}
                    className={`min-w-11 min-h-11 flex items-center justify-center shrink-0 ${isSelected ? 'text-canvas opacity-85' : 'text-ink-faint'}`}
                    aria-label="Delete folder"
                  >
                    <Trash className="w-4 h-4" />
                  </button>
                </div>

                {editingFolder === folder.id && (
                  <form
                    onSubmit={(e) => { e.preventDefault(); handleEditFolder(folder.id, editingFolderName); }}
                    className="p-3 border-b border-edge-subtle space-y-2"
                  >
                    <input
                      type="text"
                      value={editingFolderName}
                      onChange={(e) => setEditingFolderName(e.target.value)}
                      className="field"
                      autoFocus
                    />
                    <div className="flex gap-2">
                      <button type="submit" className="btn btn-ink flex-1 min-h-11">Save</button>
                      <button
                        type="button"
                        onClick={() => { setEditingFolder(null); setEditingFolderName(''); }}
                        className="btn btn-quiet min-h-11"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {showDeleteConfirm === folder.id && (
                  <div className="p-3 border-b border-edge-subtle bg-surface-sunken">
                    <p className="text-sm text-ink-secondary mb-2">
                      Delete "{folder.name}"? Its feeds move to Unfiled.
                    </p>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => handleDeleteFolder(folder.id)} className="btn btn-danger flex-1 min-h-11">
                        Delete
                      </button>
                      <button type="button" onClick={() => setShowDeleteConfirm(null)} className="btn btn-quiet min-h-11">
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {expanded && folder.subscriptions.map((subscription: any) => (
                  <FeedRow key={subscription.id} subscription={subscription} />
                ))}
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => toggleFolder(UNFILED_KEY)}
            className="w-full min-h-11 flex items-center gap-1.5 pl-3 pr-3 py-3 border-b border-edge-subtle text-left"
            aria-expanded={expandedFolders.has(UNFILED_KEY)}
          >
            <ChevronRight className={`w-4 h-4 text-ink-muted transition-transform duration-100 ${expandedFolders.has(UNFILED_KEY) ? 'rotate-90' : ''}`} />
            <span className="kicker flex-1">Unfiled · {unfiledFeeds.length}</span>
            {!expandedFolders.has(UNFILED_KEY) && unfiledFeeds.some((f) => (f.unreadCount ?? 0) > 0) && (
              <span className="stamp">{unfiledFeeds.reduce((n, f) => n + (f.unreadCount ?? 0), 0)}</span>
            )}
          </button>
          {expandedFolders.has(UNFILED_KEY) && unfiledFeeds.map((subscription) => (
            <FeedRow key={subscription.id} subscription={subscription} />
          ))}

          {feeds.length === 0 && (
            <div className="px-4 py-8">
              <div className="kicker mb-1">Empty</div>
              <p className="text-sm text-ink-secondary">No feeds yet. Add one with the + above, or bring them over from another reader.</p>
              <div className="mt-3"><ImportFeedsButton className="btn btn-paper min-h-11 py-1.5 px-3" /></div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
