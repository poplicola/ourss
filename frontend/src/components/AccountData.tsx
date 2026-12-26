import { Link } from 'react-router-dom';
import { flushAuthStorage } from '../lib/authStorage';
import { useState } from 'react';
import { communityFetch } from '../lib/community';
import { useAuthStore } from '../store/useStore';

type Session = { id: string; createdAt: string; expiresAt: string; current?: boolean; label?: string };

export default function AccountData() {
  const isAdmin = useAuthStore(state => state.user?.isAdmin);
  const [members, setMembers] = useState<{ id: string; username: string }[]>([]);
  const [successor, setSuccessor] = useState('');
  const token = useAuthStore(state => state.token)!;
  const clearAuth = useAuthStore(state => state.clearAuth);
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [sessions, setSessions] = useState<Session[] | null>(null);

  async function request(path: string, init: RequestInit = {}) {
    const response = await communityFetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Your community could not complete this request.');
    }
    return response;
  }
  async function perform(action: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await action(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Request failed.'); }
    finally { setBusy(false); }
  }
  async function exportAccount() {
    const response = await request('/api/account/export');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'ourss-account.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage('Your account export is ready. Keep it somewhere private.');
  }
  async function loadSessions() {
    const response = await request('/api/auth/sessions');
    const data = await response.json();
    setSessions(data.sessions);
  }
  async function deleteAccount() {
    if (!confirmed || !password) return;
    await request('/api/account', { method: 'DELETE', body: JSON.stringify({ password }) });
    clearAuth();
    await flushAuthStorage();
    window.location.replace('/login');
  }

  return <section className="border-b border-edge py-6">
    <p className="text-sm mb-4"><Link className="underline" to="/privacy">Privacy</Link> · <Link className="underline" to="/community-policy">Rules and support</Link></p>
    <h2 className="kicker text-ink mb-4">Your data and devices</h2>
    <p className="text-sm text-ink-secondary mb-4">Download your account data, review signed-in devices, or leave this community.</p>
    <div className="flex flex-wrap gap-3">
      <button className="btn" disabled={busy} onClick={() => void perform(exportAccount)}>Export account data</button>
      <button className="btn" disabled={busy} onClick={() => void perform(loadSessions)}>Review sessions</button>
    </div>
    {sessions && <ul className="my-4 space-y-3">{sessions.map(session => <li key={session.id} className="flex gap-3 items-center justify-between text-sm">
      <span>{session.current ? 'This device' : session.label || 'Signed-in device'} · {new Date(session.createdAt).toLocaleDateString()}</span>
      <button className="btn" disabled={busy} onClick={() => void perform(async () => {
        await request(`/api/auth/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' });
        if (session.current) { clearAuth(); await flushAuthStorage(); window.location.replace('/login'); }
        else await loadSessions();
      })}>Sign out</button>
    </li>)}</ul>}
    {isAdmin && <details className="mt-6"><summary className="cursor-pointer">Transfer administration before leaving</summary>
      <p className="text-sm my-3">Grant another trusted member full administrator access before deleting your account. Your own access stays active until you delete your account.</p>
      <button className="btn" disabled={busy} onClick={() => void perform(async () => { const response = await request('/api/social/users'); setMembers(await response.json()); })}>Choose a successor</button>
      {members.length > 0 && <form className="space-y-3 mt-3" onSubmit={event => { event.preventDefault(); void perform(async () => { await request('/api/account/transfer-admin', { method: 'POST', body: JSON.stringify({ password, successorId: successor }) }); setMessage('Administration granted. You can now delete your account below.'); setPassword(''); }); }}>
        <label className="block">New administrator<select className="field" value={successor} onChange={event => setSuccessor(event.target.value)} required><option value="">Choose a trusted member</option>{members.filter(member => member.id !== useAuthStore.getState().user?.id).map(member => <option key={member.id} value={member.id}>{member.username}</option>)}</select></label>
        <label className="block">Your current password<input className="field" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required /></label>
        <button className="btn" disabled={busy || !successor || !password} type="submit">Grant full administrator access</button>
      </form>}
    </details>}
    <details className="mt-6">
      <summary className="cursor-pointer text-signal">Delete my account</summary>
      <p className="text-sm text-ink-secondary my-3">This permanently removes your account and associated data from the community’s live database. Export anything you want to keep first. Operator backups may retain older copies until their retention period ends; public copies already received by other people or servers may remain.</p>
      <form onSubmit={event => { event.preventDefault(); void perform(deleteAccount); }} className="space-y-3">
        <label className="block text-sm">Current password<input className="field block mt-2" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required /></label>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I understand this permanently deletes my account.</label>
        <button className="btn text-signal" disabled={busy || !confirmed || !password} type="submit">Delete my account permanently</button>
      </form>
    </details>
    {message && <p role="status" className="text-sm mt-4">{message}</p>}
  </section>;
}
