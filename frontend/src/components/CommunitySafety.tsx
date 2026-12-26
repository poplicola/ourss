import { useEffect, useState } from 'react';
import { communityFetch } from '../lib/community';
import { useAuthStore, useNotificationsStore } from '../store/useStore';

type Member = { id: string; username: string; displayName?: string };
type Report = { id: string; targetType: string; reason: string; targetUser?: Member & { suspended: boolean }; content?: { content?: string; quote?: string | null; note?: string }; status: string; note?: string };

export default function CommunitySafety() {
  const { user, token } = useAuthStore();
  const [members, setMembers] = useState<Member[]>([]);
  const [blocks, setBlocks] = useState<{ blockedUserId: string; user?: Member }[]>([]);
  const [selected, setSelected] = useState('');
  const [reason, setReason] = useState('');
  const [reportStatus, setReportStatus] = useState<'open' | 'resolved'>('open');
  const [reports, setReports] = useState<Report[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const canModerate = user?.isAdmin || user?.role === 'moderator';
  async function request(route: string, method = 'GET', body?: unknown) {
    const response = await communityFetch(`/api/${route}`, { method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Request failed');
    return response.status === 204 ? null : response.json();
  }
  async function load() {
    const [people, blocked] = await Promise.all([request('social/users'), request('moderation/blocks')]);
    setMembers((Array.isArray(people) ? people : people.users || []).filter((member: Member) => member.id !== user?.id)); setBlocks(blocked.blocks);
    const ids = new Set(blocked.blocks.map((block: { blockedUserId: string }) => block.blockedUserId));
    const previous = useNotificationsStore.getState();
    const removedUnread = previous.notifications.filter(notification => ids.has(notification.fromUser.id) && !notification.read).length;
    useNotificationsStore.setState({ notifications: previous.notifications.filter(notification => !ids.has(notification.fromUser.id)), unreadCount: Math.max(0, previous.unreadCount - removedUnread) });
    if (canModerate) setReports((await request(`moderation/reports?status=${reportStatus}`)).reports);
  }
  async function perform(action: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await action(); await load(); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Request failed'); }
    finally { setBusy(false); }
  }
  useEffect(() => { void load().catch(() => setMessage('Community safety tools are unavailable on this server.')); }, [user?.id, reportStatus]);
  return <section className="py-6 border-b border-edge">
    <h2 className="kicker text-ink mb-3">Community safety</h2>
    <p className="text-sm text-ink-secondary mb-3">Block a member to hide their community shares, comments, and notifications. Public posts remain visible outside your signed-in account.</p>
    <label className="text-sm block">Community member<select className="field block w-full mt-2" value={selected} onChange={event => setSelected(event.target.value)}>
      <option value="">Choose a member</option>{members.map(member => <option key={member.id} value={member.id}>{member.displayName || member.username} (@{member.username})</option>)}
    </select></label>
    <button className="btn mt-3" disabled={busy || !selected} onClick={() => void perform(async () => {
      await request(`moderation/blocks/${encodeURIComponent(selected)}`, 'PUT'); setSelected(''); setMessage('Member blocked.');
    })}>Block member</button>
    <form className="space-y-3 mt-4" onSubmit={event => { event.preventDefault(); void perform(async () => {
      await request('moderation/reports', 'POST', { targetType: 'user', targetId: selected, reason });
      setReason(''); setMessage('Your report was sent to this community’s moderators.');
    }); }}>
      <label className="text-sm block">Report a concern<textarea className="field block w-full mt-2" value={reason} onChange={event => setReason(event.target.value)} minLength={5} maxLength={2000} placeholder="Describe what happened. Include the article or post link if useful." /></label>
      <button className="btn" disabled={busy || !selected || reason.trim().length < 5}>Send report</button>
    </form>
    {blocks.length > 0 && <div className="mt-4"><h3 className="text-sm font-medium">Blocked members</h3><ul>{blocks.map(block => <li className="flex justify-between items-center gap-2 py-2 text-sm" key={block.blockedUserId}>
      <span>{block.user?.username || 'Deleted member'}</span><button className="btn" disabled={busy} onClick={() => void perform(async () => { await request(`moderation/blocks/${encodeURIComponent(block.blockedUserId)}`, 'DELETE'); })}>Unblock</button>
    </li>)}</ul></div>}
    {canModerate && <div className="mt-6"><h3 className="kicker mb-3">Moderation queue</h3>
      <label className="text-sm block mb-3">Report status<select className="field block mt-1" value={reportStatus} onChange={event => setReportStatus(event.target.value as 'open' | 'resolved')}><option value="open">Open reports</option><option value="resolved">Resolved reports</option></select></label>
      <button className="btn mb-3" disabled={busy} onClick={() => void perform(async () => {})}>Refresh reports</button>
      {!reports.length && <p className="text-sm text-ink-secondary">No {reportStatus} reports.</p>}
      {reports.map(report => <article className="border border-edge p-3 rounded mb-3 space-y-2" key={report.id}>
        <p className="text-sm font-medium">{report.targetType} · {report.targetUser?.username || 'Deleted member'}</p><p className="text-sm whitespace-pre-wrap">{report.reason}</p>
        {report.content?.quote && <p className="text-sm text-ink-secondary whitespace-pre-wrap"><span className="kicker">Quoted passage (typed by the commenter's app, not checked against the article)</span><br />{report.content.quote}</p>}
        {report.content && <blockquote className="text-sm text-ink-secondary whitespace-pre-wrap">{report.content.content || report.content.note}</blockquote>}
        {report.status === 'resolved' && <p className="text-sm">Resolution: {report.note || 'Resolved'}</p>}
        {user?.isAdmin && report.targetUser?.suspended && <button className="btn" disabled={busy} onClick={() => void perform(async () => { await request(`moderation/users/${report.targetUser!.id}/restore`, 'POST'); })}>Restore account</button>}
        {report.status === 'open' && <><label className="text-sm block">Moderation note<input className="field w-full mt-1" value={notes[report.id] || ''} onChange={event => setNotes({ ...notes, [report.id]: event.target.value })} maxLength={2000} /></label>
        <div className="flex gap-2 flex-wrap">{['dismiss', ...(report.targetType !== 'user' ? ['remove-content'] : []), 'suspend-user'].map(action => <button className="btn" key={action} disabled={busy || (notes[report.id] || '').trim().length < 3} onClick={() => void perform(async () => {
          await request(`moderation/reports/${report.id}`, 'PATCH', { action, note: notes[report.id] });
        })}>{action === 'dismiss' ? 'Dismiss' : action === 'remove-content' ? 'Remove content' : 'Suspend account'}</button>)}</div></>}
      </article>)}
    </div>}
    {message && <p role="status" className="text-sm mt-4">{message}</p>}
  </section>;
}
