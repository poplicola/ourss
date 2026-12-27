import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { communityFetch } from '../../lib/community';
import type { Stats } from './types';

interface StatsTabProps {
  token: string;
}

export default function StatsTab({ token }: StatsTabProps) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    async function loadStats() {
      setLoading(true);
      try {
        const response = await communityFetch('/api/admin/stats', {
          headers: { 'Authorization': `Bearer ${token}` },
        });
        if (!response.ok) throw new Error('Failed to load stats');
        const data = await response.json();
        if (active) {
          setStats(data);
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

    loadStats();
    return () => {
      active = false;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-ink-muted">Loading...</div>
      </div>
    );
  }

  if (!stats) return null;

  return (
    <div className="space-y-6">
      {/* Overview Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-canvas p-6 border border-edge">
          <div className="text-sm font-medium text-ink-muted">Total Users</div>
          <div className="text-3xl font-bold text-ink mt-2">{stats.totalUsers}</div>
          <div className="text-xs text-ink-muted mt-1">{stats.activeUsers} active (7 days)</div>
        </div>
        <div className="bg-canvas p-6 border border-edge">
          <div className="text-sm font-medium text-ink-muted">Total Feeds</div>
          <div className="text-3xl font-bold text-ink mt-2">{stats.totalFeeds}</div>
          <div className="text-xs text-signal mt-1">{stats.brokenFeeds} with errors</div>
        </div>
        <div className="bg-canvas p-6 border border-edge">
          <div className="text-sm font-medium text-ink-muted">Total Articles</div>
          <div className="text-3xl font-bold text-ink mt-2">{stats.totalArticles.toLocaleString()}</div>
          <div className="text-xs text-ink-muted mt-1">{stats.totalSubscriptions} subscriptions</div>
        </div>
        <div className="bg-canvas p-6 border border-edge">
          <div className="text-sm font-medium text-ink-muted">Engagement</div>
          <div className="text-3xl font-bold text-ink mt-2">{stats.totalShares + stats.totalComments}</div>
          <div className="text-xs text-ink-muted mt-1">{stats.totalShares} shares, {stats.totalComments} comments</div>
        </div>
      </div>

      {/* Popular Feeds */}
      <div className="bg-canvas border border-edge p-6">
        <h2 className="text-lg font-semibold mb-4">Popular Feeds</h2>
        <div className="space-y-3">
          {stats.popularFeeds.map((feed) => (
            <div key={feed.id} className="flex items-center justify-between py-2 border-b border-edge-subtle last:border-0">
              <div className="flex-1 min-w-0">
                <div className="font-medium text-ink truncate">{feed.title}</div>
                <div className="text-xs text-ink-muted truncate">{feed.url}</div>
              </div>
              <div className="ml-4 flex-shrink-0">
                <span className="kicker text-ink">
                  {feed._count.subscriptions} subscriber{feed._count.subscriptions !== 1 ? 's' : ''}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Recently Active Users */}
      <div className="bg-canvas border border-edge p-6">
        <h2 className="text-lg font-semibold mb-4">Recently Active Users</h2>
        <div className="space-y-3">
          {stats.recentUsers.map((user) => (
            <div key={user.id} className="flex items-center justify-between py-2 border-b border-edge-subtle last:border-0">
              <div>
                <div className="font-medium text-ink">{user.displayName || user.username}</div>
                <div className="text-xs text-ink-muted">@{user.username}</div>
              </div>
              <div className="text-sm text-ink-muted">
                {new Date(user.createdAt).toLocaleDateString()}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
