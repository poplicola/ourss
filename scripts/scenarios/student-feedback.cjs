// Scenario: the Nov 2026 student-feedback changes. Sidebar (Add feed row, Friends tabs, updated stamp),
// reading list (arrow keys, Liked rail, Fading line, first page-read explanation, reload on return),
// and comments on passages (margin notes, quote composer, list fallback) at desktop, narrow and phone sizes.
// Ran 2026-11-14 against a local backend (HOSTED_MODE=true, throwaway sqlite) + vite dev server: 66 checks, all pass.
// Needs: a database seeded by student-feedback-seed.cjs (prints the article id to pass as ARTICLE), the backend
// started with FEATURES=digests,social,export,collab and any OPENAI_API_KEY value, and playwright resolvable.
// It writes to the database (reads, a subscription, comments), so reseed before each run.
// BASE=http://localhost:5173 ARTICLE=<id> NODE_PATH=<dir with node_modules/playwright> node scripts/scenarios/student-feedback.cjs
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://localhost:5173';
const OUT = process.env.OUT || path.join(__dirname, 'shots');
const ARTICLE = process.env.ARTICLE;
if (!ARTICLE) { console.error('Set ARTICLE to the id printed by student-feedback-seed.cjs'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });

const failures = [];
function check(cond, msg) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failures.push(msg);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(OUT, name), ...opts });

async function login(page, username) {
  await page.goto(`${BASE}/login`);
  await page.locator('input[type="text"]').first().fill(username);
  await page.locator('input[type="password"]').fill('local-pass-1');
  await page.locator('button[type="submit"]').click();
  await page.waitForURL('**/read', { timeout: 15000 });
  await page.waitForLoadState('networkidle');
}

async function desktop(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await login(page, 'jaytest');
  await page.waitForSelector('article');
  await sleep(600);

  // --- Sidebar
  const nav = await page.locator('aside nav button').allInnerTexts();
  check(JSON.stringify(nav.map((t) => t.trim())) === JSON.stringify(['Read', 'Friends', 'Digest', 'Liked', 'Archive']), `sidebar nav is Read/Friends/Digest/Liked/Archive (got ${nav.join(',')})`);
  check((await page.locator('aside').getByText('Collaborative posts').count()) === 0, 'no Collaborative posts footer link');
  check(await page.locator('aside').getByRole('button', { name: 'Add feed', exact: true }).isVisible(), 'labelled "Add feed" row is visible in the sidebar');
  const feedsKicker = await page.locator('aside .kicker', { hasText: 'Feeds' }).first().innerText();
  check(/FEEDS · (JUST NOW|\d+M AGO)/i.test(feedsKicker), `Feeds header carries an updated stamp (got "${feedsKicker}")`);

  const readBtn = page.locator('aside nav button', { hasText: 'Read' });
  const todayTab = page.locator('.rail-tab', { hasText: 'Today' });
  const bg = (loc) => loc.evaluate((el) => getComputedStyle(el).backgroundColor);
  const [readBg, todayBg] = [await bg(readBtn), await bg(todayTab)];
  check(readBg !== todayBg, `active sidebar item (${readBg}) no longer matches the active rail tab (${todayBg})`);
  check((await readBtn.getAttribute('aria-current')) === 'page', 'Read is marked as the current page');

  const counter = await page.locator('text=/^Page \\d+ of \\d+$/').first().innerText();
  check(/^PAGE 1 OF \d+$/i.test(counter), `page counter reads in words (got "${counter}")`);
  await shot(page, '01-read-today.png');

  // --- Arrow keys
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  const selectedIdx = async () => page.evaluate(() => Array.from(document.querySelectorAll('article')).findIndex((a) => a.className.includes('border-l-accent')));
  check((await selectedIdx()) === 1, `two ↓ presses select the second row (index ${await selectedIdx()})`);
  await page.keyboard.press('ArrowUp');
  check((await selectedIdx()) === 0, `↑ moves back to the first row (index ${await selectedIdx()})`);
  await page.keyboard.press('Escape');

  // --- First page-read explains itself, second does not
  await sleep(800);
  await page.keyboard.press('Space');
  const explained = page.getByText('Moving past a page marks it read');
  await explained.waitFor({ timeout: 5000 }).catch(() => {});
  check(await explained.isVisible(), 'first page turn explains why the page was marked read');
  check(await page.getByRole('button', { name: 'Undo' }).isVisible(), 'the explanation toast carries Undo');
  await shot(page, '02-first-read-toast.png');
  await sleep(900);
  await page.keyboard.press('Space');
  await sleep(1200);
  check(!(await explained.isVisible()), 'second page turn uses the short toast');
  check(await page.getByText(/^Marked \d+ read$/).isVisible(), 'short toast says "Marked N read"');

  // --- Fading
  await page.locator('.rail-tab', { hasText: 'Fading' }).click();
  await page.waitForLoadState('networkidle');
  await sleep(500);
  check(await page.getByText('Older than two days · moves to the Archive at seven').isVisible(), 'Fading tab says what Fading means');
  check((await page.locator('.rail-tab', { hasText: 'Fading' }).getAttribute('title')) !== null, 'Fading tab has a tooltip');
  check((await page.locator('article').count()) > 0, 'Fading still lists its articles under the line');
  await shot(page, '03-fading.png');

  // --- Liked
  await page.locator('aside nav button', { hasText: 'Liked' }).click();
  await page.waitForLoadState('networkidle');
  await sleep(500);
  const railText = (await page.locator('.rail.reader-toolbar').innerText()).toUpperCase();
  check(!/TODAY|RECENT|FADING/.test(railText), `Liked rail has no Today/Recent/Fading (rail: "${railText.replace(/\s+/g, ' ').trim()}")`);
  check((await page.locator('article').count()) === 2, `Liked lists the 2 liked articles (got ${await page.locator('article').count()})`);
  check((await page.locator('aside nav button', { hasText: 'Liked' }).getAttribute('aria-current')) === 'page', 'Liked is the active sidebar item');
  await shot(page, '04-liked.png');
  await page.locator('aside nav button', { hasText: 'Read' }).click();
  await page.waitForLoadState('networkidle');
  check(await page.locator('.rail-tab.is-active', { hasText: 'Today' }).isVisible(), 'Read brings Today back');

  // --- Add feed: no https, Enter to find, starter packs link
  await page.locator('aside').getByRole('button', { name: 'Add feed', exact: true }).click();
  const field = page.locator('aside input[aria-label="Site or feed address"]');
  await field.fill('daringfireball.net');
  await field.press('Enter');
  await page.locator('aside input[type="radio"]').first().waitFor({ timeout: 30000 }).catch(() => {});
  check((await page.locator('aside input[type="radio"]').count()) >= 1, 'typing "daringfireball.net" + Enter finds its feed without https://');
  check(await page.locator('aside').getByText('Or browse starter packs').isVisible(), 'Add feed panel links to starter packs');
  await shot(page, '05-add-feed.png');
  await page.locator('aside form button[type="submit"]', { hasText: 'Add feed' }).click();
  await page.getByText('Feed subscribed').waitFor({ timeout: 30000 }).catch(() => {});
  check(await page.getByText('Feed subscribed').isVisible(), 'the found feed subscribes');
  await page.locator('aside').getByRole('button', { name: 'Add feed', exact: true }).click();
  await page.locator('aside').getByText('Or browse starter packs').click();
  await page.waitForURL('**/discover');
  check(page.url().endsWith('/discover'), 'starter packs link opens Discover');
  await shot(page, '06-discover.png');

  // --- Friends: Shared / People / Posts
  await page.locator('aside nav button', { hasText: 'Friends' }).click();
  await page.waitForLoadState('networkidle');
  await sleep(400);
  const tabs = async () => (await page.locator('[aria-label="Friends sections"] button').allInnerTexts()).map((t) => t.trim().toUpperCase());
  check(JSON.stringify(await tabs()) === JSON.stringify(['SHARED', 'PEOPLE', 'POSTS']), `Friends has Shared/People/Posts tabs (got ${await tabs()})`);
  await shot(page, '07-friends-shared.png');
  await page.locator('[aria-label="Friends sections"] button', { hasText: 'People' }).click();
  await page.waitForURL('**/users');
  await page.waitForLoadState('networkidle');
  await sleep(400);
  check(await page.getByText('Readers on this instance.').isVisible(), 'People tab shows the reader directory');
  check((await page.locator('aside nav button', { hasText: 'Friends' }).getAttribute('aria-current')) === 'page', 'Friends stays active on People');
  await shot(page, '08-friends-people.png');
  await page.locator('[aria-label="Friends sections"] button', { hasText: 'Posts' }).click();
  await page.waitForURL('**/collaborate');
  await page.waitForLoadState('networkidle');
  await sleep(400);
  check(await page.getByText('Write together.').isVisible(), 'Posts tab shows collaborative posts');
  check((await page.locator('aside nav button', { hasText: 'Friends' }).getAttribute('aria-current')) === 'page', 'Friends stays active on Posts');
  await shot(page, '09-friends-posts.png');

  // --- Digest
  await page.locator('aside nav button', { hasText: 'Digest' }).click();
  await page.waitForLoadState('networkidle');
  await sleep(500);
  check(await page.getByText('A digest is a short weekly write-up of your reading').isVisible(), 'first-digest page says what a digest is');
  await shot(page, '10-digest.png');

  // --- Article: margin notes
  // Open it the way a reader does, from the list, so the position counter has a list to count
  await page.goto(`${BASE}/read`);
  await page.waitForSelector('aside');
  await page.locator('.rail-tab', { hasText: /^All$/ }).click();
  await page.waitForLoadState('networkidle');
  await page.locator('article', { hasText: 'Today 01:' }).first().click();
  await page.waitForURL('**/article/**');
  await page.waitForSelector('.article-content');
  await sleep(900);
  const notes = page.locator('.margin-note');
  check((await notes.count()) === 4, `4 passage comments sit in the margin (got ${await notes.count()})`);
  const geometry = await page.evaluate(() => {
    const measure = document.querySelector('.measure-prose').getBoundingClientRect();
    return {
      measureRight: measure.right, viewport: window.innerWidth,
      scrollX: document.querySelector('.app-content').scrollWidth - document.querySelector('.app-content').clientWidth,
      notes: Array.from(document.querySelectorAll('.margin-note')).map((n) => {
        const r = n.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, visible: getComputedStyle(n).visibility, text: n.innerText.slice(0, 40) };
      }).sort((a, b) => a.top - b.top),
    };
  });
  check(geometry.notes.every((n) => n.visible === 'visible'), 'margin notes are visible');
  check(geometry.notes.every((n) => n.left >= geometry.measureRight && n.right <= geometry.viewport), 'margin notes sit right of the text and inside the window');
  check(geometry.notes.every((n, i) => i === 0 || n.top >= geometry.notes[i - 1].bottom), 'margin notes do not overlap each other');
  check(geometry.scrollX <= 0, `no sideways scroll from the margin (overflow ${geometry.scrollX}px)`);
  // Each note should be level with (or pushed just below) its passage
  const aligned = await page.evaluate(() => {
    const find = (needle) => {
      const walker = document.createTreeWalker(document.querySelector('.article-content'), NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.nodeValue.indexOf(needle);
        if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + needle.length); return r.getBoundingClientRect().top; }
      }
      return null;
    };
    const note = Array.from(document.querySelectorAll('.margin-note')).find((n) => n.innerText.includes('Who were the two people'));
    return { passageTop: find('Knowing what you failed to count'), noteTop: note.getBoundingClientRect().top };
  });
  check(Math.abs(aligned.noteTop - aligned.passageTop) < 30, `a note sits level with its passage (note ${Math.round(aligned.noteTop)}, passage ${Math.round(aligned.passageTop)})`);
  const highlights = await page.evaluate(() => (CSS.highlights && CSS.highlights.get('ourss-comment-quote') ? CSS.highlights.get('ourss-comment-quote').size : -1));
  check(highlights === 4, `the 4 commented passages are tinted (got ${highlights})`);
  const listed = await page.locator('section .flex.gap-3.py-4').count();
  check(listed === 2, `the list below keeps the whole-piece comment and the one whose passage is gone (got ${listed})`);
  check(await page.locator('section .comment-quote', { hasText: 'This sentence was removed' }).isVisible(), 'the orphaned comment still shows its quote in the list');
  check(await page.getByText('4 comments sit beside the text.').isVisible(), 'the discussion header says where the other comments are');
  const position = await page.locator('.article-position').innerText();
  check(/^\d+ OF \d+$/i.test(position.trim()), `article position reads "N of M" (got "${position.trim()}")`);
  await shot(page, '11-article-margin.png', { fullPage: false });
  await page.locator('.app-content').evaluate((el) => el.scrollTo(0, 500));
  await sleep(300);
  await shot(page, '12-article-margin-scrolled.png');

  // --- Comment on a passage through the real UI: select text with the mouse
  const lastPara = page.locator('.article-content p').last();
  await lastPara.scrollIntoViewIfNeeded();
  await lastPara.click({ clickCount: 3 });
  await page.getByRole('button', { name: 'Comment', exact: true }).waitFor({ timeout: 4000 }).catch(() => {});
  check(await page.getByRole('button', { name: 'Comment', exact: true }).isVisible(), 'selecting text offers "Comment"');
  check(await page.getByRole('button', { name: 'Share with quote' }).isVisible(), '"Share with quote" is still offered');
  await shot(page, '13-selection-popover.png');
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await page.getByText('Comment on this passage').waitFor();
  check(await page.locator('.comment-quote', { hasText: 'Closing thought' }).isVisible(), 'the composer shows the selected passage');
  await page.locator('textarea[aria-label="Your comment"]').fill('Adding this one from the browser test.');
  await shot(page, '14-quote-composer.png');
  await page.getByRole('button', { name: 'Post comment' }).last().click();
  await page.getByText('Comment added').waitFor({ timeout: 8000 }).catch(() => {});
  await sleep(600);
  check((await notes.count()) === 5, `the new comment appears in the margin (now ${await notes.count()})`);
  const newNote = page.locator('.margin-note', { hasText: 'Adding this one from the browser test.' });
  check(await newNote.isVisible(), 'the new margin note shows the comment text');
  await shot(page, '15-after-post.png');
  await page.reload();
  await page.waitForSelector('.article-content');
  await sleep(900);
  check((await page.locator('.margin-note').count()) === 5, 'the new comment is still there after a reload');

  // --- Whole-piece comment still works
  await page.locator('textarea[placeholder^="Comment on the whole piece"]').fill('General comment from the browser test.');
  await page.getByRole('button', { name: 'Post comment' }).first().click();
  await page.getByText('Comment added').waitFor({ timeout: 8000 }).catch(() => {});
  await sleep(500);
  check(await page.locator('section', { hasText: 'General comment from the browser test.' }).first().isVisible(), 'a comment with no passage lands in the list');

  // --- Dark mode
  await page.goto(`${BASE}/read`);
  await page.waitForSelector('aside');
  await page.locator('button[title="Switch to dark mode"]').click();
  await sleep(300);
  await shot(page, '16-read-dark.png');
  await page.goto(`${BASE}/article/${ARTICLE}`);
  await page.waitForSelector('.article-content');
  await sleep(900);
  await shot(page, '17-article-dark.png');
  await page.locator('button[title="Switch to light mode"]').click().catch(() => {});

  check(errors.length === 0, `no uncaught page errors on desktop (${errors.slice(0, 2).join(' | ')})`);
  await context.close();
}

async function narrow(browser) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 } });
  const page = await context.newPage();
  await login(page, 'jaytest');
  await page.goto(`${BASE}/article/${ARTICLE}`);
  await page.waitForSelector('.article-content');
  await sleep(900);
  check((await page.locator('.margin-note').count()) === 0, 'at 1100px wide there is no room, so no margin notes');
  const quotes = await page.locator('section .comment-quote').count();
  check(quotes === 6, `every passage comment shows in the list with its quote (got ${quotes})`);
  const overflow = await page.evaluate(() => { const el = document.querySelector('.app-content'); return el.scrollWidth - el.clientWidth; });
  check(overflow <= 0, `no sideways scroll at 1100px (overflow ${overflow}px)`);
  await page.locator('section button.comment-quote').first().scrollIntoViewIfNeeded();
  await shot(page, '18-article-narrow-list.png');
  const before = await page.locator('.app-content').evaluate((el) => el.scrollTop);
  await page.locator('section button.comment-quote', { hasText: 'A plan is a guess' }).click();
  await sleep(900);
  const after = await page.locator('.app-content').evaluate((el) => el.scrollTop);
  check(after < before, `clicking a quote scrolls back up to its passage (${Math.round(before)} → ${Math.round(after)})`);
  await context.close();
}

async function phone(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await login(page, 'jaytest');
  await page.waitForSelector('article');
  await sleep(600);
  await shot(page, '19-phone-read.png');

  await page.locator('header button').first().click(); // menu → feed drawer
  await sleep(400);
  const drawerAdd = page.getByRole('button', { name: 'Add feed', exact: true }).first();
  check(await drawerAdd.isVisible(), 'phone drawer has a labelled "Add feed" button');
  await drawerAdd.click();
  check(await page.getByText('Or browse starter packs').isVisible(), 'phone Add feed panel links to starter packs');
  await shot(page, '20-phone-drawer.png');
  await page.getByRole('button', { name: 'Close' }).first().click();
  await sleep(300);

  await page.goto(`${BASE}/friends`);
  await page.waitForLoadState('networkidle');
  await sleep(400);
  const tabs = (await page.locator('[aria-label="Friends sections"] button').allInnerTexts()).map((t) => t.trim().toUpperCase());
  check(JSON.stringify(tabs) === JSON.stringify(['SHARED', 'PEOPLE', 'POSTS']), `phone Friends has the three tabs (got ${tabs})`);
  await page.locator('[aria-label="Friends sections"] button', { hasText: 'People' }).click();
  await page.waitForURL('**/users');
  await sleep(400);
  const activeTab = await page.locator('.mobile-tab[aria-current="page"]').innerText();
  check(activeTab.trim() === 'Friends', `bottom tab bar keeps Friends lit on People (got "${activeTab.trim()}")`);
  await shot(page, '21-phone-people.png');

  await page.goto(`${BASE}/article/${ARTICLE}`);
  await page.waitForSelector('.article-content');
  await sleep(900);
  check((await page.locator('.margin-note').count()) === 0, 'no margin notes on a phone');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 0, `no sideways scroll on the phone article (overflow ${overflow}px)`);
  await shot(page, '22-phone-article-top.png');
  await page.locator('section .comment-quote').first().scrollIntoViewIfNeeded();
  await sleep(300);
  await shot(page, '23-phone-article-discussion.png');
  check(errors.length === 0, `no uncaught page errors on phone (${errors.slice(0, 2).join(' | ')})`);
  await context.close();
}

async function emptyState(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await login(page, 'newbie');
  await sleep(900);
  check(await page.getByText('No feeds yet').isVisible(), 'a reader with no feeds is told so');
  check(await page.getByRole('button', { name: 'Browse starter packs →' }).isVisible(), 'and is offered starter packs');
  await shot(page, '24-no-feeds.png');
  await context.close();
}

async function reloadOnReturn(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.clock.install();
  await login(page, 'jaytest');
  await page.waitForSelector('article');
  const stamp = () => page.locator('aside .kicker', { hasText: 'Feeds' }).first().innerText();
  await page.clock.fastForward('07:00');
  await sleep(400);
  check(/7M AGO/i.test(await stamp()), `the stamp ages while the page sits open (got "${await stamp()}")`);
  let listRequests = 0;
  page.on('request', (r) => { if (/\/api\/articles\?/.test(r.url())) listRequests += 1; });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await sleep(1200);
  check(listRequests >= 1, `coming back to the tab after 7 minutes reloads the list (${listRequests} request)`);
  check(/JUST NOW/i.test(await stamp()), `and the stamp resets (got "${await stamp()}")`);
  check((await page.locator('article').count()) > 0, 'the list is still on screen after the reload');
  await context.close();
}

(async () => {
  const browser = await chromium.launch();
  const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
  const steps = { desktop, narrow, phone, emptyState, reloadOnReturn };
  for (const [name, fn] of Object.entries(steps)) {
    if (only && !only.includes(name)) continue;
    console.log(`\n== ${name}`);
    try { await fn(browser); } catch (e) { check(false, `${name} crashed: ${String(e).split('\n')[0]}`); }
  }
  await browser.close();
  console.log(`\n${failures.length === 0 ? 'ALL PASS' : failures.length + ' FAILED'}`);
  process.exit(failures.length ? 1 : 0);
})();
