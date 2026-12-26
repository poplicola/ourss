/** Community selection is explicit and never inferred from an incoming link. */
export interface Community {
  origin: string;
  name: string;
  description?: string;
  apiVersions?: string[];
  capabilities?: string[];
  mobileSafetyConfigured?: boolean;
  features?: { digests: boolean };
}

const SELECTED_KEY = 'ourss-community-v1';
const KNOWN_KEY = 'ourss-communities-v1';

type NativeWindow = Window & { Capacitor?: { isNativePlatform?: () => boolean } };
export function isNativeApp(): boolean {
  return typeof window !== 'undefined' && !!(window as NativeWindow).Capacitor?.isNativePlatform?.();
}

export function normalizeCommunityOrigin(input: string, allowLocalDevelopment = false): string {
  const value = input.trim();
  if (!value) throw new Error('Enter your community’s domain.');
  if (value.startsWith('/') || value.includes('\\')) throw new Error('Enter a valid community domain.');
  const url = new URL(value.includes('://') ? value : `https://${value}`);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(allowLocalDevelopment && loopback && url.protocol === 'http:')) {
    throw new Error('Communities must use HTTPS.');
  }
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) {
    throw new Error('Enter only the community domain, without a path, query, or credentials.');
  }
  return url.origin;
}

export function selectedCommunity(): Community | null {
  if (!isNativeApp()) return null;
  try {
    const value = JSON.parse(localStorage.getItem(SELECTED_KEY) || 'null');
    if (value && typeof value.name === 'string' && normalizeCommunityOrigin(value.origin) === value.origin) return value;
  } catch { /* A corrupt saved selection returns to the chooser. */ }
  return null;
}

/** Optional native features must be explicitly advertised by the selected server. */
export function digestsAvailable(): boolean {
  return !isNativeApp() || selectedCommunity()?.features?.digests === true;
}

/** Refresh metadata without switching servers or discarding the current session. */
export function refreshSelectedCommunity(community: Community): void {
  if (selectedCommunity()?.origin !== community.origin) return;
  localStorage.setItem(SELECTED_KEY, JSON.stringify(community));
  localStorage.setItem(KNOWN_KEY, JSON.stringify([community, ...knownCommunities().filter(c => c.origin !== community.origin)].slice(0, 20)));
}

export function communityOrigin(): string {
  if (!isNativeApp()) return window.location.origin;
  const community = selectedCommunity();
  if (!community) throw new Error('Choose a community before connecting.');
  return community.origin;
}

export function communityStorageKey(name: string): string {
  // Existing browser installations keep their sessions. Native communities are isolated.
  return isNativeApp() ? `${name}:${encodeURIComponent(selectedCommunity()?.origin || 'unselected')}` : name;
}

export function knownCommunities(): Community[] {
  try {
    const values = JSON.parse(localStorage.getItem(KNOWN_KEY) || '[]');
    if (!Array.isArray(values)) return [];
    return values.filter(value => {
      try { return typeof value.name === 'string' && normalizeCommunityOrigin(value.origin) === value.origin; }
      catch { return false; }
    });
  } catch { return []; }
}

export async function chooseCommunity(community: Community): Promise<void> {
  if (!isNativeApp()) throw new Error('Open the community’s website to sign in from your browser.');
  const { flushAuthStorage } = await import('./authStorage');
  await flushAuthStorage();
  const origin = normalizeCommunityOrigin(community.origin);
  const entry = { ...community, origin };
  localStorage.setItem(SELECTED_KEY, JSON.stringify(entry));
  localStorage.setItem(KNOWN_KEY, JSON.stringify([entry, ...knownCommunities().filter(c => c.origin !== origin)].slice(0, 20)));
  // Reload deliberately discards all component state, in-flight views, and sockets.
  window.location.replace('/login');
}

export async function discoverCommunity(input: string): Promise<Community> {
  const origin = normalizeCommunityOrigin(input);
  const response = await fetch(`${origin}/api/instance`, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) throw new Error('This community could not be reached. Check the address and try again.');
  const data = await response.json();
  if (!data || typeof data.name !== 'string' || !data.name.trim() || typeof data.allowRegistration !== 'boolean') {
    throw new Error('This address did not return an ourss community.');
  }
  if (data.apiVersions !== undefined && (!Array.isArray(data.apiVersions) || !data.apiVersions.includes('1'))) {
    throw new Error('This community needs a compatible version of the ourss app.');
  }
  if (isNativeApp() && (!data.apiVersions?.includes('1') || !data.capabilities?.includes('moderation') || !data.capabilities?.includes('account-deletion') || data.mobileSafetyConfigured !== true)) {
    throw new Error('This community needs an update and published privacy, support and content policies before it can be used in the app. Ask its operator to enable mobile safety support. You can still use its website.');
  }
  return { origin, mobileSafetyConfigured: data.mobileSafetyConfigured === true, name: data.name, description: typeof data.description === 'string' ? data.description : '',
    features: { digests: data.features?.digests === true },
    apiVersions: data.apiVersions, capabilities: Array.isArray(data.capabilities) ? data.capabilities : [] };
}

export function communityApiUrl(path: string): string {
  if (!path.startsWith('/api/') && path !== '/api') throw new Error('API requests must use a local /api path.');
  // Reject path traversal and network-path URLs, even if a caller supplies malformed input.
  const origin = communityOrigin();
  const url = new URL(path, origin);
  if (url.origin !== origin || !url.pathname.startsWith('/api/')) throw new Error('Invalid community API path.');
  return url.href;
}

let refreshing: Promise<string | null> | null = null;

async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('ourss-auth-refresh', fn);
  }
  return fn();
}

async function renewSession(expiredToken: string): Promise<string | null> {
  const { useAuthStore } = await import('../store/useStore');
  const state = useAuthStore.getState();
  if (state.token !== expiredToken) return state.token;
  const native = isNativeApp();
  if (native && !state.refreshToken) return null;
  if (!refreshing) {
    refreshing = withRefreshLock(async () => {
      // Re-check persisted storage inside the cross-tab lock in case another tab already rotated tokens.
      try {
        const raw = localStorage.getItem('ourss-auth');
        if (raw) {
          const persisted = JSON.parse(raw);
          const storedToken = persisted?.state?.token;
          const storedRefresh = persisted?.state?.refreshToken;
          if (typeof storedToken === 'string' && storedToken !== expiredToken) {
            useAuthStore.getState().updateSession(storedToken, typeof storedRefresh === 'string' ? storedRefresh : '');
            return storedToken;
          }
        }
      } catch {
        // ignore storage parse failures
      }

      const latest = useAuthStore.getState();
      if (latest.token !== expiredToken) return latest.token;
      if (native && !latest.refreshToken) return null;

      const body = latest.refreshToken ? JSON.stringify({ refreshToken: latest.refreshToken }) : '{}';
      const response = await fetch(communityApiUrl('/api/auth/refresh'), {
        method: 'POST',
        credentials: native ? 'omit' : 'same-origin',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      if (!response.ok) return null;
      const data = await response.json();
      if (typeof data.token !== 'string' || typeof data.refreshToken !== 'string') return null;
      // Never restore a session after an intervening logout/account change.
      if (useAuthStore.getState().token !== expiredToken) return null;
      useAuthStore.getState().updateSession(data.token, native ? data.refreshToken : '');
      return data.token;
    }).finally(() => { refreshing = null; });
  }
  return refreshing;
}

export async function communityFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const url = communityApiUrl(path);
  const credentials: RequestCredentials = !isNativeApp() && path.startsWith('/api/auth/') ? 'same-origin' : 'omit';
  const requestOptions = { ...options, credentials, redirect: 'error' as const };
  const response = await fetch(url, requestOptions);
  const authorization = new Headers(options.headers).get('Authorization');
  if (response.status === 401 && authorization?.startsWith('Bearer ') && path !== '/api/auth/refresh') {
    const replacement = await renewSession(authorization.slice(7));
    if (replacement) {
      const headers = new Headers(options.headers);
      headers.set('Authorization', `Bearer ${replacement}`);
      return fetch(url, { ...requestOptions, headers });
    }
  }
  return response;
}

export function communityAssetUrl(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  try {
    const url = new URL(path, communityOrigin());
    if (url.protocol !== 'https:' && !(url.origin === window.location.origin && url.protocol === 'http:')) return undefined;
    return url.href;
  } catch { return undefined; }
}
