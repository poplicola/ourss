// Comment notifications and demo mode, against disposable databases and processes.
// Never connects to production. Run after the backend build.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import { once } from 'node:events';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';

const root = path.resolve(import.meta.dirname, '../..');
const temp = await mkdtemp(path.join(tmpdir(), 'ourss-engagement-'));
const children = [];

async function freePort() {
  const listener = net.createServer(); listener.listen(0, '127.0.0.1'); await once(listener, 'listening');
  const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
  return port;
}

function environment(name, port, extra = {}) {
  return { ...process.env, NODE_ENV: 'test', DATABASE_URL: `file:${temp}/${name}.db`,
    JWT_SECRET: 'test-only-secret-that-is-at-least-32-characters', PORT: String(port), BASE_URL: `http://127.0.0.1:${port}`,
    DIGEST_ENABLED: 'false', FEATURES: 'social,export,push', RESEND_API_KEY: '', OPENAI_API_KEY: '',
    APNS_KEY_PATH: '', APNS_KEY_BASE64: '', ...extra };
}

function migrate(env) {
  execFileSync(path.join(root, 'node_modules/.bin/prisma'), ['migrate', 'deploy', '--schema', 'backend/prisma/schema.prisma'], { cwd: root, env, stdio: 'pipe' });
}

// Starts the server and resolves once it is ready, or with its exit code if it stops first.
async function start(env) {
  const child = spawn(process.execPath, ['backend/dist/index.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let logs = '';
  child.stdout.on('data', data => { logs += data; }); child.stderr.on('data', data => { logs += data; });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${env.BASE_URL}/readyz`)).ok) return { child, logs: () => logs, exited: false }; } catch {}
    if (child.exitCode !== null) return { child, logs: () => logs, exited: true };
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Server not ready: ${logs}`);
}

const call = async (base, method, route, token, body) => {
  const response = await fetch(`${base}/api${route}`, { method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : {} };
};

try {
  // ── Who hears about a comment ─────────────────────────────────────────────
  {
    const env = environment('notify', await freePort());
    migrate(env);
    const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
    const password = 'disposable-test-password';
    const hash = await bcrypt.hash(password, 4);
    const people = {};
    for (const name of ['author', 'replier', 'reader', 'stranger']) {
      people[name] = await db.user.create({ data: { username: name, email: `${name}@example.invalid`, password: hash } });
    }
    const feed = await db.feed.create({ data: { url: 'https://example.invalid/feed', title: 'Fixture' } });
    const article = await db.article.create({ data: { feedId: feed.id, guid: 'fixture', title: 'Article', content: '<p>Fixture</p>', url: 'https://example.invalid/a', publishedAt: new Date() } });
    for (const user of Object.values(people)) await db.subscription.create({ data: { userId: user.id, feedId: feed.id } });
    await db.readArticle.create({ data: { userId: people.reader.id, articleId: article.id } });

    const server = await start(env);
    assert.equal(server.exited, false, server.logs());
    const base = env.BASE_URL;
    const token = {};
    for (const name of Object.keys(people)) {
      const login = await call(base, 'POST', '/auth/login', null, { usernameOrEmail: name, password });
      assert.equal(login.status, 200); token[name] = login.body.token;
    }
    // Comment notices only.
    const heard = async () => (await db.notification.findMany({ where: { type: { startsWith: 'comment' } }, include: { user: true } }))
      .map(row => `${row.user.username}:${row.type}`).sort();

    // A first comment reaches the member who read the article and nobody else.
    const first = await call(base, 'POST', '/comments', token.author, { articleId: article.id, content: 'First thought.' });
    assert.equal(first.status, 201);
    assert.deepEqual(await heard(), ['reader:comment_on_read']);

    // A reply tells the thread's author (as a reply) and leaves other readers alone.
    await db.notification.deleteMany();
    const reply = await call(base, 'POST', '/comments', token.replier, { articleId: article.id, content: 'A reply.', parentId: first.body.id });
    assert.equal(reply.status, 201);
    assert.deepEqual(await heard(), ['author:comment_reply']);

    // Answering a reply tells the person answered ("replied to your comment") and,
    // separately, the person who started the thread. The reader stays out of it.
    await db.notification.deleteMany();
    const nested = await call(base, 'POST', '/comments', token.stranger, { articleId: article.id, content: 'Answering the reply.', parentId: reply.body.id });
    assert.equal(nested.status, 201);
    assert.deepEqual(await heard(), ['author:comment_thread_reply', 'replier:comment_reply']);

    // A phone's push address belongs to one account: registering it for a second
    // member takes it off the first.
    await call(base, 'POST', '/push/register', token.author, { token: 'device-token-1' });
    await call(base, 'POST', '/push/register', token.replier, { token: 'device-token-1' });
    assert.deepEqual((await db.user.findMany({ where: { pushToken: 'device-token-1' } })).map(user => user.username), ['replier']);

    // Forgot-password answers the same for a known and an unknown address.
    const known = await call(base, 'POST', '/auth/forgot-password', null, { email: 'author@example.invalid' });
    const unknown = await call(base, 'POST', '/auth/forgot-password', null, { email: 'nobody@example.invalid' });
    assert.equal(known.status, 200); assert.deepEqual(known.body, unknown.body);

    // A new top-level comment reaches the people already in the conversation and the
    // reader, never the commenter, and nobody twice.
    await db.notification.deleteMany();
    const later = await call(base, 'POST', '/comments', token.author, { articleId: article.id, content: 'One more.' });
    assert.equal(later.status, 201);
    assert.deepEqual(await heard(), ['reader:comment_on_read', 'replier:comment_on_thread', 'stranger:comment_on_thread']);

    // Liked articles export as an EPUB (a zip), and the removed PDF route is gone.
    assert.equal((await call(base, 'PUT', `/articles/${article.id}/state`, token.reader, { liked: true })).status < 300, true);
    const book = await fetch(`${base}/api/export/epub`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token.reader}` }, body: JSON.stringify({ includeLiked: true, days: 30 }) });
    assert.equal(book.status, 200);
    assert.equal(book.headers.get('content-type'), 'application/epub+zip');
    assert.equal(Buffer.from(await book.arrayBuffer()).subarray(0, 2).toString(), 'PK');
    assert.equal((await fetch(`${base}/api/export/pdf`, { method: 'POST', headers: { Authorization: `Bearer ${token.reader}` } })).status, 404);

    // A normal community has no guest door.
    assert.equal((await call(base, 'POST', '/auth/demo')).status, 404);
    assert.equal((await call(base, 'GET', '/instance')).body.demo, false);

    // Demo mode refuses to start on this database, because it holds accounts the demo did not create.
    server.child.kill(); await once(server.child, 'exit');
    const refused = await start(environment('notify', await freePort(), { DEMO_MODE: 'true' }));
    assert.equal(refused.exited, true, 'demo mode must not start on a community with real accounts');
    assert.match(refused.logs(), /Refusing to start/);
    assert.equal(await db.user.count(), 4);
    await db.$disconnect();
  }

  // ── Demo mode ─────────────────────────────────────────────────────────────
  {
    const env = environment('demo', await freePort(), { DEMO_MODE: 'true' });
    migrate(env);
    const server = await start(env);
    assert.equal(server.exited, false, server.logs());
    const base = env.BASE_URL;
    const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });

    assert.equal((await call(base, 'GET', '/instance')).body.demo, true);
    const guest = await call(base, 'POST', '/auth/demo');
    assert.equal(guest.status, 200);
    assert.equal(guest.body.user.username, 'guest');
    assert.equal(guest.body.user.isAdmin, false);
    assert.equal(await db.user.count({ where: { isAdmin: true } }), 0);
    const token = guest.body.token;

    // Reading works.
    const feeds = await call(base, 'GET', '/feeds', token);
    assert.equal(feeds.status, 200);
    const article = await db.article.findFirstOrThrow({ where: { guid: 'demo-0' } });

    // Nothing can be changed, including through the v1 alias and by signing in as a seeded member.
    const comments = await db.comment.count();
    for (const [method, route, body] of [
      ['POST', '/comments', { articleId: article.id, content: 'hello' }],
      ['POST', '/v1/comments', { articleId: article.id, content: 'hello' }],
      ['POST', '/auth/login', { usernameOrEmail: 'june', password: 'x' }],
      ['POST', '/auth/register', {}], ['POST', '/feeds/subscribe', { url: 'https://example.invalid/x' }],
      ['PATCH', '/auth/profile', { displayName: 'x' }], ['DELETE', '/account', {}],
      ['GET', '/export/opml'], ['GET', '/admin/users'],
    ]) {
      const refused = await call(base, method, route, token, body);
      assert.equal(refused.status, 403, `${method} ${route}`);
      assert.equal(refused.body.code, 'DEMO_READ_ONLY');
    }
    assert.equal(await db.comment.count(), comments);

    // What the reader does on its own is acknowledged but not saved.
    const reads = await db.readArticle.count();
    assert.equal((await call(base, 'PUT', `/articles/${article.id}/state`, token, { read: true, liked: true })).status, 204);
    assert.equal((await call(base, 'POST', '/articles/mark-read', token, { articleIds: [article.id] })).status, 204);
    assert.equal(await db.readArticle.count(), reads);

    // A restart keeps the same community instead of seeding a second one.
    const users = await db.user.count();
    server.child.kill(); await once(server.child, 'exit');
    const again = await start(env);
    assert.equal(again.exited, false, again.logs());
    assert.equal(await db.user.count(), users);
    await db.$disconnect();
  }
  console.log('PASS engagement: comment notifications (reader, reply, thread, no duplicates), EPUB export, demo mode (guest door, read-only guard, quiet writes, refuses real communities, stable across restart)');
} finally {
  for (const child of children) if (child.exitCode === null) child.kill();
  await rm(temp, { recursive: true, force: true });
}
