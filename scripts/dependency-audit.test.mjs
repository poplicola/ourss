import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('audit distinguishes advisory policy from registry failure', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ourss-audit-'));
  const path = join(dir, 'audit.json');
  function run(report, release) {
    writeFileSync(path, typeof report === 'string' ? report : JSON.stringify(report));
    return spawnSync(process.execPath, ['scripts/dependency-audit.mjs', path], {
      encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '', PUBLIC_RELEASE: String(release) },
    });
  }
  try {
    const report = { metadata: { vulnerabilities: { critical: 0, high: 1, moderate: 0, low: 0 } }, vulnerabilities: {} };
    assert.equal(run(report, false).status, 0, 'development advisories are informational');
    assert.equal(run(report, true).status, 1, 'public high findings block');
    report.metadata.vulnerabilities.high = 0;
    assert.equal(run(report, true).status, 0, 'clean public report passes');
    assert.equal(run({ error: { message: 'registry unavailable' } }, false).status, 1);
    assert.equal(run('not json', false).status, 1);
  } finally { rmSync(dir, { recursive: true }); }
});
