import { useState, useEffect } from 'react';
import { Plus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { communityFetch } from '../../lib/community';
import type { InstanceConfig, StarterFeed } from './types';

interface ConfigTabProps {
  token: string;
}

export default function ConfigTab({ token }: ConfigTabProps) {
  const [config, setConfig] = useState<InstanceConfig | null>(null);
  const [editingConfig, setEditingConfig] = useState(false);
  const [configForm, setConfigForm] = useState({
    name: '',
    description: '',
    allowRegistration: true,
    maxUsers: 0,
  });
  const [hostStarterFeeds, setHostStarterFeeds] = useState<StarterFeed[]>([]);
  const [newStarterFeed, setNewStarterFeed] = useState({ url: '', title: '', note: '' });
  const [savingStarterFeeds, setSavingStarterFeeds] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    async function loadConfig() {
      setLoading(true);
      try {
        const [response, starterRes] = await Promise.all([
          communityFetch('/api/admin/config', {
            headers: { 'Authorization': `Bearer ${token}` },
          }),
          communityFetch('/api/admin/starter-feeds', {
            headers: { 'Authorization': `Bearer ${token}` },
          }).catch(() => null),
        ]);
        if (!response.ok) throw new Error('Failed to load config');
        const data = await response.json();
        const starterData = starterRes && starterRes.ok ? await starterRes.json() : null;
        if (active) {
          setConfig(data);
          setConfigForm({
            name: data.name,
            description: data.description || '',
            allowRegistration: data.allowRegistration,
            maxUsers: data.maxUsers,
          });
          if (starterData) {
            setHostStarterFeeds(Array.isArray(starterData.feeds) ? starterData.feeds : []);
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

    loadConfig();
    return () => {
      active = false;
    };
  }, [token]);

  async function saveConfig() {
    try {
      const response = await communityFetch('/api/admin/config', {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(configForm),
      });

      if (!response.ok) throw new Error('Failed to save config');

      const data = await response.json();
      setConfig(data);
      setEditingConfig(false);
      toast.success('Configuration saved');
    } catch (error) {
      toast.error('Failed to save configuration');
    }
  }

  async function saveStarterFeedsList(nextFeeds: StarterFeed[]) {
    setSavingStarterFeeds(true);
    try {
      const response = await communityFetch('/api/admin/starter-feeds', {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ feeds: nextFeeds }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to save starter feeds');
      setHostStarterFeeds(data.feeds || []);
      toast.success('Starter shelf updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save starter feeds');
    } finally {
      setSavingStarterFeeds(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-ink-muted">Loading...</div>
      </div>
    );
  }

  if (!config) return null;

  return (
    <div className="max-w-2xl">
      <div className="bg-canvas border border-edge p-6">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-semibold">Instance Configuration</h2>
          {!editingConfig && (
            <button
              onClick={() => setEditingConfig(true)}
              className="btn btn-ink"
            >
              Edit
            </button>
          )}
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">Instance Name</label>
            {editingConfig ? (
              <input
                type="text"
                value={configForm.name}
                onChange={(e) => setConfigForm({ ...configForm, name: e.target.value })}
                className="field"
              />
            ) : (
              <div className="text-ink">{config.name}</div>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">Description</label>
            {editingConfig ? (
              <textarea
                value={configForm.description}
                onChange={(e) => setConfigForm({ ...configForm, description: e.target.value })}
                rows={3}
                className="field"
              />
            ) : (
              <div className="text-ink">{config.description || 'No description'}</div>
            )}
          </div>

          <div>
            <label className="flex items-center space-x-2">
              {editingConfig ? (
                <input
                  type="checkbox"
                  checked={configForm.allowRegistration}
                  onChange={(e) => setConfigForm({ ...configForm, allowRegistration: e.target.checked })}
                  className="w-4 h-4 accent-ink"
                />
              ) : (
                <input
                  type="checkbox"
                  checked={config.allowRegistration}
                  disabled
                  className="w-4 h-4 accent-ink"
                />
              )}
              <span className="text-sm font-medium text-ink-secondary">Allow Registration</span>
            </label>
            <p className="text-xs text-ink-muted mt-1 ml-6">Allow new users to register with invite codes</p>
          </div>

          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">Max Users (0 = unlimited)</label>
            {editingConfig ? (
              <input
                type="number"
                min="0"
                value={configForm.maxUsers}
                onChange={(e) => setConfigForm({ ...configForm, maxUsers: parseInt(e.target.value) || 0 })}
                className="field"
              />
            ) : (
              <div className="text-ink">{config.maxUsers === 0 ? 'Unlimited' : config.maxUsers}</div>
            )}
          </div>

          {editingConfig && (
            <div className="flex gap-2 pt-4">
              <button
                onClick={saveConfig}
                className="btn btn-ink"
              >
                Save Changes
              </button>
              <button
                onClick={() => {
                  setEditingConfig(false);
                  setConfigForm({
                    name: config.name,
                    description: config.description || '',
                    allowRegistration: config.allowRegistration,
                    maxUsers: config.maxUsers,
                  });
                }}
                className="btn"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Standalone Host Starter Shelf (no external services required) */}
      <div className="bg-canvas border border-edge p-6 mt-6">
        <div className="mb-4">
          <h2 className="text-lg font-semibold text-ink">Host Starter Feeds (Welcome Tour)</h2>
          <p className="text-sm text-ink-muted mt-0.5">
            Optional curated feeds shown first to new members during onboarding. Works standalone without any external services; leaves blank to fall back to popular community feeds.
          </p>
        </div>

        {hostStarterFeeds.length > 0 && (
          <div className="border border-edge divide-y divide-edge-subtle mb-4">
            {hostStarterFeeds.map((feed, idx) => (
              <div key={`${feed.url}-${idx}`} className="flex items-start justify-between gap-3 p-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-ink truncate">{feed.title}</div>
                  <div className="text-xs font-mono text-ink-muted truncate">{feed.url}</div>
                  {feed.note && <div className="text-xs text-ink-secondary mt-1">{feed.note}</div>}
                </div>
                <button
                  type="button"
                  disabled={savingStarterFeeds}
                  onClick={() => void saveStarterFeedsList(hostStarterFeeds.filter((_, i) => i !== idx))}
                  className="btn btn-quiet min-h-0 py-1 px-2 text-signal shrink-0"
                  title="Remove starter feed"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2.5 border-t border-edge-subtle pt-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={newStarterFeed.title}
              onChange={(e) => setNewStarterFeed({ ...newStarterFeed, title: e.target.value })}
              placeholder="Feed title (e.g. Kottke.org)"
              className="field"
            />
            <input
              type="url"
              value={newStarterFeed.url}
              onChange={(e) => setNewStarterFeed({ ...newStarterFeed, url: e.target.value })}
              placeholder="https://feeds.kottke.org/main"
              className="field"
            />
          </div>
          <input
            type="text"
            value={newStarterFeed.note}
            onChange={(e) => setNewStarterFeed({ ...newStarterFeed, note: e.target.value })}
            placeholder="Short host note (optional, e.g. Best daily links on the web)"
            className="field"
          />
          <button
            type="button"
            disabled={savingStarterFeeds || !newStarterFeed.title.trim() || !newStarterFeed.url.trim()}
            onClick={() => {
              const next = [
                ...hostStarterFeeds,
                {
                  title: newStarterFeed.title.trim(),
                  url: newStarterFeed.url.trim(),
                  ...(newStarterFeed.note.trim() ? { note: newStarterFeed.note.trim() } : {}),
                },
              ];
              setNewStarterFeed({ url: '', title: '', note: '' });
              void saveStarterFeedsList(next);
            }}
            className="btn btn-ink"
          >
            <Plus className="w-4 h-4" />
            Add Starter Feed
          </button>
        </div>
      </div>
    </div>
  );
}
