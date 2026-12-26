import { useState } from 'react';
import { communityFetch, isNativeApp, selectedCommunity } from '../lib/community';
import { flushAuthStorage } from '../lib/authStorage';
import { useAuthStore } from '../store/useStore';
import { Link } from 'react-router-dom';
import AuthFrame from '../components/AuthFrame';

export default function AccountDeletion() {
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function remove() {
    setBusy(true); setMessage('');
    try {
      const response = await communityFetch('/api/account/delete-with-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usernameOrEmail: account, password, confirmed }) });
      if (!response.ok) { const result = await response.json().catch(() => ({})); throw new Error(result.error || 'This community could not delete your account. Contact its operator.'); }
      useAuthStore.getState().clearAuth(); await flushAuthStorage(); setPassword(''); setConfirmed(false); setMessage('Your account has been deleted.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Deletion failed.'); }
    finally { setBusy(false); }
  }
  const authenticated = useAuthStore(state => state.isAuthenticated);
  return <AuthFrame kicker="Your account" title="Delete your ourss account">
    <p className="mb-4">Each ourss community manages its own accounts. To delete an account, sign in to that community, open Settings, then choose Delete my account under Your data and devices.</p>
    <p className="mb-4">You will confirm your current password. Download an account export first if you want to keep your data. The final administrator must transfer administration before deleting their account.</p>
    <p className="mb-4">Deletion removes your account and associated data from the community’s live database. Operator backups may retain older copies until their retention period ends. Public copies already received by other people or servers may remain.</p>
    <p className="mb-6">If you cannot sign in, use password recovery or contact your community’s operator through its published contact information. Ask the operator about its backup retention policy.</p>
    {(!isNativeApp() || selectedCommunity()) && <details className="my-6"><summary>Delete without signing in, including suspended accounts</summary><form onSubmit={event => { event.preventDefault(); void remove(); }} className="space-y-3 mt-4">
      <label className="block">Username or email<input className="field" value={account} onChange={event => setAccount(event.target.value)} autoComplete="username" required /></label>
      <label className="block">Current password<input className="field" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" required /></label>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} required />I understand this permanently deletes my account and associated data.</label>
      <button className="btn text-signal" disabled={busy || !confirmed} type="submit">Delete my account permanently</button>
      {message && <p role="status">{message}</p>}
    </form></details>}
    <div className="flex flex-wrap gap-3"><Link className="btn btn-ink" to={authenticated ? '/settings' : '/login?next=settings'}>Sign in and open Settings</Link><Link className="btn" to="/forgot-password">Recover password</Link></div>
  </AuthFrame>;
}
