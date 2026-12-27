import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { communityFetch } from '../../lib/community';
import type { AnalyticsInsights } from './types';

interface AnalyticsTabProps {
  token: string;
}

export default function AnalyticsTab({ token }: AnalyticsTabProps) {
  const [analytics, setAnalytics] = useState<AnalyticsInsights | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    async function loadAnalytics() {
      setLoading(true);
      try {
        const insightsResponse = await communityFetch('/api/admin/analytics/insights', {
          headers: { 'Authorization': `Bearer ${token}` },
        });

        if (insightsResponse.ok) {
          const data = await insightsResponse.json();
          if (active) {
            setAnalytics(data);
          }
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

    loadAnalytics();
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

  return (
    <div className="space-y-6">
      {/* Umami Analytics Dashboard */}
      <div className="bg-canvas border border-edge p-4 mb-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">Umami Analytics Dashboard</h2>
            <p className="text-sm text-ink-muted mt-1">
              Access the full Umami analytics dashboard below.
              <span className="font-medium"> Default login: admin / umami</span> (change password after first login!)
              <br />
              <span className="text-xs">To set light mode: Profile → Settings → Theme → Light</span>
            </p>
          </div>
          <a
            href="/umami"
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-ink"
          >
            Open in New Tab
          </a>
        </div>
      </div>
      <div className="bg-canvas border border-edge overflow-hidden" style={{ height: 'calc(100vh - 280px)', colorScheme: 'light' }}>
        <iframe
          src="/umami"
          className="w-full h-full border-0"
          title="Umami Analytics"
          style={{ colorScheme: 'light' }}
        />
      </div>

      {/* Analytics Insights */}
      {analytics && (
        <>
          {/* Instance Health */}
          <div className="bg-canvas border border-edge p-6">
            <h2 className="text-lg font-semibold mb-4">Instance Health</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <div className="text-sm text-ink-muted">Total Users</div>
                <div className="text-2xl font-bold text-ink">{analytics.instance.totalUsers}</div>
                <div className="text-xs text-ink-muted mt-1">
                  {analytics.instance.activeUsers7d} active (7d), {analytics.instance.activeUsers30d} active (30d)
                </div>
              </div>
              <div>
                <div className="text-sm text-ink-muted">Feeds</div>
                <div className="text-2xl font-bold text-ink">{analytics.instance.totalFeeds}</div>
                <div className="text-xs text-signal mt-1">
                  {analytics.instance.brokenFeeds} broken
                </div>
              </div>
              <div>
                <div className="text-sm text-ink-muted">Articles</div>
                <div className="text-2xl font-bold text-ink">{analytics.instance.totalArticles.toLocaleString()}</div>
              </div>
            </div>
          </div>

          {/* Engagement */}
          <div className="bg-canvas border border-edge p-6">
            <h2 className="text-lg font-semibold mb-4">Engagement</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <div className="text-sm text-ink-muted">Shares</div>
                <div className="text-2xl font-bold text-ink">{analytics.engagement.totalShares}</div>
                <div className="text-xs text-ink-muted mt-1">
                  {analytics.engagement.sharesLastWeek} last week
                </div>
              </div>
              <div>
                <div className="text-sm text-ink-muted">Comments</div>
                <div className="text-2xl font-bold text-ink">{analytics.engagement.totalComments}</div>
                <div className="text-xs text-ink-muted mt-1">
                  {analytics.engagement.commentsLastWeek} last week
                </div>
              </div>
              <div>
                <div className="text-sm text-ink-muted">Growth</div>
                <div className="text-2xl font-bold text-ink">{analytics.growth.newUsersLastWeek}</div>
                <div className="text-xs text-ink-muted mt-1">
                  new users last week
                </div>
              </div>
            </div>
          </div>

          {/* Content Insights */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Popular Feeds */}
            <div className="bg-canvas border border-edge p-6">
              <h3 className="text-base font-semibold mb-3">Popular Feeds</h3>
              <div className="space-y-2">
                {analytics.content.popularFeeds.slice(0, 5).map((feed, i) => (
                  <div key={i} className="flex justify-between items-center text-sm">
                    <span className="text-ink truncate">{feed.title}</span>
                    <span className="text-ink-muted ml-2">{feed.subscribers} subs</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Weak Signals */}
            <div className="bg-canvas border border-edge p-6">
              <h3 className="text-base font-semibold mb-3">Weak Signals</h3>
              <div className="space-y-2">
                {analytics.content.weakSignals.slice(0, 5).map((feed, i) => (
                  <div key={i} className="flex justify-between items-center text-sm">
                    <span className="text-ink truncate">{feed.title}</span>
                    <span className="text-amber-600 ml-2">{feed.subscribers} subs</span>
                  </div>
                ))}
                {analytics.content.weakSignals.length === 0 && (
                  <div className="text-sm text-ink-muted">No weak signals found</div>
                )}
              </div>
            </div>
          </div>

          {/* Broken Feeds */}
          {analytics.content.brokenFeeds.length > 0 && (
            <div className="bg-canvas border border-signal p-6">
              <h3 className="text-base font-semibold text-ink mb-3">Broken Feeds</h3>
              <div className="space-y-2">
                {analytics.content.brokenFeeds.slice(0, 5).map((feed, i) => (
                  <div key={i} className="text-sm">
                    <div className="font-medium text-ink">{feed.title}</div>
                    <div className="text-xs text-signal truncate">{feed.error}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Umami Web Analytics */}
          {analytics.umami && (
            <div className="bg-canvas border border-edge p-6">
              <h3 className="text-base font-semibold mb-4">Web Analytics (Umami)</h3>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4">
                <div>
                  <div className="text-sm text-ink-muted">Page Views</div>
                  <div className="text-2xl font-bold text-ink">{analytics.umami.pageviews}</div>
                </div>
                <div>
                  <div className="text-sm text-ink-muted">Unique Visitors</div>
                  <div className="text-2xl font-bold text-ink">{analytics.umami.uniqueVisitors}</div>
                </div>
                <div>
                  <div className="text-sm text-ink-muted">Bounce Rate</div>
                  <div className="text-2xl font-bold text-ink">{analytics.umami.bounceRate}%</div>
                </div>
                <div>
                  <div className="text-sm text-ink-muted">Avg. Time</div>
                  <div className="text-2xl font-bold text-ink">{Math.round(analytics.umami.averageVisitTime)}s</div>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <h4 className="text-sm font-medium text-ink-secondary mb-2">Top Pages</h4>
                  <div className="space-y-1">
                    {analytics.umami.topPages.slice(0, 5).map((page, i) => (
                      <div key={i} className="flex justify-between text-sm">
                        <span className="text-ink truncate">{page.path}</span>
                        <span className="text-ink-muted ml-2">{page.views}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <h4 className="text-sm font-medium text-ink-secondary mb-2">Top Events</h4>
                  <div className="space-y-1">
                    {analytics.umami.topEvents.slice(0, 5).map((event, i) => (
                      <div key={i} className="flex justify-between text-sm">
                        <span className="text-ink truncate">{event.event}</span>
                        <span className="text-ink-muted ml-2">{event.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
