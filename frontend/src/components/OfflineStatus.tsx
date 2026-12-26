import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { offlineSummary, syncOfflineChanges, retryOfflineChanges, discardPendingChanges } from '../lib/offline';
import { useAuthStore } from '../store/useStore';

const PENDING_GRACE_MS = 3000;

export default function OfflineStatus() {
  const userId = useAuthStore(state => state.user?.id);
  const [online, setOnline] = useState(navigator.onLine);
  const [summary, setSummary] = useState({ count: 0, failed: 0, error: undefined as string | undefined });
  const [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  async function retry() {
    setError(''); setRetrying(true);
    try { await retryOfflineChanges(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not retry sync.'); }
    finally { setRetrying(false); }
  }
  useEffect(() => {
    let active = true;
    const refresh = () => { void offlineSummary().then(value => { if (active) setSummary({ ...value, error: value.error }); }).catch(() => {}); };
    const sync = () => { setOnline(navigator.onLine); if (navigator.onLine) void syncOfflineChanges().catch(() => {}); refresh(); };
    sync();
    window.addEventListener('online', sync); window.addEventListener('offline', sync); window.addEventListener('ourss-offline-changed', refresh);
    const timer = setInterval(sync, 30000);
    return () => { active = false; clearInterval(timer); window.removeEventListener('online', sync); window.removeEventListener('offline', sync); window.removeEventListener('ourss-offline-changed', refresh); };
  }, [userId]);
  // Online, a change normally syncs within a moment. Showing the banner for that moment
  // pushed the whole list down and back on every mark-read, so only show it once a
  // change has been waiting a while. Offline, failed or errored: show straight away.
  const waiting = summary.count > 0;
  const [lingering, setLingering] = useState(false);
  useEffect(() => {
    if (!waiting) { setLingering(false); return; }
    const timer = setTimeout(() => setLingering(true), PENDING_GRACE_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  const showPending = waiting && (lingering || !online || summary.failed > 0);
  if (online && !showPending && !error) return null;
  return <aside className="offline-status border-b border-edge-subtle px-4 py-2 bg-surface-sunken text-sm" aria-live="polite">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span>{!online ? 'Offline. ' : ''}{summary.count ? `${summary.count} change${summary.count === 1 ? '' : 's'} waiting to sync` : 'Downloaded articles are available.'}</span>
      <Link className="underline underline-offset-2 min-h-11 inline-flex items-center" to="/downloads">Downloads</Link>
      {!!summary.count && <button className="underline underline-offset-2 min-h-11" disabled={retrying || !online} onClick={() => void retry()}>{retrying ? 'Syncing…' : 'Retry sync'}</button>}
    </div>
    {!!summary.failed && <details className="mt-1">
      <summary className="cursor-pointer min-h-11 flex items-center text-ink-secondary">Sync needs attention</summary>
      <p className="mt-1">{summary.error}</p>
      <button className="underline underline-offset-2 min-h-11 text-ink-secondary" onClick={() => { if (window.confirm('Discard all unsynced article changes on this account?')) { setError(''); void discardPendingChanges().catch(failure => setError(failure.message)); } }}>Discard unsynced changes…</button>
    </details>}
    {error && <p role="alert">{error}</p>}
  </aside>;
}
