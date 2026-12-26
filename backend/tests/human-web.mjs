// Comprehensive offline-safe tests for the Zero-AI Human Web backend:
// - Additive Prisma migration on fresh SQLite DB
// - Kagi Small Web offline seed, lookup, search, count, and test-mode sync fallback
// - 2-hop blogroll / outlink graph mining, noise & self-domain filtering, neighborhood ranking
// - Human Web slop filter, provenance badge merging & multi-source ranking
// - Clean outside-article HTML extraction, page-craft telemetry, XSS stripping, SSRF guard
// - Live HTTP API: /api/discover/open-web, /api/discover/neighborhood, /api/discover/read-article,
//   /api/lenses/:id/pins CRUD & owner-only enforcement, and Demo mode allowlist.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { createRequire } from 'node:module';

const root = path.resolve(import.meta.dirname, '../..');
const temp = await mkdtemp(path.join(tmpdir(), 'ourss-human-web-'));
const tempDbUrl = `file:${temp}/test.db`;

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = tempDbUrl;
process.env.JWT_SECRET = 'test-only-secret-that-is-at-least-32-characters';

// 1. Deploy all migrations cleanly onto a fresh disposable SQLite DB
const migrateStart = Date.now();
execFileSync(
  path.join(root, 'node_modules/.bin/prisma'),
  ['migrate', 'deploy', '--schema', 'backend/prisma/schema.prisma'],
  { cwd: root, env: process.env, stdio: 'pipe' }
);
const migrateMs = Date.now() - migrateStart;

const require = createRequire(import.meta.url);
const { parseRichQuery, hasDiscoveryIntent } = require('../dist/utils/queryParser.js');
const {
  getBundledSmallWebEntries,
  lookupSmallWebDomains,
  searchSmallWebDomains,
  getSmallWebDomainCount,
  syncSmallWebDomains,
} = require('../dist/services/smallwebService.js');
const {
  isNoisyOutlinkUrl,
  mineOutlinksFromSubscribedArticles,
  getNeighborhoodForUser,
  lookupNeighborhoodVouchers,
} = require('../dist/services/blogrollService.js');
const {
  isSlopUrl,
  mergeAndRankHumanWebArticles,
  mergeAndRankHumanWebArticlesWithMeta,
  extractReadableArticleFromHtml,
  readExternalArticle,
  parseKagiSmallWebAtom,
  matchSmallWebAtomEntries,
  formatBlogrollVoucherLabel,
  decodeOpenAlexAbstract,
  extractMetaDescriptionFromHtml,
  fetchMetaDescription,
  verifyRssSinceYear,
  pickBestArticleTitle,
  stripLeadingDuplicateHeading,
  fetchMarginaliaCandidates,
  fetchArenaCandidates,
  fetchHnCandidates,
  fetchScholarCandidates,
  clearHumanWebCaches,
  ExternalArticleError,
} = require('../dist/services/humanWebService.js');
const { demoGuard } = require('../dist/services/demo.js');

const db = new PrismaClient({ datasources: { db: { url: tempDbUrl } } });
let child;
let logs = '';

try {
  // ── 1. Query parser registers smallweb, arena, scholar ────────────────────
  {
    for (const [q, expectedKey, expectedVal] of [
      ['smallweb:typography', 'smallweb', 'typography'],
      ['arena:brutalism', 'arena', 'brutalism'],
      ['scholar:sqlite', 'scholar', 'sqlite'],
    ]) {
      const parsed = parseRichQuery(q);
      assert.equal(hasDiscoveryIntent(parsed), true, `Expected discovery intent for ${q}`);
      assert.equal(parsed.discoveryFilters[0]?.key, expectedKey);
      assert.equal(parsed.discoveryFilters[0]?.value, expectedVal);
    }
  }

  // ── 2. Kagi Small Web offline seed, lookup, search & sync fallback ────────
  {
    const bundled = getBundledSmallWebEntries();
    assert.ok(bundled.length >= 120, `Expected >=120 bundled smallweb domains, got ${bundled.length}`);

    const syncRes = await syncSmallWebDomains();
    assert.equal(syncRes.source, 'bundled', 'NODE_ENV=test must use bundled offline seed without remote fetch');
    assert.ok(syncRes.total >= 120);

    const lookedUp = await lookupSmallWebDomains([
      'jvns.ca',
      'https://www.craigmod.com/essays/kissa/',
      'https://solar.lowtechmagazine.com/2024/01/solar/',
      'https://www.blog.kagi.com/smallweb',
      'https://kagi.com/',
      'https://dl.acm.org/doi/10.1145/123456',
      'https://www.lowtechmagazine.com/2024/01/solar/',
      'unknown-random-domain.org',
      'someotheruser.github.io',
    ]);
    assert.equal(lookedUp.get('jvns.ca')?.feedUrl, 'https://jvns.ca/atom.xml');
    assert.equal(lookedUp.get('craigmod.com')?.title, 'Craig Mod');
    assert.equal(
      lookedUp.get('solar.lowtechmagazine.com')?.feedUrl,
      'https://solar.lowtechmagazine.com/feeds/all-en.atom.xml',
      'Exact host solar.lowtechmagazine.com should match'
    );
    assert.equal(
      lookedUp.get('blog.kagi.com')?.title,
      'Kagi Blog',
      'Leading www. stripping on www.blog.kagi.com must match blog.kagi.com'
    );
    assert.equal(
      lookedUp.has('dl.acm.org'),
      false,
      'P0-1: dl.acm.org must NEVER match sibling subdomain m-cacm.acm.org'
    );
    assert.equal(
      lookedUp.has('kagi.com'),
      false,
      'P0-1: kagi.com must NEVER match subdomain blog.kagi.com'
    );
    assert.equal(
      lookedUp.has('lowtechmagazine.com'),
      false,
      'P0-1: apex lowtechmagazine.com must not bleed into solar.lowtechmagazine.com'
    );
    assert.equal(lookedUp.has('unknown-random-domain.org'), false);
    assert.equal(
      lookedUp.has('someotheruser.github.io'),
      false,
      'Multi-tenant github.io hosts must never falsely collide'
    );

    const typoResults = await searchSmallWebDomains('typography', 15);
    assert.ok(typoResults.length >= 3, 'Expected typography hits in bundled Small Web seed');
    assert.ok(typoResults.some(r => r.domain === 'robinrendle.com' || r.domain === 'aresluna.org'));

    const rustResults = await searchSmallWebDomains('rust', 15);
    assert.ok(rustResults.some(r => r.domain === 'fasterthanli.me' || r.domain === 'matklad.github.io'));

    // Custom DB row merges into lookup & count
    const countBefore = await getSmallWebDomainCount();
    await db.smallWebDomain.create({
      data: {
        domain: 'handcrafted-notes.example.org',
        feedUrl: 'https://handcrafted-notes.example.org/rss.xml',
        title: 'Handcrafted Notes',
        source: 'kagi-smallweb',
      },
    });
    const countAfter = await getSmallWebDomainCount();
    assert.equal(countAfter, countBefore + 1);
    const customHit = await lookupSmallWebDomains(['handcrafted-notes.example.org']);
    assert.equal(customHit.get('handcrafted-notes.example.org')?.title, 'Handcrafted Notes');
  }

  // ── 3. Human Web slop filter, badge merging & multi-source ranking ────────
  {
    for (const slop of [
      'https://www.pinterest.com/pin/123456/',
      'https://www.quora.com/How-do-I-start-a-blog',
      'https://www.forbes.com/advisor/investing/best-apps/',
      'https://www.wikihow.com/Make-Sourdough',
      'https://screenrant.com/best-sci-fi-movies/',
    ]) {
      assert.equal(isSlopUrl(slop), true, `Expected slop block on ${slop}`);
    }
    for (const clean of [
      'https://craigmod.com/essays/kissa/',
      'https://jvns.ca/blog/2024/01/01/dns/',
      'https://solar.lowtechmagazine.com/2023/12/how-to-build-a-small-solar-power-system/',
    ]) {
      assert.equal(isSlopUrl(clean), false, `Expected clean indie URL allowed: ${clean}`);
    }

    const merged = mergeAndRankHumanWebArticles(
      [
        {
          url: 'https://www.quora.com/What-is-the-indie-web',
          domain: 'quora.com',
          title: 'Slop Quora Thread',
          excerpt: 'Should be filtered out completely',
          author: null,
          siteName: 'Quora',
          siteUrl: 'https://quora.com/',
          feedUrl: null,
          publishedAt: null,
          source: 'marginalia',
          badges: [{ kind: 'marginalia', label: 'Marginalia small web' }],
        },
        {
          url: 'https://plain-blog.org/posts/walk-notes',
          domain: 'plain-blog.org',
          title: 'Unvouched walk notes',
          excerpt: 'Just a single unvouched result',
          author: null,
          siteName: 'Plain Blog',
          siteUrl: 'https://plain-blog.org/',
          feedUrl: null,
          publishedAt: '2026-01-10T00:00:00.000Z',
          source: 'hn',
          badges: [{ kind: 'hn', label: 'HN', detail: '45 pts · 12 comments' }],
        },
        {
          url: 'https://craigmod.com/essays/walk/',
          domain: 'craigmod.com',
          title: 'Walking Japan Slowly',
          excerpt: 'Long walks and small books',
          author: 'Craig Mod',
          siteName: 'Craig Mod',
          siteUrl: 'https://craigmod.com/',
          feedUrl: null,
          publishedAt: '2026-01-05T00:00:00.000Z',
          source: 'marginalia',
          badges: [{ kind: 'marginalia', label: 'Marginalia small web' }],
        },
        {
          // Duplicate URL with www + tracking param from HN -> must merge badges!
          url: 'https://www.craigmod.com/essays/walk?utm_source=hn&ref=frontpage',
          domain: 'craigmod.com',
          title: 'Walking Japan Slowly',
          excerpt: null,
          author: null,
          siteName: 'Craig Mod',
          siteUrl: 'https://craigmod.com/',
          feedUrl: null,
          publishedAt: '2026-01-05T00:00:00.000Z',
          source: 'hn',
          badges: [{ kind: 'hn', label: 'HN', detail: '210 pts · 64 comments' }],
        },
      ],
      {
        query: 'walk',
        smallwebByDomain: new Map([
          ['craigmod.com', { domain: 'craigmod.com', feedUrl: 'https://craigmod.com/index.xml', title: 'Craig Mod' }],
        ]),
        vouchersByDomain: new Map([['craigmod.com', ['Bench Notes', 'Common Rooms']]]),
        memberCitersByDomain: new Map([['craigmod.com', { members: ['maya'], citedCount: 2 }]]),
        subscribedDomains: new Set(),
        subscribedFeedUrlKeys: new Set(),
      },
      10
    );

    assert.equal(merged.length, 2, 'Slop URL removed and duplicate canonical URLs merged');
    assert.equal(merged[0].domain, 'craigmod.com', 'Multi-vouched Small Web article must rank #1');
    assert.equal(merged[0].feedUrl, 'https://craigmod.com/index.xml');
    assert.deepEqual(merged[0].vouchedByFeeds, ['Bench Notes', 'Common Rooms']);
    assert.deepEqual(merged[0].vouchedByMembers, ['maya']);
    const badgeKinds = merged[0].badges.map(b => b.kind);
    assert.deepEqual(
      badgeKinds,
      ['smallweb', 'blogroll', 'footnote', 'marginalia', 'hn', 'rss'],
      `Expected exact provenance badge priority order, got ${badgeKinds}`
    );
    assert.equal(merged[0].badges[1].label, 'Linked by Bench Notes, Common Rooms');
    assert.equal(merged[0].badges[2].label, 'Cited by @maya');
    assert.equal(merged[0].isDomainCard, false);

    // Inline voucher formatter handles 1, 2, and >2 feeds cleanly
    assert.equal(formatBlogrollVoucherLabel(['Common Rooms']), 'Linked by Common Rooms');
    assert.equal(
      formatBlogrollVoucherLabel(['Common Rooms', 'The Slow Web']),
      'Linked by Common Rooms, The Slow Web'
    );
    assert.equal(
      formatBlogrollVoucherLabel(['Common Rooms', 'The Slow Web', 'Bench Notes', 'Kiln Diary']),
      'Linked by Common Rooms, The Slow Web +2 more'
    );

    // Strict ranking: real snippeted articles ALWAYS rank strictly above bare-domain cards,
    // and bare-domain fallback cards are capped at <= 3 when real articles exist (<= 6 when none).
    const rankedWithCards = mergeAndRankHumanWebArticles(
      [
        // 5 heavily-badged bare domain cards
        ...['alpha.org', 'beta.org', 'gamma.org', 'delta.org', 'epsilon.org'].map(d => ({
          url: `https://${d}/`,
          domain: d,
          title: d,
          excerpt: null,
          author: null,
          siteName: '',
          siteUrl: `https://${d}/`,
          feedUrl: `https://${d}/rss.xml`,
          publishedAt: null,
          source: 'smallweb',
          badges: [
            { kind: 'smallweb', label: 'Kagi Small Web' },
            { kind: 'blogroll', label: 'Linked by Common Rooms, The Slow Web' },
          ],
          vouchedByFeeds: ['Common Rooms', 'The Slow Web'],
          isDomainCard: true,
        })),
        // 1 unvouched real snippeted HN article
        {
          url: 'https://real-essay.example.org/posts/repair-craft',
          domain: 'real-essay.example.org',
          title: 'Why repairable tools last forty years',
          excerpt: 'A hands-on teardown of modular kitchen mixers.',
          author: 'jdoe',
          siteName: 'real-essay.example.org',
          siteUrl: 'https://real-essay.example.org/',
          feedUrl: null,
          publishedAt: '2026-02-01T00:00:00.000Z',
          source: 'hn',
          discussionUrl: 'https://news.ycombinator.com/item?id=99001122',
          badges: [{ kind: 'hn', label: 'HN · 142 pts · 58 comments' }],
          isDomainCard: false,
        },
      ],
      {
        query: 'repair',
        smallwebByDomain: new Map(),
        vouchersByDomain: new Map(),
        memberCitersByDomain: new Map(),
        subscribedDomains: new Set(),
        subscribedFeedUrlKeys: new Set(),
      },
      20
    );
    assert.equal(rankedWithCards[0].isDomainCard, false, 'Real snippeted article MUST rank #1 above all bare-domain cards');
    assert.equal(rankedWithCards[0].domain, 'real-essay.example.org');
    assert.equal(rankedWithCards[0].discussionUrl, 'https://news.ycombinator.com/item?id=99001122');
    const trailingCards = rankedWithCards.filter(a => a.isDomainCard);
    assert.equal(trailingCards.length, 3, 'Bare-domain fallback cards must be capped at 3 when real articles exist');
    assert.ok(trailingCards.every(c => c.siteName === ''), 'Bare-domain cards must not duplicate domain in siteName');

    // When NO real articles exist, bare-domain cards are capped at 6
    const domainOnlyRanked = mergeAndRankHumanWebArticles(
      ['a1.org', 'a2.org', 'a3.org', 'a4.org', 'a5.org', 'a6.org', 'a7.org', 'a8.org'].map(d => ({
        url: `https://${d}/`,
        domain: d,
        title: d,
        excerpt: null,
        author: null,
        siteName: '',
        siteUrl: `https://${d}/`,
        feedUrl: `https://${d}/feed.xml`,
        publishedAt: null,
        source: 'smallweb',
        badges: [{ kind: 'smallweb', label: 'Kagi Small Web' }],
        isDomainCard: true,
      })),
      {
        query: 'a',
        smallwebByDomain: new Map(),
        vouchersByDomain: new Map(),
        memberCitersByDomain: new Map(),
        subscribedDomains: new Set(),
        subscribedFeedUrlKeys: new Set(),
      },
      20
    );
    assert.equal(domainOnlyRanked.length, 6, 'Domain-only fallback must cap at 6 cards');

    // Kagi Small Web Atom 1.0 live essay parser & query matcher
    const sampleAtomXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Kagi Small Web</title>
  <entry>
    <title>Repairing a 1974 Mechanical Typewriter</title>
    <link rel="alternate" href="https://workshop-bench.org/posts/typewriter-repair/" />
    <id>https://workshop-bench.org/posts/typewriter-repair/</id>
    <published>2026-03-10T12:00:00Z</published>
    <author><name>Clara Lin</name></author>
    <summary type="html">&lt;p&gt;Degreasing the escapement wheel and replacing the rubber platen with simple hand tools.&lt;/p&gt;</summary>
  </entry>
  <entry>
    <title>Autumn Fungi in Pacific Northwest Woods</title>
    <link href="https://mossnotes.net/fungi-field-log" />
    <updated>2026-03-09T09:30:00Z</updated>
    <author><name>Owen Moss</name></author>
    <content type="html"><![CDATA[<p>Chanterelles and boletes after the first October rain.</p>]]></content>
  </entry>
</feed>`;

    const atomEntries = parseKagiSmallWebAtom(sampleAtomXml);
    assert.equal(atomEntries.length, 2);
    assert.equal(atomEntries[0].title, 'Repairing a 1974 Mechanical Typewriter');
    assert.equal(atomEntries[0].domain, 'workshop-bench.org');
    assert.equal(atomEntries[0].author, 'Clara Lin');
    assert.ok(atomEntries[0].excerpt.includes('escapement wheel'));
    assert.equal(atomEntries[1].domain, 'mossnotes.net');

    const atomMatches = matchSmallWebAtomEntries(atomEntries, 'typewriter repair', 10);
    assert.equal(atomMatches.length, 1);
    assert.equal(atomMatches[0].url, 'https://workshop-bench.org/posts/typewriter-repair/');
    assert.equal(atomMatches[0].isDomainCard, false);
    assert.equal(atomMatches[0].badges[0].label, 'Kagi Small Web · Essay');
  }

  // ── 3b. Upstream adapter honesty (HN, OpenAlex, Marginalia 429, Are.na v3) ─
  {
    const origLookup = dns.lookup;
    const origHttpsRequest = https.request;
    const origArenaToken = process.env.ARENA_ACCESS_TOKEN;

    const mockHttpsJson = (handler) => {
      dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
      https.request = (url, options, callback) => {
        const req = new EventEmitter();
        req.destroy = err => {
          if (err) req.emit('error', err);
          req.emit('close');
        };
        req.end = () =>
          process.nextTick(() => {
            const reply = handler(url, options);
            const res = new PassThrough();
            res.statusCode = reply.status ?? 200;
            res.statusMessage = reply.statusText ?? 'OK';
            res.headers = { 'content-type': 'application/json', ...(reply.headers || {}) };
            callback(res);
            res.end(typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body));
            res.on('end', () => req.emit('close'));
          });
        return req;
      };
    };

    try {
      clearHumanWebCaches();

      // HN: inline pts + comments badge & discussionUrl
      mockHttpsJson(() => ({
        body: {
          hits: [
            {
              objectID: '42001234',
              title: 'Building a zero-dependency SQLite search engine',
              url: 'https://sqlite-craft.org/posts/fts5',
              author: 'alice',
              points: 184,
              num_comments: 73,
              created_at: '2026-02-14T10:00:00Z',
            },
            {
              objectID: '42005678',
              title: 'Quiet essays without comments',
              url: 'https://quiet-notes.org/essay',
              author: 'bob',
              points: 42,
              num_comments: 0,
              created_at: '2026-02-10T10:00:00Z',
            },
          ],
        },
      }));
      // HN: honest metadata (author === undefined, publishedAt === undefined), pts/comments/year badge & discussionUrl
      const hnRes = await fetchHnCandidates('sqlite');
      assert.equal(hnRes.length, 2);
      assert.equal(hnRes[0].author, undefined, 'HN submitter username must NEVER be placed in author');
      assert.equal(hnRes[0].publishedAt, undefined, 'HN thread timestamp must NEVER be placed in publishedAt');
      assert.equal(hnRes[0].discussionUrl, 'https://news.ycombinator.com/item?id=42001234');
      assert.equal(hnRes[0].badges[0].label, 'HN · 184 pts · 73 cmts · 2026');
      assert.match(hnRes[0].badges[0].detail, /Discussed on Hacker News \(184 points, 73 comments, submitted 2026\)/);
      assert.equal(hnRes[1].author, undefined);
      assert.equal(hnRes[1].publishedAt, undefined);
      assert.equal(hnRes[1].badges[0].label, 'HN · 42 pts · 2026');

      // OpenAlex: inline citations + year badge + real abstract_inverted_index decoding
      mockHttpsJson(() => ({
        body: {
          results: [
            {
              id: 'https://openalex.org/W1',
              title: 'Durable Community Repair Networks',
              publication_year: 2023,
              cited_by_count: 312,
              abstract_inverted_index: {
                Community: [0],
                repair: [1, 8],
                cafes: [2],
                extend: [3],
                appliance: [4],
                lifespans: [5],
                through: [6],
                shared: [7],
                'skills.': [9],
              },
              primary_location: {
                landing_page_url: 'https://journal.repair-studies.org/paper/1',
                source: { display_name: 'Journal of Craft & Systems' },
              },
              authorships: [{ author: { display_name: 'M. Okafor' } }],
            },
            {
              id: 'https://openalex.org/W2',
              title: 'Preprint on Small Web Graphs',
              publication_year: 2025,
              cited_by_count: 0,
              primary_location: {
                landing_page_url: 'https://arxiv.org/abs/2501.00001',
                source: null,
              },
              authorships: [],
            },
          ],
        },
      }));
      const scholarRes = await fetchScholarCandidates('repair');
      assert.equal(scholarRes.length, 2);
      assert.equal(scholarRes[0].badges[0].label, 'OpenAlex · 312 citations · 2023');
      assert.equal(
        scholarRes[0].excerpt,
        'Community repair cafes extend appliance lifespans through shared repair skills.'
      );
      assert.equal(scholarRes[1].badges[0].label, 'OpenAlex · 2025');
      assert.equal(
        decodeOpenAlexAbstract({ Small: [0], web: [1], essays: [2], 'endure.': [3] }),
        'Small web essays endure.'
      );

      // fetchMetaDescription reads only first 32 KB even when page is > 64 KB
      mockHttpsJson(() => ({
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body:
          '<!doctype html><html><head>' +
          '<meta name="description" content="Handcrafted essays on durable local tools &amp; calm software." />' +
          '</head><body>' +
          '<p>Long page body.</p>'.repeat(4000) +
          '</body></html>',
      }));
      const metaDesc = await fetchMetaDescription('https://calm-tools.example.org/essay');
      assert.equal(metaDesc, 'Handcrafted essays on durable local tools & calm software.');
      assert.equal(
        extractMetaDescriptionFromHtml('<meta property="og:description" content="A concise author summary of solar web design." />'),
        'A concise author summary of solar web design.'
      );

      // Marginalia 429 MUST throw (never silently return [])
      mockHttpsJson(() => ({ status: 429, statusText: 'Too Many Requests', body: 'Daily Limit Exceeded' }));
      await assert.rejects(
        fetchMarginaliaCandidates('repair'),
        /Rate-limited \(set MARGINALIA_API_KEY\)/
      );

      // Are.na without ARENA_ACCESS_TOKEN MUST reject immediately with zero network calls
      delete process.env.ARENA_ACCESS_TOKEN;
      let arenaNetworkCalls = 0;
      mockHttpsJson(() => {
        arenaNetworkCalls++;
        return { body: {} };
      });
      await assert.rejects(
        fetchArenaCandidates('design'),
        /Set ARENA_ACCESS_TOKEN to enable Are\.na/
      );
      assert.equal(arenaNetworkCalls, 0, 'Unconfigured Are.na must make zero outbound requests');

      // Are.na v3 WITH ARENA_ACCESS_TOKEN passes Bearer header & parses Link blocks
      process.env.ARENA_ACCESS_TOKEN = 'test-arena-token-xyz';
      let capturedAuth = '';
      let capturedPath = '';
      mockHttpsJson((url, options) => {
        capturedAuth = options.headers.Authorization || options.headers.authorization || '';
        capturedPath = `${url.pathname}${url.search}`;
        return {
          body: {
            data: [
              {
                title: 'Handcrafted Web Manifesto',
                source: { url: 'https://handcrafted.example.org/manifesto' },
                description: { plain: 'Essays on calm personal websites.' },
                connections: [{ title: 'Small Web Reading Room' }],
                created_at: '2026-01-20T00:00:00Z',
              },
            ],
          },
        };
      });
      const arenaRes = await fetchArenaCandidates('small web');
      assert.equal(capturedAuth, 'Bearer test-arena-token-xyz');
      assert.match(capturedPath, /^\/v3\/search\?q=small%20web&type=Link$/);
      assert.equal(arenaRes.length, 1);
      assert.equal(arenaRes[0].badges[0].label, 'Are.na · Small Web Reading Room');
    } finally {
      dns.lookup = origLookup;
      https.request = origHttpsRequest;
      if (origArenaToken === undefined) delete process.env.ARENA_ACCESS_TOKEN;
      else process.env.ARENA_ACCESS_TOKEN = origArenaToken;
      clearHumanWebCaches();
    }
  }

  // ── 4. Clean HTML extraction, reader sanitization, interactive apps & RSS year ─
  {
    const sampleHtml = `<!doctype html>
<html>
<head>
  <title>Hand-Built Web Pages | Studio Notes</title>
  <link rel="canonical" href="https://indie.example.org/posts/hand-built-web/" />
  <link rel="alternate" type="application/rss+xml" title="Studio Notes RSS" href="/feed.xml" />
  <meta name="author" content="Ines Varga" />
  <meta property="og:site_name" content="Studio Notes" />
  <meta property="article:published_time" content="2025-11-12T14:00:00Z" />
  <meta name="description" content="Why plain HTML endures for decades." />
  <script src="https://www.googletagmanager.com/gtag/js?id=G-TEST123"></script>
</head>
<body>
  <nav><a href="/home">Home</a><a href="/about">About</a></nav>
  <article>
    <h1>Hand-Built Web Pages</h1>
    <p>Subscribe to our newsletter.</p>
    <p>Support Studio Notes via Paypal or Patreon.</p>
    <p>Read Studio Notes offline.</p>
    <p>A small hand-built page loads instantly, works without megabytes of JavaScript, and stays readable twenty years later across browsers and devices that have not even been invented yet.</p>
    <p>When we write in plain semantic markup, every paragraph, quotation, and footnote remains legible in an archive, a print edition, or a quiet feed reader without fighting tracking scripts or fragile bundles.</p>
    <p>Read the follow-up <a href="/posts/next-part">right here in the archive</a> and inspect the workshop diagram below to see how the bench layout evolved over three winters of daily hand-tool practice.</p>
    <video controls><source src="/clip.mp4" type="video/mp4" />Your browser can't play my video clip. Rats!</video>
    <audio controls>Your browser does not support audio clips.</audio>
    <figure>
      <img src="diagrams/bench.jpg" alt="Workbench diagram" onerror="alert('xss-img')" />
      <figcaption>Bench layout <a href="/diagrams/bench-orig.jpg">View original image</a> <a href="/diagrams/bench-dith.jpg">View dithered image</a></figcaption>
    </figure>
    <p>Unsafe links like <a href="javascript:alert('xss-link')">click me</a> must be neutralized cleanly without disturbing the surrounding essay text.</p>
    <div onclick="alert('xss-div')">Safe prose inside a div stays readable.</div>
    <script>alert('xss-inline')</script>
    <iframe src="https://ads.doubleclick.net/frame"></iframe>
    <img src="https://static.hotjar.com/pixel.gif" width="1" height="1" />
  </article>
  <aside>Related links sidebar</aside>
  <footer>Copyright 2025</footer>
</body>
</html>`;

    const extracted = extractReadableArticleFromHtml(
      sampleHtml,
      'https://indie.example.org/posts/hand-built-web/'
    );

    assert.equal(extracted.canonicalUrl, 'https://indie.example.org/posts/hand-built-web/');
    assert.equal(extracted.domain, 'indie.example.org');
    assert.equal(extracted.title, 'Hand-Built Web Pages');
    assert.equal(extracted.byline, 'Ines Varga');
    assert.equal(extracted.siteName, 'Studio Notes');
    assert.equal(extracted.publishedAt, '2025-11-12T14:00:00.000Z');
    assert.equal(extracted.feedUrl, 'https://indie.example.org/feed.xml');
    assert.equal(extracted.feedTitle, 'Studio Notes RSS');
    assert.equal(extracted.isInteractiveApp, false);

    // Craft telemetry computed from raw HTML BEFORE stripping
    assert.equal(extracted.craft.htmlBytes, Buffer.byteLength(sampleHtml, 'utf8'));
    assert.equal(extracted.craft.scriptCount, 2);
    assert.equal(extracted.craft.trackerCount, 3);
    assert.equal(extracted.craft.hasRss, true);

    // Clean reader HTML guarantees: zero XSS, chrome/media fallback/duplicate H1/promo boilerplate removed
    assert.doesNotMatch(extracted.contentHtml, /<script/i);
    assert.doesNotMatch(extracted.contentHtml, /<iframe/i);
    assert.doesNotMatch(extracted.contentHtml, /<nav/i);
    assert.doesNotMatch(extracted.contentHtml, /<footer/i);
    assert.doesNotMatch(extracted.contentHtml, /<aside/i);
    assert.doesNotMatch(extracted.contentHtml, /\bonerror\s*=/i);
    assert.doesNotMatch(extracted.contentHtml, /\bonclick\s*=/i);
    assert.doesNotMatch(extracted.contentHtml, /javascript:/i);
    assert.doesNotMatch(extracted.contentHtml, /hotjar\.com/i);
    assert.doesNotMatch(extracted.contentHtml, /Your browser can't play my video clip/i, '<video> fallback text must be stripped');
    assert.doesNotMatch(extracted.contentHtml, /does not support audio/i, '<audio> fallback text must be stripped');
    assert.doesNotMatch(extracted.contentHtml, /<h1>\s*Hand-Built Web Pages\s*<\/h1>/i, 'Duplicate leading <h1> matching title must be stripped');
    assert.doesNotMatch(extracted.contentHtml, /Subscribe to our newsletter/i, 'Newsletter promo boilerplate must be stripped');
    assert.doesNotMatch(extracted.contentHtml, /via Paypal or Patreon/i, 'Donation boilerplate must be stripped');
    assert.doesNotMatch(extracted.contentHtml, /Read Studio Notes offline/i, 'Offline promo boilerplate must be stripped');
    assert.doesNotMatch(extracted.contentHtml, /View original image/i, 'Image toggle boilerplate must be stripped');
    assert.doesNotMatch(extracted.contentHtml, /View dithered image/i, 'Dithered toggle boilerplate must be stripped');
    assert.match(extracted.contentHtml, /href="https:\/\/indie\.example\.org\/posts\/next-part"/);
    assert.match(extracted.contentHtml, /src="https:\/\/indie\.example\.org\/posts\/hand-built-web\/diagrams\/bench\.jpg"/);
    assert.ok(extracted.contentHtml.includes('Safe prose inside a div stays readable.'));
    assert.ok(extracted.wordCount >= 85, `Expected >=85 words, got ${extracted.wordCount}`);
    assert.ok(extracted.readingMinutes >= 1);

    // Duplicate leading <h2> matching title is also stripped
    const dupH2Html = `<!doctype html><html><head><title>An app can be a home-cooked meal</title></head><body><article><h2>An app can be a home-cooked meal</h2><p>${'Software crafted for a small family table feels completely different from industrial platforms built for quarterly growth targets. '.repeat(8)}</p></article></body></html>`;
    const dupH2Res = extractReadableArticleFromHtml(dupH2Html, 'https://robinsloan.com/notes/home-cooked-app/');
    assert.equal(dupH2Res.isInteractiveApp, false);
    assert.doesNotMatch(dupH2Res.contentHtml, /<h2>\s*An app can be a home-cooked meal\s*<\/h2>/i);

    // P1-1: Prefixed title ("Author: Headline") prefers clean unprefixed title AND strips duplicate <h1> even after a leading hero <p><img ...></p>
    const prefixedTitleHtml = `<!doctype html><html><head><title>Kevin Boone: The "small web" is bigger than you might think</title></head><body><article><p><img src="/hero.jpg" alt="Small web" /></p><h1>The "small web" is bigger than you might think</h1><p>${'Independent personal blogs, Gemini capsules, and quiet RSS feeds continue to grow steadily outside corporate social platforms. '.repeat(8)}</p></article></body></html>`;
    const prefixedRes = extractReadableArticleFromHtml(
      prefixedTitleHtml,
      'https://kevinboone.me/smallweb.html',
      { fallbackTitle: 'The “small web” is bigger than you might think' }
    );
    assert.equal(prefixedRes.isInteractiveApp, false);
    assert.equal(
      prefixedRes.title,
      'The “small web” is bigger than you might think',
      'Clean unprefixed fallbackTitle must win over "Author: <title>"'
    );
    assert.doesNotMatch(
      prefixedRes.contentHtml,
      /<h1>/i,
      'Duplicate body <h1> appearing after a leading hero <p><img ...></p> must be stripped'
    );
    assert.match(prefixedRes.contentHtml, /<img\b[^>]+hero\.jpg/, 'Leading hero image must be preserved');

    assert.equal(
      pickBestArticleTitle({
        metaTitle: 'Kevin Boone: The "small web" is bigger than you might think',
        rawPageTitle: 'Kevin Boone: The "small web" is bigger than you might think',
        h1Title: '',
        fallbackTitle: 'The “small web” is bigger than you might think',
        domain: 'kevinboone.me',
      }),
      'The “small web” is bigger than you might think'
    );
    const strippedAfterHero = stripLeadingDuplicateHeading(
      '<p><img src="https://kevinboone.me/hero.jpg" /></p><h1>The "small web" is bigger than you might think</h1><p>' +
        'A substantive opening paragraph that easily crosses eighty characters of normal essay prose.'.repeat(2) +
        '</p>',
      'Kevin Boone: The "small web" is bigger than you might think'
    );
    assert.doesNotMatch(strippedAfterHero, /<h1>/i);
    assert.match(strippedAfterHero, /hero\.jpg/);

    // Round 4 P1-2: Human-vouched 2-Hop Graph, Kagi Small Web, and HN essays MUST outrank 0-citation OpenAlex preprints
    const humanVsPreprint = mergeAndRankHumanWebArticlesWithMeta(
      [
        {
          url: 'https://zenodo.org/records/999999',
          domain: 'zenodo.org',
          title: 'Targeted Preference Repair for Tool-Calling Reliability in Qwen2.5-3B',
          excerpt: 'We study repair tool seed alignment in small language models via LoRA fine-tuning.',
          author: 'A. Researcher',
          siteName: 'Zenodo',
          siteUrl: 'https://zenodo.org/',
          feedUrl: null,
          publishedAt: '2026-01-01T00:00:00.000Z',
          source: 'scholar',
          badges: [{ kind: 'scholar', label: 'OpenAlex · 2026' }],
          isDomainCard: false,
          scholarCitations: 0,
        },
        {
          url: 'https://solar.lowtechmagazine.com/',
          domain: 'solar.lowtechmagazine.com',
          title: 'Low-Tech Magazine',
          excerpt: 'Solar-powered magazine about repair, tools, and resilient craft.',
          author: null,
          siteName: '',
          siteUrl: 'https://solar.lowtechmagazine.com/',
          feedUrl: 'https://solar.lowtechmagazine.com/feeds/all-en.atom.xml',
          publishedAt: null,
          source: 'smallweb',
          badges: [{ kind: 'smallweb', label: 'Kagi Small Web' }],
          isDomainCard: true,
        },
        {
          url: 'https://craigmod.com/',
          domain: 'craigmod.com',
          title: 'Craig Mod',
          excerpt: 'Essays on walking, books, and durable repairable tools.',
          author: null,
          siteName: '',
          siteUrl: 'https://craigmod.com/',
          feedUrl: 'https://craigmod.com/index.xml',
          publishedAt: null,
          source: 'blogroll',
          badges: [{ kind: 'blogroll', label: 'Linked by Common Rooms, Bench Notes' }],
          vouchedByFeeds: ['Common Rooms', 'Bench Notes'],
          isDomainCard: true,
        },
      ],
      {
        query: 'repair tool seed',
        smallwebByDomain: new Map([
          ['craigmod.com', { domain: 'craigmod.com', feedUrl: 'https://craigmod.com/index.xml', title: 'Craig Mod' }],
          ['solar.lowtechmagazine.com', { domain: 'solar.lowtechmagazine.com', feedUrl: 'https://solar.lowtechmagazine.com/feeds/all-en.atom.xml', title: 'Low-Tech Magazine' }],
        ]),
        vouchersByDomain: new Map([['craigmod.com', ['Bench Notes', 'Common Rooms']]]),
        memberCitersByDomain: new Map(),
        subscribedDomains: new Set(),
        subscribedFeedUrlKeys: new Set(),
      },
      10
    );
    assert.equal(humanVsPreprint.articles[0].domain, 'craigmod.com', '2-Hop Graph vouched site must beat 0-citation preprint');
    assert.equal(humanVsPreprint.articles[1].domain, 'solar.lowtechmagazine.com', 'Kagi Small Web site must beat 0-citation preprint');
    assert.equal(humanVsPreprint.articles[2].domain, 'zenodo.org', '0-citation OpenAlex preprint must rank behind human-vouched results');

    // P1-2 + P1-3: Promo bullet list pruning (zero orphaned <ul>/<li>), View original/dithered image, and "Tap or click to unmute."
    const promoAndMediaHtml = `<!doctype html><html><head><title>Solar Servers & Home-Cooked Clips</title></head><body><article>
      <ul>
        <li><a href="/newsletter">Subscribe to our newsletter.</a></li>
        <li><a href="/support">Support Low-Tech Magazine via Paypal or Patreon.</a></li>
        <li><a href="/offline">Read Low-Tech Magazine offline.</a></li>
      </ul>
      <div class="img-toggle"><span>View original image</span> <span>View dithered image</span></div>
      <p>Tap or click to unmute.</p>
      <figure><img src="/img/panel.jpg" alt="Solar panel" /><figcaption>View original image View dithered image</figcaption></figure>
      <p>${'Running a small publication off a balcony solar panel forces every image, font, and kilobyte of markup to justify its weight in sunlight and battery capacity. '.repeat(6)}</p>
    </article></body></html>`;
    const cleanedPromo = extractReadableArticleFromHtml(promoAndMediaHtml, 'https://solar.lowtechmagazine.com/2024/solar/');
    assert.equal(cleanedPromo.isInteractiveApp, false);
    assert.doesNotMatch(cleanedPromo.contentHtml, /<ul>|<li>/i, 'Orphaned empty <ul>/<li> promo list must be pruned completely');
    assert.doesNotMatch(cleanedPromo.contentHtml, /view\s+(original|dithered)\s+image/i, 'Image toggle phrases must be stripped');
    assert.doesNotMatch(cleanedPromo.contentHtml, /tap or click to unmute/i, 'Video mute caption must be stripped');
    assert.doesNotMatch(cleanedPromo.contentHtml, /<figcaption>\s*<\/figcaption>/i, 'Empty figcaption must be pruned');
    assert.match(cleanedPromo.contentHtml, /<img\b[^>]+panel\.jpg/, 'Real article images must be preserved');

    // P1-4: Excerpt-rich real articles rank deterministically above excerptless metadata stubs
    const excerptRanked = mergeAndRankHumanWebArticlesWithMeta(
      [
        {
          url: 'https://stub.example.org/item/1',
          domain: 'stub.example.org',
          title: 'Small web architecture notes',
          excerpt: null,
          author: null,
          siteName: 'stub.example.org',
          siteUrl: 'https://stub.example.org/',
          feedUrl: null,
          publishedAt: null,
          source: 'hn',
          badges: [{ kind: 'hn', label: 'HN · 100 pts · 40 cmts · 2025' }],
          isDomainCard: false,
        },
        {
          url: 'https://rich.example.org/essay/1',
          domain: 'rich.example.org',
          title: 'Small web architecture notes',
          excerpt: 'An in-depth walkthrough of building resilient, low-power personal web servers.',
          author: null,
          siteName: 'rich.example.org',
          siteUrl: 'https://rich.example.org/',
          feedUrl: null,
          publishedAt: null,
          source: 'hn',
          badges: [{ kind: 'hn', label: 'HN · 80 pts · 25 cmts · 2025' }],
          isDomainCard: false,
        },
      ],
      {
        query: 'small web',
        smallwebByDomain: new Map(),
        vouchersByDomain: new Map(),
        memberCitersByDomain: new Map(),
        subscribedDomains: new Set(),
        subscribedFeedUrlKeys: new Set(),
      },
      10
    );
    assert.equal(excerptRanked.articles[0].domain, 'rich.example.org', 'Article with real excerpt must outrank bare stub');

    // P0-1: Interactive web app detection & title preservation ("Console" must NOT overwrite real title)
    const wanderAppHtml = `<!doctype html>
<html>
<head>
  <title>Wander – A tiny, decentralised tool</title>
  <meta name="description" content="Explore personal websites across a tiny decentralised neighbourhood." />
  <script src="/app.js"></script>
</head>
<body>
  <main>
    <h1>Console</h1>
    <p>This console ignores domains added to your local Ignore List.</p>
    <input type="text" placeholder="Add domain" />
    <button>Wander</button>
    <button>Ignore List</button>
    <button>Reset</button>
  </main>
</body>
</html>`;
    const wanderRes = extractReadableArticleFromHtml(
      wanderAppHtml,
      'https://susam.net/wander/',
      { fallbackTitle: 'Wander – A tiny, decentralised tool' }
    );
    assert.equal(wanderRes.title, 'Wander – A tiny, decentralised tool', 'Generic "Console" heading must NEVER overwrite real title');
    assert.equal(wanderRes.isInteractiveApp, true, 'Interactive tool/console must be flagged isInteractiveApp=true');
    assert.equal(wanderRes.contentHtml, '', 'Interactive app must not serve mangled modal/UI text as article body');
    assert.equal(wanderRes.excerpt, 'Explore personal websites across a tiny decentralised neighbourhood.');

    // Fallback title & excerpt survive even when <title> itself is generic "Console"
    const genericTitleSpa = `<!doctype html><html><head><title>Console</title></head><body><div id="app"><h1>Console</h1><button>Launch</button></div></body></html>`;
    const spaRes = extractReadableArticleFromHtml(
      genericTitleSpa,
      'https://tool.example.org/',
      { fallbackTitle: 'Wander – A tiny, decentralised tool', fallbackExcerpt: 'A tiny decentralised web explorer.' }
    );
    assert.equal(spaRes.title, 'Wander – A tiny, decentralised tool');
    assert.equal(spaRes.excerpt, 'A tiny decentralised web explorer.');
    assert.equal(spaRes.isInteractiveApp, true);
    assert.equal(spaRes.contentHtml, '');

    // P0-2: verifyRssSinceYear NEVER stamps current year or currentYear-1 as "RSS since YYYY"
    const nowYear = new Date().getUTCFullYear();
    assert.equal(verifyRssSinceYear(nowYear, nowYear), null, 'Current year must never become RSS since YYYY');
    assert.equal(verifyRssSinceYear(nowYear - 1, nowYear), null, 'Rolling 1-year window must not claim RSS since YYYY');
    assert.equal(verifyRssSinceYear(nowYear - 2, nowYear), nowYear - 2, '2+ years of verified feed history is allowed');
    assert.equal(verifyRssSinceYear(2018, nowYear), 2018);

    // P2-1: mergeAndRankHumanWebArticlesWithMeta returns honest totalAvailable before limit slicing
    const metaRanked = mergeAndRankHumanWebArticlesWithMeta(
      Array.from({ length: 10 }, (_, idx) => ({
        url: `https://indie-essay-${idx}.example.org/posts/craft-${idx}`,
        domain: `indie-essay-${idx}.example.org`,
        title: `Craft Essay ${idx}`,
        excerpt: 'Hand-built tools and small websites.',
        author: null,
        siteName: `indie-essay-${idx}.example.org`,
        siteUrl: `https://indie-essay-${idx}.example.org/`,
        feedUrl: null,
        publishedAt: null,
        source: 'marginalia',
        badges: [{ kind: 'marginalia', label: 'Marginalia small web' }],
        isDomainCard: false,
      })),
      {
        query: 'craft',
        smallwebByDomain: new Map(),
        vouchersByDomain: new Map(),
        memberCitersByDomain: new Map(),
        subscribedDomains: new Set(),
        subscribedFeedUrlKeys: new Set(),
      },
      4
    );
    assert.equal(metaRanked.articles.length, 4);
    assert.equal(metaRanked.totalAvailable, 10, 'totalAvailable must reflect all ranked results before limit slicing');
  }

  // ── 5. Seed disposable DB & test Blogroll/Outlink mining + live HTTP API ──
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
      url: 'https://commonrooms.org/feed.xml',
      title: 'Common Rooms',
      siteUrl: 'https://commonrooms.org/',
      description: 'Civic infrastructure and neighborhood spaces.',
    },
  });
  const benchNotes = await db.feed.create({
    data: {
      url: 'https://benchnotes.org/feed.xml',
      title: 'Bench Notes',
      siteUrl: 'https://benchnotes.org/',
      description: 'Shop jigs and woodworking.',
    },
  });
  const danLuuFeed = await db.feed.create({
    data: {
      url: 'https://danluu.com/atom.xml',
      title: 'Dan Luu',
      siteUrl: 'https://danluu.com/',
      description: 'Empirical systems essays.',
    },
  });
  const secretFeed = await db.feed.create({
    data: {
      url: 'https://secret-private-blog.org/feed.xml',
      title: 'Secret Feed',
      siteUrl: 'https://secret-private-blog.org/',
    },
  });

  // June follows Common Rooms, Bench Notes, and Dan Luu
  await db.subscription.create({ data: { userId: june.id, feedId: commonRooms.id } });
  await db.subscription.create({ data: { userId: june.id, feedId: benchNotes.id } });
  await db.subscription.create({ data: { userId: june.id, feedId: danLuuFeed.id } });
  await db.subscription.create({ data: { userId: maya.id, feedId: commonRooms.id } });
  await db.subscription.create({ data: { userId: blocked.id, feedId: secretFeed.id } });

  const now = Date.now();
  const HOUR = 3600_000;

  // Common Rooms links to craigmod.com (2 articles), jvns.ca (1), danluu.com (already subscribed),
  // plus self-domain and lots of social/CDN/tracking noise that MUST be filtered out!
  const crArticle1 = await db.article.create({
    data: {
      feedId: commonRooms.id,
      guid: 'cr-1',
      title: 'Books, walking, and neighborhood repair',
      url: 'https://commonrooms.org/posts/books-and-repair',
      content:
        '<p>Inspired by <a href="https://craigmod.com/essays/kissa/">Craig Mod</a> and ' +
        '<a href="https://jvns.ca/blog/2024/01/01/zines/">Julia Evans</a> and ' +
        '<a href="https://danluu.com/latency/">Dan Luu</a>.</p>' +
        '<p>Self link <a href="https://www.commonrooms.org/about">About us</a> should be ignored.</p>' +
        '<p>Noise links: ' +
        '<a href="https://twitter.com/example">Twitter</a> ' +
        '<a href="https://x.com/example">X</a> ' +
        '<a href="https://www.facebook.com/example">Facebook</a> ' +
        '<a href="https://www.instagram.com/example">Instagram</a> ' +
        '<a href="https://www.youtube.com/watch?v=dQw4w9WgXcQ">YouTube</a> ' +
        '<a href="https://www.reddit.com/r/programming">Reddit</a> ' +
        '<a href="https://www.amazon.com/dp/B000123">Amazon</a> ' +
        '<a href="https://en.wikipedia.org/wiki/RSS">Wikipedia</a> ' +
        '<a href="https://github.com/nodejs/node/issues/12345">GitHub Issue</a> ' +
        '<a href="https://bit.ly/short">Bitly</a> ' +
        '<a href="https://t.co/xyz123">t.co</a> ' +
        '<a href="https://ads.doubleclick.net/clk">DoubleClick</a> ' +
        '<a href="https://www.google.com/search?q=rss">Google</a> ' +
        '<a href="https://www.apple.com/mac/">Apple</a> ' +
        '<a href="https://cdn.craigmod.com/logo.png">CDN Asset</a></p>',
      publishedAt: new Date(now - 2 * HOUR),
    },
  });

  await db.article.create({
    data: {
      feedId: commonRooms.id,
      guid: 'cr-2',
      title: 'Second dispatch on print books',
      url: 'https://commonrooms.org/posts/print-books',
      content: '<p>Another thoughtful piece from <a href="https://craigmod.com/essays/books/">Craig Mod</a>.</p>',
      publishedAt: new Date(now - 5 * HOUR),
    },
  });

  // Bench Notes also links to craigmod.com (making voucherCount = 2 for craigmod.com!)
  await db.article.create({
    data: {
      feedId: benchNotes.id,
      guid: 'bn-1',
      title: 'Durable print tools',
      url: 'https://benchnotes.org/posts/durable-tools',
      content: '<p>Echoing <a href="https://craigmod.com/ridgeline/">Craig Mod Ridgeline</a> on small editions.</p>',
      publishedAt: new Date(now - 3 * HOUR),
    },
  });

  // Maya also cites craigmod.com in a Comment.links footnote
  await db.comment.create({
    data: {
      userId: maya.id,
      articleId: crArticle1.id,
      content: 'Strongly seconding Craig Mod here.',
      links: JSON.stringify([
        { url: 'https://craigmod.com/', feedUrl: 'https://craigmod.com/index.xml', title: 'Craig Mod' },
      ]),
    },
  });

  // Unit-verify blogrollService noise filter + outlink mining + neighborhood ranking
  assert.equal(isNoisyOutlinkUrl('https://github.com/nodejs/node/issues/123'), true);
  assert.equal(isNoisyOutlinkUrl('https://x.com/someone'), true);
  assert.equal(isNoisyOutlinkUrl('https://craigmod.com/essays/'), false);

  const mineStats = await mineOutlinksFromSubscribedArticles(june.id);
  assert.equal(mineStats.feedsScanned, 3);
  assert.ok(mineStats.edgesUpserted >= 3);

  const allEdges = await db.blogrollEdge.findMany();
  const edgeDomains = new Set(allEdges.map(e => e.targetDomain));
  assert.ok(edgeDomains.has('craigmod.com'), 'Expected craigmod.com in blogroll_edges');
  assert.ok(edgeDomains.has('jvns.ca'), 'Expected jvns.ca in blogroll_edges');
  assert.ok(!edgeDomains.has('commonrooms.org'), 'Self-domain must never be mined');
  for (const noisy of [
    'twitter.com',
    'x.com',
    'facebook.com',
    'instagram.com',
    'youtube.com',
    'reddit.com',
    'amazon.com',
    'en.wikipedia.org',
    'wikipedia.org',
    'github.com',
    'bit.ly',
    't.co',
    'doubleclick.net',
    'ads.doubleclick.net',
    'google.com',
    'apple.com',
  ]) {
    assert.ok(!edgeDomains.has(noisy), `Noisy host leaked into blogroll_edges: ${noisy}`);
  }

  const neighborhoodResult = await getNeighborhoodForUser(june.id);
  const neighborhood = neighborhoodResult.sites;
  assert.ok(!neighborhood.some(s => s.domain === 'danluu.com'), 'Already-subscribed feed must be excluded from neighborhood');
  assert.equal(neighborhood[0].domain, 'craigmod.com', 'Most-vouched site must rank first');
  assert.equal(neighborhood[0].voucherCount, 2);
  assert.ok(neighborhood[0].totalCitations >= 3);
  assert.deepEqual(
    neighborhood[0].vouchedBy.map(v => v.feedTitle).sort(),
    ['Bench Notes', 'Common Rooms']
  );
  assert.equal(neighborhood[0].inSmallWeb, true);
  assert.equal(neighborhood[0].isSubscribed, false);

  assert.equal(neighborhood[1].domain, 'jvns.ca');
  assert.equal(neighborhood[1].voucherCount, 1);
  assert.deepEqual(neighborhood[1].vouchedBy.map(v => v.feedTitle), ['Common Rooms']);
  assert.equal(neighborhood[1].inSmallWeb, true);

  // P1-3: Exact 2-Hop Graph math — totalCitations matches sum of row citations!
  const sumRowCitations = neighborhood.reduce((sum, s) => sum + s.totalCitations, 0);
  assert.equal(
    neighborhoodResult.totalCitations,
    sumRowCitations,
    'getNeighborhoodForUser().totalCitations must equal exact sum of row citations'
  );
  assert.equal(
    neighborhoodResult.edgeCount,
    neighborhood.reduce((sum, s) => sum + s.voucherCount, 0)
  );
  assert.ok(neighborhoodResult.edgesTotal >= neighborhoodResult.edgeCount);

  const voucherMap = await lookupNeighborhoodVouchers(
    ['craigmod.com', 'jvns.ca', 'unvouched.example.org'],
    [commonRooms.id, benchNotes.id]
  );
  assert.deepEqual(voucherMap.get('craigmod.com'), ['Bench Notes', 'Common Rooms']);
  assert.deepEqual(voucherMap.get('jvns.ca'), ['Common Rooms']);
  assert.equal(voucherMap.has('unvouched.example.org'), false);

  // Unit-verify readExternalArticle end-to-end with mocked DNS + HTTPS transport (offline safe!)
  {
    const origLookup = dns.lookup;
    const origHttpsRequest = https.request;
    try {
      dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
      https.request = (_url, _options, callback) => {
        const req = new EventEmitter();
        req.destroy = err => {
          if (err) req.emit('error', err);
          req.emit('close');
        };
        req.end = () =>
          process.nextTick(() => {
            const res = new PassThrough();
            res.statusCode = 200;
            res.statusMessage = 'OK';
            res.headers = { 'content-type': 'text/html; charset=utf-8' };
            callback(res);
            res.end(
              '<!doctype html><html><head>' +
                '<title>Walking Notes</title>' +
                '<link rel="alternate" type="application/rss+xml" title="Craig Mod RSS" href="/index.xml" />' +
                '</head><body><article><h1>Walking Notes</h1>' +
                '<p>Walking across the Kii Peninsula with a small notebook and a camera teaches patience, rhythm, and sustained attention to ordinary details along mountain roads and quiet coastal towns.</p>' +
                '<p>Every town has a kissaten where the coffee is poured slowly through flannel cloth, toast arrives thick and buttered, and the morning newspapers stay neatly hung on wooden dowels by the door.</p>' +
                '<p>After ten days on foot the pace of reading changes too: you want essays written by real people over seasons, not disposable chatter optimized for five seconds of attention.</p>' +
                '</article></body></html>'
            );
            res.on('end', () => req.emit('close'));
          });
        return req;
      };

      const readRes = await readExternalArticle(june.id, 'https://craigmod.com/essays/walking-notes/');
      assert.equal(readRes.domain, 'craigmod.com');
      assert.equal(readRes.title, 'Walking Notes');
      assert.equal(readRes.feedUrl, 'https://craigmod.com/index.xml');
      assert.equal(readRes.isSubscribed, false);
      assert.equal(readRes.isInteractiveApp, false);
      assert.equal(readRes.craft.scriptCount, 0);
      assert.equal(readRes.craft.trackerCount, 0);
      assert.equal(readRes.craft.hasRss, true);
      assert.equal(readRes.craft.rssSinceYear, null, 'Without multi-year feed proof, rssSinceYear must be null');
      assert.ok(readRes.wordCount >= 80);
      const kinds = readRes.badges.map(b => b.kind);
      assert.ok(kinds.includes('smallweb'), 'Expected Kagi Small Web badge');
      assert.ok(kinds.includes('blogroll'), 'Expected blogroll voucher badge');
      assert.equal(
        readRes.badges.find(b => b.kind === 'blogroll')?.label,
        'Linked by Bench Notes, Common Rooms',
        'Reader blogroll badge must name vouching feeds inline'
      );
      assert.ok(kinds.includes('footnote'), 'Expected community footnote badge');
      assert.ok(kinds.includes('craft'), 'Expected page-craft telemetry badge');
      assert.equal(
        readRes.badges.find(b => b.kind === 'rss')?.label,
        'RSS feed',
        'Must emit truthful "RSS feed" instead of false "RSS since <currentYear>"'
      );

      // Upstream HTTP 403 returns structured ExternalArticleError with upstreamStatus
      https.request = (_url, _options, callback) => {
        const req = new EventEmitter();
        req.destroy = () => req.emit('close');
        req.end = () =>
          process.nextTick(() => {
            const res = new PassThrough();
            res.statusCode = 403;
            res.statusMessage = 'Forbidden';
            res.headers = { 'content-type': 'text/html' };
            callback(res);
            res.end('<html>Forbidden</html>');
            res.on('end', () => req.emit('close'));
          });
        return req;
      };
      await assert.rejects(
        readExternalArticle(june.id, 'https://blocked-site.example.org/essay'),
        err =>
          err instanceof ExternalArticleError &&
          err.statusCode === 422 &&
          err.upstreamStatus === 403 &&
          /HTTP 403/i.test(err.message)
      );
    } finally {
      dns.lookup = origLookup;
      https.request = origHttpsRequest;
    }

    // SSRF guard must reject private & link-local destinations directly
    await assert.rejects(readExternalArticle(june.id, 'http://127.0.0.1/admin'), /Private or reserved/);
    await assert.rejects(
      readExternalArticle(june.id, 'http://169.254.169.254/latest/meta-data/'),
      /Private or reserved/
    );
  }

  // Unit-verify demoGuard allows POST /discover/read-article while blocking pin writes
  {
    let nextCalled = false;
    let statusCode = 0;
    let payload = null;
    const mockRes = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(body) {
        payload = body;
      },
      send() {},
    };
    demoGuard({ method: 'POST', path: '/discover/read-article' }, mockRes, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true, 'Demo mode must allow read-only POST /discover/read-article');

    nextCalled = false;
    demoGuard({ method: 'POST', path: '/lenses/abc/pins' }, mockRes, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false, 'Demo mode must block lens pin mutations');
    assert.equal(statusCode, 403);
    assert.equal(payload?.code, 'DEMO_READ_ONLY');
  }

  // ── 6. Integration tests against live backend/dist/index.js ───────────────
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

  child = spawn(process.execPath, ['backend/dist/index.js'], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', d => { logs += d; });
  child.stderr.on('data', d => { logs += d; });

  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/readyz`)).ok) break;
    } catch {}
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

  // 6a. GET /api/discover/open-web (smallweb + neighborhood + validation)
  const badOpenWeb = await call('/discover/open-web?source=all', 'GET', undefined, juneToken);
  assert.equal(badOpenWeb.status, 400);

  const swOpenWeb = await call('/discover/open-web?q=typography&source=smallweb&limit=2', 'GET', undefined, juneToken);
  const swOpenWebFull = await call('/discover/open-web?q=typography&source=smallweb&limit=20', 'GET', undefined, juneToken);
  assert.equal(swOpenWeb.status, 200);
  assert.equal(swOpenWebFull.status, 200);
  assert.equal(swOpenWeb.body.sourcesChecked.length, 1);
  assert.equal(swOpenWeb.body.sourcesChecked[0].source, 'smallweb');
  assert.equal(swOpenWeb.body.sourcesChecked[0].label, 'Kagi Small Web');
  assert.equal(swOpenWeb.body.sourcesChecked[0].status, 'ok');
  assert.ok(swOpenWeb.body.sourcesChecked[0].count >= 3);
  assert.equal(swOpenWeb.body.articles.length, 2);
  assert.ok(
    swOpenWeb.body.totalAvailable > swOpenWeb.body.articles.length,
    `Expected totalAvailable (${swOpenWeb.body.totalAvailable}) > sliced limit (2)`
  );
  // P0-2: Switchboard (limit=2) and Discover (limit=20) report IDENTICAL totalAvailable & provider counts,
  // and totalAvailable >= max(sourcesChecked.count) ALWAYS!
  assert.equal(
    swOpenWeb.body.totalAvailable,
    swOpenWebFull.body.totalAvailable,
    'Switchboard and Discover must report identical totalAvailable regardless of limit'
  );
  assert.deepEqual(
    swOpenWeb.body.sourcesChecked,
    swOpenWebFull.body.sourcesChecked,
    'Switchboard and Discover must report identical sourcesChecked counts'
  );
  const maxSourceCount = Math.max(...swOpenWeb.body.sourcesChecked.map(s => s.count));
  assert.ok(
    swOpenWeb.body.totalAvailable >= maxSourceCount,
    `Invariant violated: totalAvailable (${swOpenWeb.body.totalAvailable}) < max provider count (${maxSourceCount})`
  );
  assert.ok(swOpenWeb.body.smallWebDomainCount >= 120);
  assert.ok(swOpenWeb.body.blogrollEdgeCount >= 3);
  assert.ok(swOpenWeb.body.articles[0].badges.some(b => b.kind === 'smallweb'));
  assert.ok(swOpenWeb.body.articles[0].badges.some(b => b.kind === 'rss'));

  // Unconfigured Are.na reports status='unavailable' with reason (NEVER 'empty')
  const arenaOpenWeb = await call('/discover/open-web?q=design&source=arena', 'GET', undefined, juneToken);
  assert.equal(arenaOpenWeb.status, 200);
  assert.equal(arenaOpenWeb.body.sourcesChecked.length, 1);
  assert.equal(arenaOpenWeb.body.sourcesChecked[0].source, 'arena');
  assert.equal(arenaOpenWeb.body.sourcesChecked[0].status, 'unavailable');
  assert.equal(arenaOpenWeb.body.sourcesChecked[0].count, 0);
  assert.match(arenaOpenWeb.body.sourcesChecked[0].reason, /ARENA_ACCESS_TOKEN/);

  // Uncurated smallweb_domains entry uses clean domain as title (never mashed slug) & empty siteName
  await db.smallWebDomain.create({
    data: {
      domain: 'retrorepairsandrefurbs.com',
      feedUrl: 'https://retrorepairsandrefurbs.com/feed.xml',
      title: null,
      source: 'kagi-smallweb',
    },
  });
  const slugCheck = await call('/discover/open-web?q=retrorepairs&source=smallweb', 'GET', undefined, juneToken);
  assert.equal(slugCheck.status, 200);
  assert.equal(slugCheck.body.articles[0].title, 'retrorepairsandrefurbs.com');
  assert.equal(slugCheck.body.articles[0].siteName, '');
  assert.equal(slugCheck.body.articles[0].isDomainCard, true);

  const nbOpenWeb = await call('/discover/open-web?q=craig&source=neighborhood', 'GET', undefined, juneToken);
  assert.equal(nbOpenWeb.status, 200);
  assert.equal(nbOpenWeb.body.articles[0].domain, 'craigmod.com');
  assert.deepEqual(nbOpenWeb.body.articles[0].vouchedByFeeds, ['Bench Notes', 'Common Rooms']);
  assert.deepEqual(nbOpenWeb.body.articles[0].vouchedByMembers, ['maya']);
  const nbBadgeKinds = nbOpenWeb.body.articles[0].badges.map(b => b.kind);
  assert.ok(nbBadgeKinds.includes('smallweb'));
  assert.ok(nbBadgeKinds.includes('blogroll'));
  assert.equal(
    nbOpenWeb.body.articles[0].badges.find(b => b.kind === 'blogroll')?.label,
    'Linked by Bench Notes, Common Rooms'
  );
  assert.ok(nbBadgeKinds.includes('footnote'));
  assert.ok(nbBadgeKinds.includes('rss'));

  // 6b. GET /api/discover/neighborhood
  const nbRes = await call('/discover/neighborhood', 'GET', undefined, juneToken);
  assert.equal(nbRes.status, 200);
  assert.ok(nbRes.body.totalEdges >= 3);
  assert.equal(
    nbRes.body.totalCitations,
    nbRes.body.sites.reduce((sum, s) => sum + s.totalCitations, 0),
    'API totalCitations must match exact sum of returned row citations'
  );
  assert.equal(
    nbRes.body.edgeCount,
    nbRes.body.sites.reduce((sum, s) => sum + s.voucherCount, 0)
  );
  assert.ok(nbRes.body.edgesTotal >= nbRes.body.edgeCount);
  assert.ok(nbRes.body.crawledFeedCount >= 2);
  assert.ok(typeof nbRes.body.lastMinedAt === 'string');
  assert.equal(nbRes.body.sites[0].domain, 'craigmod.com');
  assert.equal(nbRes.body.sites[0].voucherCount, 2);
  assert.equal(nbRes.body.sites[0].vouchedBy[0].feedTitle.length > 0, true);
  assert.equal(nbRes.body.sites[0].inSmallWeb, true);
  assert.equal(nbRes.body.sites[0].isSubscribed, false);
  assert.ok(!nbRes.body.sites.some(s => s.domain === 'danluu.com'));

  const nbFiltered = await call('/discover/neighborhood?q=julia', 'GET', undefined, juneToken);
  assert.equal(nbFiltered.status, 200);
  assert.deepEqual(nbFiltered.body.sites.map(s => s.domain), ['jvns.ca']);

  // 6c. POST /api/discover/read-article SSRF protections over HTTP
  for (const blockedUrl of [
    'http://127.0.0.1/internal',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/secret',
    'http://localhost/admin',
  ]) {
    const ssrfRes = await call('/discover/read-article', 'POST', { url: blockedUrl }, juneToken);
    assert.equal(ssrfRes.status, 422, `Expected 422 SSRF block for ${blockedUrl}, got ${ssrfRes.status}`);
  }

  // 6d. Pin-to-Lens Reading Table persistence, upsert, _count.pins & owner-only 403
  const lensRes = await call(
    '/lenses',
    'POST',
    { name: 'Small Web Print & Craft', query: 'repair OR print', isShared: true },
    juneToken
  );
  assert.equal(lensRes.status, 201);
  const lensId = lensRes.body.id;

  const pinPayload = {
    url: 'https://craigmod.com/essays/kissa/',
    title: 'Kissa by Kissa',
    excerpt: 'Walking rural Japan and making a small cloth-bound book.',
    author: 'Craig Mod',
    siteName: 'Craig Mod',
    siteUrl: 'https://craigmod.com/',
    feedUrl: 'https://craigmod.com/index.xml',
    publishedAt: '2025-10-01T00:00:00.000Z',
    note: 'Reference for our print edition.',
    badges: [
      { kind: 'smallweb', label: 'Kagi Small Web' },
      { kind: 'blogroll', label: 'Linked by 2 feeds you follow', detail: 'Bench Notes, Common Rooms' },
    ],
  };

  // Non-owner cannot pin to June's lens
  const hijackPin = await call(`/lenses/${lensId}/pins`, 'POST', pinPayload, mayaToken);
  assert.equal(hijackPin.status, 403);

  // Owner creates pin -> 201
  const createdPin = await call(`/lenses/${lensId}/pins`, 'POST', pinPayload, juneToken);
  assert.equal(createdPin.status, 201);
  assert.equal(createdPin.body.domain, 'craigmod.com');
  assert.equal(createdPin.body.title, 'Kissa by Kissa');
  assert.equal(createdPin.body.badges.length, 2);
  assert.equal(createdPin.body.badges[0].kind, 'smallweb');

  // Duplicate pin on same (lensId, url) upserts cleanly instead of duplicating
  const updatedPin = await call(
    `/lenses/${lensId}/pins`,
    'POST',
    { ...pinPayload, note: 'Updated table note for Thursday club.' },
    juneToken
  );
  assert.equal(updatedPin.status, 201);
  assert.equal(updatedPin.body.id, createdPin.body.id, 'Duplicate pin must upsert same row');
  assert.equal(updatedPin.body.note, 'Updated table note for Thursday club.');

  // GET /api/lenses includes _count.pins
  const lensesList = await call('/lenses', 'GET', undefined, juneToken);
  assert.equal(lensesList.status, 200);
  const juneListed = lensesList.body.mine.find(l => l.id === lensId);
  assert.equal(juneListed._count.pins, 1);

  // GET /api/lenses/:id/articles returns pinnedArticles with deserialized badges (for owner and shared reader)
  const lensExecJune = await call(`/lenses/${lensId}/articles`, 'GET', undefined, juneToken);
  assert.equal(lensExecJune.status, 200);
  assert.equal(lensExecJune.body.pinnedArticles.length, 1);
  assert.equal(lensExecJune.body.pinnedArticles[0].note, 'Updated table note for Thursday club.');
  assert.equal(lensExecJune.body.pinnedArticles[0].badges[1].kind, 'blogroll');

  const lensExecMaya = await call(`/lenses/${lensId}/articles`, 'GET', undefined, mayaToken);
  assert.equal(lensExecMaya.status, 200);
  assert.equal(lensExecMaya.body.pinnedArticles.length, 1);

  // Non-owner cannot delete June's pin
  const hijackDelete = await call(`/lenses/${lensId}/pins/${createdPin.body.id}`, 'DELETE', undefined, mayaToken);
  assert.equal(hijackDelete.status, 403);

  // Owner deletes pin -> 204
  const deletedPin = await call(`/lenses/${lensId}/pins/${createdPin.body.id}`, 'DELETE', undefined, juneToken);
  assert.equal(deletedPin.status, 204);

  const lensExecAfter = await call(`/lenses/${lensId}/articles`, 'GET', undefined, juneToken);
  assert.equal(lensExecAfter.status, 200);
  assert.equal(lensExecAfter.body.pinnedArticles.length, 0);
  assert.equal(lensExecAfter.body.lens._count.pins, 0);

  console.log(
    `PASS human-web (migrate ${migrateMs}ms): additive migration, query parser keywords, Kagi Small Web seed/lookup/search, 2-hop blogroll outlink mining & noise exclusion, neighborhood ranking, slop filter, multi-source provenance badge merging, clean HTML reader & page-craft telemetry + XSS/SSRF guards, Pin-to-Lens CRUD & ownership, and Demo allowlist`
  );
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
