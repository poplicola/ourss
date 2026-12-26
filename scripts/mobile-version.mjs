// Emits environment entries for CI. Both platform jobs derive the same build sequence.
const version = process.env.MOBILE_VERSION;
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  throw new Error('MOBILE_VERSION must be a numeric version such as 0.2.0');
}
function integer(name, value, max) {
  if (!/^\d+$/.test(value ?? '') || !Number.isSafeInteger(Number(value)) || Number(value) > max) {
    throw new Error(`${name} must be an integer from 0 to ${max}`);
  }
  return Number(value);
}
let build;
if (process.env.MOBILE_BUILD_NUMBER !== undefined) {
  build = integer('MOBILE_BUILD_NUMBER', process.env.MOBILE_BUILD_NUMBER, 99989999);
} else {
  const run = integer('GITHUB_RUN_NUMBER (or set MOBILE_BUILD_NUMBER locally)', process.env.GITHUB_RUN_NUMBER, 999899);
  const attempt = integer('GITHUB_RUN_ATTEMPT', process.env.GITHUB_RUN_ATTEMPT, 99);
  if (run < 1 || attempt < 1) throw new Error('CI run and attempt must be positive');
  const offset = integer('MOBILE_BUILD_OFFSET', process.env.MOBILE_BUILD_OFFSET ?? '0', 99989999);
  build = offset + run * 100 + attempt;
}
if (build < 1 || build > 99989999) throw new Error('Build sequence must be from 1 to 99989999');
// Apple CFBundleVersion's 4.2.2 digit format; preserves the same monotonically ordered sequence.
const iosBuild = `${Math.floor(build / 10000) + 1}.${Math.floor(build / 100) % 100}.${build % 100}`;
console.log(`MOBILE_VERSION=${version}`);
console.log(`MOBILE_BUILD_NUMBER=${build}`);
console.log(`MOBILE_IOS_BUILD_NUMBER=${iosBuild}`);
