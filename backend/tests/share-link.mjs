// Offline-safe integration + unit tests for sharing one-off web links (with or without RSS):
// - Enforces "no posts without a page" (rejects bare text, non-HTTP schemes, clip://, SSRF)
// - Clips a non-RSS page (like bxfoundry.com/bx3d/) under a non-polled `clip://<domain>` feed
// - Clips a page WITH an RSS <link> under its real HTTP(S) feed URL (0 subscriptions, Preview feed ready)
// - Deduplicates repeated URLs across users so everyone lands in one Friends conversation
// - Returns 409 + articleId when the same user shares the same link twice
// - Supports passage comments and replies by other members on clipped articles
// - Supports fallbackTitle when an origin returns HTTP 403/429
// - Isolates `clip://` feeds from /api/discover/popular, /api/search/facets, /api/search, /api/admin/feeds, and /api/feeds/subscribe
// - Demo mode blocks POST /api/social/share-link with 403 DEMO_READ_ONLY
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import https from 'node:https';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { createRequire } from 'node:module';

const root = path.resolve(import.meta.dirname, '../..');
const temp = await mkdtemp(path.join(tmpdir(), 'ourss-share-link-'));
const tempDbUrl = `file:${temp}/test.db`;

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = tempDbUrl;
process.env.JWT_SECRET = 'test-only-secret-that-is-at-least-32-characters';

execFileSync(
  path.join(root, 'node_modules/.bin/prisma'),
  ['migrate', 'deploy', '--schema', 'backend/prisma/schema.prisma'],
  { cwd: root, env: process.env, stdio: 'pipe' }
);

const require = createRequire(import.meta.url);
const { clipExternalLink, normalizeClipUrl, LinkClipError } = require('../dist/services/linkClipService.js');
const { isClipFeedUrl, clipFeedUrlForDomain } = require('../dist/utils/clipFeed.js');
const { demoGuard } = require('../dist/services/demo.js');

const db = new PrismaClient({ datasources: { db: { url: tempDbUrl } } });
let child;
let logs = '';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(baseUrl) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${baseUrl}/api/instance`);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error(`Server did not boot in time.\n${logs}`);
}

const NO_RSS_HTML = `<!doctype html>
<html>
  <head>
    <title>BX3D Engine for NES</title>
    <meta name="description" content="Benj Edwards shows how BX3D uses 8x8 pixel tiles to let Oblo the gnome explore a 3D landscape on the NES." />
    <meta property="og:image" content="https://www.bxfoundry.com/bx3d/bx3d-thumb.jpg" />
    <meta name="author" content="Benj Edwards" />
  </head>
  <body>
    <main>
      <h1>BX3D Engine for NES</h1>
      <p>An experimental 3D scene codec for the 8-bit Nintendo Entertainment System that runs on original hardware with no 3D acceleration.</p>
      <p>Oblo the gnome is a character in a fantasy novel I began writing around 2006 and never finished, based on lore from my MUSH. Each screen frame is composed out of carefully arranged 8x8 pixel tiles stored in CHR ROM so the hardware PPU can render perspective corridors at steady speed.</p>
      <p>The prototype explores how far you can push original 1985 console constraints with modern offline precomputation tools while staying faithful to the real NES cartridge limits and color palettes.</p>
    </main>
  </body>
</html>`;

const WITH_RSS_HTML = `<!doctype html>
<html>
  <head>
    <title>Feed readers have design issues</title>
    <link rel="canonical" href="https://dynomight.net/feed-readers/" />
    <link rel="alternate" type="application/rss+xml" title="Dynomight" href="/feed.xml" />
    <meta name="description" content="Why feed readers feel like chores and how better design could fix them." />
  </head>
  <body>
    <article>
      <h1>Feed readers have design issues</h1>
      <p>Blogs sit at the sweet spot between short social snippets and formal papers, yet most people bounce off classic feed readers because unread counts turn leisure reading into an ever-growing list of chores.</p>
      <p>Replacing unread counters with calm recency signals and sensible subscription levels changes how opening a reader feels after a week away from the computer, turning dread back into a menu of good options.</p>
    </article>
  </body>
</html>`;

function installMockTransport(routes) {
  const origLookup = dns.lookup;
  const origHttpsRequest = https.request;
  dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
  https.request = (urlOrOpts, maybeOpts, maybeCb) => {
    const callback = typeof maybeOpts === 'function' ? maybeOpts : maybeCb;
    const urlObj = urlOrOpts instanceof URL ? urlOrOpts : typeof urlOrOpts === 'string' ? new URL(urlOrOpts) : null;
    const opts = typeof maybeOpts === 'function' ? urlOrOpts : maybeOpts || {};
    const req = new EventEmitter();
    req.setTimeout = () => req;
    req.destroy = (err) => {
      if (err) req.emit('error', err);
      req.emit('close');
      return req;
    };
    req.end = () => {
      const host = String(urlObj?.hostname || opts?.headers?.Host || opts?.hostname || '').toLowerCase();
      const reqPath = String((urlObj ? `${urlObj.pathname}${urlObj.search}` : opts?.path) || '/');
      const key = `${host}${reqPath}`;
      const match = routes[key] || routes[host];
      const status = match ? match.status : 404;
      const body = match ? match.body : 'Not found';
      const headers = match?.headers || { 'content-type': 'text/html; charset=utf-8' };

      const res = new PassThrough();
      res.statusCode = status;
      res.statusMessage = status === 200 ? 'OK' : 'Error';
      res.headers = headers;
      process.nextTick(() => {
        callback(res);
        res.end(body);
        res.on('end', () => req.emit('close'));
      });
    };
    return req;
  };
  return () => {
    dns.lookup = origLookup;
    https.request = origHttpsRequest;
  };
}

try {
  // ── 1. URL validation & "no posts without a page" guardrails ─────────────
  {
    assert.throws(() => normalizeClipUrl(''), /valid web address/i);
    assert.throws(() => normalizeClipUrl('just a hot take without a link'), /valid web address/i);
    assert.throws(() => normalizeClipUrl('clip://bxfoundry.com'), /HTTP\(S\)/i);
    assert.throws(() => normalizeClipUrl('javascript:alert(1)'), /HTTP\(S\)/i);
    assert.throws(() => normalizeClipUrl('localhost/secret'), /domain name/i);

    const bare = normalizeClipUrl('bxfoundry.com/bx3d/#section');
    assert.equal(bare.normalizedUrl, 'https://bxfoundry.com/bx3d/');
    assert.equal(bare.domain, 'bxfoundry.com');
    assert.equal(isClipFeedUrl(clipFeedUrlForDomain(bare.domain)), true);
    assert.equal(isClipFeedUrl('https://dynomight.net/feed.xml'), false);
  }

  // Seed two users (one admin) + one regular RSS feed
  const passwordHash = await bcrypt.hash('TestPass123!', 4);
  const jay = await db.user.create({
    data: {
      username: 'jay',
      email: 'jay@example.test',
      password: passwordHash,
      displayName: 'Jay',
      role: 'admin',
      isAdmin: true,
      hasSeenWelcomeTour: true,
    },
  });
  const sarah = await db.user.create({
    data: {
      username: 'sarah',
      email: 'sarah@example.test',
      password: passwordHash,
      displayName: 'Sarah',
      role: 'user',
      isAdmin: false,
      hasSeenWelcomeTour: true,
    },
  });
  const normalFeed = await db.feed.create({
    data: {
      url: 'https://feeds.example.invalid/bench.xml',
      title: 'Bench Notes',
      siteUrl: 'https://bench.example.invalid/',
    },
  });
  await db.subscription.create({ data: { userId: jay.id, feedId: normalFeed.id } });

  // ── 2. Service-level clipping with mocked HTTPS transport ────────────────
  let clippedNonRssArticleId;
  let clippedRssArticleId;
  let blockedArticleId;
  {
    const restore = installMockTransport({
      'www.bxfoundry.com/bx3d/': { status: 200, body: NO_RSS_HTML },
      'www.bxfoundry.com/bx3d': { status: 200, body: NO_RSS_HTML },
      'dynomight.net/feed-readers/': { status: 200, body: WITH_RSS_HTML },
      'walled.example.com/essay-default': { status: 403, body: 'Forbidden' },
      'walled.example.com/essay': { status: 403, body: 'Forbidden' },
    });
    try {
      // 2a. Non-RSS page → clip://bxfoundry.com feed + full extracted article + og:image
      const nonRss = await clipExternalLink(jay.id, 'https://www.bxfoundry.com/bx3d/');
      assert.equal(nonRss.created, true);
      assert.equal(nonRss.hasRss, false);
      assert.equal(nonRss.domain, 'bxfoundry.com');
      assert.equal(nonRss.article.feed.url, 'clip://bxfoundry.com');
      assert.equal(nonRss.article.feed.title, 'bxfoundry.com');
      assert.equal(nonRss.article.title, 'BX3D Engine for NES');
      assert.equal(nonRss.article.author, 'Benj Edwards');
      assert.equal(nonRss.article.imageUrl, 'https://www.bxfoundry.com/bx3d/bx3d-thumb.jpg');
      assert.match(nonRss.article.content, /8x8 pixel tiles/);
      clippedNonRssArticleId = nonRss.article.id;

      // 2b. Re-clipping the same URL (without trailing slash) reuses the exact same Article
      const deduped = await clipExternalLink(sarah.id, 'https://www.bxfoundry.com/bx3d');
      assert.equal(deduped.created, false);
      assert.equal(deduped.article.id, clippedNonRssArticleId);

      // 2c. Page WITH an RSS <link> attaches to the real HTTP(S) feed URL with 0 subscriptions
      const withRss = await clipExternalLink(jay.id, 'https://dynomight.net/feed-readers/');
      assert.equal(withRss.created, true);
      assert.equal(withRss.hasRss, true);
      assert.equal(withRss.feedUrl, 'https://dynomight.net/feed.xml');
      assert.equal(withRss.article.feed.url, 'https://dynomight.net/feed.xml');
      assert.equal(isClipFeedUrl(withRss.article.feed.url), false);
      const subCount = await db.subscription.count({ where: { feedId: withRss.article.feedId } });
      assert.equal(subCount, 0, 'Clipping an RSS-backed page should not force-subscribe anyone');
      clippedRssArticleId = withRss.article.id;

      // 2d. Origin 403 degrades gracefully to a link-only clip (with domain+path or fallbackTitle)
      const walledDefault = await clipExternalLink(jay.id, 'https://walled.example.com/essay-default');
      assert.equal(walledDefault.created, true);
      assert.equal(walledDefault.readerUnavailable, true);
      assert.equal(walledDefault.article.title, 'walled.example.com/essay-default');
      assert.equal(walledDefault.article.content, '');
      const fallback = await clipExternalLink(jay.id, 'https://walled.example.com/essay', {
        fallbackTitle: 'Cloudflare-gated essay',
      });
      assert.equal(fallback.created, true);
      assert.equal(fallback.readerUnavailable, true);
      assert.equal(fallback.article.title, 'Cloudflare-gated essay');
      assert.equal(fallback.article.content, '');
      assert.equal(fallback.article.feed.url, 'clip://walled.example.com');
      blockedArticleId = fallback.article.id;
    } finally {
      restore();
    }
  }

  // ── 3. Live HTTP API verification (routes, permissions, isolation, dedupe) ──
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['backend/dist/index.js'], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'test',
      DATABASE_URL: tempDbUrl,
      JWT_SECRET: process.env.JWT_SECRET,
      FRONTEND_URL: baseUrl,
      HOSTED_MODE: 'true',
      DISABLE_FEED_POLLER: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', d => { logs += d.toString(); });
  child.stderr.on('data', d => { logs += d.toString(); });
  await waitForHealth(baseUrl);

  async function api(method, urlPath, { token, body } = {}) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* plain text */ }
    return { status: res.status, json, text };
  }

  const jayLogin = await api('POST', '/api/auth/login', { body: { usernameOrEmail: 'jay', password: 'TestPass123!' } });
  const sarahLogin = await api('POST', '/api/auth/login', { body: { usernameOrEmail: 'sarah', password: 'TestPass123!' } });
  assert.equal(jayLogin.status, 200);
  assert.equal(sarahLogin.status, 200);
  const jayToken = jayLogin.json.token;
  const sarahToken = sarahLogin.json.token;

  // 3a. Rejects bare text / non-URL / SSRF / clip:// on /api/social/share-link
  {
    const bareText = await api('POST', '/api/social/share-link', {
      token: jayToken,
      body: { url: 'just posting a thought', note: 'hello' },
    });
    assert.equal(bareText.status, 400);

    const clipScheme = await api('POST', '/api/social/share-link', {
      token: jayToken,
      body: { url: 'clip://bxfoundry.com' },
    });
    assert.equal(clipScheme.status, 400);

    const ssrf = await api('POST', '/api/social/share-link', {
      token: jayToken,
      body: { url: 'http://127.0.0.1:8080/internal' },
    });
    assert.ok(ssrf.status >= 400 && ssrf.status < 500, `Expected 4xx for SSRF, got ${ssrf.status}`);

    // Subscribing to a synthetic clip:// feed must also be rejected
    const subClip = await api('POST', '/api/feeds/subscribe', {
      token: jayToken,
      body: { url: 'clip://bxfoundry.com' },
    });
    assert.equal(subClip.status, 400);
  }

  // 3b. Share the pre-clipped bxfoundry URL via POST /api/social/share-link (hits URL fast-path cleanly)
  {
    const firstShare = await api('POST', '/api/social/share-link', {
      token: jayToken,
      body: {
        url: 'https://www.bxfoundry.com/bx3d/',
        note: 'Wild NES 3D engine @sarah',
        mentions: ['sarah'],
        isPublic: false,
      },
    });
    assert.equal(firstShare.status, 201, `Expected 201, got ${firstShare.status}: ${firstShare.text}`);
    assert.equal(firstShare.json.article.id, clippedNonRssArticleId);
    assert.equal(firstShare.json.article.feed.url, 'clip://bxfoundry.com');
    assert.equal(firstShare.json.clipped.hasRss, false);

    // Same user sharing again returns 409 + articleId
    const dupShare = await api('POST', '/api/social/share-link', {
      token: jayToken,
      body: { url: 'https://www.bxfoundry.com/bx3d' },
    });
    assert.equal(dupShare.status, 409);
    assert.equal(dupShare.json.articleId, clippedNonRssArticleId);

    // Second user sees it in /api/social/conversations with feed.url intact
    const convs = await api('GET', '/api/social/conversations?limit=20&offset=0', { token: sarahToken });
    assert.equal(convs.status, 200);
    const row = convs.json.find(c => c.article.id === clippedNonRssArticleId);
    assert.ok(row, 'Clipped share must appear in Friends conversations');
    assert.equal(row.article.feed.url, 'clip://bxfoundry.com');
    assert.equal(row.article.feed.title, 'bxfoundry.com');
    assert.equal(row.latest.kind, 'share');
    assert.equal(row.latest.text, 'Wild NES 3D engine @sarah');

    // Second user can open the clipped article and post a passage comment!
    const detail = await api('GET', `/api/articles/${clippedNonRssArticleId}`, { token: sarahToken });
    assert.equal(detail.status, 200);
    assert.equal(detail.json.title, 'BX3D Engine for NES');
    assert.equal(detail.json.feed.url, 'clip://bxfoundry.com');

    const commentRes = await api('POST', '/api/comments', {
      token: sarahToken,
      body: {
        articleId: clippedNonRssArticleId,
        quote: '8x8 pixel tiles stored in CHR ROM',
        content: 'This tile trick is wild.',
      },
    });
    assert.equal(commentRes.status, 201);

    // Friends conversation now surfaces Sarah's passage comment on the clipped link
    const convsAfter = await api('GET', '/api/social/conversations?limit=20&offset=0', { token: jayToken });
    const rowAfter = convsAfter.json.find(c => c.article.id === clippedNonRssArticleId);
    assert.equal(rowAfter.latest.kind, 'comment');
    assert.equal(rowAfter.latest.quote, '8x8 pixel tiles stored in CHR ROM');

    // Second user sharing the same URL joins the same article (no duplicate!)
    const sarahShare = await api('POST', '/api/social/share-link', {
      token: sarahToken,
      body: { url: 'https://www.bxfoundry.com/bx3d/' },
    });
    assert.equal(sarahShare.status, 201);
    assert.equal(sarahShare.json.article.id, clippedNonRssArticleId);

    // Sharing the RSS-backed clipped URL preserves its real RSS feed URL
    const rssShare = await api('POST', '/api/social/share-link', {
      token: jayToken,
      body: { url: 'https://dynomight.net/feed-readers/' },
    });
    assert.equal(rssShare.status, 201);
    assert.equal(rssShare.json.article.id, clippedRssArticleId);
    assert.equal(rssShare.json.article.feed.url, 'https://dynomight.net/feed.xml');
    assert.equal(rssShare.json.clipped.hasRss, true);

    // 3b-ii. Individual share permalinks (/api/social/s/:id, PATCH /api/social/share/:id, OG HTML /s/:id)
    const shareId = firstShare.json.id;

    // Conversations exposes shareId + shareIsPublic
    const convWithPerm = await api('GET', '/api/social/conversations?limit=20&offset=0', { token: jayToken });
    const bxConv = convWithPerm.json.find(c => c.article.id === clippedNonRssArticleId);
    assert.equal(bxConv.shareId, shareId);
    assert.equal(bxConv.shareIsPublic, false);

    // Private share: logged-out API returns 403 MEMBERS_ONLY without leaking title/note
    const anonPrivateApi = await api('GET', `/api/social/s/${shareId}`);
    assert.equal(anonPrivateApi.status, 403);
    assert.equal(anonPrivateApi.json.code, 'MEMBERS_ONLY');
    assert.equal(anonPrivateApi.text.includes('BX3D'), false, 'Private 403 must not leak title');
    assert.equal(anonPrivateApi.text.includes('Wild NES'), false, 'Private 403 must not leak note');

    // Private share: server-side HTML /s/:id must NOT leak title/note in OG tags
    const anonPrivateHtml = await fetch(`${baseUrl}/s/${shareId}`).then(r => r.text());
    assert.equal(anonPrivateHtml.includes('BX3D Engine for NES'), false, 'Private /s/:id HTML must not leak title');
    assert.equal(anonPrivateHtml.includes('Wild NES'), false, 'Private /s/:id HTML must not leak note');
    assert.match(anonPrivateHtml, /og:title.*Shared on/i);

    // Private share: signed-in member CAN fetch /api/social/s/:id
    const memberPrivateApi = await api('GET', `/api/social/s/${shareId}`, { token: sarahToken });
    assert.equal(memberPrivateApi.status, 200);
    assert.equal(memberPrivateApi.json.article.id, clippedNonRssArticleId);
    assert.equal(memberPrivateApi.json.isPublic, false);

    // Visibility toggle: non-owner is forbidden, owner succeeds
    const nonOwnerPatch = await api('PATCH', `/api/social/share/${shareId}`, {
      token: sarahToken,
      body: { isPublic: true },
    });
    assert.equal(nonOwnerPatch.status, 403);

    const ownerPatch = await api('PATCH', `/api/social/share/${shareId}`, {
      token: jayToken,
      body: { isPublic: true },
    });
    assert.equal(ownerPatch.status, 200);
    assert.equal(ownerPatch.json.isPublic, true);

    // Public share: logged-out API returns 200 with note + metadata (never private comments or full body)
    const anonPublicApi = await api('GET', `/api/social/s/${shareId}`);
    assert.equal(anonPublicApi.status, 200);
    assert.equal(anonPublicApi.json.isPublic, true);
    assert.equal(anonPublicApi.json.note, 'Wild NES 3D engine @sarah');
    assert.equal(anonPublicApi.json.article.title, 'BX3D Engine for NES');
    assert.equal(anonPublicApi.json.article.content, undefined, 'Public permalink API must not dump full copyrighted body');
    assert.equal(anonPublicApi.json.comments, undefined, 'Public permalink API must not expose private community comments');

    // Public share: server-side HTML /s/:id injects rich Open Graph preview tags
    const anonPublicHtml = await fetch(`${baseUrl}/s/${shareId}`).then(r => r.text());
    assert.match(anonPublicHtml, /og:title" content="BX3D Engine for NES — Jay on /);
    assert.match(anonPublicHtml, /og:description" content="Wild NES 3D engine @sarah"/);
    assert.match(anonPublicHtml, /og:image" content="https:\/\/www\.bxfoundry\.com\/bx3d\/bx3d-thumb\.jpg"/);
    assert.match(anonPublicHtml, /twitter:card" content="summary_large_image"/);
  }

  // 3c. Isolation: clip:// feeds MUST NOT leak into Discover, Search facets, Search local feeds, or Admin feeds
  {
    const popular = await api('GET', '/api/discover/popular', { token: jayToken });
    assert.equal(popular.status, 200);
    assert.equal(
      (popular.json.feeds || []).some(f => isClipFeedUrl(f.url)),
      false,
      'clip:// feeds must not appear in /api/discover/popular'
    );

    const facets = await api('GET', '/api/search/facets', { token: jayToken });
    assert.equal(facets.status, 200);
    assert.equal(
      (facets.json.feeds || []).some(f => isClipFeedUrl(f.url)),
      false,
      'clip:// feeds must not appear in /api/search/facets'
    );

    const searchRes = await api('GET', '/api/search?q=bxfoundry', { token: jayToken });
    assert.equal(searchRes.status, 200);
    assert.equal(
      (searchRes.json.feeds || []).some(f => isClipFeedUrl(f.url)),
      false,
      'clip:// feeds must not appear in /api/search local feeds'
    );

    const adminFeeds = await api('GET', '/api/admin/feeds', { token: jayToken });
    assert.equal(adminFeeds.status, 200);
    assert.equal(
      (adminFeeds.json.feeds || []).some(f => isClipFeedUrl(f.url)),
      false,
      'clip:// feeds must not appear in /api/admin/feeds'
    );

    // Clipped article does NOT pollute Jay's Today unread RSS inbox
    const todayArticles = await api('GET', '/api/articles?unread=true&bucket=today', { token: jayToken });
    assert.equal(todayArticles.status, 200);
    assert.equal(
      (todayArticles.json.articles || []).some(a => a.id === clippedNonRssArticleId || a.id === blockedArticleId),
      false,
      'Clipped links must not pollute Today RSS inbox'
    );
  }

  // 3d. Demo mode blocks POST /api/social/share-link
  {
    let demoStatus = null;
    let demoBody = null;
    let nextCalled = false;
    demoGuard(
      { method: 'POST', path: '/social/share-link' },
      {
        status(code) {
          demoStatus = code;
          return {
            json(payload) { demoBody = payload; },
            send() {},
          };
        },
      },
      () => { nextCalled = true; }
    );
    assert.equal(nextCalled, false);
    assert.equal(demoStatus, 403);
    assert.equal(demoBody?.code, 'DEMO_READ_ONLY');
  }

  console.log('✓ All share-link tests passed');
} finally {
  if (child && !child.killed) {
    child.kill('SIGTERM');
    await new Promise(r => setTimeout(r, 300));
  }
  await db.$disconnect();
  await rm(temp, { recursive: true, force: true });
}
