import { useState, useEffect } from 'react';
import { TrendingUp } from 'lucide-react';
import toast from 'react-hot-toast';
import { communityFetch } from '../../lib/community';
import type { IntegrationStatus } from './types';

interface AnalyticsIntegrationCardProps {
  token: string;
  status: IntegrationStatus['analytics'];
  onSaved: () => Promise<void>;
}

export default function AnalyticsIntegrationCard({ token, status, onSaved }: AnalyticsIntegrationCardProps) {
  const [analyticsForm, setAnalyticsForm] = useState({
    enabled: status.configured,
    websiteId: status.websiteId || '',
    scriptUrl: status.scriptUrl || '',
  });

  useEffect(() => {
    setAnalyticsForm({
      enabled: status.configured,
      websiteId: status.websiteId || '',
      scriptUrl: status.scriptUrl || '',
    });
  }, [status]);

  async function saveAnalyticsSettings() {
    try {
      const response = await communityFetch('/api/admin/integrations/analytics', {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          enabled: analyticsForm.enabled,
          websiteId: analyticsForm.websiteId,
          scriptUrl: analyticsForm.scriptUrl,
        }),
      });

      if (!response.ok) throw new Error('Failed to save analytics settings');
      toast.success('Analytics settings saved');
      await onSaved();
    } catch (error) {
      toast.error('Failed to save analytics settings');
    }
  }

  return (
    <div className="bg-canvas border border-edge overflow-hidden">
      <div className="px-6 py-4 border-b border-edge flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 border border-edge flex items-center justify-center">
            <TrendingUp className="w-5 h-5 text-ink" />
          </div>
          <div>
            <h2 className="font-semibold text-ink">Analytics (Umami)</h2>
            <p className="text-sm text-ink-muted">Privacy-friendly website analytics</p>
          </div>
        </div>
        <span className={`kicker ${status.configured ? 'text-pine' : ''}`}>
          {status.configured ? 'Enabled' : 'Disabled'}
        </span>
      </div>
      <div className="p-6 space-y-4">
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={analyticsForm.enabled}
              onChange={(e) => setAnalyticsForm({ ...analyticsForm, enabled: e.target.checked })}
              className="w-4 h-4 accent-ink"
            />
            <span className="text-sm text-ink-secondary">Enable Umami Analytics</span>
          </label>
        </div>
        <div>
          <label className="block text-sm font-medium text-ink-secondary mb-1">Website ID</label>
          <input
            type="text"
            value={analyticsForm.websiteId}
            onChange={(e) => setAnalyticsForm({ ...analyticsForm, websiteId: e.target.value })}
            placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
            className="field"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-ink-secondary mb-1">Script URL</label>
          <input
            type="text"
            value={analyticsForm.scriptUrl}
            onChange={(e) => setAnalyticsForm({ ...analyticsForm, scriptUrl: e.target.value })}
            placeholder="https://analytics.yourdomain.com/script.js"
            className="field"
          />
          <p className="text-xs text-ink-muted mt-1">
            Self-host Umami or use <a href="https://umami.is" target="_blank" rel="noopener noreferrer" className="text-primary-600 hover:underline">Umami Cloud</a>
          </p>
        </div>
        <div className="flex gap-2 pt-2">
          <button
            onClick={saveAnalyticsSettings}
            className="btn btn-ink"
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}
