/**
 * Regression tests for optional onboarding, retention emails, Host Starter Shelf,
 * Friends "Since you were last here" recap, 1-click signed email unsubscribe,
 * and optional mobile deep links (AASA / assetlinks).
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const require = createRequire(path.join(root, 'package.json'));
const bcrypt = require('bcrypt');
const { PrismaClient } = require('@prisma/client');

const temp = await mkdtemp(path.join(tmpdir(), 'ourss-onboarding-test-'));
const tempDbUrl = `file:${temp}/test.db`;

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

async function waitForReady(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/readyz`);
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Server did not become ready');
}

const port = await getFreePort();
const baseUrl = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  NODE_ENV: 'test',
  PORT: String(port),
  BASE_URL: baseUrl,
  DATABASE_URL: tempDbUrl,
  JWT_SECRET: 'test-onboarding-retention-secret-0123456789abcdef',
  INSTANCE_NAME: 'Test Club',
  ALLOW_REGISTRATION: 'true',
  DIGEST_ENABLED: 'false',
  DEFAULT_FROM_EMAIL: 'stale@env.example',
  DEFAULT_FROM_NAME: 'Stale Env Name',
  FEATURES: 'digests,social,export',
};

execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
  cwd: path.join(root, 'backend'),
  env,
  stdio: 'pipe',
});

const prisma = new PrismaClient({ datasources: { db: { url: tempDbUrl } } });
const pwHash = await bcrypt.hash('password123', 10);
const oldDate = new Date(Date.now() - 48 * 60 * 60 * 1000);
const recentDate = new Date(Date.now() - 2 * 60 * 60 * 1000);

const admin = await prisma.user.create({
  data: {
    username: 'host',
    email: 'host@example.com',
    password: pwHash,
    displayName: 'Host User',
    role: 'admin',
    isAdmin: true,
    lastFriendsVisitAt: oldDate,
  },
});
const friend = await prisma.user.create({
  data: {
    username: 'friend',
    email: 'friend@example.com',
    password: pwHash,
    displayName: 'Friend Reader',
  },
});
const feed = await prisma.feed.create({
  data: { url: 'https://example.org/rss.xml', title: 'Example Blog', siteUrl: 'https://example.org' },
});
const article = await prisma.article.create({
  data: {
    feedId: feed.id,
    guid: 'g1',
    title: 'Calm software endures',
    url: 'https://example.org/calm',
    content: '<p>Long live calm reading rooms.</p>',
    publishedAt: recentDate,
  },
});
const share = await prisma.share.create({
  data: {
    userId: friend.id,
    articleId: article.id,
    note: 'Worth five quiet minutes.',
    isPublic: true,
    createdAt: recentDate,
  },
});
await prisma.comment.create({
  data: {
    userId: friend.id,
    articleId: article.id,
    content: 'Especially the part on weekly cadence.',
    createdAt: new Date(Date.now() - 60 * 60 * 1000),
  },
});

const server = spawn('node', ['dist/index.js'], {
  cwd: path.join(root, 'backend'),
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
});

try {
  await waitForReady(baseUrl);

  // 1. Optional services start cleanly OFF with zero errors
  const inst = await fetch(`${baseUrl}/api/instance`).then((r) => r.json());
  assert.equal(inst.emailConfigured, false);

  const aasaOff = await fetch(`${baseUrl}/.well-known/apple-app-site-association`);
  assert.equal(aasaOff.status, 404);
  const assetOff = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
  assert.equal(assetOff.status, 404);

  // Login as admin
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usernameOrEmail: 'host', password: 'password123' }),
  }).then((r) => r.json());
  const authHeaders = {
    Authorization: `Bearer ${login.token}`,
    'Content-Type': 'application/json',
  };

  // 2. Host Starter Shelf works completely standalone without Resend/OpenAI
  const putStarter = await fetch(`${baseUrl}/api/admin/starter-feeds`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({
      feeds: [
        { url: 'https://example.org/rss.xml', title: 'Example Blog', note: 'Great weekly essays.' },
      ],
    }),
  });
  assert.equal(putStarter.status, 200);
  const obCtx = await fetch(`${baseUrl}/api/discover/onboarding-context`, {
    headers: authHeaders,
  }).then((r) => r.json());
  assert.equal(obCtx.hostPicks.length, 1);
  assert.equal(obCtx.hostPicks[0].title, 'Example Blog');
  assert.equal(obCtx.recentShares.length, 1);
  assert.equal(obCtx.recentShares[0].articleId, article.id);

  // 3. Friends "Since you were last here" recap + mark-friends-visited
  const recap1 = await fetch(`${baseUrl}/api/social/since-last-visit`, {
    headers: authHeaders,
  }).then((r) => r.json());
  assert.equal(recap1.highlights.length, 1);
  assert.equal(recap1.highlights[0].articleId, article.id);
  assert.equal(recap1.newSharesCount, 1);
  assert.equal(recap1.newCommentsCount, 1);

  const markRes = await fetch(`${baseUrl}/api/social/mark-friends-visited`, {
    method: 'POST',
    headers: authHeaders,
  });
  assert.equal(markRes.status, 200);
  const recap2 = await fetch(`${baseUrl}/api/social/since-last-visit`, {
    headers: authHeaders,
  }).then((r) => r.json());
  assert.equal(recap2.highlights.length, 0, 'Recap should clear once visited');

  // 4. Optional email feature flags save & report cleanly in Admin Integrations
  const emailSave = await fetch(`${baseUrl}/api/admin/integrations/email`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({
      fromEmail: 'table@example.com',
      fromName: 'Test Club',
      tableDigestEnabled: true,
      tableDigestSchedule: '0 14 * * 0',
      onboardingEnabled: true,
      activityNotificationsEnabled: true,
    }),
  });
  assert.equal(emailSave.status, 200);
  const emailStatus = await emailSave.json();
  assert.equal(emailStatus.configured, false, 'Still unconfigured without Resend key');
  assert.equal(emailStatus.fromEmail, 'table@example.com', 'Admin UI fromEmail must override env default');
  assert.equal(emailStatus.fromName, 'Test Club', 'Admin UI fromName must override env default');
  assert.equal(emailStatus.tableDigestEnabled, true);
  assert.equal(emailStatus.onboardingEnabled, true);
  assert.equal(emailStatus.activityNotificationsEnabled, true);

  // Triggering Table digest without Resend key safely no-ops
  const trig = await fetch(`${baseUrl}/api/admin/email/table-digest/trigger`, {
    method: 'POST',
    headers: authHeaders,
  }).then((r) => r.json());
  assert.equal(trig.sent, 0);

  // 5. Optional Deep Links (AASA + Android assetlinks + Smart App Banner)
  const dlSave = await fetch(`${baseUrl}/api/admin/integrations/deep-links`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({
      iosTeamId: 'TEAM999999',
      iosBundleId: 'co.fourfold.ourss',
      iosAppStoreId: '6740000001',
      androidPackage: 'co.fourfold.ourss',
      androidFingerprints: 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99',
    }),
  });
  assert.equal(dlSave.status, 200);

  const aasaOn = await fetch(`${baseUrl}/.well-known/apple-app-site-association`);
  assert.equal(aasaOn.status, 200);
  const aasaDoc = await aasaOn.json();
  assert.equal(aasaDoc.applinks.details[0].appIDs[0], 'TEAM999999.co.fourfold.ourss');

  const assetOn = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
  assert.equal(assetOn.status, 200);
  const assetDoc = await assetOn.json();
  assert.equal(assetDoc[0].target.package_name, 'co.fourfold.ourss');

  const shareHtml = await fetch(`${baseUrl}/s/${share.id}`).then((r) => r.text());
  assert.ok(shareHtml.includes('apple-itunes-app'), 'Smart App Banner missing');

  // 6. One-click HMAC-signed unsubscribe works without auth & rejects tampered tokens
  process.env.DATABASE_URL = tempDbUrl;
  process.env.JWT_SECRET = env.JWT_SECRET;
  const { createEmailUnsubscribeToken } = require(path.join(root, 'backend/dist/services/emailLayout.js'));
  const validTok = createEmailUnsubscribeToken(admin.id, 'activity');
  const badRes = await fetch(`${baseUrl}/api/account/email-unsubscribe?token=${encodeURIComponent(validTok + 'x')}`);
  assert.equal(badRes.status, 400, 'Tampered unsubscribe token must be rejected');

  const goodRes = await fetch(`${baseUrl}/api/account/email-unsubscribe?token=${encodeURIComponent(validTok)}`);
  assert.equal(goodRes.status, 200);
  const updatedHost = await prisma.user.findUnique({ where: { id: admin.id } });
  assert.equal(updatedHost.emailActivityNotifications, false);
  assert.equal(updatedHost.emailActivityFrequency, 'off');

  // 7. Member profile email preference & frequency controls work via PATCH /api/auth/profile
  const prefPatch = await fetch(`${baseUrl}/api/auth/profile`, {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({ emailActivityFrequency: 'daily', emailOnboarding: false }),
  });
  assert.equal(prefPatch.status, 200);
  const prefJson = await prefPatch.json();
  assert.equal(prefJson.emailActivityNotifications, true);
  assert.equal(prefJson.emailActivityFrequency, 'daily');
  assert.equal(prefJson.emailOnboarding, false);

  const prefOff = await fetch(`${baseUrl}/api/auth/profile`, {
    method: 'PATCH',
    headers: authHeaders,
    body: JSON.stringify({ emailActivityFrequency: 'off' }),
  });
  assert.equal(prefOff.status, 200);
  const prefOffJson = await prefOff.json();
  assert.equal(prefOffJson.emailActivityNotifications, false);
  assert.equal(prefOffJson.emailActivityFrequency, 'off');

  // 8. Optional TestFlight beta invite URL validation + /api/instance exposure
  const badTf = await fetch(`${baseUrl}/api/admin/integrations/deep-links`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ iosTestflightUrl: 'https://evil.example.com/join/abc' }),
  });
  assert.equal(badTf.status, 400, 'Non-TestFlight URL must be rejected');

  const goodTf = await fetch(`${baseUrl}/api/admin/integrations/deep-links`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ iosTestflightUrl: 'https://testflight.apple.com/join/Wave2Test' }),
  });
  assert.equal(goodTf.status, 200);
  const instWithTf = await fetch(`${baseUrl}/api/instance`).then((r) => r.json());
  assert.equal(instWithTf.testflightUrl, 'https://testflight.apple.com/join/Wave2Test');

  const clearTf = await fetch(`${baseUrl}/api/admin/integrations/deep-links`, {
    method: 'PUT',
    headers: authHeaders,
    body: JSON.stringify({ iosTestflightUrl: '' }),
  });
  assert.equal(clearTf.status, 200);
  const instClearedTf = await fetch(`${baseUrl}/api/instance`).then((r) => r.json());
  assert.equal(instClearedTf.testflightUrl, null);

  // 9. Active conversations view=discussions returns commented articles with participants & excludes bare shares
  const art2 = await prisma.article.create({
    data: {
      feedId: feed.id,
      guid: 'uncommented-share-guid',
      title: 'Quiet bare share without comments',
      content: '<p>Just sharing an interesting link.</p>',
      url: 'https://example.com/quiet-share',
      publishedAt: new Date(),
    },
  });
  await prisma.share.create({
    data: { userId: friend.id, articleId: art2.id, note: 'Just sharing', isPublic: true },
  });
  await prisma.comment.create({
    data: { userId: admin.id, articleId: article.id, content: 'Great essay — let us discuss.' },
  });
  const allConv = await fetch(`${baseUrl}/api/social/conversations?limit=20&offset=0`, { headers: authHeaders }).then((r) => r.json());
  const discConv = await fetch(`${baseUrl}/api/social/conversations?limit=20&offset=0&view=discussions`, { headers: authHeaders }).then((r) => r.json());
  assert.equal(allConv.length, 2, 'Everything view should show both shared and discussed items');
  assert.equal(discConv.length, 1, 'Discussions view should filter to commented threads only');
  assert.equal(discConv[0].article.id, article.id);
  assert.ok(discConv[0].commentCount >= 1, 'Discussion row must carry commentCount');
  assert.ok(Array.isArray(discConv[0].participants) && discConv[0].participants.length >= 1, 'Discussion row must carry participants');
  assert.ok(Array.isArray(discConv[0].recentComments) && discConv[0].recentComments.length >= 1, 'Discussion row must carry recentComments');

  // 10. Sunday "On the table" digest includes comment-only articles, revived old shares,
  //     respects blocks, and keeps other voices visible when one member shares heavily.
  const thirdMember = await prisma.user.create({
    data: {
      username: 'andrew',
      email: 'andrew@example.com',
      password: pwHash,
      displayName: 'Andrew',
    },
  });
  const blockedMember = await prisma.user.create({
    data: {
      username: 'blocked_user',
      email: 'blocked@example.com',
      password: pwHash,
      displayName: 'Blocked',
    },
  });
  await prisma.userBlock.create({
    data: { userId: admin.id, blockedUserId: blockedMember.id },
  });

  // Comment-only article (no Share row) started by Andrew with a reply from Host
  const commentedOnlyArt = await prisma.article.create({
    data: {
      feedId: feed.id,
      guid: 'commented-only-guid',
      title: 'Biology discoveries to test in the lab',
      content: '<p>Experimental science and AI.</p>',
      url: 'https://example.org/bio',
      publishedAt: new Date(Date.now() - 36 * 60 * 60 * 1000),
    },
  });
  const andrewComment = await prisma.comment.create({
    data: {
      userId: thirdMember.id,
      articleId: commentedOnlyArt.id,
      content: 'Would love more chances for experimental science here.',
      createdAt: new Date(Date.now() - 30 * 60 * 60 * 1000),
    },
  });
  const hostReply = await prisma.comment.create({
    data: {
      userId: admin.id,
      articleId: commentedOnlyArt.id,
      parentId: andrewComment.id,
      content: 'Hints at how people can work with AI to advance a field.',
      createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    },
  });

  // Single passage-quoted comment-only article (must not duplicate the comment as "Latest from...")
  const passageOnlyArt = await prisma.article.create({
    data: {
      feedId: feed.id,
      guid: 'passage-only-guid',
      title: 'Having Lots of Choices',
      content: '<p>Good enough beats endless maximizing.</p>',
      url: 'https://example.org/choices',
      publishedAt: new Date(Date.now() - 40 * 60 * 60 * 1000),
    },
  });
  const passageComment = await prisma.comment.create({
    data: {
      userId: thirdMember.id,
      articleId: passageOnlyArt.id,
      quote: 'Good enough beats endless maximizing.',
      content: 'Love this line.',
      createdAt: new Date(Date.now() - 28 * 60 * 60 * 1000),
    },
  });

  // Old share (> 7 days ago) revived by a fresh comment this week
  const revivedArt = await prisma.article.create({
    data: {
      feedId: feed.id,
      guid: 'revived-share-guid',
      title: 'Old share revived by discussion',
      content: '<p>Revived thread.</p>',
      url: 'https://example.org/revived',
      publishedAt: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000),
    },
  });
  await prisma.share.create({
    data: {
      userId: friend.id,
      articleId: revivedArt.id,
      note: 'Worth bookmarking.',
      createdAt: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000),
    },
  });
  await prisma.comment.create({
    data: {
      userId: thirdMember.id,
      articleId: revivedArt.id,
      content: 'Coming back to this — still holds up.',
      createdAt: new Date(Date.now() - 26 * 60 * 60 * 1000),
    },
  });

  // Blocked user's comment must stay out of host's digest
  const blockedArt = await prisma.article.create({
    data: {
      feedId: feed.id,
      guid: 'blocked-guid',
      title: 'Should never appear for host',
      content: '<p>Hidden.</p>',
      url: 'https://example.org/blocked',
      publishedAt: new Date(),
    },
  });
  await prisma.comment.create({
    data: {
      userId: blockedMember.id,
      articleId: blockedArt.id,
      content: 'Blocked comment.',
      createdAt: new Date(),
    },
  });

  // Six very recent shares by Host alone — must NOT crowd out Andrew's earlier comment
  for (let i = 0; i < 6; i++) {
    const bulkArt = await prisma.article.create({
      data: {
        feedId: feed.id,
        guid: `bulk-share-${i}`,
        title: `Host share #${i + 1}`,
        content: '<p>Bulk share.</p>',
        url: `https://example.org/bulk-${i}`,
        publishedAt: new Date(Date.now() - (10 - i) * 60 * 1000),
      },
    });
    await prisma.share.create({
      data: {
        userId: admin.id,
        articleId: bulkArt.id,
        note: `Host note ${i + 1}`,
        createdAt: new Date(Date.now() - (10 - i) * 60 * 1000),
      },
    });
  }

  const { assembleTableDigestForUser, renderTableDigestEmail } = require(path.join(root, 'backend/dist/services/tableDigestEmailService.js'));
  const { prisma: servicePrisma } = require(path.join(root, 'backend/dist/config/database.js'));
  try {
    const tableData = await assembleTableDigestForUser(admin.id);
    assert.ok(tableData, 'Table digest data should assemble');
    assert.equal(tableData.shares.length, 6, 'Table digest should cap at 6 items');
    assert.ok(!tableData.shares.some((item) => item.articleId === blockedArt.id), 'Blocked user activity must be excluded');

    const andrewEntry = tableData.shares.find((item) => item.articleId === commentedOnlyArt.id);
    assert.ok(andrewEntry, 'Comment-only article from Andrew must appear despite 6 newer shares by Host');
    assert.equal(andrewEntry.kind, 'comment');
    assert.equal(andrewEntry.sharerName, 'Andrew');
    assert.equal(andrewEntry.note, 'Would love more chances for experimental science here.');
    assert.equal(andrewEntry.commentCount, 2);
    assert.equal(andrewEntry.latestCommenter, 'Host User');
    assert.ok(andrewEntry.latestCommentExcerpt?.includes('advance a field'));
    assert.equal(andrewEntry.latestCommentId, hostReply.id);

    const renderedTable = renderTableDigestEmail(tableData);
    assert.ok(renderedTable.html.includes('Biology discoveries to test in the lab'));
    assert.ok(renderedTable.html.includes('commented'));
    assert.ok(renderedTable.html.includes(`?comment=${hostReply.id}`), 'Comment-only entry should deep-link to comment');
    assert.ok(renderedTable.text.includes('Commented by Andrew'));

    // Also verify single passage comment rendering does not duplicate itself as "Latest from"
    const singleRendered = renderTableDigestEmail({
      ...tableData,
      shares: [
        {
          kind: 'comment',
          shareId: null,
          leadCommentId: passageComment.id,
          latestCommentId: passageComment.id,
          articleId: passageOnlyArt.id,
          title: passageOnlyArt.title,
          feedTitle: feed.title,
          sharerName: 'Andrew',
          sharerUsername: 'andrew',
          note: 'Love this line.',
          quote: 'Good enough beats endless maximizing.',
          commentCount: 1,
          latestCommenter: null,
          latestCommentExcerpt: null,
          createdAt: new Date().toISOString(),
        },
      ],
    });
    assert.ok(singleRendered.html.includes('Good enough beats endless maximizing.'));
    assert.ok(singleRendered.html.includes('Love this line.'));
    assert.ok(!singleRendered.html.includes('Latest from'), 'Single comment should not repeat as Latest from');
  } finally {
    await servicePrisma.$disconnect();
  }

  console.log('PASS onboarding-retention: optional email flags, frequency controls, TestFlight URL validation, active discussions filter, Sunday Table comment+share digest, standalone host starter shelf, since-last-visit recap, AASA/assetlinks, Smart App Banner, and signed 1-click unsubscribe');
} finally {
  server.kill('SIGTERM');
  await prisma.$disconnect();
  await rm(temp, { recursive: true, force: true });
}
