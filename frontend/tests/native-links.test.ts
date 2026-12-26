import assert from 'node:assert/strict';
import test from 'node:test';
import { makeNativeLink, parseNativeLink } from '../src/lib/native';

test('community invitation and article links round-trip', () => {
  for (const path of ['/read', '/article/123-abc', '/post/a_b', '/s/share-42', '/u/reader', '/register?invite=INVITE-123']) {
    assert.deepEqual(parseNativeLink(makeNativeLink('https://reading.example.org', path)), {
      origin: 'https://reading.example.org', path,
    });
    assert.deepEqual(parseNativeLink(`https://reading.example.org${path}`), {
      origin: 'https://reading.example.org', path,
    });
  }
});

test('rejects credential-bearing, executable, foreign and traversal destinations', () => {
  const invalid = [
    'http://reading.example.org/article/123',
    'https://user:password@reading.example.org/article/123',
    'https://reading.example.org/settings',
    'https://reading.example.org/article/../settings',
    'https://reading.example.org/article/abc?token=secret',
    'https://reading.example.org/article/abc#script',
    'ourss://evil?community=https://reading.example.org',
    'ourss://open?community=http://reading.example.org',
    'ourss://open?community=https://user:password@reading.example.org',
    'ourss://open?community=https://reading.example.org&community=https://evil.example',
    'ourss://open?community=https://reading.example.org&token=secret',
    'ourss://open?community=https://reading.example.org&path=/settings',
    'ourss://open?community=https://reading.example.org&path=//evil.example',
    'ourss://open?community=https://reading.example.org&path=/article/../settings',
    'ourss://open?community=https://reading.example.org&path=/article/%2e%2e/settings',
    'ourss://open?community=https://reading.example.org&path=/article/abc?token=secret',
    'ourss://open?community=https://reading.example.org&path=/register?invite=x%26redirect=https://evil.example',
    'ourss://open?community=https://reading.example.org&path=javascript:alert(1)',
    'ourss://open?community=https://reading.example.org#script',
  ];
  for (const link of invalid) assert.throws(() => parseNativeLink(link), undefined, link);
});
