import { useState, useEffect } from 'react';
import { Plug } from 'lucide-react';
import toast from 'react-hot-toast';
import { communityFetch } from '../../lib/community';
import type { IntegrationStatus } from './types';

interface DeepLinksIntegrationCardProps {
  token: string;
  status?: IntegrationStatus['deepLinks'];
  onSaved: () => Promise<void>;
}

export default function DeepLinksIntegrationCard({ token, status, onSaved }: DeepLinksIntegrationCardProps) {
  const [deepLinkForm, setDeepLinkForm] = useState({
    iosTeamId: status?.iosTeamId || '',
    iosBundleId: status?.iosBundleId || 'co.fourfold.ourss',
    iosAppStoreId: status?.iosAppStoreId || '',
    iosTestflightUrl: status?.iosTestflightUrl || '',
    androidPackage: status?.androidPackage || '',
    androidFingerprints: Array.isArray(status?.androidFingerprints)
      ? status.androidFingerprints.join(', ')
      : '',
  });

  useEffect(() => {
    if (status) {
      setDeepLinkForm({
        iosTeamId: status.iosTeamId || '',
        iosBundleId: status.iosBundleId || 'co.fourfold.ourss',
        iosAppStoreId: status.iosAppStoreId || '',
        iosTestflightUrl: status.iosTestflightUrl || '',
        androidPackage: status.androidPackage || '',
        androidFingerprints: Array.isArray(status.androidFingerprints)
          ? status.androidFingerprints.join(', ')
          : '',
      });
    }
  }, [status]);

  async function saveDeepLinkSettings() {
    try {
      const response = await communityFetch('/api/admin/integrations/deep-links', {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(deepLinkForm),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to save deep link settings');
      }
      toast.success('Mobile deep link settings saved');
      await onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to save mobile deep link settings');
    }
  }

  return (
    <div className="bg-canvas border border-edge overflow-hidden">
      <div className="px-6 py-4 border-b border-edge flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 border border-edge flex items-center justify-center">
            <Plug className="w-5 h-5 text-ink" />
          </div>
          <div>
            <h2 className="font-semibold text-ink">Mobile Deep Links (Optional)</h2>
            <p className="text-sm text-ink-muted">Serve iOS Universal Links &amp; Android App Links so shared links open straight in the native app</p>
          </div>
        </div>
        <span className={`kicker ${status?.configured ? 'text-pine' : ''}`}>
          {status?.configured ? 'Configured' : 'Optional'}
        </span>
      </div>
      <div className="p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">Apple Team ID</label>
            <input
              type="text"
              value={deepLinkForm.iosTeamId}
              onChange={(e) => setDeepLinkForm({ ...deepLinkForm, iosTeamId: e.target.value })}
              placeholder="e.g. A1B2C3D4E5"
              className="field"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">iOS Bundle ID</label>
            <input
              type="text"
              value={deepLinkForm.iosBundleId}
              onChange={(e) => setDeepLinkForm({ ...deepLinkForm, iosBundleId: e.target.value })}
              placeholder="co.fourfold.ourss"
              className="field"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">App Store ID (Smart Banner)</label>
            <input
              type="text"
              value={deepLinkForm.iosAppStoreId}
              onChange={(e) => setDeepLinkForm({ ...deepLinkForm, iosAppStoreId: e.target.value })}
              placeholder="Optional numeric ID"
              className="field"
            />
            <p className="text-xs text-ink-muted mt-1">Safari shows the native Smart App Banner once live on the App Store.</p>
          </div>
        </div>
        <div>
          <label className="block text-sm font-medium text-ink-secondary mb-1">TestFlight Beta Invite URL (optional)</label>
          <input
            type="url"
            value={deepLinkForm.iosTestflightUrl}
            onChange={(e) => setDeepLinkForm({ ...deepLinkForm, iosTestflightUrl: e.target.value })}
            placeholder="https://testflight.apple.com/join/..."
            className="field"
          />
          <p className="text-xs text-ink-muted mt-1">
            While the iOS app is in beta, invite web visitors to try it via TestFlight. Leave blank to hide completely.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">Android Package (optional)</label>
            <input
              type="text"
              value={deepLinkForm.androidPackage}
              onChange={(e) => setDeepLinkForm({ ...deepLinkForm, androidPackage: e.target.value })}
              placeholder="co.fourfold.ourss"
              className="field"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-ink-secondary mb-1">Android SHA-256 Fingerprints</label>
            <input
              type="text"
              value={deepLinkForm.androidFingerprints}
              onChange={(e) => setDeepLinkForm({ ...deepLinkForm, androidFingerprints: e.target.value })}
              placeholder="AA:BB:..."
              className="field"
            />
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 pt-2">
          <button onClick={saveDeepLinkSettings} className="btn btn-ink">
            Save Deep Links
          </button>
          <span className="text-xs text-ink-muted font-mono">/.well-known/apple-app-site-association</span>
        </div>
      </div>
    </div>
  );
}
