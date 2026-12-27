const test = require('node:test');
const assert = require('node:assert/strict');
const dns = require('node:dns/promises');
const http = require('node:http');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { gzipSync } = require('node:zlib');
const { isPublicAddress, resolvePublicUrl, safeFetch } = require('../dist/utils/safeFetch');

test('rejects private, link-local, reserved, mapped and transition IP destinations', async () => {
  for (const ip of ['0.0.0.0', '10.2.3.4', '127.0.0.1', '169.254.169.254', '172.16.0.1', '192.168.1.1', '100.64.0.1', '192.0.2.1', '198.18.0.1', '224.1.1.1', '255.255.255.255', '::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', 'fc00::1', 'fe80::1', '2001:db8::1', '2002:7f00:1::', '64:ff9b::7f00:1']) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ['1.1.1.1', '8.8.8.8', '2606:4700::1111', '2001:4860:4860::8888']) assert.equal(isPublicAddress(ip), true, ip);
  for (const url of ['file:///etc/passwd', 'ftp://example.org/x', 'http://127.1/', 'http://2130706433/', 'http://0x7f000001/', 'http://[::1]/', 'https://user:password@example.org', 'https://example.org:8080', 'http://metadata.internal', 'http://example.org\\@127.0.0.1']) await assert.rejects(resolvePublicUrl(url), undefined, url);
});

test('mixed public/private DNS answers fail closed', async t => {
  t.mock.method(dns, 'lookup', async () => [{ address: '1.1.1.1', family: 4 }, { address: '127.0.0.1', family: 4 }]);
  await assert.rejects(resolvePublicUrl('https://mixed.example/'), /Private or reserved/);
});

function fakeTransport(t, reply, resolver = async () => [{ address: '1.1.1.1', family: 4 }]) {
  const calls = [];
  t.mock.method(dns, 'lookup', resolver);
  t.mock.method(http, 'request', (url, options, callback) => {
    calls.push({ url, options });
    const req = new EventEmitter();
    req.destroy = error => { if (error) req.emit('error', error); req.emit('close'); };
    req.end = () => process.nextTick(() => {
      const result = reply(url, calls.length);
      const res = new PassThrough();
      res.statusCode = result.status ?? 200;
      res.statusMessage = 'OK';
      res.headers = result.headers ?? {};
      callback(res);
      res.end(result.body ?? 'feed');
      res.on('end', () => req.emit('close'));
    });
    return req;
  });
  return calls;
}

test('pins validated DNS address, retains original Host and strips credential headers', async t => {
  const calls = fakeTransport(t, () => ({ body: '<rss />' }));
  const response = await safeFetch('http://public.example/feed', { headers: { Authorization: 'secret', Cookie: 'secret', Host: 'localhost' } });
  assert.equal(await response.text(), '<rss />');
  assert.equal(calls[0].url.hostname, 'public.example');
  assert.equal(calls[0].options.agent, false);
  const pinned = await new Promise(resolve => calls[0].options.lookup('public.example', {}, (_error, address, family) => resolve([address, family])));
  assert.deepEqual(pinned, ['1.1.1.1', 4]);
  assert.deepEqual(calls[0].options.headers, { 'Accept-Encoding': 'identity' });
});

test('revalidates redirects before opening a private destination', async t => {
  const calls = fakeTransport(t, () => ({ status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }));
  await assert.rejects(safeFetch('http://public.example/feed'), /Private or reserved/);
  assert.equal(calls.length, 1);
});

test('bounds redirect loops', async t => {
  const calls = fakeTransport(t, () => ({ status: 302, headers: { location: '/again' } }));
  await assert.rejects(safeFetch('http://public.example/feed'), /Too many redirects/);
  assert.equal(calls.length, 6);
});

test('bounds both streamed bytes and decompressed output', async t => {
  fakeTransport(t, () => ({ body: Buffer.alloc(1024) }));
  await assert.rejects(safeFetch('http://public.example/feed', { maxBytes: 512 }), /size limit/);
  t.mock.restoreAll();
  fakeTransport(t, () => ({ body: gzipSync(Buffer.alloc(10000)), headers: { 'content-encoding': 'gzip' } }));
  await assert.rejects(safeFetch('http://public.example/feed', { maxBytes: 512 }));
});

test('HEAD tolerates encoding headers without a body', async t => {
  fakeTransport(t, () => ({ body: '', headers: { 'content-encoding': 'gzip' } }));
  const response = await safeFetch('http://public.example/favicon.ico', { method: 'HEAD' });
  assert.equal(response.ok, true);
  assert.equal(await response.text(), '');
});

test('bounds DNS lookup and stalled requests with a total deadline', async t => {
  t.mock.method(dns, 'lookup', () => new Promise(() => {}));
  await assert.rejects(safeFetch('http://slow.example/feed', { timeoutMs: 10 }), /timed out/);
  t.mock.restoreAll();
  t.mock.method(dns, 'lookup', async () => [{ address: '1.1.1.1', family: 4 }]);
  t.mock.method(http, 'request', () => {
    const req = new EventEmitter();
    req.end = () => {};
    req.destroy = error => { req.emit('error', error); req.emit('close'); };
    return req;
  });
  await assert.rejects(safeFetch('http://slow.example/feed', { timeoutMs: 10 }), /timed out/);
});

test('RSS parsing does not resolve external XML entities', async t => {
  let requests = 0;
  t.mock.method(http, 'request', () => { requests++; throw new Error('Unexpected XML network request'); });
  const Parser = require('rss-parser');
  const xml = '<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY xxe SYSTEM "http://169.254.169.254/latest/meta-data/">]><rss version="2.0"><channel><title>&xxe;</title><link>https://example.org</link><description>Test</description></channel></rss>';
  await assert.rejects(new Parser().parseString(xml), /Invalid character entity/);
  assert.equal(requests, 0);
});

test('HTTPS downgrade redirects are rejected by default and upgraded to HTTPS when opted in', async t => {
  t.mock.method(dns, 'lookup', async () => [{ address: '1.1.1.1', family: 4 }]);
  const httpsCalls = [];
  t.mock.method(https, 'request', (url, options, callback) => {
    httpsCalls.push(url.toString());
    const req = new EventEmitter();
    req.destroy = error => { if (error) req.emit('error', error); req.emit('close'); };
    req.end = () => process.nextTick(() => {
      const res = new PassThrough();
      if (url.toString() === 'https://feeds.example/old') {
        res.statusCode = 302;
        res.statusMessage = 'Found';
        res.headers = { location: 'http://feeds.example/new' };
        callback(res);
        res.end('');
      } else if (url.toString() === 'https://feeds.example/self') {
        res.statusCode = 302;
        res.statusMessage = 'Found';
        res.headers = { location: 'http://feeds.example/self' };
        callback(res);
        res.end('');
      } else {
        res.statusCode = 200;
        res.statusMessage = 'OK';
        res.headers = {};
        callback(res);
        res.end('<rss />');
      }
      res.on('end', () => req.emit('close'));
    });
    return req;
  });

  // Default behavior still rejects HTTPS -> HTTP downgrade
  await assert.rejects(safeFetch('https://feeds.example/old'), /HTTPS downgrade redirect rejected/);

  // Public feed fetches upgrade the redirect target to HTTPS instead of downgrading
  httpsCalls.length = 0;
  const upgraded = await safeFetch('https://feeds.example/old', { upgradeHttpDowngrade: true });
  assert.equal(await upgraded.text(), '<rss />');
  assert.deepEqual(httpsCalls, ['https://feeds.example/old', 'https://feeds.example/new']);

  // Upgrading to the exact same URL (self-loop) is still rejected
  await assert.rejects(
    safeFetch('https://feeds.example/self', { upgradeHttpDowngrade: true }),
    /HTTPS downgrade redirect rejected/
  );
});
