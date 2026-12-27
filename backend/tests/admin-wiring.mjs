/**
 * Verifies admin status wiring (DB-backed email/analytics status) and safe
 * public Umami config exposure via settingsService.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ourss-admin-wiring-'));
const dbPath = path.join(tmpDir, 'test.db');

process.env.DATABASE_URL = `file:${dbPath}`;
process.env.JWT_SECRET = 'test-secret-for-admin-wiring-check-0123456789';
process.env.RESEND_API_KEY = '';
process.env.DEFAULT_FROM_EMAIL = 'fallback@example.com';
process.env.UMAMI_WEBSITE_ID = '';
process.env.UMAMI_SCRIPT_URL = '';

try {
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: backendDir,
    env: process.env,
    stdio: 'pipe',
  });

  const settings = await import('../dist/services/settingsService.js');
  const { SETTINGS, setSetting, deleteSetting, isEmailConfigured, isUmamiConfigured, getPublicAnalyticsConfig } = settings;

  // 1. Email: empty env + no DB setting -> false
  assert.equal(await isEmailConfigured(), false);

  // Save Resend key & sender in DB (like Admin -> Integrations) -> true even with empty env
  await setSetting(SETTINGS.RESEND_API_KEY, 're_test_1234567890abcdef');
  await setSetting(SETTINGS.DEFAULT_FROM_EMAIL, 'table@ourss.example');
  await setSetting(SETTINGS.DEFAULT_FROM_NAME, 'Example ourss');
  assert.equal(await isEmailConfigured(), true);
  assert.equal(await settings.getSetting(SETTINGS.DEFAULT_FROM_EMAIL), 'table@ourss.example');
  assert.equal(await settings.getSetting(SETTINGS.DEFAULT_FROM_NAME), 'Example ourss');

  // 2. Public analytics config: disabled -> null
  assert.equal(await isUmamiConfigured(), false);
  assert.equal(await getPublicAnalyticsConfig(), null);

  // Enabled + valid HTTPS script URL -> returned cleanly
  await setSetting(SETTINGS.UMAMI_ENABLED, 'true');
  await setSetting(SETTINGS.UMAMI_WEBSITE_ID, '11111111-2222-4333-8444-555555555555');
  await setSetting(SETTINGS.UMAMI_SCRIPT_URL, 'https://analytics.example.com/script.js');
  assert.equal(await isUmamiConfigured(), true);
  assert.deepEqual(await getPublicAnalyticsConfig(), {
    websiteId: '11111111-2222-4333-8444-555555555555',
    scriptUrl: 'https://analytics.example.com/script.js',
  });

  // Relative same-origin path -> allowed
  await setSetting(SETTINGS.UMAMI_SCRIPT_URL, '/umami/script.js');
  assert.deepEqual(await getPublicAnalyticsConfig(), {
    websiteId: '11111111-2222-4333-8444-555555555555',
    scriptUrl: '/umami/script.js',
  });

  // Unsafe URLs (javascript:, http://, protocol-relative //) -> rejected as null
  for (const bad of ['javascript:alert(1)', 'http://insecure.example/script.js', '//evil.example/script.js']) {
    await setSetting(SETTINGS.UMAMI_SCRIPT_URL, bad);
    assert.equal(await getPublicAnalyticsConfig(), null, `should reject ${bad}`);
  }

  // Disabled toggle -> null even with valid scriptUrl
  await setSetting(SETTINGS.UMAMI_SCRIPT_URL, 'https://analytics.example.com/script.js');
  await setSetting(SETTINGS.UMAMI_ENABLED, 'false');
  assert.equal(await getPublicAnalyticsConfig(), null);

  await deleteSetting(SETTINGS.RESEND_API_KEY);
  console.log('PASS admin-wiring: DB-backed Resend status, Umami public config validation, and unsafe URL guards');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
