import { appendFileSync, readFileSync } from 'node:fs';

// Registry failures must never look like a clean audit. Advisory-only failures
// are visible during development and block version-tagged public releases.
let report;
try {
  report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  if (report.error || !report.metadata?.vulnerabilities || !report.vulnerabilities) {
    throw new Error('Registry did not return a valid vulnerability report');
  }
} catch (error) {
  console.error(`::error::Dependency audit unavailable: ${error.message}`);
  process.exit(1);
}
const counts = report.metadata.vulnerabilities;
const publicRelease = process.env.PUBLIC_RELEASE === 'true';
const blocked = Number(counts.high || 0) + Number(counts.critical || 0) > 0;
const lines = [
  '## Production dependency audit',
  '',
  `Critical: ${counts.critical}; high: ${counts.high}; moderate: ${counts.moderate}; low: ${counts.low}.`,
  publicRelease ? 'Public release: high or critical advisories block publication.'
    : 'Development check: advisories are informational. High or critical advisories block public releases.',
  '',
  '| Package | Severity | Upgrade available |',
  '| --- | --- | --- |',
];
for (const [name, advisory] of Object.entries(report.vulnerabilities)) {
  const fix = advisory.fixAvailable;
  lines.push(`| ${name.replaceAll('|', '')} | ${advisory.severity} | ${typeof fix === 'object' ? `${fix.name}@${fix.version}${fix.isSemVerMajor ? ' (major)' : ''}` : fix ? 'Yes' : 'No'} |`);
}
console.log(lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
if (blocked) {
  console.log(`::${publicRelease ? 'error' : 'warning'}::Production dependencies contain high or critical advisories. See the audit summary and JSON artifact.`);
}
process.exitCode = publicRelease && blocked ? 1 : 0;
