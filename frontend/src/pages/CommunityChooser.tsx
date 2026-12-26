import { useState } from 'react';
import { Link } from 'react-router-dom';
import AuthFrame from '../components/AuthFrame';
import { chooseCommunity, discoverCommunity, isNativeApp, knownCommunities, selectedCommunity } from '../lib/community';
import type { Community } from '../lib/community';

export default function CommunityChooser() {
  const [address, setAddress] = useState('');
  const [preview, setPreview] = useState<Community | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const current = selectedCommunity();
  const native = isNativeApp();

  async function inspect(input: string) {
    setError(''); setPreview(null); setBusy(true);
    try { setPreview(await discoverCommunity(input)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not reach this community.'); }
    finally { setBusy(false); }
  }

  return <AuthFrame kicker="Your communities" title="Choose where you read">
    <p className="text-ink-secondary mb-6">Each community runs its own server and accounts. Your password is sent only to the community you choose.</p>
    {current && <p className="mb-4 text-sm">Connected to <strong>{current.name}</strong><br /><span className="break-all">{current.origin}</span></p>}
    {native ? <>
      <form onSubmit={event => { event.preventDefault(); void inspect(address); }} className="space-y-4">
        <label className="block">Community domain
          <input className="block w-full border border-edge bg-canvas p-3 mt-2" autoCapitalize="none" autoCorrect="off" inputMode="url" placeholder="reading.example.org" value={address} onChange={event => { setAddress(event.target.value); setPreview(null); }} required />
        </label>
        <button className="btn btn-ink" disabled={busy} type="submit">{busy ? 'Connecting…' : 'Find community'}</button>
      </form>
      {error && <p role="alert" className="text-signal mt-4">{error}</p>}
      {preview && <section className="border border-edge p-4 mt-6" aria-label="Community preview">
        <h2 className="text-xl">{preview.name}</h2>
        <p className="text-sm break-all my-2">{preview.origin}</p>
        <p className="mb-4">{preview.description}</p>
        <button className="btn btn-ink" onClick={() => chooseCommunity(preview)}>Continue to sign in</button>
      </section>}
      {knownCommunities().length > 0 && <section className="mt-8">
        <h2 className="kicker mb-2">Previously visited</h2>
        {knownCommunities().map(community => <button key={community.origin} className="block w-full text-left border-b border-edge py-3" disabled={busy} onClick={() => { setAddress(community.origin); void inspect(community.origin); }}>
          <strong>{community.name}</strong><span className="block text-sm break-all">{community.origin}</span>
        </button>)}
      </section>}
    </> : <p>In a browser, open your community’s own website to read and sign in.</p>}
    <Link to="/read" className="inline-block mt-6 underline">{current || !native ? 'Back to reader' : 'Back'}</Link>
  </AuthFrame>;
}
