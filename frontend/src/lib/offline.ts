import { communityOrigin, communityFetch } from './community';
import { safeHtml } from './safeHtml';

export type DesiredState = { read?: boolean; liked?: boolean };
export type DownloadedArticle = {
  id: string; title: string; content: string | null; excerpt?: string | null; url: string;
  author?: string | null; publishedAt?: string; isRead?: boolean; isLiked: boolean;
  feed: { id: string; title: string }; _count: { likes: number };
  comments: never[]; shares: never[]; downloadedAt: number; offlineCopy: true;
};
type PendingState = { id: string; state: DesiredState; revision: string; error?: string };
type OfflineRecord = { key: string; downloads: Record<string, DownloadedArticle>; outbox: Record<string, PendingState> };
type Identity = { key: string; token: string; generation: number };
const MAX_ARTICLES = 50;
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_CHANGES = 500;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
let generation = 0;
let cleanup: Promise<void> = Promise.resolve();
let database: Promise<IDBDatabase> | null = null;
const syncing = new Map<string, Promise<void>>();
// Older app builds conflated an absent endpoint with a deleted article. Recheck
// those saved errors once; keep the original desired state until acknowledged.
const OLD_STATE_ERROR = 'An article or the state API is no longer available. Review or discard this change.';
const MISSING_STATE_API = 'This community needs a server update to sync article changes. Your changes are saved on this device.';

async function missingArticle(response: Response): Promise<boolean> {
  if (response.status !== 404 && response.status !== 410) return false;
  try { return (await response.clone().json()).error === 'Article not found'; }
  catch { return false; }
}

async function supportsLegacyState(): Promise<boolean> {
  try {
    const response = await communityFetch('/api/instance', { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return false;
    const instance = await response.json();
    // Only use the known 0.1 server contract, never infer toggle semantics from
    // arbitrary servers or a cached community selection after an upgrade.
    return typeof instance.name === 'string' && typeof instance.allowRegistration === 'boolean'
      && typeof instance.version === 'string' && /^0\.1\./.test(instance.version)
      && instance.apiVersions === undefined && instance.capabilities === undefined;
  } catch { return false; }
}

async function sendLegacyState(pending: PendingState, owner: Identity): Promise<Response | null> {
  const endpoints = { read: 'read', liked: 'like' } as const;
  for (const field of Object.keys(endpoints) as (keyof DesiredState)[]) {
    if (pending.state[field] === undefined) continue;
    if (!await isCurrent(owner)) return null;
    const active = await identity();
    if (active.key !== owner.key || active.generation !== owner.generation) return null;
    // POST means set true and DELETE means set false on the supported legacy
    // contract. Repeating a partially completed batch never toggles a value.
    const response = await communityFetch(`/api/articles/${encodeURIComponent(pending.id)}/${endpoints[field]}`, {
      method: pending.state[field] ? 'POST' : 'DELETE',
      headers: { Authorization: `Bearer ${active.token}` }, signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return response;
  }
  return new Response(null, { status: 204 });
}

function openDatabase(): Promise<IDBDatabase> {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open('ourss-offline-v1', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('accounts', { keyPath: 'key' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Offline storage is unavailable on this device.'));
  });
  return database;
}

export function offlineScope(origin: string, userId: string): string {
  return JSON.stringify([origin, userId]);
}
async function identity(): Promise<Identity> {
  const { useAuthStore } = await import('../store/useStore');
  const { user, token } = useAuthStore.getState();
  if (!user || !token) throw new Error('Sign in before using downloads.');
  return { key: offlineScope(communityOrigin(), user.id), token, generation };
}
async function isCurrent(expected: Identity): Promise<boolean> {
  try { const active = await identity(); return active.key === expected.key && active.generation === expected.generation; }
  catch { return false; }
}
function changed() { window.dispatchEvent(new Event('ourss-offline-changed')); }

async function updateRecord<T>(key: string, edit: (record: OfflineRecord) => T, expectedGeneration?: number): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('accounts', 'readwrite');
    const store = transaction.objectStore('accounts');
    const request = store.get(key);
    let result: T;
    let failure: unknown;
    request.onsuccess = () => {
      try {
        if (expectedGeneration !== undefined && expectedGeneration !== generation) throw new Error('Your account changed. Please try again.');
        const record = (request.result || { key, downloads: {}, outbox: {} }) as OfflineRecord;
        result = edit(record);
        store.put(record);
      } catch (error) { failure = error; transaction.abort(); }
    };
    transaction.oncomplete = () => { changed(); resolve(result); };
    transaction.onerror = transaction.onabort = () => reject(failure || new Error('Could not save offline data. Your device may be out of space.'));
  });
}
async function readRecord(key: string): Promise<OfflineRecord> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('accounts', 'readwrite');
    const store = transaction.objectStore('accounts');
    const request = store.get(key);
    let record: OfflineRecord;
    request.onsuccess = () => {
      record = request.result || { key, downloads: {}, outbox: {} };
      let expired = false;
      for (const [id, article] of Object.entries(record.downloads)) {
        if (article.downloadedAt < Date.now() - RETENTION_MS) { delete record.downloads[id]; expired = true; }
      }
      if (expired) store.put(record);
    };
    transaction.oncomplete = () => resolve(record);
    transaction.onerror = () => reject(new Error('Could not read offline data.'));
  });
}

function applyState(article: DownloadedArticle, state: DesiredState): DownloadedArticle {
  return { ...article, ...(state.read !== undefined ? { isRead: state.read } : {}), ...(state.liked !== undefined ? { isLiked: state.liked } : {}) };
}

export async function downloadArticle(article: Omit<DownloadedArticle, 'comments' | 'shares' | 'downloadedAt' | 'offlineCopy'>): Promise<void> {
  const owner = await identity();
  // Save article text only, never discussion/user objects or remote executable markup.
  const copy: DownloadedArticle = {
    id: article.id, title: article.title, content: safeHtml(article.content || ''), excerpt: article.excerpt,
    url: article.url, author: article.author, publishedAt: article.publishedAt, isRead: article.isRead,
    isLiked: article.isLiked, feed: { id: article.feed.id, title: article.feed.title },
    _count: { likes: article._count?.likes || 0 }, comments: [], shares: [], downloadedAt: Date.now(), offlineCopy: true,
  };
  // Images remain links; downloads promise text, not third-party media availability.
  await updateRecord(owner.key, record => {
    for (const [id, value] of Object.entries(record.downloads)) if (value.downloadedAt < Date.now() - RETENTION_MS) delete record.downloads[id];
    record.downloads[copy.id] = record.outbox[copy.id] ? applyState(copy, record.outbox[copy.id].state) : copy;
    if (Object.keys(record.downloads).length > MAX_ARTICLES) throw new Error('You have 50 downloaded articles. Remove a download before adding another.');
    if (new Blob([JSON.stringify(record.downloads)]).size > MAX_BYTES) throw new Error('Downloads are limited to 15 MB per account. Remove a download before adding another.');
  }, owner.generation);
}

export async function getDownloadedArticle(id: string, expectedToken?: string): Promise<DownloadedArticle | null> {
  const owner = await identity();
  if (expectedToken && expectedToken !== owner.token) throw new Error('Your session changed. Please try again.');
  const record = await readRecord(owner.key);
  if (!await isCurrent(owner)) return null;
  const article = record.downloads[id];
  return article && article.downloadedAt >= Date.now() - RETENTION_MS ? applyState(article, record.outbox[id]?.state || {}) : null;
}
export async function listDownloads(): Promise<DownloadedArticle[]> {
  const owner = await identity();
  const record = await readRecord(owner.key);
  if (!await isCurrent(owner)) return [];
  return Object.values(record.downloads).filter(article => article.downloadedAt >= Date.now() - RETENTION_MS)
    .map(article => applyState(article, record.outbox[article.id]?.state || {})).sort((a, b) => b.downloadedAt - a.downloadedAt);
}
export async function removeDownload(id: string): Promise<void> {
  const owner = await identity();
  await updateRecord(owner.key, record => { delete record.downloads[id]; }, owner.generation);
}
export async function offlineSummary(): Promise<{ count: number; failed: number; error?: string }> {
  const owner = await identity();
  const record = await readRecord(owner.key);
  if (!await isCurrent(owner)) return { count: 0, failed: 0 };
  const entries = Object.values(record.outbox);
  return { count: entries.length, failed: entries.filter(entry => entry.error).length, error: entries.find(entry => entry.error)?.error };
}

/** Persist before transmission. A replay sets values; it never toggles server state. */
export async function setArticleState(id: string, state: DesiredState, expectedToken?: string): Promise<void> {
  const owner = await identity();
  if (expectedToken && expectedToken !== owner.token) throw new Error('Your session changed. Please try again.');
  const desired = Object.fromEntries(Object.entries(state).filter(([key, value]) => ['read', 'liked'].includes(key) && typeof value === 'boolean')) as DesiredState;
  if (!Object.keys(desired).length) return;
  await updateRecord(owner.key, record => {
    if (!record.outbox[id] && Object.keys(record.outbox).length >= MAX_CHANGES) throw new Error('500 changes are waiting to sync. Connect and retry before making more changes.');
    record.outbox[id] = { id, state: { ...record.outbox[id]?.state, ...desired }, revision: crypto.randomUUID() };
    if (record.downloads[id]) record.downloads[id] = applyState(record.downloads[id], desired);
  }, owner.generation);
  if (navigator.onLine) void syncOfflineChanges().catch(() => { /* The persisted outbox remains visible for retry. */ });
}

export async function syncOfflineChanges(): Promise<void> {
  const owner = await identity();
  if (!navigator.onLine || !await isCurrent(owner)) return;
  if (syncing.has(owner.key)) return syncing.get(owner.key)!;
  const work = (async () => {
    let legacy: boolean | undefined;
    while (await isCurrent(owner) && navigator.onLine) {
      const record = await readRecord(owner.key);
      const pending = Object.values(record.outbox).find(entry => !entry.error || entry.error === OLD_STATE_ERROR);
      if (!pending) break;
      const active = await identity();
      if (active.key !== owner.key || active.generation !== owner.generation) break;
      let response: Response;
      try {
        if (legacy) {
          const result = await sendLegacyState(pending, owner);
          if (!result) break;
          response = result;
        } else {
          response = await communityFetch(`/api/articles/${encodeURIComponent(pending.id)}/state`, {
            method: 'PUT', headers: { Authorization: `Bearer ${active.token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(pending.state), signal: AbortSignal.timeout(15000),
          });
          if ([404, 405, 501].includes(response.status) && !await missingArticle(response)) {
            if (legacy === undefined) legacy = await supportsLegacyState();
            if (!await isCurrent(owner)) break;
            if (legacy) {
              const result = await sendLegacyState(pending, owner);
              if (!result) break;
              response = result;
            }
          }
        }
      } catch { break; }
      if (!await isCurrent(owner)) break;
      if (response.ok) {
        await updateRecord(owner.key, current => {
          // Preserve a newer local choice made while this request was in flight.
          if (current.outbox[pending.id]?.revision === pending.revision) delete current.outbox[pending.id];
        }, owner.generation);
      } else if ([400, 401, 403, 404, 405, 410, 501].includes(response.status)) {
        const unavailable = await missingArticle(response);
        if (!await isCurrent(owner)) break;
        const message = response.status === 401 ? 'Sign in again to sync changes.'
          : unavailable || response.status === 410 ? 'This article is no longer available in your community. Your saved change has been kept.'
          : [404, 405, 501].includes(response.status) ? MISSING_STATE_API
          : 'Your community rejected a change. Your saved change has been kept.';
        await updateRecord(owner.key, current => {
          if (current.outbox[pending.id]?.revision === pending.revision) current.outbox[pending.id].error = message;
        }, owner.generation);
        if (response.status === 401) break;
      } else break; // Rate limit, outage, or server error: retain and retry later.
    }
  })().finally(() => { syncing.delete(owner.key); changed(); });
  syncing.set(owner.key, work);
  return work;
}
export async function retryOfflineChanges(): Promise<void> {
  const owner = await identity();
  await updateRecord(owner.key, record => { for (const entry of Object.values(record.outbox)) delete entry.error; }, owner.generation);
  await syncOfflineChanges();
}
export async function discardPendingChanges(): Promise<void> {
  const owner = await identity();
  await updateRecord(owner.key, record => { record.outbox = {}; }, owner.generation);
}

/** Called synchronously before auth changes; generation invalidates in-flight work immediately. */
export function discardOfflineAccount(origin: string, userId: string): void {
  generation++;
  const key = offlineScope(origin, userId);
  cleanup = cleanup.then(async () => {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('accounts', 'readwrite');
      transaction.objectStore('accounts').delete(key);
      transaction.oncomplete = () => { changed(); resolve(); };
      transaction.onerror = () => reject(new Error('Offline data cleanup failed.'));
    });
  });
}
export const flushOfflineCleanup = () => cleanup;
