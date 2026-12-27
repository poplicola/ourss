import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { communityFetch, isNativeApp } from '../../lib/community';
import type { IntegrationStatus } from './types';
import OpenAIIntegrationCard from './OpenAIIntegrationCard';
import EmailIntegrationCard from './EmailIntegrationCard';
import DeepLinksIntegrationCard from './DeepLinksIntegrationCard';
import AnalyticsIntegrationCard from './AnalyticsIntegrationCard';

interface IntegrationsTabProps {
  token: string;
}

export default function IntegrationsTab({ token }: IntegrationsTabProps) {
  const [integrations, setIntegrations] = useState<IntegrationStatus | null>(null);
  const [loading, setLoading] = useState(true);

  async function fetchIntegrations(): Promise<IntegrationStatus> {
    const response = await communityFetch('/api/admin/integrations', {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    if (!response.ok) throw new Error('Failed to load integrations');
    const raw = await response.json();
    // The server reports the digest model settings as `llm`; this screen calls them `openai`.
    return { ...raw, openai: raw.openai ?? raw.llm };
  }

  async function loadIntegrations() {
    const data = await fetchIntegrations();
    setIntegrations(data);
  }

  useEffect(() => {
    let active = true;

    async function load() {
      setLoading(true);
      try {
        const data = await fetchIntegrations();
        if (active) {
          setIntegrations(data);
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
  }, [token]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-ink-muted">Loading...</div>
      </div>
    );
  }

  if (!integrations) return null;

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Generation/provider configuration remains on the community website. */}
      {!isNativeApp() && (
        <OpenAIIntegrationCard
          token={token}
          status={integrations.openai}
          onSaved={loadIntegrations}
        />
      )}

      {/* Email (Resend) */}
      <EmailIntegrationCard
        token={token}
        status={integrations.email}
        onSaved={loadIntegrations}
      />

      {/* Mobile Deep Links (Optional Universal Links / Android App Links) — web admin only */}
      {!isNativeApp() && (
        <DeepLinksIntegrationCard
          token={token}
          status={integrations.deepLinks}
          onSaved={loadIntegrations}
        />
      )}

      {/* Analytics (Umami) */}
      <AnalyticsIntegrationCard
        token={token}
        status={integrations.analytics}
        onSaved={loadIntegrations}
      />
    </div>
  );
}
