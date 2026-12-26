// Comprehensive tests for rich discovery, FTS5 search, query parser, footnotes,
// platform adapters, indie directory, saved lenses, and subscription cadence.
// Runs against a disposable SQLite DB + spawned backend/dist/index.js process.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import { once } from 'node:events';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { createRequire } from 'node:module';

const root = path.resolve(import.meta.dirname, '../..');
const temp = await mkdtemp(path.join(tmpdir(), 'ourss-rich-discovery-'));
const tempDbUrl = `file:${temp}/test.db`;

// Set isolated disposable env before importing services that read config/env
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = tempDbUrl;
process.env.JWT_SECRET = 'test-only-secret-that-is-at-least-32-characters';

execFileSync(
  path.join(root, 'node_modules/.bin/prisma'),
  ['migrate', 'deploy', '--schema', 'backend/prisma/schema.prisma'],
  { cwd: root, env: process.env, stdio: 'pipe' }
);

const require = createRequire(import.meta.url);
const {
  parseRichQuery,
  hasDiscoveryIntent,
  buildSafeFtsQuery,
  buildSafeFtsTerm,
} = require('../dist/utils/queryParser.js');
const {
  indieDirectory,
  searchIndieDirectory,
  findDirectoryEntryByDomain,
  getDirectoryTopics,
} = require('../dist/data/indieDirectory.js');
const {
  computeCadenceLabel,
  resolvePlatformFeed,
} = require('../dist/services/discoveryService.js');

// ── 1. Unit tests: Query Parser & Safe FTS5 Builder ─────────────────────────
{
  const q1 = parseRichQuery('"repair cafe" -feed:"Kiln Diary" has:comments');
  assert.equal(q1.terms.length, 1);
  assert.deepEqual(q1.terms[0], { value: 'repair cafe', phrase: true, negated: false });
  assert.equal(q1.internalFilters.length, 2);
  assert.deepEqual(q1.internalFilters[0], { key: 'feed', value: 'Kiln Diary', quoted: true, negated: true });
  assert.deepEqual(q1.internalFilters[1], { key: 'has', value: 'comments', quoted: false, negated: false });
  assert.equal(q1.hasNegation, true);
  assert.equal(q1.ftsQuery, '"repair cafe"');
  assert.equal(hasDiscoveryIntent(q1), false);

  const q2 = parseRichQuery('(kiln OR celadon) -ash from:maya in:archive');
  assert.equal(q2.hasOr, true);
  assert.equal(q2.hasGrouping, true);
  assert.equal(q2.hasNegation, true);
  assert.equal(q2.ftsQuery, '("kiln"* OR "celadon"*)');

  const q3 = parseRichQuery('find:design');
  assert.equal(hasDiscoveryIntent(q3), true);
  assert.equal(q3.discoveryFilters[0].key, 'find');
  assert.equal(q3.discoveryFilters[0].value, 'design');

  const q4 = parseRichQuery('https://craigmod.com/index.xml');
  assert.equal(hasDiscoveryIntent(q4), true);
  assert.equal(q4.bareUrls[0], 'https://craigmod.com/index.xml');

  assert.equal(hasDiscoveryIntent(parseRichQuery('craigmod.com')), true);
  assert.equal(hasDiscoveryIntent(parseRichQuery('@simon@fedi.simonwillison.net')), true);

  // Adversarial / malformed FTS5 inputs must never emit unsafe syntax
  for (const evil of [
    '((( "" --- *** :::',
    'AND OR NOT NEAR',
    '"unclosed quote with : * ^ (',
    '---',
    '!!!???///\\\\\\',
    'foo:::bar***',
  ]) {
    const parsed = parseRichQuery(evil);
    const fts = buildSafeFtsQuery(parsed);
    if (fts !== null) {
      assert.doesNotMatch(fts, /[\^:?\\!]/, `Unsafe char leaked into FTS query for: ${evil}`);
    }
  }
  assert.equal(buildSafeFtsTerm('NOT', false), '"NOT"*');
  assert.equal(buildSafeFtsTerm('repair cafe', true), '"repair cafe"');
}

// ── 2. Unit tests: Curated Offline Indie Directory ──────────────────────────
{
  assert.ok(indieDirectory.length >= 80, `Expected >=80 indie feeds, got ${indieDirectory.length}`);
  for (const entry of indieDirectory) {
    assert.match(entry.url, /^https?:\/\//, `Invalid feed url: ${entry.title}`);
    assert.match(entry.siteUrl, /^https?:\/\//, `Invalid site url: ${entry.title}`);
    assert.ok(entry.description && entry.description.trim().length > 10, `Missing description on ${entry.title}`);
    assert.ok(entry.topics.length > 0, `Missing topics on ${entry.title}`);
    assert.ok(entry.cadenceLabel && entry.cadenceLabel.trim().length > 0, `Missing cadenceLabel on ${entry.title}`);
  }
  const designHits = searchIndieDirectory('design');
  assert.ok(designHits.length >= 5);
  assert.ok(designHits.some(h => h.title === 'Dense Discovery'));
  const typoHits = searchIndieDirectory('', 'typography');
  assert.ok(typoHits.some(h => h.title === 'Robin Rendle' || h.title === 'Fonts In Use'));
  assert.equal(findDirectoryEntryByDomain('https://craigmod.com/essays/kissa/').title, 'Craig Mod');
  // Subdomain / registrable-domain matching (www.lowtechmagazine.com -> solar.lowtechmagazine.com)
  const lowTechMatch = findDirectoryEntryByDomain('https://www.lowtechmagazine.com/2023/foo');
  assert.equal(lowTechMatch?.title, 'Low-Tech Magazine');
  assert.equal(lowTechMatch?.cadenceLabel, '~1 / month');
  assert.ok(lowTechMatch?.description.length > 20);
  // Shared multi-tenant hosting domains must not collide
  assert.equal(findDirectoryEntryByDomain('https://someotheruser.github.io/blog'), undefined);
  assert.ok(getDirectoryTopics().length >= 10);
}

// ── 3. Unit tests: Cadence Label & Platform Adapters ────────────────────────
{
  const now = Date.now();
  const day = 86_400_000;
  assert.equal(computeCadenceLabel([]), 'new feed');
  assert.equal(
    computeCadenceLabel([new Date(now - 1 * day), new Date(now - 2 * day), new Date(now - 3 * day)]),
    '~1 / day'
  );
  assert.equal(
    computeCadenceLabel([new Date(now - 1 * day), new Date(now - 3 * day), new Date(now - 5 * day), new Date(now - 7 * day)]),
    '~4 / week'
  );
  assert.equal(
    computeCadenceLabel([new Date(now - 2 * day), new Date(now - 17 * day), new Date(now - 32 * day)]),
    '~2 / month'
  );
  assert.match(computeCadenceLabel([new Date(now - 120 * day)]), /^quiet · last post 4mo ago$/);

  const yt = await resolvePlatformFeed('youtube', 'UC_x5XG1OV2P6uZZ5FSM9Ttw');
  assert.equal(yt[0].feedUrl, 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw');

  const masto1 = await resolvePlatformFeed('mastodon', '@simon@fedi.simonwillison.net');
  assert.equal(masto1[0].feedUrl, 'https://fedi.simonwillison.net/@simon.rss');
  const masto2 = await resolvePlatformFeed('mastodon', 'mastodon.social/@gargron');
  assert.equal(masto2[0].feedUrl, 'https://mastodon.social/@gargron.rss');

  const bsky = await resolvePlatformFeed('bluesky', 'ourss');
  assert.equal(bsky[0].feedUrl, 'https://bsky.app/profile/ourss.bsky.social/rss');

  const reddit = await resolvePlatformFeed('reddit', 'r/woodworking');
  assert.equal(reddit[0].feedUrl, 'https://www.reddit.com/r/woodworking/.rss');

  const substack = await resolvePlatformFeed('substack', 'craigmod');
  assert.equal(substack[0].feedUrl, 'https://craigmod.substack.com/feed');

  const gh = await resolvePlatformFeed('github', 'nodejs/node');
  assert.equal(gh[0].feedUrl, 'https://github.com/nodejs/node/releases.atom');

  const arxiv = await resolvePlatformFeed('arxiv', 'sqlite fts5');
  assert.equal(
    arxiv[0].feedUrl,
    'https://export.arxiv.org/api/query?search_query=all:sqlite%20fts5&sortBy=submittedDate&sortOrder=descending&max_results=20'
  );

  const news = await resolvePlatformFeed('news', 'repair cafe');
  assert.equal(
    news[0].feedUrl,
    'https://news.google.com/rss/search?q=repair%20cafe&hl=en-US&gl=US&ceid=US:en'
  );

  // web: without SEARXNG_URL returns open-web watch candidates with setup note
  delete process.env.SEARXNG_URL;
  const webDefault = await resolvePlatformFeed('web', 'indie web');
  assert.ok(webDefault.length >= 2);
  assert.match(webDefault[0].note, /SEARXNG_URL/);

  process.env.SEARXNG_URL = 'https://search.example.org/';
  const webSearx = await resolvePlatformFeed('web', 'indie web');
  assert.equal(webSearx[0].feedUrl, 'https://search.example.org/search?q=indie%20web&format=rss');
  delete process.env.SEARXNG_URL;
}

// ── 4. Integration tests against live backend/dist/index.js + SQLite FTS5 ───
const listener = net.createServer();
listener.listen(0, '127.0.0.1');
await once(listener, 'listening');
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const base = `http://127.0.0.1:${port}`;

const env = {
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: tempDbUrl,
  JWT_SECRET: 'test-only-secret-that-is-at-least-32-characters',
  PORT: String(port),
  BASE_URL: base,
  DIGEST_ENABLED: 'false',
  FEATURES: 'social,export',
  ALLOW_REGISTRATION: 'true',
  OPENAI_API_KEY: '',
  RESEND_API_KEY: '',
};

let child;
let logs = '';
const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });

try {
  const password = 'disposable-test-password';
  const passwordHash = await bcrypt.hash(password, 4);

  const june = await db.user.create({
    data: { username: 'june', displayName: 'June Park', email: 'june@example.invalid', password: passwordHash },
  });
  const maya = await db.user.create({
    data: { username: 'maya', displayName: 'Maya Okafor', email: 'maya@example.invalid', password: passwordHash },
  });
  const blocked = await db.user.create({
    data: { username: 'blockeduser', displayName: 'Blocked Person', email: 'blocked@example.invalid', password: passwordHash },
  });

  await db.userBlock.create({ data: { userId: june.id, blockedUserId: blocked.id } });

  const commonRooms = await db.feed.create({
    data: {
      url: 'https://feeds.example.invalid/common-rooms.xml',
      title: 'Common Rooms',
      siteUrl: 'https://common-rooms.example.invalid',
      description: 'Civic infrastructure and neighborhood spaces.',
    },
  });
  const kilnDiary = await db.feed.create({
    data: {
      url: 'https://feeds.example.invalid/kiln-diary.xml',
      title: 'Kiln Diary',
      siteUrl: 'https://kiln-diary.example.invalid',
      description: 'Wood-fired stoneware and ash glazes.',
    },
  });
  const benchNotes = await db.feed.create({
    data: {
      url: 'https://feeds.example.invalid/bench-notes.xml',
      title: 'Bench Notes',
      siteUrl: 'https://bench-notes.example.invalid',
      description: 'Shop jigs and sharpening.',
    },
  });
  const secretFeed = await db.feed.create({
    data: {
      url: 'https://feeds.example.invalid/secret.xml',
      title: 'Secret Feed',
      siteUrl: 'https://secret.example.invalid',
    },
  });

  const workshopFolder = await db.folder.create({ data: { userId: june.id, name: 'Workshop' } });

  const juneCommonSub = await db.subscription.create({ data: { userId: june.id, feedId: commonRooms.id } });
  const juneKilnSub = await db.subscription.create({ data: { userId: june.id, feedId: kilnDiary.id } });
  await db.subscription.create({ data: { userId: june.id, feedId: benchNotes.id, folderId: workshopFolder.id } });

  await db.subscription.create({ data: { userId: maya.id, feedId: commonRooms.id } });
  await db.subscription.create({ data: { userId: maya.id, feedId: kilnDiary.id } });
  await db.subscription.create({ data: { userId: blocked.id, feedId: secretFeed.id } });

  const now = Date.now();
  const HOUR = 3600_000;

  const repairArticle = await db.article.create({
    data: {
      feedId: commonRooms.id,
      guid: 'repair-1',
      title: 'The repair cafe has one rule, and it is the whole design',
      author: 'Ines Varga',
      excerpt: 'Stay with your broken thing while somebody helps you fix it.',
      content:
        '<p>The repair cafe meets in the back room of the library. You sit next to a retired machinist and learn what a thermal fuse does.</p>' +
        '<p>Inspired in part by <a href="https://www.lowtechmagazine.com/2023/12/how-to-build-a-small-solar-power-system/">Low-Tech Magazine</a> and local tool libraries.</p>',
      url: 'https://common-rooms.example.invalid/repair-cafe',
      publishedAt: new Date(now - 2 * HOUR),
      createdAt: new Date(now - 2 * HOUR),
    },
  });

  const glazeArticle = await db.article.create({
    data: {
      feedId: kilnDiary.id,
      guid: 'kiln-1',
      title: 'Ash glaze, third firing: finally the green we wanted',
      author: 'Tomasz Bell',
      excerpt: 'Two failures and a kiln log later, the celadon came out green.',
      content: '<p>Wood ash washed three times gave a clean celadon glaze on stoneware clay.</p>',
      url: 'https://kiln-diary.example.invalid/ash-glaze',
      publishedAt: new Date(now - 6 * HOUR),
      createdAt: new Date(now - 6 * HOUR),
    },
  });

  const archivedBenchArticle = await db.article.create({
    data: {
      feedId: benchNotes.id,
      guid: 'bench-1',
      title: 'Sharpening chisels on waterstones',
      author: 'R. Castellanos',
      excerpt: 'A flat back and a micro-bevel before any joinery begins.',
      content: '<p>Flattening stones and holding a steady bevel angle on the workbench.</p>',
      url: 'https://bench-notes.example.invalid/sharpening',
      publishedAt: new Date(now - 240 * HOUR),
      createdAt: new Date(now - 240 * HOUR),
      archivedAt: new Date(now - 24 * HOUR),
    },
  });

  await db.article.create({
    data: {
      feedId: secretFeed.id,
      guid: 'secret-1',
      title: 'Confidential repair cafe leak',
      author: 'Hidden',
      content: '<p>Should never appear to unsubscribed users.</p>',
      url: 'https://secret.example.invalid/leak',
      publishedAt: new Date(now - 1 * HOUR),
      createdAt: new Date(now - 1 * HOUR),
    },
  });

  // Comments with passages and footnote links
  await db.comment.create({
    data: {
      userId: maya.id,
      articleId: repairArticle.id,
      content: 'Craig Mod wrote a great piece about durable local spaces.',
      quote: 'You sit next to a retired machinist and learn what a thermal fuse does.',
      links: JSON.stringify([
        { url: 'https://craigmod.com/', feedUrl: 'https://craigmod.com/index.xml', title: 'Craig Mod' },
        { url: 'https://www.densediscovery.com/', feedUrl: 'https://www.densediscovery.com/feed/', title: 'Dense Discovery' },
      ]),
    },
  });
  await db.share.create({
    data: { userId: maya.id, articleId: glazeArticle.id, note: 'Gorgeous celadon notes.' },
  });
  await db.like.create({
    data: { userId: june.id, articleId: repairArticle.id },
  });
  await db.readArticle.create({
    data: { userId: june.id, articleId: archivedBenchArticle.id },
  });

  // Start built backend
  child = spawn(process.execPath, ['backend/dist/index.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => { logs += d; });
  child.stderr.on('data', d => { logs += d; });

  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/readyz`)).ok) break; } catch {}
    if (child.exitCode !== null) throw new Error(`Server exited early: ${logs}`);
    if (i === 99) throw new Error(`Server did not become ready: ${logs}`);
    await new Promise(r => setTimeout(r, 100));
  }

  const call = async (route, method = 'GET', body, token) => {
    const res = await fetch(`${base}/api${route}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : {} };
  };

  const login = async username => {
    const res = await call('/auth/login', 'POST', { usernameOrEmail: username, password });
    assert.equal(res.status, 200);
    return res.body.token;
  };

  const juneToken = await login('june');
  const mayaToken = await login('maya');
  const blockedToken = await login('blockeduser');

  // 4a. FTS5 search, clean snippet, access control
  const s1 = await call('/search?q=' + encodeURIComponent('repair has:comments'), 'GET', undefined, juneToken);
  assert.equal(s1.status, 200);
  assert.equal(s1.body.total, 1);
  assert.equal(s1.body.articles[0].id, repairArticle.id);
  assert.equal(s1.body.articles[0].isLiked, true);
  assert.equal(s1.body.articles[0].isRead, false);
  assert.ok(s1.body.articles[0].matchSnippet.includes('<mark>'), 'Expected <mark> highlight in matchSnippet');
  assert.doesNotMatch(s1.body.articles[0].matchSnippet, /<\/?p>|<a\b/i, 'Raw HTML tags must be stripped from snippet');
  assert.equal(s1.body.articles[0].matchingComments.length, 1);
  // Secret Feed article must NEVER leak to June
  const sLeak = await call('/search?q=Confidential', 'GET', undefined, juneToken);
  assert.equal(sLeak.status, 200);
  assert.equal(sLeak.body.total, 0);

  // 4b. Structured queries: negation, OR, grouping, has:passage, has:link, has:share, in:archive, from:, folder:
  const sNegFeed = await call('/search?q=' + encodeURIComponent('-feed:"Kiln Diary"'), 'GET', undefined, juneToken);
  assert.equal(sNegFeed.status, 200);
  assert.ok(sNegFeed.body.articles.every(a => a.feedId !== kilnDiary.id));

  const sOrGroup = await call(
    '/search?q=' + encodeURIComponent('(feed:"Kiln Diary" OR feed:"Bench Notes") -waterstones'),
    'GET',
    undefined,
    juneToken
  );
  assert.equal(sOrGroup.status, 200);
  assert.deepEqual(sOrGroup.body.articles.map(a => a.id), [glazeArticle.id]);

  const sPassage = await call('/search?q=' + encodeURIComponent('has:passage from:maya'), 'GET', undefined, juneToken);
  assert.equal(sPassage.status, 200);
  assert.deepEqual(sPassage.body.articles.map(a => a.id), [repairArticle.id]);

  const sShare = await call('/search?q=' + encodeURIComponent('has:share'), 'GET', undefined, juneToken);
  assert.equal(sShare.status, 200);
  assert.deepEqual(sShare.body.articles.map(a => a.id), [glazeArticle.id]);

  const sArchive = await call('/search?q=' + encodeURIComponent('in:archive'), 'GET', undefined, juneToken);
  assert.equal(sArchive.status, 200);
  assert.deepEqual(sArchive.body.articles.map(a => a.id), [archivedBenchArticle.id]);

  const sFolder = await call('/search?q=' + encodeURIComponent('folder:Workshop'), 'GET', undefined, juneToken);
  assert.equal(sFolder.status, 200);
  assert.deepEqual(sFolder.body.articles.map(a => a.id), [archivedBenchArticle.id]);

  // Malformed FTS5 input must never cause 500
  const sEvil = await call('/search?q=' + encodeURIComponent('((( "" AND OR NOT NEAR *** :::'), 'GET', undefined, juneToken);
  assert.equal(sEvil.status, 200);

  // Discovery inside unified search
  const sFind = await call('/search?q=' + encodeURIComponent('find:design'), 'GET', undefined, juneToken);
  assert.equal(sFind.status, 200);
  assert.equal(sFind.body.articles.length, 0);
  assert.ok(sFind.body.discovery.length >= 5);

  // 4c. Search facets
  const facets = await call('/search/facets', 'GET', undefined, juneToken);
  assert.equal(facets.status, 200);
  assert.ok(facets.body.feeds.some(f => f.title === 'Common Rooms' && f.isSubscribed === true));
  assert.ok(facets.body.people.some(p => p.username === 'maya'));
  assert.ok(!facets.body.people.some(p => p.username === 'blockeduser'), 'Blocked user must be excluded from facets');
  assert.ok(facets.body.folders.some(f => f.name === 'Workshop'));
  assert.ok(facets.body.topics.includes('design'));
  assert.ok(facets.body.cited.some(c => c.title === 'Craig Mod'));

  // 4d. Footnotes extraction + persistence + deterministic ordering + subdomain match + article attribution
  const fnRes = await call('/discover/footnotes', 'GET', undefined, juneToken);
  assert.equal(fnRes.status, 200);
  const fnTitles = fnRes.body.sources.map(s => s.title);
  assert.deepEqual(fnTitles, ['Craig Mod', 'Dense Discovery', 'Low-Tech Magazine'], `Expected deterministic citedCount DESC, title ASC order: ${fnTitles}`);
  const lowTechFn = fnRes.body.sources.find(s => s.title === 'Low-Tech Magazine');
  assert.ok(lowTechFn.description && lowTechFn.description.includes('Solar-powered'), 'Low-Tech Magazine must inherit description across subdomains');
  assert.equal(lowTechFn.cadenceLabel, '~1 / month');
  assert.equal(lowTechFn.feedUrl, 'https://solar.lowtechmagazine.com/feeds/all-en.atom.xml');
  assert.equal(lowTechFn.sourceContext, 'Linked in Common Rooms');
  assert.equal(lowTechFn.citedBy.length, 1);
  assert.equal(lowTechFn.citedBy[0].displayName, 'Common Rooms');
  assert.ok(!fnRes.body.sources.some(s => s.url.includes('example.invalid')));
  // Repeat call must return identical deterministic order
  const fnRes2 = await call('/discover/footnotes', 'GET', undefined, juneToken);
  assert.deepEqual(fnRes2.body.sources.map(s => s.title), fnTitles);
  assert.ok((await db.discoveredSource.count()) >= 3);

  // 4e. Discover resolve, directory, readby, popular, preview
  const resResolve = await call('/discover/resolve?q=' + encodeURIComponent('find:design'), 'GET', undefined, juneToken);
  assert.equal(resResolve.status, 200);
  assert.ok(resResolve.body.candidates.length >= 5);
  assert.ok(resResolve.body.directoryResults.length >= 5);

  const resMasto = await call('/discover/resolve?q=' + encodeURIComponent('mastodon:@gargron@mastodon.social'), 'GET', undefined, juneToken);
  assert.equal(resMasto.status, 200);
  assert.equal(resMasto.body.platformResults[0].feedUrl, 'https://mastodon.social/@gargron.rss');

  const resReadBy = await call('/discover/readby/maya', 'GET', undefined, juneToken);
  assert.equal(resReadBy.status, 200);
  assert.equal(resReadBy.body.user.username, 'maya');
  assert.equal(resReadBy.body.feeds.length, 2);
  assert.equal((await call('/discover/readby/blockeduser', 'GET', undefined, juneToken)).status, 404);

  const resDir = await call('/discover/directory?topic=typography', 'GET', undefined, juneToken);
  assert.equal(resDir.status, 200);
  assert.ok(resDir.body.feeds.length >= 2);
  assert.ok(resDir.body.topics.length >= 10);

  const resPop = await call('/discover/popular', 'GET', undefined, juneToken);
  assert.equal(resPop.status, 200);
  const popCommon = resPop.body.feeds.find(f => f.id === commonRooms.id);
  assert.equal(popCommon.isSubscribed, true);
  assert.ok(typeof popCommon.cadenceLabel === 'string');
  assert.ok(Array.isArray(popCommon.subscribers));

  const resPreview = await call('/discover/preview', 'POST', { url: commonRooms.url }, juneToken);
  assert.equal(resPreview.status, 200);
  assert.equal(resPreview.body.title, 'Common Rooms');
  assert.equal(resPreview.body.postCount, 1);
  assert.equal(resPreview.body.isSubscribed, true);
  assert.equal(resPreview.body.recentPosts.length, 1);
  assert.ok(resPreview.body.communityReaders.some(r => r.username === 'maya'));

  // Preview SSRF check must reject private destinations
  const resSsrf = await call('/discover/preview', 'POST', { url: 'http://127.0.0.1/feed.xml' }, juneToken);
  assert.equal(resSsrf.status, 422);

  // 4f. Lenses CRUD + access control + execution
  const mayaSharedLens = await call(
    '/lenses',
    'POST',
    { name: 'Repair & Passages', query: 'repair has:passage', description: 'Margin notes on repair', cadence: 'lens', isShared: true },
    mayaToken
  );
  assert.equal(mayaSharedLens.status, 201);
  const mayaPrivateLens = await call(
    '/lenses',
    'POST',
    { name: 'Maya Private', query: 'kiln', isShared: false },
    mayaToken
  );
  assert.equal(mayaPrivateLens.status, 201);
  await call('/lenses', 'POST', { name: 'Blocked Shared', query: 'repair', isShared: true }, blockedToken);

  const juneLens = await call(
    '/lenses',
    'POST',
    { name: 'My Kiln Lens', query: 'feed:"Kiln Diary"', cadence: 'lens', isShared: false },
    juneToken
  );
  assert.equal(juneLens.status, 201);

  const listLenses = await call('/lenses', 'GET', undefined, juneToken);
  assert.equal(listLenses.status, 200);
  assert.equal(listLenses.body.mine.length, 1);
  assert.deepEqual(listLenses.body.community.map(l => l.id), [mayaSharedLens.body.id]);

  // Execute Maya's shared lens as June
  const execShared = await call(`/lenses/${mayaSharedLens.body.id}/articles`, 'GET', undefined, juneToken);
  assert.equal(execShared.status, 200);
  assert.deepEqual(execShared.body.articles.map(a => a.id), [repairArticle.id]);

  // Private lens access denied for non-owner
  assert.equal((await call(`/lenses/${mayaPrivateLens.body.id}/articles`, 'GET', undefined, juneToken)).status, 403);
  assert.equal((await call(`/lenses/${mayaSharedLens.body.id}`, 'PATCH', { name: 'Hijack' }, juneToken)).status, 403);
  assert.equal((await call(`/lenses/${mayaSharedLens.body.id}`, 'DELETE', undefined, juneToken)).status, 403);

  // Owner update & delete
  const patchedLens = await call(`/lenses/${juneLens.body.id}`, 'PATCH', { name: 'Kiln & Glaze' }, juneToken);
  assert.equal(patchedLens.status, 200);
  assert.equal(patchedLens.body.name, 'Kiln & Glaze');
  assert.equal((await call(`/lenses/${juneLens.body.id}`, 'DELETE', undefined, juneToken)).status, 204);

  // 4g. Cadence filtering & backward-compatible /star shim
  const feedsBefore = await call('/feeds', 'GET', undefined, juneToken);
  assert.equal(feedsBefore.status, 200);
  assert.equal(feedsBefore.body.find(s => s.id === juneCommonSub.id).cadence, 'today');

  // Move Kiln Diary to 'lens' cadence -> drops out of default Today stream, stays visible per-feed & in cadence:lens
  const patchSub = await call(`/feeds/${juneKilnSub.id}`, 'PATCH', { cadence: 'lens' }, juneToken);
  assert.equal(patchSub.status, 200);
  assert.equal(patchSub.body.cadence, 'lens');

  const todayStream = await call('/articles', 'GET', undefined, juneToken);
  assert.equal(todayStream.status, 200);
  assert.ok(todayStream.body.articles.some(a => a.id === repairArticle.id));
  assert.ok(!todayStream.body.articles.some(a => a.id === glazeArticle.id), 'lens-cadence feed must stay out of Today');

  const directKilnFeed = await call(`/articles?feedId=${kilnDiary.id}`, 'GET', undefined, juneToken);
  assert.equal(directKilnFeed.status, 200);
  assert.deepEqual(directKilnFeed.body.articles.map(a => a.id), [glazeArticle.id]);

  const cadenceSearch = await call('/search?q=cadence:lens', 'GET', undefined, juneToken);
  assert.equal(cadenceSearch.status, 200);
  assert.deepEqual(cadenceSearch.body.articles.map(a => a.id), [glazeArticle.id]);

  // Backward-compatible /star shim still returns 204
  assert.equal((await call(`/articles/${repairArticle.id}/star`, 'POST', {}, juneToken)).status, 204);
  assert.equal((await call(`/articles/${repairArticle.id}/star`, 'DELETE', undefined, juneToken)).status, 204);

  console.log('PASS rich-discovery: query parser, FTS5 search & clean snippets, boolean/negation/filter AST, access control, facets, indie directory, platform adapters, footnotes mining, feed preview + SSRF guard, saved lenses CRUD/execution, cadence filtering, and /star shim');
} catch (error) {
  console.error(logs.slice(-6000));
  throw error;
} finally {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await once(child, 'exit');
  }
  await db.$disconnect();
  await rm(temp, { recursive: true, force: true });
}
