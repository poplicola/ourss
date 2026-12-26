import { useEffect, useState } from 'react';
import { Link, NavLink, useSearchParams } from 'react-router-dom';
import { lenses, type SavedLens } from '../lib/api';
import { useAuthStore, useLensesStore } from '../store/useStore';

function creator(lens: SavedLens) {
  return lens.user?.displayName || (lens.user && `@${lens.user.username}`);
}

export function CommunityLensLinks({ onOpen }: { onOpen?: () => void }) {
  const community = useLensesStore(state => state.community);
  if (!community.length) return null;
  return (
    <div className="border-t border-edge-subtle py-1">
      <div className="px-4 pt-2 pb-1 text-xs text-ink-muted">Community lenses</div>
      {community.slice(0, 3).map(lens => (
        <NavLink key={lens.id} to={`/lens/${lens.id}`} onClick={onOpen}
          title={`${lens.name} · ${creator(lens)}`}
          className="flex min-h-11 lg:min-h-8 items-center gap-2 px-4 text-sm lg:text-[13px] hover:bg-surface-sunken aria-[current=page]:bg-surface-sunken">
          <span aria-hidden="true" className="text-accent-600">◇</span>
          <span className="flex-1 truncate">{lens.name}</span>
          <span className="max-w-[42%] truncate text-xs text-ink-muted">{creator(lens)}</span>
        </NavLink>
      ))}
      {community.length > 3 && (
        <Link to="/lenses/shared" onClick={onOpen}
          className="flex min-h-11 lg:min-h-8 items-center px-4 text-xs font-semibold text-pine hover:underline">
          All community lenses →
        </Link>
      )}
    </div>
  );
}

export default function SharedLenses() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  return (
    <section className="max-w-3xl mx-auto px-4 lg:px-8 py-6">
      <h1 className="text-2xl font-bold tracking-tight mb-4">Community lenses</h1>
      <input type="search" aria-label="Filter community lenses" placeholder="Filter by lens or creator"
        className="w-full px-3 min-h-11 bg-surface-sunken border border-edge-subtle text-sm"
        value={q} maxLength={500} onChange={event => {
          const value = event.target.value;
          setParams(value ? { q: value } : {}, { replace: true });
        }} />
      <LensResults key={q} q={q.trim()} />
    </section>
  );
}

function LensResults({ q }: { q: string }) {
  const token = useAuthStore(state => state.token);
  const [rows, setRows] = useState<SavedLens[]>([]);
  const [offset, setOffset] = useState(0);
  const [next, setNext] = useState<number | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setStatus('loading');
    const timer = setTimeout(async () => {
      try {
        const page = await lenses.getAll(token, { q, offset, limit: 25 });
        if (cancelled) return;
        setRows(previous => {
          const seen = new Set(previous.map(row => row.id));
          return [...previous, ...page.community.filter(row => !seen.has(row.id))];
        });
        setNext(page.hasMore ? offset + page.limit : null);
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('error');
      }
    }, q && !offset ? 180 : 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [token, q, offset, retry]);

  return (
    <>
      {rows.map(lens => (
        <Link key={lens.id} to={`/lens/${lens.id}`} className="block py-4 border-b border-edge-subtle break-words group">
          <h2 className="font-semibold group-hover:underline">{lens.name}</h2>
          <div className="text-xs text-pine mt-1">{creator(lens)}</div>
          {lens.description && <p className="text-sm text-ink-secondary mt-2">{lens.description}</p>}
        </Link>
      ))}
      <div className="py-4 text-sm text-ink-secondary" aria-live="polite">
        {status === 'loading' && 'Loading lenses…'}
        {status === 'error' && <>Couldn’t load lenses. <button className="underline" onClick={() => setRetry(n => n + 1)}>Retry</button></>}
        {status === 'ready' && !rows.length && (q ? 'No matching lenses.' : 'No community lenses yet.')}
        {status === 'ready' && next !== null && (
          <button className="btn btn-paper min-h-11 px-4" onClick={() => setOffset(next)}>More lenses</button>
        )}
      </div>
    </>
  );
}
