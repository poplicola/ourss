/**
 * End-to-end DB + HTTP verification of the four calm thread-notification rules:
 *  1. Thread participants (not bystanders on other threads) get emailed when someone replies in the thread.
 *  2. Emails cancel silently if the member reads the thread in-app before the batch window fires.
 *  3. Door-knock latch: one nudge per thread until the member returns (read/comment/mark-read) or 24h passes;
 *     explicit @mentions always break through the latch.
 *  4. Existing article toolbar Following/unsubscribe toggle mutes bell + email for that thread (except @mentions).
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const ROOT = path.resolve(import.meta.dirname, '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const bcrypt = require('bcrypt');
const { PrismaClient } = require('@prisma/client');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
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
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}/readyz`);
}

async function api(base, method, p, token, body) {
  const res = await fetch(`${base}/api${p}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  return { status: res.status, body: json, text };
}

const sentEmails = [];
const mockResend = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    try {
      const parsed = JSON.parse(body);
      sentEmails.push({
        to: Array.isArray(parsed.to) ? parsed.to[0] : parsed.to,
        subject: parsed.subject,
        html: parsed.html,
        text: parsed.text,
      });
    } catch {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ id: `mock-${sentEmails.length}` }));
  });
});

const temp = await mkdtemp(path.join(tmpdir(), 'ourss-thread-balance-'));
const dbUrl = `file:${temp}/test.db`;
const port = await freePort();
const resendPort = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
let server;

try {
  await new Promise((resolve) => mockResend.listen(resendPort, '127.0.0.1', resolve));

  const env = {
    ...process.env,
    DATABASE_URL: dbUrl,
    PORT: String(port),
    JWT_SECRET: 'thread-balance-test-secret-min-32-chars!',
    NODE_ENV: 'production',
    BASE_URL: baseUrl,
    FRONTEND_URL: baseUrl,
    PUBLIC_URL: baseUrl,
    CORS_ORIGIN: baseUrl,
    DISABLE_POLLING: 'true',
    RESEND_API_KEY: 're_test_mock_key',
    RESEND_BASE_URL: `http://127.0.0.1:${resendPort}`,
    DEFAULT_FROM_EMAIL: 'table@example.invalid',
    DEFAULT_FROM_NAME: 'Fourfold ourss',
    ACTIVITY_EMAIL_BATCH_MS: '300',
    ACTIVITY_EMAIL_IMMEDIATE_MS: '100',
  };

  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: path.join(ROOT, 'backend'),
    env,
    stdio: 'pipe',
  });

  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  await prisma.instance.create({
    data: { name: 'Fourfold ourss', allowRegistration: true, maxUsers: 0 },
  });
  await prisma.setting.upsert({
    where: { key: 'email_activity_notifications_enabled' },
    update: { value: 'true' },
    create: { key: 'email_activity_notifications_enabled', value: 'true' },
  });

  const pwHash = await bcrypt.hash('password123', 4);
  const andrew = await prisma.user.create({
    data: { username: 'andrew', displayName: 'Andrew', email: 'andrew@example.invalid', password: pwHash, emailActivityNotifications: true, emailActivityFrequency: 'batched' },
  });
  const jay = await prisma.user.create({
    data: { username: 'jay', displayName: 'Jay', email: 'jay@example.invalid', password: pwHash, emailActivityNotifications: true, emailActivityFrequency: 'batched' },
  });
  const bobby = await prisma.user.create({
    data: { username: 'bobby', displayName: 'Bobby', email: 'bobby@example.invalid', password: pwHash, emailActivityNotifications: true, emailActivityFrequency: 'batched' },
  });

  const feed = await prisma.feed.create({
    data: { url: 'https://example.invalid/rss.xml', title: 'Test Feed', siteUrl: 'https://example.invalid' },
  });
  for (const u of [andrew, jay, bobby]) {
    await prisma.subscription.create({ data: { userId: u.id, feedId: feed.id } });
  }
  const article = await prisma.article.create({
    data: {
      feedId: feed.id,
      guid: 'holmes-1',
      title: 'Elizabeth Holmes Documentary',
      url: 'https://example.invalid/holmes',
      content: '<p>Documentary review.</p>',
      publishedAt: new Date(),
    },
  });

  server = spawn('node', ['dist/index.js'], {
    cwd: path.join(ROOT, 'backend'),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForReady(baseUrl);

  const login = async (username) => {
    const r = await api(baseUrl, 'POST', '/auth/login', null, { usernameOrEmail: username, password: 'password123' });
    assert.equal(r.status, 200);
    return r.body.token;
  };
  const [tokAndrew, tokJay, tokBobby] = await Promise.all([login('andrew'), login('jay'), login('bobby')]);

  // ── RULE 1: Thread participants get emailed when starter replies back; bystanders on another thread stay quiet ──
  const threadA = await api(baseUrl, 'POST', '/comments', tokAndrew, { articleId: article.id, content: 'Loved this documentary.' });
  assert.equal(threadA.status, 201);
  // Bobby starts a SEPARATE top-level thread on the same article (bystander to Thread A)
  const threadB = await api(baseUrl, 'POST', '/comments', tokBobby, { articleId: article.id, content: 'Interesting cinematography.' });
  assert.equal(threadB.status, 201);
  // Jay replies inside Andrew's Thread A
  const jayReply = await api(baseUrl, 'POST', '/comments', tokJay, { articleId: article.id, parentId: threadA.body.id, content: 'Have you seen it?' });
  assert.equal(jayReply.status, 201);

  // Wait for Andrew's reply email to flush and clear the email capture array
  await new Promise((r) => setTimeout(r, 550));
  assert.equal(sentEmails.some((e) => e.to === 'andrew@example.invalid'), true, 'Andrew should get emailed for Jay reply');
  sentEmails.length = 0;

  // Andrew replies BACK in his own Thread A (parentId = threadA.id, matching ArticleReader UI)
  const andrewBack = await api(baseUrl, 'POST', '/comments', tokAndrew, { articleId: article.id, parentId: threadA.body.id, content: 'Yes! It was great.' });
  assert.equal(andrewBack.status, 201);
  await new Promise((r) => setTimeout(r, 550));

  const jayEmails1 = sentEmails.filter((e) => e.to === 'jay@example.invalid');
  const bobbyEmails1 = sentEmails.filter((e) => e.to === 'bobby@example.invalid');
  assert.equal(jayEmails1.length, 1, `Jay (Thread A participant) should get 1 email, got ${jayEmails1.length}`);
  assert.match(jayEmails1[0].subject, /Andrew replied in the thread/i);
  assert.equal(bobbyEmails1.length, 0, 'Bobby (Thread B bystander) must NOT get emailed for Thread A replies');

  // ── RULE 3: Door-knock latch stays quiet on follow-up replies until Jay returns; @mention breaks through ──
  sentEmails.length = 0;
  const andrewFollowup = await api(baseUrl, 'POST', '/comments', tokAndrew, { articleId: article.id, parentId: threadA.body.id, content: 'Also love Nathan Fielder.' });
  assert.equal(andrewFollowup.status, 201);
  await new Promise((r) => setTimeout(r, 550));
  assert.equal(sentEmails.filter((e) => e.to === 'jay@example.invalid').length, 0, 'Second reply while away must be suppressed by door-knock latch');

  // Explicit @jay mention MUST break through the cooldown latch
  const andrewMention = await api(baseUrl, 'POST', '/comments', tokAndrew, {
    articleId: article.id,
    parentId: threadA.body.id,
    content: 'Hey @jay watch the ending!',
    mentions: ['jay'],
  });
  assert.equal(andrewMention.status, 201);
  await new Promise((r) => setTimeout(r, 550));
  const jayMentionEmails = sentEmails.filter((e) => e.to === 'jay@example.invalid');
  assert.equal(jayMentionEmails.length, 1, 'Explicit @mention must break through thread cooldown');
  assert.match(jayMentionEmails[0].subject, /mentioned you/i);

  // Opening the article marks Jay's unread notifications read AND resets the door-knock latch!
  sentEmails.length = 0;
  const opened = await api(baseUrl, 'GET', `/articles/${article.id}`, tokJay);
  assert.equal(opened.status, 200);
  const unreadAfterOpen = await prisma.notification.count({ where: { userId: jay.id, read: false } });
  assert.equal(unreadAfterOpen, 0, 'Opening article should mark its notifications read');

  // Now Andrew replies again while Jay is away -> latch was reset, so Jay gets 1 fresh nudge!
  const andrewAfterReturn = await api(baseUrl, 'POST', '/comments', tokAndrew, { articleId: article.id, parentId: threadA.body.id, content: 'Did you start watching it?' });
  assert.equal(andrewAfterReturn.status, 201);
  await new Promise((r) => setTimeout(r, 550));
  assert.equal(sentEmails.filter((e) => e.to === 'jay@example.invalid').length, 1, 'Returning to article should reset latch for next away reply');

  // ── RULE 2: Cancel email silently if Jay reads the reply in-app BEFORE the batch timer fires ──
  await api(baseUrl, 'GET', `/articles/${article.id}`, tokJay); // reset latch
  sentEmails.length = 0;
  const andrewQuick = await api(baseUrl, 'POST', '/comments', tokAndrew, { articleId: article.id, parentId: threadA.body.id, content: 'Quick thought.' });
  assert.equal(andrewQuick.status, 201);
  await new Promise((r) => setTimeout(r, 80));
  // Jay opens the article during the 300ms batch window!
  await api(baseUrl, 'GET', `/articles/${article.id}`, tokJay);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(sentEmails.filter((e) => e.to === 'jay@example.invalid').length, 0, 'Email must cancel silently when member reads thread during batch window');

  // ── RULE 4: Clicking Following to unfollow mutes thread bell + email (except explicit @mentions) ──
  sentEmails.length = 0;
  const unsub = await api(baseUrl, 'DELETE', `/articles/${article.id}/unsubscribe`, tokJay);
  assert.equal(unsub.status, 204);
  const notifCountBefore = await prisma.notification.count({ where: { userId: jay.id } });
  const andrewAfterMute = await api(baseUrl, 'POST', '/comments', tokAndrew, { articleId: article.id, parentId: threadA.body.id, content: 'Chatty follow-up after mute.' });
  assert.equal(andrewAfterMute.status, 201);
  await new Promise((r) => setTimeout(r, 550));
  const notifCountAfter = await prisma.notification.count({ where: { userId: jay.id } });
  assert.equal(notifCountAfter, notifCountBefore, 'Unfollowed article must not create thread reply notifications');
  assert.equal(sentEmails.filter((e) => e.to === 'jay@example.invalid').length, 0, 'Unfollowed article must not send thread reply emails');

  // Explicit @mention STILL reaches Jay even when muted
  const mentionAfterMute = await api(baseUrl, 'POST', '/comments', tokAndrew, {
    articleId: article.id,
    parentId: threadA.body.id,
    content: '@jay one direct question',
    mentions: ['jay'],
  });
  assert.equal(mentionAfterMute.status, 201);
  await new Promise((r) => setTimeout(r, 550));
  assert.equal(sentEmails.filter((e) => e.to === 'jay@example.invalid').length, 1, 'Explicit @mention must still reach user after unfollowing thread');

  await prisma.$disconnect();
  console.log('PASS thread-notification-balance: thread participants emailed, bystanders excluded, skip-if-read-in-app, 1-nudge door-knock latch + return reset, @mention breakthrough, and Following mute');
} finally {
  server?.kill('SIGTERM');
  mockResend.close();
  await rm(temp, { recursive: true, force: true }).catch(() => {});
}
