import { useState, useEffect } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { communityFetch } from '../../lib/community';
import type { Feed } from './types';

interface FeedsTabProps {
  token: string;
}

export default function FeedsTab({ token }: FeedsTabProps) {
  const [feeds, setFeeds] = useState<Feed[]>([]);
  const [feedFilter, setFeedFilter] = useState<'all' | 'healthy' | 'broken'>('all');
  const [feedPage, setFeedPage] = useState(1);
  const [feedTotal, setFeedTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  async function loadFeeds() {
    const params = new URLSearchParams({
      page: feedPage.toString(),
      limit: '50',
      status: feedFilter,
    });

    const response = await communityFetch(`/api/admin/feeds?${params}`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    if (!response.ok) throw new Error('Failed to load feeds');
    const data = await response.json();
    setFeeds(data.feeds);
    setFeedTotal(data.pagination.total);
  }

  useEffect(() => {
    let active = true;

    async function load() {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          page: feedPage.toString(),
          limit: '50',
          status: feedFilter,
        });

        const response = await communityFetch(`/api/admin/feeds?${params}`, {
          headers: { 'Authorization': `Bearer ${token}` },
        });
        if (!response.ok) throw new Error('Failed to load feeds');
        const data = await response.json();
        if (active) {
          setFeeds(data.feeds);
          setFeedTotal(data.pagination.total);
        }
      } catch (error) {
        if (active) {
          console.error('Error loading data:', error);
          toast.error('Failed to load data');
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [token, feedPage, feedFilter]);

  async function refreshFeed(feedId: string, feedTitle: string) {
    try {
      const response = await communityFetch(`/api/admin/feeds/${feedId}/refresh`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
      });

      if (!response.ok) throw new Error('Failed to refresh feed');

      toast.success(`Feed "${feedTitle}" refresh queued`);
      await loadFeeds();
    } catch (error) {
      toast.error('Failed to refresh feed');
    }
  }

  async function deleteFeed(feedId: string, feedTitle: string) {
    if (!confirm(`Are you sure you want to delete feed "${feedTitle}"? This will delete all articles and subscriptions. This cannot be undone.`)) {
      return;
    }

    try {
      const response = await communityFetch(`/api/admin/feeds/${feedId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` },
      });

      if (!response.ok) throw new Error('Failed to delete feed');

      toast.success(`Feed "${feedTitle}" deleted`);
      await loadFeeds();
    } catch (error) {
      toast.error('Failed to delete feed');
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-ink-muted">Loading...</div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="bg-canvas border border-edge p-4">
        <div className="flex gap-2">
          <button
            onClick={() => { setFeedFilter('all'); setFeedPage(1); }}
            className={`btn min-h-0 py-1 ${feedFilter === 'all' ? 'btn-ink' : ''}`}
          >
            All Feeds
          </button>
          <button
            onClick={() => { setFeedFilter('healthy'); setFeedPage(1); }}
            className={`btn min-h-0 py-1 ${feedFilter === 'healthy' ? 'btn-ink' : ''}`}
          >
            Healthy
          </button>
          <button
            onClick={() => { setFeedFilter('broken'); setFeedPage(1); }}
            className={`btn min-h-0 py-1 ${feedFilter === 'broken' ? 'btn-ink' : ''}`}
          >
            Broken
          </button>
        </div>
      </div>

      {/* Feeds Table */}
      <div className="bg-canvas border border-edge overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-edge-subtle">
            <thead className="bg-surface-sunken">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-ink-muted uppercase tracking-wider">Feed</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-ink-muted uppercase tracking-wider">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-ink-muted uppercase tracking-wider">Stats</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-ink-muted uppercase tracking-wider">Last Fetched</th>
                <th className="px-6 py-3 text-right text-xs font-medium text-ink-muted uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-canvas divide-y divide-edge-subtle">
              {feeds.map((feed) => (
                <tr key={feed.id}>
                  <td className="px-6 py-4">
                    <div className="text-sm font-medium text-ink">{feed.title}</div>
                    <div className="text-xs text-ink-muted truncate max-w-md">{feed.url}</div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {feed.fetchError ? (
                      <span className="kicker text-signal">
                        Error
                      </span>
                    ) : (
                      <span className="kicker text-pine">
                        Healthy
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-ink-muted">
                    <div>{feed._count.subscriptions} subscribers</div>
                    <div className="text-xs text-ink-muted">{feed._count.articles} articles</div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-ink-muted">
                    {feed.lastFetchedAt ? new Date(feed.lastFetchedAt).toLocaleString() : 'Never'}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium space-x-2">
                    <button
                      onClick={() => refreshFeed(feed.id, feed.title)}
                      className="kicker hover:text-ink"
                      title="Refresh feed"
                    >
                      <RefreshCw className="w-4 h-4 inline" />
                    </button>
                    <button
                      onClick={() => deleteFeed(feed.id, feed.title)}
                      className="kicker text-signal hover:text-ink"
                      title="Delete feed"
                    >
                      <Trash2 className="w-4 h-4 inline" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {feedTotal > 50 && (
          <div className="bg-surface-sunken px-6 py-3 flex items-center justify-between border-t border-edge">
            <div className="text-sm text-ink-secondary">
              Showing {(feedPage - 1) * 50 + 1} to {Math.min(feedPage * 50, feedTotal)} of {feedTotal} feeds
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setFeedPage(p => Math.max(1, p - 1))}
                disabled={feedPage === 1}
                className="btn min-h-0 py-1"
              >
                Previous
              </button>
              <button
                onClick={() => setFeedPage(p => p + 1)}
                disabled={feedPage * 50 >= feedTotal}
                className="btn min-h-0 py-1"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
