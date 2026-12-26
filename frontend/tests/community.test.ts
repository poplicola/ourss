import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCommunityOrigin, communityApiUrl, communityStorageKey, communityFetch, discoverCommunity, communityAssetUrl, selectedCommunity } from '../src/lib/community.ts';

const values = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) } });
const browserWindow = { location: { origin: 'https://web.example' }, Capacitor: { isNativePlatform: () => false } };
Object.defineProperty(globalThis, 'window', { value: browserWindow });

function native(origin: string) {
  browserWindow.Capacitor.isNativePlatform = () => true;
  values.set('ourss-community-v1', JSON.stringify({ origin, name: 'Reading group' }));
}

test('normalizes domains and rejects credentials, insecure protocols, paths and query fragments', () => {
  assert.equal(normalizeCommunityOrigin(' Reading.Example:443 '), 'https://reading.example');
  assert.equal(normalizeCommunityOrigin('https://reading.example/'), 'https://reading.example');
  for (const invalid of ['http://reading.example', 'javascript://reading.example', 'https://user:pass@reading.example', 'https://reading.example/api', 'https://reading.example?next=evil', 'https://reading.example/#token', '//evil.example', 'http://localhost:3000']) {
    assert.throws(() => normalizeCommunityOrigin(invalid), invalid);
  }
  assert.equal(normalizeCommunityOrigin('http://localhost:3000', true), 'http://localhost:3000');
  assert.throws(() => normalizeCommunityOrigin('http://192.168.1.10', true));
});

test('browser uses its own origin even when native selection is present', () => {
  values.set('ourss-community-v1', JSON.stringify({ origin: 'https://other.example', name: 'Other' }));
  browserWindow.Capacitor.isNativePlatform = () => false;
  assert.equal(selectedCommunity(), null);
  assert.equal(communityApiUrl('/api/auth/login'), 'https://web.example/api/auth/login');
  assert.equal(communityStorageKey('ourss-auth'), 'ourss-auth');
});

test('native transport and auth namespaces isolate communities', () => {
  native('https://first.example');
  const firstKey = communityStorageKey('ourss-auth');
  assert.equal(communityApiUrl('/api/articles?limit=20'), 'https://first.example/api/articles?limit=20');
  native('https://second.example');
  assert.notEqual(communityStorageKey('ourss-auth'), firstKey);
  assert.equal(communityAssetUrl('/uploads/avatar.png'), 'https://second.example/uploads/avatar.png');
  assert.equal(communityAssetUrl('javascript:alert(1)'), undefined);
  for (const path of ['https://evil.example/api', '//evil.example/api', '/api/../outside', '/api/../../outside']) assert.throws(() => communityApiUrl(path));
});

test('native fails closed without a valid selected origin', () => {
  native('http://insecure.example');
  assert.equal(selectedCommunity(), null);
  assert.throws(() => communityApiUrl('/api/auth/login'));
});

test('transport forbids credential forwarding redirects and cookies', async () => {
  native('https://first.example');
  const previous = globalThis.fetch;
  let destination: unknown;
  let options: RequestInit | undefined;
  globalThis.fetch = async (input, init) => { destination = input; options = init; return new Response('{}'); };
  try {
    await communityFetch('/api/articles', { headers: { Authorization: 'Bearer test' }, credentials: 'include', redirect: 'follow' });
    assert.equal(destination, 'https://first.example/api/articles');
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'error');
  } finally { globalThis.fetch = previous; }
});

test('discovery is unauthenticated and rejects incompatible API versions', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).has('Authorization'), false);
    return Response.json({ name: 'Community', allowRegistration: false, apiVersions: ['2'] });
  };
  try { await assert.rejects(() => discoverCommunity('community.example'), /compatible/); }
  finally { globalThis.fetch = previous; }
});


test('native discovery rejects missing deletion, moderation, or configured policy support', async () => {
  native('https://first.example');
  const previous = globalThis.fetch;
  const valid = { name: 'Community', allowRegistration: true, apiVersions: ['1'], capabilities: ['moderation', 'account-deletion'], mobileSafetyConfigured: true };
  try {
    for (const data of [{ name: 'Legacy', allowRegistration: true }, { ...valid, capabilities: ['moderation'] }, { ...valid, mobileSafetyConfigured: false }]) {
      globalThis.fetch = async () => Response.json(data);
      await assert.rejects(() => discoverCommunity('community.example'), /published privacy/);
    }
    globalThis.fetch = async () => Response.json(valid);
    assert.equal((await discoverCommunity('community.example')).mobileSafetyConfigured, true);
  } finally { globalThis.fetch = previous; }
});
