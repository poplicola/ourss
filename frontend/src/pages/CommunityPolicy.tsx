import { useEffect, useState } from 'react';
import AuthFrame from '../components/AuthFrame';
import { communityFetch, isNativeApp, selectedCommunity } from '../lib/community';

export default function CommunityPolicy() {
  const [policy, setPolicy] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  useEffect(() => {
    if (isNativeApp() && !selectedCommunity()) return;
    let active = true;
    communityFetch('/api/instance').then(response => response.json()).then(data => { if (active) setPolicy(data.policy || {}); }).catch(() => { if (active) setError('Community contact information could not be loaded. Try again when connected.'); });
    return () => { active = false; };
  }, []);
  const links = [['rulesUrl', 'Community rules'], ['privacyUrl', 'Community privacy policy'], ['supportUrl', 'Contact the community operator']];
  return <AuthFrame kicker="Community safety" title="Rules and support">
    <p className="mb-4">Do not post harassment, threats, hate, sexual exploitation, unlawful content, or other people’s private information. Share only content you have permission to share. Report objectionable posts or members using Report; use Block to stop interactions with a member. Moderators can remove content and suspend accounts.</p>
    <p className="mb-4">Each community also publishes its own rules, privacy policy and support contact. Read these before joining. A community operator is responsible for responding to reports and maintaining its content filters.</p>
    <ul className="space-y-3">{links.map(([key, label]) => { const url = policy[key]; return typeof url === 'string' && /^https:\/\//.test(url) ? <li key={key}><a href={url} target="_blank" rel="noopener noreferrer" className="underline">{label}</a></li> : null; })}</ul>
    {Object.keys(policy).length === 0 && <p className="mt-4">Choose a supported community to see its published policies and contact information.</p>}
    {error && <p role="status">{error}</p>}
  </AuthFrame>;
}
