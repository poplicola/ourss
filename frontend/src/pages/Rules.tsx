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

export default function Rules() {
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

  return <AuthFrame kicker="Community rules" title={info?.name ? `${info.name} rules` : 'Community rules'}>
    <div className="space-y-4 text-sm">
      <p>Joining {communityName} means agreeing to keep shared reading respectful and safe for everyone here.</p>
      <h2 className="text-lg">What isn’t allowed</h2>
      <p>Don’t post harassment, threats, hate speech, sexual exploitation, unlawful content, spam, or other people’s private information. Share only content you have permission to share.</p>
      <h2 className="text-lg">Reporting and blocking</h2>
      <p>Use <strong>Report</strong> on any member, share, or comment to alert community moderators. Use <strong>Block</strong> on a member’s profile to stop interactions and hide their shares and comments from your signed-in views.</p>
      <h2 className="text-lg">Moderation and enforcement</h2>
      <p>Automated text filters block configured prohibited phrases before publication, and community moderators review member reports. Moderators may remove content or suspend accounts that break these rules. Suspended members can still delete their account at any time.</p>
      {contactEmail && (
        <p>To appeal a moderation decision or reach the operator directly, email <a className="underline" href={`mailto:${contactEmail}`}>{contactEmail}</a>.</p>
      )}
      <p>
        <Link className="underline" to="/privacy">Privacy policy</Link>
        {' · '}
        <Link className="underline" to="/support">Support</Link>
        {' · '}
        <Link className="underline" to="/account-deletion">Account deletion</Link>
      </p>
    </div>
  </AuthFrame>;
}
