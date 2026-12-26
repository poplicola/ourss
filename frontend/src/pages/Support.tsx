import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AuthFrame from '../components/AuthFrame';
import { communityFetch, isNativeApp, selectedCommunity } from '../lib/community';

interface InstancePolicyInfo {
  name?: string;
  policy?: {
    contactEmail?: string;
  };
}

export default function Support() {
  const [info, setInfo] = useState<InstancePolicyInfo | null>(null);
  const native = isNativeApp();

  useEffect(() => {
    if (native && !selectedCommunity()) return;
    let active = true;
    communityFetch('/api/instance')
      .then(response => (response.ok ? response.json() : null))
      .then(data => { if (active && data) setInfo(data); })
      .catch(() => {});
    return () => { active = false; };
  }, [native]);

  const communityName = info?.name || 'this ourss community';
  const contactEmail = info?.policy?.contactEmail;

  return <AuthFrame kicker="Support" title={info?.name ? `${info.name} support` : 'Community support'}>
    <div className="space-y-4 text-sm">
      <p>{communityName} is an independently hosted ourss community. Your community operator handles accounts, invitations, moderation, backups, and server availability.</p>
      <h2 className="text-lg">Contact the operator</h2>
      {contactEmail ? (
        <p>Email <a className="underline" href={`mailto:${contactEmail}`}>{contactEmail}</a> with your username and a short description of what happened. Never send your password or sign-in tokens.</p>
      ) : (
        <p>Reach out to the person who invited you or administers this server. Never share your password or sign-in tokens.</p>
      )}
      <h2 className="text-lg">Safety and account tools</h2>
      <p>To report objectionable content or a member, use the in-app Report button so moderators receive the exact item. To export your data or permanently delete your account, open Settings → Your data and devices, or use the <Link className="underline" to="/account-deletion">account deletion page</Link>.</p>
      <p>
        <Link className="underline" to="/rules">Community rules</Link>
        {' · '}
        <Link className="underline" to="/privacy">Privacy policy</Link>
        {' · '}
        <Link className="underline" to="/forgot-password">Recover password</Link>
      </p>
    </div>
  </AuthFrame>;
}
