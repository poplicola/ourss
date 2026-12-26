import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import AuthFrame from '../components/AuthFrame';
import { communityFetch, isNativeApp, selectedCommunity } from '../lib/community';

interface InstancePolicyInfo {
  name?: string;
  policy?: {
    contactEmail?: string;
    supportUrl?: string;
    rulesUrl?: string;
  };
}

export default function Privacy() {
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

  return <AuthFrame kicker="Privacy" title={native ? 'Your data in ourss' : `${info?.name || 'ourss'} privacy`}>
    <div className="space-y-4 text-sm">
      <p>
        {native
          ? 'ourss connects to the community you choose. That operator receives and controls your account and reading data. Read its privacy policy and contact details before joining.'
          : `${communityName} is an independently hosted ourss reading community. Its operator receives and controls the account and reading data stored on this server.`}
      </p>
      <h2 className="text-lg">Information used by the service</h2>
      <p>Your community stores your username, email, password hash, optional profile information, subscriptions, reading state, saved articles, likes, shares, comments, follows, reports, blocks and device sessions. Public shares and profiles may be available on the web and RSS; other community members can see community shares and comments.</p>
      <h2 className="text-lg">On your device</h2>
      <p>The native app keeps sign-in credentials in protected operating-system storage. Selected communities, preferences, downloaded articles and pending reading changes are stored locally. Signing out clears that account’s offline cache and credentials. The web reader uses browser storage for its session.</p>
      <p>If you allow notifications in the iOS app, the app gives your community a push address for that device so it can tell you about replies, mentions and comments on things you read. The address is kept with your account, notifications travel through Apple’s push service, and signing out removes the address.</p>
      <h2 className="text-lg">Other services</h2>
      <p>The bundled app has no advertising or analytics service and does not request advertising identifiers, location, contacts or microphone access. Opening publisher links and displaying remote images contacts those hosts, which can receive your IP address and request details. The community operator may use hosting, email and optional digest providers; ask the operator which providers receive data, where data is stored and how long it is retained.</p>
      <h2 className="text-lg">Control and deletion</h2>
      <p>Open Settings → Your data and devices to export your data or permanently delete your account. Deletion removes associated live database records. Backups and copies already received by other people may persist under their retention policies. The last administrator must transfer administration before deleting the account.</p>
      <p>
        <Link className="underline" to="/rules">Community rules</Link>
        {' · '}
        <Link className="underline" to="/support">Support</Link>
        {' · '}
        <Link className="underline" to="/account-deletion">Account deletion instructions</Link>
      </p>
      {contactEmail && (
        <p>For privacy or data requests for {communityName}, contact the community operator at <a className="underline" href={`mailto:${contactEmail}`}>{contactEmail}</a>.</p>
      )}
      {native && (
        <p>For questions about the Fourfold-distributed iOS app itself, contact Fourfold at <a className="underline" href="mailto:jay@fourfold.co">jay@fourfold.co</a>. Read the <a className="underline" href="https://fourfold.co/ourss/privacy" target="_blank" rel="noopener noreferrer">published app privacy policy</a> or <a className="underline" href="https://fourfold.co/ourss/support" target="_blank" rel="noopener noreferrer">support page</a>.</p>
      )}
    </div>
  </AuthFrame>;
}
