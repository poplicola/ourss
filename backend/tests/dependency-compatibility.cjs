const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

test('environment defaults remain booleans and numbers after Zod upgrade', () => {
  const result = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const { env } = require('./backend/dist/config/env.js');
    assert.equal(env.ALLOW_REGISTRATION, true);
    assert.equal(env.MAX_USERS, 0);
    assert.equal(env.DIGEST_ENABLED, false);
    assert.equal(env.FEED_POLL_INTERVAL_MINUTES, 30);
    assert.equal(env.INSTANCE_SUPPORT_URL, undefined);
  `], { encoding: 'utf8', env: {
    PATH: process.env.PATH, NODE_ENV: 'test', DATABASE_URL: 'file:/tmp/unused-ourss-compat.db',
    JWT_SECRET: 'test-only-secret-that-is-at-least-32-characters', INSTANCE_SUPPORT_URL: '',
  } });
  assert.equal(result.status, 0, result.stderr);
});

test('cron upgrade preserves schedule lifecycle and async callbacks', async () => {
  const cron = require('node-cron');
  let runs = 0;
  const task = cron.schedule('0 0 1 1 *', async () => { runs += 1; });
  try {
    assert.equal(cron.validate('0 0 1 1 *'), true);
    assert.equal(task.getStatus(), 'idle');
    await task.execute();
    assert.equal(runs, 1);
    await task.stop();
    assert.equal(task.getStatus(), 'stopped');
  } finally { await task.destroy(); }
});

test('maintained APNs package serializes the existing notification payload', () => {
  const apn = require('@parse/node-apn');
  const notification = new apn.Notification();
  notification.alert = { title: 'Fixture', body: 'Article shared' };
  notification.sound = 'default';
  notification.topic = 'co.fourfold.ourss';
  notification.payload = { type: 'share', articleId: 'fixture' };
  const payload = JSON.parse(notification.compile());
  assert.equal(payload.aps.alert.title, 'Fixture');
  assert.equal(payload.articleId, 'fixture');
});
