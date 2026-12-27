import { useState, useEffect } from 'react';
import { Mail, Send, Eye, EyeOff } from 'lucide-react';
import toast from 'react-hot-toast';
import { communityFetch } from '../../lib/community';
import type { IntegrationStatus } from './types';

interface EmailIntegrationCardProps {
  token: string;
  status: IntegrationStatus['email'];
  onSaved: () => Promise<void>;
}

export default function EmailIntegrationCard({ token, status, onSaved }: EmailIntegrationCardProps) {
  const [showResendKey, setShowResendKey] = useState(false);
  const [testEmailAddress, setTestEmailAddress] = useState('');
  const [testEmailTemplate, setTestEmailTemplate] = useState<'test' | 'table' | 'welcome' | 'mention'>('test');
  const [sendingTableNow, setSendingTableNow] = useState(false);
  const [emailForm, setEmailForm] = useState({
    apiKey: '',
    fromEmail: status.fromEmail || '',
    fromName: status.fromName || '',
    tableDigestEnabled: Boolean(status.tableDigestEnabled),
    tableDigestSchedule: status.tableDigestSchedule || '0 14 * * 0',
    onboardingEnabled: Boolean(status.onboardingEnabled),
    activityNotificationsEnabled: Boolean(status.activityNotificationsEnabled),
  });

  useEffect(() => {
    setEmailForm({
      apiKey: '',
      fromEmail: status.fromEmail || '',
      fromName: status.fromName || '',
      tableDigestEnabled: Boolean(status.tableDigestEnabled),
      tableDigestSchedule: status.tableDigestSchedule || '0 14 * * 0',
      onboardingEnabled: Boolean(status.onboardingEnabled),
      activityNotificationsEnabled: Boolean(status.activityNotificationsEnabled),
    });
  }, [status]);

  async function saveEmailSettings() {
    try {
      const body: {
        fromEmail: string;
        fromName: string;
        tableDigestEnabled: boolean;
        tableDigestSchedule: string;
        onboardingEnabled: boolean;
        activityNotificationsEnabled: boolean;
        apiKey?: string;
      } = {
        fromEmail: emailForm.fromEmail,
        fromName: emailForm.fromName,
        tableDigestEnabled: emailForm.tableDigestEnabled,
        tableDigestSchedule: emailForm.tableDigestSchedule,
        onboardingEnabled: emailForm.onboardingEnabled,
        activityNotificationsEnabled: emailForm.activityNotificationsEnabled,
      };
      if (emailForm.apiKey) {
        body.apiKey = emailForm.apiKey;
      }

      const response = await communityFetch('/api/admin/integrations/email', {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) throw new Error('Failed to save email settings');
      toast.success('Email settings saved');
      setEmailForm(prev => ({ ...prev, apiKey: '' }));
      await onSaved();
    } catch (error) {
      toast.error('Failed to save email settings');
    }
  }

  async function triggerTableDigestNow() {
    setSendingTableNow(true);
    try {
      const response = await communityFetch('/api/admin/email/table-digest/trigger', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to send');
      toast.success(`Sunday Table email sent (${data.sent} delivered, ${data.skipped} skipped)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send Table digest');
    } finally {
      setSendingTableNow(false);
    }
  }

  async function sendIntegrationTestEmail() {
    if (!testEmailAddress) {
      toast.error('Please enter an email address');
      return;
    }
    try {
      const response = await communityFetch('/api/admin/integrations/email/test', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ to: testEmailAddress, template: testEmailTemplate }),
      });
      const data = await response.json();
      if (response.ok) {
        toast.success(data.message);
        setTestEmailAddress('');
      } else {
        toast.error(data.error || 'Failed to send test email');
      }
    } catch (error) {
      toast.error('Failed to send test email');
    }
  }

  return (
    <div className="bg-canvas border border-edge overflow-hidden">
      <div className="px-6 py-4 border-b border-edge flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 border border-edge flex items-center justify-center">
            <Mail className="w-5 h-5 text-ink" />
          </div>
          <div>
            <h2 className="font-semibold text-ink">Email (Resend)</h2>
            <p className="text-sm text-ink-muted">Send digest emails and notifications to users</p>
          </div>
        </div>
        <span className={`kicker ${status.configured ? 'text-pine' : ''}`}>
          {status.configured ? 'Configured' : 'Not configured'}
        </span>
      </div>
      <div className="p-6 space-y-4">
        <div>
          <label className="block text-sm font-medium text-ink-secondary mb-1">Resend API Key</label>
          <div className="relative">
            <input
              type={showResendKey ? 'text' : 'password'}
              value={emailForm.apiKey}
              onChange={(e) => setEmailForm({ ...emailForm, apiKey: e.target.value })}
              placeholder={status.configured ? '••••••••••••••••' : 're_...'}
              className="field pr-10"
            />
            <button
              type="button"
              onClick={() => setShowResendKey(!showResendKey)}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-muted"
            >
              {showResendKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
          <p className="text-xs text-ink-muted mt-1">
            Get your API key from <a href="https://resend.com" target="_blank" rel="noopener noreferrer" className="text-primary-600 hover:underline">Resend</a>
          </p>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">From Email</label>
            <input
              type="email"
              value={emailForm.fromEmail}
              onChange={(e) => setEmailForm({ ...emailForm, fromEmail: e.target.value })}
              placeholder="noreply@yourdomain.com"
              className="field"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">From Name</label>
            <input
              type="text"
              value={emailForm.fromName}
              onChange={(e) => setEmailForm({ ...emailForm, fromName: e.target.value })}
              placeholder="ourss"
              className="field"
            />
          </div>
        </div>
        <div className="pt-3 border-t border-edge-subtle space-y-3">
          <div className="kicker text-ink">Optional email features</div>
          <p className="text-xs text-ink-muted">
            Everything below is completely optional and stays dormant unless Resend is configured above.
          </p>
          <label className="flex items-start gap-2.5">
            <input
              type="checkbox"
              checked={emailForm.tableDigestEnabled}
              onChange={(e) => setEmailForm({ ...emailForm, tableDigestEnabled: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-ink"
            />
            <span className="text-sm text-ink-secondary">
              <span className="font-medium text-ink block">Weekly &ldquo;On the Table&rdquo; email</span>
              Sends one unified Sunday email with friends&rsquo; shares, active discussions, and a link to each member&rsquo;s weekly digest (suppresses the separate AI digest email; works without OpenAI)
            </span>
          </label>
          {emailForm.tableDigestEnabled && (
            <div className="pl-6">
              <label className="block text-xs font-medium text-ink-secondary mb-1">Table Email Schedule (Cron, UTC)</label>
              <input
                type="text"
                value={emailForm.tableDigestSchedule}
                onChange={(e) => setEmailForm({ ...emailForm, tableDigestSchedule: e.target.value })}
                placeholder="0 14 * * 0"
                className="field max-w-xs"
              />
            </div>
          )}
          <label className="flex items-start gap-2.5">
            <input
              type="checkbox"
              checked={emailForm.onboardingEnabled}
              onChange={(e) => setEmailForm({ ...emailForm, onboardingEnabled: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-ink"
            />
            <span className="text-sm text-ink-secondary">
              <span className="font-medium text-ink block">3-step member onboarding emails</span>
              Day 0 welcome with live shares, conditional Day 3 nudge if inactive, Day 10 pace note — only for newly joined members
            </span>
          </label>
          <label className="flex items-start gap-2.5">
            <input
              type="checkbox"
              checked={emailForm.activityNotificationsEnabled}
              onChange={(e) => setEmailForm({ ...emailForm, activityNotificationsEnabled: e.target.checked })}
              className="w-4 h-4 mt-0.5 accent-ink"
            />
            <span className="text-sm text-ink-secondary">
              <span className="font-medium text-ink block">@mention &amp; reply emails</span>
              Calm batched email when someone mentions a member or replies to their share or comment
            </span>
          </label>
        </div>
        <div className="flex flex-wrap gap-2 pt-2">
          <button
            onClick={saveEmailSettings}
            className="btn btn-ink"
          >
            Save Settings
          </button>
          {status.configured && emailForm.tableDigestEnabled && (
            <button
              onClick={triggerTableDigestNow}
              disabled={sendingTableNow}
              className="btn"
            >
              {sendingTableNow ? 'Sending…' : 'Send Table Email Now'}
            </button>
          )}
        </div>
        {status.configured && (
          <div className="pt-4 border-t border-edge">
            <label className="block text-sm font-medium text-ink-secondary mb-2">Send Test or Preview Email</label>
            <div className="flex flex-wrap gap-2">
              <select
                value={testEmailTemplate}
                onChange={(e) => setTestEmailTemplate(e.target.value as 'test' | 'table' | 'welcome' | 'mention')}
                className="field w-auto"
                aria-label="Email template preview"
              >
                <option value="test">Connection test</option>
                <option value="table">Sunday Table preview</option>
                <option value="welcome">Day 0 Welcome preview</option>
                <option value="mention">@mention / Reply preview</option>
              </select>
              <input
                type="email"
                value={testEmailAddress}
                onChange={(e) => setTestEmailAddress(e.target.value)}
                placeholder="test@example.com"
                className="field flex-1 min-w-[12rem]"
              />
              <button
                onClick={sendIntegrationTestEmail}
                className="btn"
              >
                <Send className="w-4 h-4" />
                Send Preview
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
