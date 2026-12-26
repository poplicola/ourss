import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { auth as authApi, publicApi } from '../lib/api';
import { isNativeApp } from '../lib/community';
import { useAuthStore } from '../store/useStore';

const FLAG = 'ourss-demo';
const SIGNED_OUT_PAGES = ['/', '/login', '/register', '/forgot-password'];

/** True in a browser that walked into a demo community as the guest. */
export function inDemo(): boolean {
  try { return localStorage.getItem(FLAG) === '1'; } catch { return false; }
}

/**
 * A demo community (see the server's DEMO_MODE) has no sign-in: a visitor who
 * arrives signed out is let in as the shared read-only guest. On any other
 * community this does nothing. Mount once inside BrowserRouter.
 */
export default function DemoGate() {
  const navigate = useNavigate();
  const location = useLocation();
  const authenticated = useAuthStore((state) => state.isAuthenticated);
  const setAuth = useAuthStore((state) => state.setAuth);

  useEffect(() => {
    if (isNativeApp() || authenticated) return;
    let active = true;
    (async () => {
      const instance = await publicApi.getInstance();
      if (!active) return;
      if (!instance.demo) {
        try { localStorage.removeItem(FLAG); } catch { /* storage unavailable */ }
        return;
      }
      const session = await authApi.demo();
      if (!active) return;
      try { localStorage.setItem(FLAG, '1'); } catch { /* storage unavailable */ }
      setAuth(session.user, session.token, session.refreshToken);
      if (SIGNED_OUT_PAGES.includes(location.pathname)) navigate('/read', { replace: true });
    })().catch(() => undefined);
    return () => { active = false; };
    // Only the sign-in state decides whether to try again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated]);

  return null;
}

/** A strip across the top of the reader that says what the visitor is looking at. */
export function DemoBanner() {
  const [demo] = useState(inDemo);
  if (!demo) return null;
  return (
    <div className="demo-banner shrink-0 flex items-center gap-x-3 px-4 lg:px-6 py-2 border-b border-edge text-sm" role="note">
      <span className="stamp">Demo</span>
      <span className="text-ink-secondary hidden sm:inline">These readers and articles are invented, and nothing you do here is saved.</span>
      <span className="text-ink-secondary sm:hidden">Nothing here is saved.</span>
      <a href="https://www.ourss.io/#pricing" className="font-semibold underline underline-offset-2 whitespace-nowrap">Start your own<span className="hidden sm:inline"> community</span></a>
    </div>
  );
}
