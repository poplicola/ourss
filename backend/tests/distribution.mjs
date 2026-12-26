// Disposable DB and process: never connects to production. Run after backend build.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import { once } from 'node:events';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { io as connectSocket } from 'socket.io-client';

const digestsEnabled = process.argv.includes('--digests');
const root = path.resolve(import.meta.dirname, '../..');
const temp = await mkdtemp(path.join(tmpdir(), 'ourss-distribution-'));
const listener = net.createServer(); listener.listen(0, '127.0.0.1'); await once(listener, 'listening');
const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, NODE_ENV: 'test', DATABASE_URL: `file:${temp}/test.db`,
  JWT_SECRET: 'test-only-secret-that-is-at-least-32-characters', PORT: String(port), BASE_URL: base,
  INSTANCE_SUPPORT_URL: 'https://example.invalid/support', INSTANCE_PRIVACY_URL: 'https://example.invalid/privacy', INSTANCE_RULES_URL: 'https://example.invalid/rules', CONTENT_FILTER_TERMS: 'blocked fixture phrase',
  DIGEST_ENABLED: 'false', FEATURES: digestsEnabled ? 'social,export,digests' : 'social,export', ALLOW_REGISTRATION: 'true', OPENAI_API_KEY: '',
  RESEND_API_KEY: '', OPENAI_API_KEY: '' };
let child;
let logs = '';
const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
try {
  execFileSync(path.join(root, 'node_modules/.bin/prisma'), ['migrate', 'deploy', '--schema', 'backend/prisma/schema.prisma'], { cwd: root, env, stdio: 'pipe' });
  const password = 'disposable-test-password';
  const passwordHash = await bcrypt.hash(password, 4);
  const admin = await db.user.create({ data: { username: 'admin', email: 'admin@example.invalid', password: passwordHash, isAdmin: true, role: 'admin' } });
  const member = await db.user.create({ data: { username: 'member', email: 'member@example.invalid', password: passwordHash } });
  const feed = await db.feed.create({ data: { url: 'https://example.invalid/feed', title: 'Fixture' } });
  await db.subscription.create({ data: { userId: member.id, feedId: feed.id } });
  const article = await db.article.create({ data: { feedId: feed.id, guid: 'fixture', title: 'Article', content: '<p>Fixture</p>', url: 'https://example.invalid/article' } });
  child = spawn(process.execPath, ['backend/dist/index.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', data => { logs += data; }); child.stderr.on('data', data => { logs += data; });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/readyz`)).ok) break; } catch {}
    if (child.exitCode !== null) throw new Error(`Server exited: ${logs}`);
    if (i === 99) throw new Error(`Server not ready: ${logs}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const call = async (route, method = 'GET', body, token) => fetch(`${base}/api/v1${route}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(route === '/auth/register' ? { acceptedRules: true, ...body } : body),
  });
  const login = async name => {
    const response = await call('/auth/login', 'POST', { usernameOrEmail: name, password });
    assert.equal(response.status, 200); return response.json();
  };
  const instance = await (await call('/instance')).json();
  assert.deepEqual(instance.apiVersions, ['1']);
  assert.equal(instance.mobileSafetyConfigured, true);
  assert.deepEqual(instance.features, { digests: digestsEnabled, collab: false });
  assert.deepEqual((await (await fetch(`${base}/api/instance`)).json()).features, instance.features);
  assert.equal(instance.policy.supportUrl, 'https://example.invalid/support');
  assert.equal((await fetch(`${base}/health`)).status, 200, 'No AI key needed');
  const native = await fetch(`${base}/api/instance`, { headers: { Origin: 'capacitor://localhost' } });
  assert.equal(native.headers.get('access-control-allow-origin'), 'capacitor://localhost');
  const untrusted = await fetch(`${base}/api/instance`, { headers: { Origin: 'https://untrusted.invalid' } });
  assert.equal(untrusted.headers.get('access-control-allow-origin'), null);
  const first = await login('member'); const second = await login('member');
  const invalidLogin = await call('/auth/login', 'POST', { usernameOrEmail: 123, password });
  assert.equal(invalidLogin.status, 400);
  assert.ok(Array.isArray((await invalidLogin.json()).details), 'Zod 4 validation errors retain structured details');
  assert.equal((await call('/articles', 'GET', undefined, second.token)).status, 200, 'Omitted pagination uses parsed numeric defaults');
  assert.equal((await call('/articles?search=ARTICLE', 'GET', undefined, second.token)).status, 200, 'Search runs on SQLite');
  assert.equal((await call('/notifications', 'GET', undefined, second.token)).status, 200, 'Notification pagination defaults survive validator upgrade');
  assert.equal((await call('/digests/generate-first', 'POST', {}, second.token)).status, 403, 'Disabled AI cannot be invoked manually');
  const digest = await db.digest.create({ data: { userId: member.id, type: 'personal', startDate: new Date(), endDate: new Date(), summary: 'Saved digest', content: 'Original fixture' } });
  for (const route of ['/digests', '/digests/latest', '/digests/preferences', '/digests/first-digest-status', `/digests/${digest.id}`]) {
    const result = await call(route, 'GET', undefined, second.token);
    assert.equal(result.status, digestsEnabled ? 200 : 403, `${route} follows the server feature setting`);
    if (digestsEnabled && route === '/digests') assert.equal((await result.json()).digests[0].id, digest.id, 'Existing digests remain readable with generation and AI disabled');
    if (digestsEnabled && route === '/digests/first-digest-status') assert.equal((await result.json()).generationEnabled, false);
  }
  if (!digestsEnabled) {
    assert.equal((await call('/digests/preferences', 'PUT', { enabled: true }, second.token)).status, 403);
    assert.equal((await call(`/digests/${digest.id}`, 'DELETE', undefined, second.token)).status, 403);
    assert.equal(await db.digest.count({ where: { id: digest.id } }), 1, 'Disabling the feature preserves saved digests');
  }
  // Safety must depend on moderation/policies, not whether an operator has AI/scheduling enabled.
  for (const [rules, expected] of [['https://example.invalid/rules', true], ['', false]]) {
    const policy = execFileSync(process.execPath, ['-e', "console.log(require('./backend/dist/services/contentPolicy').mobileSafetyConfigured)"], {
      cwd: root, env: { ...env, FEATURES: 'social,export,digests', DIGEST_ENABLED: 'true', OPENAI_API_KEY: 'test-not-a-real-key', INSTANCE_RULES_URL: rules }, encoding: 'utf8',
    }).trim();
    assert.equal(policy, String(expected), 'AI-enabled safety still requires the published policies');
  }
  assert.equal((await call('/auth/register', 'POST', { username: 'rejectpolicy', email: 'reject@example.invalid', password, inviteCode: 'unused', acceptedRules: false })).status, 400, 'Rules acceptance is enforced before invitation use');
  assert.equal((await call('/comments', 'POST', { articleId: article.id, content: 'BLOCKED\u200b fixture phrase' }, second.token)).status, 422, 'Filter normalizes case and zero-width characters before publication');
  assert.equal((await call('/social/share', 'POST', { articleId: article.id, note: 'blocked fixture phrase' }, second.token)).status, 422, 'Shares are filtered before publication');
  assert.equal((await call('/auth/profile', 'PATCH', { bio: 'blocked fixture phrase' }, second.token)).status, 422, 'Profiles are filtered');
  assert.equal((await call('/auth/profile', 'PATCH', { avatar: 'https://example.invalid/image.png' }, second.token)).status, 422, 'Unmoderated avatar URLs are rejected');
  assert.equal((await call('/auth/sessions', 'GET', undefined, first.token)).status, 200);
  assert.equal((await call(`/auth/sessions/${first.sessionId}`, 'DELETE', undefined, second.token)).status, 204);
  assert.equal((await call('/auth/me', 'GET', undefined, first.token)).status, 401);
  assert.equal((await call('/auth/refresh', 'POST', { refreshToken: first.refreshToken })).status, 401);
  const refreshedResponse = await call('/auth/refresh', 'POST', { refreshToken: second.refreshToken });
  assert.equal(refreshedResponse.status, 200); const refreshed = await refreshedResponse.json();
  assert.equal((await call('/auth/refresh', 'POST', { refreshToken: second.refreshToken })).status, 401, 'Refresh replay rejected');
  for (let i = 0; i < 2; i++) assert.equal((await call(`/articles/${article.id}/state`, 'PUT', { read: true, starred: true }, refreshed.token)).status, 204);
  assert.equal(await db.readArticle.count({ where: { userId: member.id } }), 1);
  const exported = await (await call('/account/export', 'GET', undefined, refreshed.token)).json();
  assert.equal(exported.profile.username, 'member'); assert.equal(exported.profile.password, undefined);
  assert.equal(exported.starredArticles, undefined); assert.equal(JSON.stringify(exported).includes(passwordHash), false);
  const owner = await login('admin');
  // A community can bring its own OpenAI key for digests; it is stored encrypted and can be removed.
  const digestKey = 'sk-test-community-owned-key-0123456789';
  assert.equal((await (await call('/admin/integrations', 'GET', undefined, owner.token)).json()).llm.configured, false);
  assert.equal((await call('/admin/integrations/openai', 'PUT', { apiKey: 'short' }, owner.token)).status, 400);
  assert.equal((await call('/admin/integrations/openai', 'PUT', { apiKey: digestKey }, owner.token)).status, 200);
  assert.equal((await (await call('/admin/integrations', 'GET', undefined, owner.token)).json()).llm.configured, true);
  const storedKey = await db.setting.findUnique({ where: { key: 'openai_api_key' } });
  assert.equal(storedKey.encrypted, true); assert.equal(storedKey.value.includes(digestKey), false);
  assert.equal(JSON.stringify(await (await call('/admin/integrations', 'GET', undefined, owner.token)).json()).includes(digestKey), false, 'Key is never sent back');
  assert.equal((await call('/admin/integrations/openai', 'PUT', { apiKey: digestKey }, refreshed.token)).status, 403, 'Members cannot set the key');
  assert.equal((await call('/admin/integrations/openai', 'PUT', { apiKey: '' }, owner.token)).status, 200);
  assert.equal((await (await call('/admin/integrations', 'GET', undefined, owner.token)).json()).llm.configured, false);
  assert.equal((await call('/account', 'DELETE', { password }, owner.token)).status, 409, 'Last admin protected');
  const other = await db.user.create({ data: { username: 'other', email: 'other@example.invalid', password: passwordHash } });
  const otherLogin = await login('other');
  const shared = await db.share.create({ data: { userId: other.id, articleId: article.id, note: 'Moderation fixture', isPublic: true } });
  await db.comment.create({ data: { userId: other.id, articleId: article.id, content: 'A comment' } });
  assert.equal((await call(`/moderation/blocks/${other.id}`, 'PUT', undefined, refreshed.token)).status, 204);
  assert.equal((await (await call('/social/shares', 'GET', undefined, refreshed.token)).json()).length, 0);
  assert.equal((await (await call(`/comments/article/${article.id}`, 'GET', undefined, refreshed.token)).json()).length, 0);
  const detail = await (await call(`/articles/${article.id}`, 'GET', undefined, refreshed.token)).json();
  assert.equal(detail.comments.length, 0, 'Reader embeds exclude blocked authors');
  assert.equal(detail.shares.length, 0, 'Reader shares exclude blocked authors');
  assert.equal((await call(`/social/follow/${member.id}`, 'POST', {}, otherLogin.token)).status, 403);
  assert.equal((await call('/moderation/reports', 'GET', undefined, refreshed.token)).status, 403);
  const reportResponse = await call('/moderation/reports', 'POST', { targetType: 'share', targetId: shared.id, reason: 'Please review this content' }, refreshed.token);
  assert.equal(reportResponse.status, 201); const report = await reportResponse.json();
  assert.equal((await call(`/moderation/reports/${report.id}`, 'PATCH', { action: 'remove-content', note: 'Removed after review' }, owner.token)).status, 204);
  assert.equal(await db.share.count({ where: { id: shared.id } }), 0);
  const userReport = await (await call('/moderation/reports', 'POST', { targetType: 'user', targetId: other.id, reason: 'Repeated unwanted contact' }, refreshed.token)).json();
  assert.equal((await call(`/moderation/reports/${userReport.id}`, 'PATCH', { action: 'suspend-user', note: 'Suspended pending review' }, owner.token)).status, 204);
  assert.equal((await call('/auth/me', 'GET', undefined, otherLogin.token)).status, 401);
  assert.equal((await call('/auth/refresh', 'POST', { refreshToken: otherLogin.refreshToken })).status, 401);
  assert.equal((await fetch(`${base}/api/social/u/other`)).status, 404, 'Suspended public profiles hidden');
  assert.equal((await fetch(`${base}/api/social/u/other/feed.xml`)).status, 404);
  assert.equal((await call(`/moderation/users/${other.id}/restore`, 'POST', {}, owner.token)).status, 204);

  const suspendedDeletion = await db.user.create({ data: { username: 'suspendeddelete', email: 'suspendeddelete@example.invalid', password: passwordHash, suspended: true } });
  assert.equal((await call('/account/delete-with-password', 'POST', { usernameOrEmail: 'suspendeddelete', password: 'wrong', confirmed: true })).status, 403);
  assert.equal((await call('/account/delete-with-password', 'POST', { usernameOrEmail: 'suspendeddelete', password, confirmed: false })).status, 400);
  assert.equal((await call('/account/delete-with-password', 'POST', { usernameOrEmail: 'suspendeddelete', password, confirmed: true })).status, 204);
  assert.equal(await db.user.count({ where: { id: suspendedDeletion.id } }), 0, 'Suspension cannot prevent password-confirmed account deletion');
  assert.equal((await call('/account/transfer-admin', 'POST', { successorId: other.id, password }, refreshed.token)).status, 403, 'Members cannot transfer administrator rights');
  assert.equal((await call('/account/transfer-admin', 'POST', { successorId: other.id, password: 'wrong' }, owner.token)).status, 403);
  assert.equal((await call('/account/transfer-admin', 'POST', { successorId: other.id, password }, owner.token)).status, 204);
  assert.equal((await db.user.findUnique({ where: { id: other.id } })).isAdmin, true);
  assert.equal((await call('/account', 'DELETE', { password: 'wrong' }, refreshed.token)).status, 403);
  await db.folder.create({ data: { userId: member.id, name: 'Private' } });
  const invite = await db.inviteCode.create({ data: { code: 'consumed', createdById: admin.id, usedById: member.id, usedAt: new Date() } });
  assert.equal((await call('/account', 'DELETE', { password }, refreshed.token)).status, 204);
  assert.equal(await db.user.count({ where: { id: member.id } }), 0);
  assert.equal(await db.folder.count({ where: { userId: member.id } }), 0);
  assert.equal(await db.deviceSession.count({ where: { userId: member.id } }), 0);
  assert.equal((await call('/auth/me', 'GET', undefined, refreshed.token)).status, 401);
  assert.equal((await call('/auth/register', 'POST', { username: 'newmember', email: 'new@example.invalid', password, inviteCode: invite.code })).status, 400, 'Used invite cannot resurrect after deletion');
  const socket = connectSocket(base, { auth: { token: owner.token }, transports: ['websocket'], reconnection: false });
  try {
    await Promise.race([once(socket, 'connect'), new Promise((_, reject) => setTimeout(() => reject(new Error('Socket connect timed out')), 3000))]);
    assert.equal((await call(`/auth/sessions/${owner.sessionId}`, 'DELETE', undefined, (await login('other')).token)).status, 204);
    assert.equal(socket.connected, true, 'Other account cannot disconnect owned session');
    const disconnected = once(socket, 'disconnect');
    assert.equal((await call('/auth/logout', 'POST', {}, owner.token)).status, 204);
    await Promise.race([disconnected, new Promise((_, reject) => setTimeout(() => reject(new Error('Revoked socket stayed connected')), 3000))]);
  } finally { socket.close(); }
  assert.equal((await call('/auth/me', 'GET', undefined, owner.token)).status, 401);
  console.log('PASS distribution API: fresh migrations, readiness, optional services, CORS, v1 compatibility, session revocation/rotation, idempotent state, export, deletion, last-admin protection, invite reuse, blocks, reporting, moderation permissions, suspension and logout');
} catch (error) {
  console.error(logs.slice(-6000)); throw error;
} finally {
  if (child && child.exitCode === null) { child.kill('SIGTERM'); await once(child, 'exit'); }
  await db.$disconnect(); await rm(temp, { recursive: true, force: true });
}

// Exercise both server feature settings in the standard CI entry point.
if (!digestsEnabled) execFileSync(process.execPath, [import.meta.filename, '--digests'], { cwd: root, stdio: 'inherit' });
