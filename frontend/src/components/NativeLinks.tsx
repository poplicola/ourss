import { useEffect, useRef, useState } from 'react';
import { App } from '@capacitor/app';
import { useNavigate } from 'react-router-dom';
import { chooseCommunity, discoverCommunity, isNativeApp, selectedCommunity } from '../lib/community';
import { parseNativeLink } from '../lib/native';
import type { NativeLink } from '../lib/native';
import { useAuthStore } from '../store/useStore';

const PENDING = 'ourss-pending-link-v1';
const LAUNCH_SEEN = 'ourss-launch-link-seen-v1';
interface PendingLink extends NativeLink { expires: number }
function remember(link: NativeLink) {
  sessionStorage.setItem(PENDING, JSON.stringify({ ...link, expires: Date.now() + 10 * 60 * 1000 }));
}
function pending(): PendingLink | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(PENDING) || 'null');
    if (!value || value.expires < Date.now()) return null;
    // Revalidate persisted input; it is never an authority for changing community.
    const safe = parseNativeLink(`ourss://open?community=${encodeURIComponent(value.origin)}&path=${encodeURIComponent(value.path)}`);
    return { ...safe, expires: value.expires };
  } catch { return null; }
}
function canOpenWithoutAccount(path: string) {
  return path.startsWith('/register') || path.startsWith('/post/') || path.startsWith('/s/') || path.startsWith('/u/');
}

/** Mount once inside BrowserRouter, after secure auth hydration. */
export default function NativeLinks() {
  const navigate = useNavigate();
  const authenticated = useAuthStore(state => state.isAuthenticated);
  const [link, setLink] = useState<NativeLink | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const lastLink = useRef('');

  useEffect(() => {
    if (!isNativeApp()) return;
    const resuming = !!pending();
    let disposed = false;
    let remove: (() => Promise<void>) | undefined;
    const receive = (url: string, launch = false) => {
      if (disposed || url === lastLink.current || (launch && sessionStorage.getItem(LAUNCH_SEEN) === url)) return;
      sessionStorage.setItem(LAUNCH_SEEN, url);
      lastLink.current = url;
      sessionStorage.removeItem(PENDING);
      try { setLink(parseNativeLink(url)); setError(''); }
      catch (failure) { setLink(null); setError(failure instanceof Error ? failure.message : 'Invalid ourss link.'); }
    };
    void App.addListener('appUrlOpen', event => receive(event.url)).then(handle => {
      if (disposed) void handle.remove(); else remove = () => handle.remove();
    }).catch(() => undefined);
    if (!resuming) void App.getLaunchUrl().then(result => { if (result?.url) receive(result.url, true); }).catch(() => undefined);
    return () => { disposed = true; void remove?.(); };
  }, []);

  useEffect(() => {
    if (!isNativeApp()) return;
    const next = pending();
    if (!next || next.origin !== selectedCommunity()?.origin) return;
    if (authenticated || canOpenWithoutAccount(next.path)) {
      sessionStorage.removeItem(PENDING);
      navigate(next.path, { replace: true });
    }
  }, [authenticated, navigate]);

  useEffect(() => {
    if (link && link.origin === selectedCommunity()?.origin) {
      setLink(null);
      lastLink.current = '';
      if (authenticated || canOpenWithoutAccount(link.path)) {
        navigate(link.path);
      } else {
        remember(link);
        navigate('/login');
      }
      return;
    }
    if (link || error) dialog.current?.showModal();
    else dialog.current?.close();
  }, [link, error, authenticated, navigate]);

  function dismiss() {
    if (busy) return;
    setLink(null); setError(''); lastLink.current = '';
    sessionStorage.removeItem(PENDING);
  }

  async function accept() {
    if (!link || busy) return;
    setBusy(true); setError('');
    try {
      // No network contact, password transmission or community switch until this explicit action.
      if (selectedCommunity()?.origin !== link.origin) {
        const community = await discoverCommunity(link.origin);
        remember(link);
        await chooseCommunity(community);
      } else {
        if (authenticated || canOpenWithoutAccount(link.path)) navigate(link.path);
        else { remember(link); navigate('/login'); }
        setLink(null);
      }
    } catch (failure) {
      sessionStorage.removeItem(PENDING);
      setError(failure instanceof Error ? failure.message : 'Could not open this community.');
    } finally { setBusy(false); }
  }

  if (!isNativeApp()) return null;
  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); dismiss(); }}
    className="max-w-md w-[calc(100%-2rem)] bg-canvas text-ink border border-edge p-6 backdrop:bg-black/40"
    aria-labelledby="native-link-title">
    <h2 id="native-link-title" className="text-xl font-semibold mb-3">{link ? 'Open this community?' : 'Could not open link'}</h2>
    {link && <>
      <p className="mb-3 break-all font-mono text-sm">{link.origin}</p>
      <p className="text-sm mb-4">{link.path.startsWith('/register') ? 'This invitation opens registration on this community.' : 'This link opens a reading page on this community.'} Your account belongs to the community you choose.</p>
    </>}
    {error && <p role="alert" className="text-signal mb-4">{error}</p>}
    <div className="flex flex-wrap gap-3">
      <button className="btn btn-paper" disabled={busy} onClick={dismiss}>Cancel</button>
      {link && <button className="btn btn-ink" disabled={busy} onClick={() => void accept()}>{busy ? 'Opening…' : 'Continue'}</button>}
    </div>
  </dialog>;
}
