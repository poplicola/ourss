import { useState, useEffect } from 'react';
import { Sparkles, Eye, EyeOff } from 'lucide-react';
import toast from 'react-hot-toast';
import { communityFetch, isNativeApp } from '../../lib/community';
import type { IntegrationStatus } from './types';

interface OpenAIIntegrationCardProps {
  token: string;
  status: IntegrationStatus['openai'];
  onSaved: () => Promise<void>;
}

export default function OpenAIIntegrationCard({ token, status, onSaved }: OpenAIIntegrationCardProps) {
  const [showOpenAIKey, setShowOpenAIKey] = useState(false);
  const [testingOpenAI, setTestingOpenAI] = useState(false);
  const [openaiForm, setOpenaiForm] = useState({
    apiKey: '',
    digestEnabled: status.digestEnabled,
    digestSchedule: status.digestSchedule || '0 12 * * 0',
  });

  useEffect(() => {
    setOpenaiForm({
      apiKey: '',
      digestEnabled: status.digestEnabled,
      digestSchedule: status.digestSchedule || '0 12 * * 0',
    });
  }, [status]);

  async function saveOpenAISettings() {
    if (isNativeApp()) return;
    try {
      const body: { digestEnabled: boolean; digestSchedule: string; apiKey?: string } = {
        digestEnabled: openaiForm.digestEnabled,
        digestSchedule: openaiForm.digestSchedule,
      };
      if (openaiForm.apiKey) {
        body.apiKey = openaiForm.apiKey;
      }

      const response = await communityFetch('/api/admin/integrations/openai', {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) throw new Error('Failed to save OpenAI settings');
      toast.success('OpenAI settings saved');
      setOpenaiForm(prev => ({ ...prev, apiKey: '' }));
      await onSaved();
    } catch (error) {
      toast.error('Failed to save OpenAI settings');
    }
  }

  async function testOpenAIKey() {
    if (isNativeApp()) return;
    setTestingOpenAI(true);
    try {
      const response = await communityFetch('/api/admin/integrations/openai/test', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await response.json();
      if (response.ok) {
        toast.success(data.message);
      } else {
        toast.error(data.error || 'API key test failed');
      }
    } catch (error) {
      toast.error('Failed to test API key');
    } finally {
      setTestingOpenAI(false);
    }
  }

  return (
    <div className="bg-canvas border border-edge overflow-hidden">
      <div className="px-6 py-4 border-b border-edge flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 border border-edge flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-ink" />
          </div>
          <div>
            <h2 className="font-semibold text-ink">OpenAI (AI Digests)</h2>
            <p className="text-sm text-ink-muted">Powers weekly AI-generated digest summaries</p>
          </div>
        </div>
        <span className={`kicker ${status.configured ? 'text-pine' : ''}`}>
          {status.configured ? 'Configured' : 'Not configured'}
        </span>
      </div>
      <div className="p-6 space-y-4">
        <div>
          <label className="block text-sm font-medium text-ink-secondary mb-1">API Key</label>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <input
                type={showOpenAIKey ? 'text' : 'password'}
                value={openaiForm.apiKey}
                onChange={(e) => setOpenaiForm({ ...openaiForm, apiKey: e.target.value })}
                placeholder={status.configured ? '••••••••••••••••' : 'sk-...'}
                className="field pr-10"
              />
              <button
                type="button"
                onClick={() => setShowOpenAIKey(!showOpenAIKey)}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-muted"
              >
                {showOpenAIKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <p className="text-xs text-ink-muted mt-1">
            Get your API key from <a href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer" className="text-primary-600 hover:underline">OpenAI</a>
          </p>
        </div>
        <div className="flex items-center gap-4">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={openaiForm.digestEnabled}
              onChange={(e) => setOpenaiForm({ ...openaiForm, digestEnabled: e.target.checked })}
              className="w-4 h-4 accent-ink"
            />
            <span className="text-sm text-ink-secondary">Enable AI Digests</span>
          </label>
        </div>
        <div>
          <label className="block text-sm font-medium text-ink-secondary mb-1">Digest Schedule (Cron)</label>
          <input
            type="text"
            value={openaiForm.digestSchedule}
            onChange={(e) => setOpenaiForm({ ...openaiForm, digestSchedule: e.target.value })}
            placeholder="0 12 * * 0"
            className="field"
          />
          <p className="text-xs text-ink-muted mt-1">Default: Sundays at noon (0 12 * * 0)</p>
        </div>
        <div className="flex gap-2 pt-2">
          <button
            onClick={saveOpenAISettings}
            className="btn btn-ink"
          >
            Save Settings
          </button>
          {status.configured && (
            <button
              onClick={testOpenAIKey}
              disabled={testingOpenAI}
              className="btn"
            >
              {testingOpenAI ? 'Testing...' : 'Test API Key'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
