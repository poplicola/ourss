// Scenario: what a new member sees once. The three welcome screens (what this is, pick feeds, meet the group),
// the one-line tips on the first article and the first visit to Friends, and the ?welcome=1 replay.
// Desktop pass registers with an invite, follows two feeds and lands on Friends. Phone pass registers a second
// member, checks the dialog fits the screen, skips, and replays from the account menu.
// Needs: a throwaway database seeded by student-feedback-seed.cjs then welcome-seed.cjs, the backend started
// with INSTANCE_NAME="Bench Readers", and a dev server in front of it. It registers two accounts, so reseed
// before each run.
// BASE=http://127.0.0.1:5174 node scripts/scenarios/welcome.cjs
const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://127.0.0.1:5174';
const OUT = process.env.OUT || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const failures = [];
function check(cond, msg) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failures.push(msg);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name) });
const DIALOG = '[role="dialog"][aria-labelledby="welcome-title"]';

const text = (page, selector) => page.$eval(selector, (el) => el.innerText.trim()).catch(() => null);
const exists = async (page, selector) => (await page.$(selector)) !== null;

async function clickByText(page, scope, label) {
  const clicked = await page.evaluate((scope, label) => {
    const root = document.querySelector(scope);
    if (!root) return false;
    const el = Array.from(root.querySelectorAll('button, a')).find((b) => b.innerText.trim().toLowerCase() === label.toLowerCase());
    if (!el) return false;
    el.click();
    return true;
  }, scope, label);
  if (!clicked) throw new Error(`No "${label}" inside ${scope}`);
}

async function register(page, username, invite) {
  await page.goto(`${BASE}/register?invite=${invite}`);
  await page.waitForSelector('#username');
  await page.type('#username', username);
  await page.type('#email', `${username}@example.test`);
  await page.type('#password', 'local-pass-1');
  await page.type('#confirmPassword', 'local-pass-1');
  await page.click('input[type="checkbox"]');
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => location.pathname === '/read', { timeout: 15000 });
}

const step = (page) => text(page, `${DIALOG} .kicker`);
const title = (page) => text(page, '#welcome-title');
const primary = (page) => text(page, `${DIALOG} .btn-ink`);

async function desktop(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await register(page, 'welcome-d', 'WELCOME-DESKTOP-1');
  await page.waitForSelector(DIALOG, { timeout: 10000 });
  await page.waitForFunction(() => /Bench Readers/.test(document.querySelector('#welcome-title')?.innerText || ''), { timeout: 5000 }).catch(() => undefined);

  // --- Screen 1
  check(/WELCOME · 1 \/ 3/i.test(await step(page)), `first screen is numbered 1 / 3 (got "${await step(page)}")`);
  check((await title(page)) === 'This is Bench Readers.', `first screen names the community (got "${await title(page)}")`);
  check(await page.evaluate((sel) => !!Array.from(document.querySelectorAll(`${sel} button`)).find((b) => b.innerText.trim().toLowerCase() === 'skip'), DIALOG), 'Skip is on the first screen');
  check(!(await page.evaluate((sel) => Array.from(document.querySelectorAll(`${sel} button`)).some((b) => b.innerText.trim().toLowerCase() === 'back'), DIALOG)), 'no Back on the first screen');
  await shot(page, 'welcome-01-what-this-is.png');

  // --- Screen 2
  await clickByText(page, DIALOG, 'Next');
  await page.waitForFunction(() => document.querySelector('#welcome-title')?.innerText === 'Pick a few things to read.');
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} [role="checkbox"]`).length >= 9, {}, DIALOG);
  check(/2 \/ 3/.test(await step(page)), 'second screen is numbered 2 / 3');
  const rows = await page.$$eval(`${DIALOG} [role="checkbox"]`, (els) => els.map((el) => el.innerText.replace(/\s+/g, ' ').trim()));
  check(rows.length === 9, `3 feeds people here follow + 6 starter packs (got ${rows.length})`);
  check(rows.slice(0, 3).every((row) => /3 READERS/i.test(row)), `followed feeds say how many readers they have (got "${rows[0]}")`);
  check((await primary(page)).toLowerCase() === 'next', `with nothing picked the button says Next (got "${await primary(page)}")`);

  const boxes = await page.$$(`${DIALOG} [role="checkbox"]`);
  await boxes[0].click();
  await boxes[1].click();
  check((await primary(page)).toLowerCase() === 'follow 2 feeds', `two picks → "Follow 2 feeds" (got "${await primary(page)}")`);
  await boxes[3].click(); // a starter pack
  const withPack = await primary(page);
  check(/^follow [5-9] feeds$/i.test(withPack), `picking a pack adds its feeds to the count (got "${withPack}")`);
  await boxes[3].click();
  check((await primary(page)).toLowerCase() === 'follow 2 feeds', 'unpicking the pack takes them back off');
  check(await page.evaluate((sel) => Array.from(document.querySelectorAll(`${sel} button`)).some((b) => /import from another reader/i.test(b.innerText)), DIALOG), 'OPML import is offered on the feeds screen');
  await shot(page, 'welcome-02-pick-feeds.png');

  // --- Screen 3
  await page.click(`${DIALOG} .btn-ink`);
  await page.waitForFunction(() => document.querySelector('#welcome-title')?.innerText === 'Meet the group.', { timeout: 15000 });
  check(/3 \/ 3/.test(await step(page)), 'third screen is numbered 3 / 3');
  const memberNames = await page.$$eval(`${DIALOG} .grid .font-semibold`, (els) => els.map((el) => el.innerText.trim()));
  check(memberNames.length === 4 && memberNames.includes('Maya Okafor'), `the other four members are shown (got ${memberNames.join(', ')})`);
  check(/Runs the wood shop/.test(await text(page, `${DIALOG} .grid`)), 'a member bio is shown');
  await sleep(300);
  await shot(page, 'welcome-03-meet-the-group.png');

  // --- Lands on Friends, with the tip
  await clickByText(page, DIALOG, "See what they've shared");
  await page.waitForFunction(() => location.pathname === '/friends');
  await page.waitForSelector('.one-time-hint', { timeout: 10000 });
  check(!(await exists(page, DIALOG)), 'the welcome closes after the last screen');
  check(/what the group is passing around/.test(await text(page, '.one-time-hint')), 'Friends shows its one-line tip on the first visit');
  check((await page.$$('article')).length >= 2, 'Friends already has shares to read');
  await shot(page, 'welcome-04-friends-tip.png');

  // --- It was remembered on the account, and the feeds were followed
  await page.goto(`${BASE}/read`);
  await page.waitForSelector('article', { timeout: 15000 });
  await sleep(800);
  check(!(await exists(page, DIALOG)), 'the welcome does not come back after a reload');
  const seen = await page.evaluate(async () => {
    const stored = Object.keys(localStorage).map((k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }).find((v) => v?.state?.token);
    const response = await fetch('/api/auth/me', { headers: { Authorization: `Bearer ${stored.state.token}` } });
    const body = await response.json();
    return (body.user || body).hasSeenWelcomeTour;
  });
  check(seen === true, `the server has it marked as seen (got ${seen})`);
  check((await page.$$('article')).length > 0, 'the reading list has articles from the feeds picked in the welcome');
  await shot(page, 'welcome-05-read-after.png');

  await page.goto(`${BASE}/friends`);
  await page.waitForSelector('article');
  await sleep(400);
  check(!(await exists(page, '.one-time-hint')), 'the Friends tip does not show a second time');

  // --- Tip on the first article
  await page.click('article h2');
  await page.waitForFunction(() => location.pathname.startsWith('/article/'));
  await page.waitForSelector('.one-time-hint', { timeout: 10000 });
  check(/Select a passage to comment on it or share it with a note\./.test(await text(page, '.one-time-hint')), 'the first article opened shows the passage tip');
  await shot(page, 'welcome-06-reader-tip.png');
  await page.click('.one-time-hint button');
  check(!(await exists(page, '.one-time-hint')), 'the tip closes with its ×');
  await page.reload();
  await page.waitForSelector('.article-toolbar');
  await sleep(600);
  check(!(await exists(page, '.one-time-hint')), 'the passage tip does not show a second time');

  // --- Replay with ?welcome=1 (no menu item); keys don't reach the list behind it
  await page.goto(`${BASE}/read`);
  await page.waitForSelector('article');
  await sleep(600);
  const unreadBefore = await page.$$eval('article', (els) => els.length);
  await page.click('button[aria-haspopup="menu"]');
  await page.waitForSelector('[role="menu"]');
  check(!/welcome again/i.test(await page.$eval('[role="menu"]', (el) => el.innerText)), 'the account menu has no welcome item');
  await page.goto(`${BASE}/read?welcome=1`);
  await page.waitForSelector(DIALOG);
  await page.waitForSelector('article');
  check(/1 \/ 3/.test(await step(page)), '?welcome=1 opens the first screen');
  check(!/welcome=/.test(await page.evaluate(() => location.search)), 'the welcome parameter is dropped from the address');
  await page.keyboard.down('Shift'); await page.keyboard.press('KeyA'); await page.keyboard.up('Shift');
  await page.keyboard.press('KeyJ');
  await sleep(500);
  const bodyText = await page.evaluate(() => document.body.innerText);
  check(!/Marked|mark .* read\?/i.test(bodyText), 'Shift+A behind the welcome does not reach the reading list');
  await clickByText(page, DIALOG, 'Next');
  await page.waitForFunction(() => document.querySelector('#welcome-title')?.innerText === 'Pick a few things to read.');
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} [role="checkbox"]`).length >= 9, {}, DIALOG);
  const replayRows = await page.$$eval(`${DIALOG} [role="checkbox"]`, (els) => els.map((el) => ({ label: el.innerText.replace(/\s+/g, ' ').trim(), locked: el.disabled })));
  check(replayRows.filter((row) => row.locked && /FOLLOWING/i.test(row.label)).length === 2, 'feeds already followed are marked Following and locked');
  await shot(page, 'welcome-07-replay-feeds.png');
  await page.keyboard.press('Escape');
  await sleep(300);
  check(!(await exists(page, DIALOG)), 'Escape closes the welcome');
  check((await page.$$eval('article', (els) => els.length)) === unreadBefore, 'the reading list is untouched after the replay');
  await page.goto(`${BASE}/friends`);
  await page.waitForSelector('article');
  await sleep(400);
  check(await exists(page, '.one-time-hint'), 'a replay re-arms the Friends tip, once');

  check(errors.length === 0, `no page errors on desktop (${errors.join(' | ') || 'none'})`);
  await page.close();
}

async function phone(browser) {
  // A separate profile: the desktop pass left its member signed in.
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await register(page, 'welcome-p', 'WELCOME-PHONE-1');
  await page.waitForSelector(DIALOG, { timeout: 10000 });
  await page.waitForFunction(() => /Bench Readers/.test(document.querySelector('#welcome-title')?.innerText || ''), { timeout: 5000 }).catch(() => undefined);
  const fits = () => page.evaluate((sel) => {
    const box = document.querySelector(sel).getBoundingClientRect();
    const actions = document.querySelector(`${sel} .welcome-tour-actions`).getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && actions.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth;
  }, DIALOG);
  await sleep(300);
  check(await fits(), 'phone: first screen fits the screen with its buttons in view');
  await shot(page, 'welcome-phone-01.png');

  await clickByText(page, DIALOG, 'Next');
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} [role="checkbox"]`).length >= 9, {}, DIALOG);
  check(await fits(), 'phone: the feeds screen keeps its buttons in view and scrolls inside');
  const clipped = await page.$$eval(`${DIALOG} [role="checkbox"]`, (els) => els.filter((el) => el.getBoundingClientRect().right > innerWidth).length);
  check(clipped === 0, 'phone: no feed row runs off the side');
  await shot(page, 'welcome-phone-02.png');

  await clickByText(page, DIALOG, 'Back');
  await page.waitForFunction(() => /^This is|^Welcome to/.test(document.querySelector('#welcome-title')?.innerText || ''));
  check(/1 \/ 3/.test(await step(page)), 'phone: Back returns to the first screen');
  await clickByText(page, DIALOG, 'Skip');
  await sleep(400);
  check(!(await exists(page, DIALOG)), 'phone: Skip closes the welcome');
  check(/No feeds yet/i.test(await page.evaluate(() => document.body.innerText)), 'phone: after Skip the empty reading list still explains how to add feeds');
  await page.reload();
  await sleep(1200);
  check(!(await exists(page, DIALOG)), 'phone: a skipped welcome does not come back');

  // Replay on the phone with ?welcome=1, through to the last screen
  await page.click('button[aria-controls="mobile-account-menu"]');
  await page.waitForSelector('#mobile-account-menu');
  check(!/welcome again/i.test(await page.$eval('#mobile-account-menu', (el) => el.innerText)), 'phone: the account menu has no welcome item');
  await page.goto(`${BASE}/read?welcome=1`);
  await page.waitForSelector(DIALOG);
  await clickByText(page, DIALOG, 'Next');
  await page.waitForFunction(() => document.querySelector('#welcome-title')?.innerText === 'Pick a few things to read.');
  await page.click(`${DIALOG} .btn-ink`);
  await page.waitForFunction(() => document.querySelector('#welcome-title')?.innerText === 'Meet the group.');
  await sleep(300);
  check(await fits(), 'phone: the last screen fits with both buttons in view');
  await shot(page, 'welcome-phone-03.png');
  await clickByText(page, DIALOG, 'Start reading');
  await page.waitForFunction(() => location.pathname === '/read');
  check(!(await exists(page, DIALOG)), 'phone: Start reading closes the welcome on the reading list');
  await page.goto(`${BASE}/friends`);
  await page.waitForSelector('article');
  await sleep(300);
  await shot(page, 'welcome-phone-04-friends.png');

  // An article opened from a comment row scrolls straight down to that comment, so the tip (which sits
  // above the article) is held back. The next article opened plainly gets it, in press-and-hold wording.
  const openRow = async (pattern) => {
    await page.goto(`${BASE}/friends`);
    await page.waitForSelector('article');
    await sleep(300);
    const title = await page.evaluateHandle((source) => Array.from(document.querySelectorAll('article')).find((row) => new RegExp(source, 'i').test(row.innerText))?.querySelector('h2'), pattern);
    await title.click();
    await page.waitForFunction(() => location.pathname.startsWith('/article/'));
    await page.waitForSelector('.article-toolbar', { timeout: 10000 });
    await page.waitForSelector('.measure-prose p', { timeout: 10000 });
    await sleep(800);
  };
  await openRow('commented|replied');
  check(/comment=/.test(await page.evaluate(() => location.search)), 'phone: a comment row opens the article at that comment');
  check(!(await exists(page, '.one-time-hint')), 'phone: no passage tip on an article opened at a comment');
  check((await page.evaluate(() => localStorage.getItem('ourss-hint-passages'))) === null, 'phone: and the tip is not used up by it');
  await openRow(' shared ');
  await page.waitForSelector('.one-time-hint', { timeout: 10000 });
  check(/Press and hold a passage/.test(await text(page, '.one-time-hint')), `phone: the next article opened plainly shows the tip, in press-and-hold wording (got "${await text(page, '.one-time-hint')}")`);
  await shot(page, 'welcome-phone-05-reader.png');

  check(errors.length === 0, `no page errors on the phone (${errors.join(' | ') || 'none'})`);
  await context.close();
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    args: process.env.CI ? ['--no-sandbox'] : [],
  });
  try {
    await desktop(browser);
    await phone(browser);
  } catch (error) {
    failures.push(`scenario stopped: ${error.message}`);
    console.error(error);
  } finally {
    await browser.close();
  }
  console.log(failures.length === 0 ? '\nALL PASS' : `\n${failures.length} FAILED:\n- ${failures.join('\n- ')}`);
  process.exit(failures.length === 0 ? 0 : 1);
})();
