// Scenario: paged Read list (Today / Recent / Fading) turns one page per gesture and marks the page you leave as read.
// Ran 2026-09-20 against a local backend (HOSTED_MODE=true, throwaway sqlite) + vite dev server: 55 checks, all pass.
// Needs: a user with 30+ fresh unread articles, and the playwright package resolvable (e.g. NODE_PATH=<dir with node_modules/playwright>).
// BASE=http://localhost:5173 API=http://localhost:3000 PT_USER=... PT_PASS=... node scripts/scenarios/paged-read.cjs

// Drives the paged Read list in a real Chromium at three viewport sizes.
// Usage: BASE=http://localhost:5173 API=http://localhost:3000 node paged.test.cjs
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://localhost:5173';
const API = process.env.API || 'http://localhost:3000';
const USER = process.env.PT_USER || 'pagetest';
const PASS = process.env.PT_PASS || 'pagetest-pass-1';
const OUT = process.env.OUT || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const failures = [];
function check(cond, msg) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failures.push(msg);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login() {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usernameOrEmail: USER, password: PASS }),
  });
  if (!res.ok) throw new Error(`login ${res.status}`);
  return res.json();
}

async function api(token, p, init = {}) {
  const res = await fetch(`${API}/api${p}`, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
  return res.json();
}

// Everything in today's bucket from the API, including read ones (archive=all gives read+unread in window? no: use unread=false path)
async function readIds(token) {
  // list of article ids the user has read: derive from ?unread=true difference
  const all = await api(token, '/articles?limit=100&bucket=today');
  return new Set(all.articles.filter((a) => a.isRead).map((a) => a.id));
}

async function pageState(page) {
  return page.evaluate(() => {
    const s = document.querySelector('[data-paged-rows]');
    if (!s) return null;
    const pages = [...s.querySelectorAll('[data-page-index]')];
    const sRect = s.getBoundingClientRect();
    return {
      page: Number(s.dataset.page),
      pageCount: Number(s.dataset.pageCount),
      clientHeight: s.clientHeight,
      scrollTop: s.scrollTop,
      scrollerTop: sRect.top,
      scrollerBottom: sRect.bottom,
      pages: pages.map((p) => {
        const rows = [...p.querySelectorAll(':scope > div > div')].map((r) => r.getBoundingClientRect());
        const pr = p.getBoundingClientRect();
        return {
          height: pr.height,
          rows: rows.length,
          ids: [...p.querySelectorAll('article')].length,
          overflow: rows.length ? Math.max(0, rows[rows.length - 1].bottom - pr.bottom) : 0,
          unreadDots: p.querySelectorAll('.dot').length,
          text: p.innerText.slice(0, 60),
        };
      }),
    };
  });
}

async function settle(page) { await sleep(900); }

async function run(label, ctxOpts, drive) {
  const browser = await chromium.launch();
  const auth = await login();
  const context = await browser.newContext(ctxOpts);
  await context.addInitScript(({ auth }) => {
    localStorage.setItem('ourss-auth', JSON.stringify({ state: { user: auth.user, token: auth.token, isAuthenticated: true }, version: 0 }));
    localStorage.setItem('ourss-articles', JSON.stringify({ state: { filter: 'unread', bucket: 'today', searchQuery: '' }, version: 1 }));
    localStorage.setItem('ourss-keyboard-hints-dismissed', 'false');
  }, { auth });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|announcements|Feature not enabled/.test(m.text())) errors.push(m.text()); });
  await page.goto(`${BASE}/read`);
  await page.waitForSelector('[data-paged-rows] article', { timeout: 20000 });
  await sleep(700);
  console.log(`\n=== ${label} ===`);
  await drive(page, auth.token, label);
  check(errors.length === 0, `${label}: no page errors (${errors.slice(0, 3).join(' | ')})`);
  await browser.close();
}

function articleIdsOnPage(page, idx) {
  return page.evaluate((idx) => {
    const p = document.querySelector(`[data-page-index="${idx}"]`);
    return [...p.querySelectorAll('article h2')].map((h) => h.textContent);
  }, idx);
}

async function commonChecks(page, label) {
  const st = await pageState(page);
  console.log(`      rows per page: ${st.pages.map((p) => p.rows).join(',')}`);
  check(st && st.pageCount > 1, `${label}: more than one page (${st && st.pageCount})`);
  check(st.pages.every((p) => Math.abs(p.height - st.clientHeight) < 1), `${label}: every page is exactly the scroller height (${st.clientHeight}px)`);
  check(st.pages.slice(0, st.pageCount).every((p) => p.overflow === 0), `${label}: no page clips its last row (max overflow ${Math.max(...st.pages.map((p) => p.overflow))}px)`);
  check(st.pages.slice(0, st.pageCount).every((p) => p.rows >= 1), `${label}: every page has rows`);
  check(/end of today/i.test(st.pages[st.pageCount].text), `${label}: end page follows the last page`);
  const vh = await page.evaluate(() => window.innerHeight);
  check(st.scrollerBottom <= vh + 0.5, `${label}: scroller bottom (${st.scrollerBottom}) inside the viewport (${vh})`);
  const hintsTop = await page.evaluate(() => { const h = document.querySelector('.keyboard-hints'); if (!h) return null; const r = h.getBoundingClientRect(); return r.height > 0 ? r.top : null; });
  if (hintsTop !== null) check(st.scrollerBottom <= hintsTop + 0.5, `${label}: scroller ends above the hints bar (${st.scrollerBottom} vs ${hintsTop})`);
  return st;
}

async function resetReads() {
  const auth = await login();
  const all = await api(auth.token, '/articles?limit=100&bucket=today');
  const ids = all.articles.filter((a) => a.isRead).map((a) => a.id);
  if (ids.length) await api(auth.token, '/articles/mark-unread', { method: 'POST', body: JSON.stringify({ articleIds: ids }) });
  console.log(`reset ${ids.length} reads`);
}

(async () => {
  await resetReads();
  // ---------- Desktop: wheel + keyboard ----------
  await run('desktop 1440x900', { viewport: { width: 1440, height: 900 } }, async (page, token, label) => {
    const st = await commonChecks(page, label);
    await page.screenshot({ path: path.join(OUT, 'desktop-p1.png') });
    const before = await readIds(token);
    check(before.size === 0, `${label}: nothing read at start`);
    const page0Titles = await articleIdsOnPage(page, 0);

    // Fast wheel ticks in one gesture: expect exactly one page turn
    const box = await page.locator('[data-paged-rows]').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 120); await sleep(30); }
    await settle(page);
    let s = await pageState(page);
    check(s.page === 1, `${label}: one wheel gesture = one page (now on page ${s.page})`);
    check(Math.abs(s.scrollTop - s.clientHeight) < 1, `${label}: snapped exactly to page 2 top`);
    const after1 = await readIds(token);
    check(after1.size === s.pages[0].ids && after1.size > 0, `${label}: page 1's ${s.pages[0].ids} rows are read in the DB (${after1.size})`);
    check(s.pages[0].unreadDots === 0 && s.pages[1].unreadDots > 0, `${label}: page 1 rows greyed, page 2 rows still unread`);
    const toast = await page.locator('text=/Marked \\d+ read/').first().isVisible().catch(() => false);
    check(toast, `${label}: "Marked N read" toast with Undo shown`);
    await page.screenshot({ path: path.join(OUT, 'desktop-p2-toast.png') });

    // Undo puts them back
    await page.locator('button:has-text("Undo")').first().click();
    await sleep(600);
    const afterUndo = await readIds(token);
    check(afterUndo.size === 0, `${label}: Undo cleared the reads (${afterUndo.size} left)`);
    s = await pageState(page);
    check(s.pages[0].unreadDots === s.pages[0].ids, `${label}: page 1 dots back after Undo`);

    // Wheel back up: nothing new gets marked
    await sleep(700);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -120); await sleep(30); }
    await settle(page);
    s = await pageState(page);
    check(s.page === 0, `${label}: wheel up returns to page 1`);
    check((await readIds(token)).size === 0, `${label}: going back marks nothing`);

    // Space, then Space again quickly: from page 1 to page 3; only page 1 (dwelled) is marked, page 2 was flung past
    await sleep(700);
    await page.keyboard.press('Space');
    await sleep(150);
    await page.keyboard.press('Space');
    await settle(page);
    s = await pageState(page);
    console.log(`      rows per page now: ${s.pages.map((p) => p.rows).join(',')}`);
    check(s.page === 2, `${label}: two quick Spaces stack to page 3 (page ${s.page})`);
    const afterFling = await readIds(token);
    check(afterFling.size === s.pages[0].ids, `${label}: only page 1 marked (${afterFling.size}); flung-past page 2 (${s.pages[1].ids} rows) untouched`);
    check(s.pages[1].unreadDots === s.pages[1].ids, `${label}: page 2 still shows unread dots`);

    // Shift+Space goes back
    await page.keyboard.press('Shift+Space');
    await settle(page);
    s = await pageState(page);
    check(s.page === 1, `${label}: Shift+Space goes back a page (page ${s.page})`);

    // j across a page boundary turns the page and marks the page left
    await sleep(700);
    const rowsOnP1 = s.pages[1].rows;
    await page.keyboard.press('Escape');
    for (let i = 0; i < s.pages[0].rows + rowsOnP1 + 1; i++) { await page.keyboard.press('j'); await sleep(160); }
    await settle(page);
    s = await pageState(page);
    console.log(`      rows per page after j: ${s.pages.map((p) => p.rows).join(',')}  scrollTop ${s.scrollTop}`);
    check(s.page === 2, `${label}: j past the end of page 2 turns to page 3 (page ${s.page})`);
    const afterJ = await readIds(token);
    check(afterJ.size >= s.pages[0].ids + s.pages[1].ids, `${label}: page 2 marked after leaving it with j (${afterJ.size} read)`);
    await page.screenshot({ path: path.join(OUT, 'desktop-p3-selected.png') });

    // Ride to the end page; the last real page gets marked on arrival
    await page.keyboard.press('Escape');
    for (let p = s.page; p < s.pageCount; p++) { await sleep(700); await page.keyboard.press('Space'); await settle(page); }
    s = await pageState(page);
    check(s.page === s.pageCount, `${label}: on the end page (${s.page}/${s.pageCount})`);
    const total = await api(token, '/articles?limit=100&bucket=today');
    const readAll = total.articles.filter((a) => a.isRead).length;
    check(readAll === total.articles.length, `${label}: every Today row read after riding to the end (${readAll}/${total.articles.length})`);
    check(await page.locator('text=Recent →').isVisible(), `${label}: end page offers Recent →`);
    await page.screenshot({ path: path.join(OUT, 'desktop-end.png') });

    // Flat list (All) still renders and scrolls the old way
    await page.getByRole('button', { name: 'All', exact: true }).click();
    await page.waitForSelector('article');
    await sleep(500);
    check((await page.$('[data-paged-rows]')) === null, `${label}: All view is the flat list`);
    await page.screenshot({ path: path.join(OUT, 'desktop-all-flat.png') });
    // Reader route still fine under the flex column
    await page.locator('article').first().click();
    await page.waitForURL(/\/article\//);
    await sleep(800);
    await page.screenshot({ path: path.join(OUT, 'desktop-reader.png') });
    const readerH = await page.evaluate(() => document.body.innerText.length);
    check(readerH > 200, `${label}: reader renders`);
  });

  // reset reads between runs
  {
    const auth = await login();
    const all = await api(auth.token, '/articles?limit=100&bucket=today');
    const ids = all.articles.filter((a) => a.isRead).map((a) => a.id);
    if (ids.length) await api(auth.token, '/articles/mark-unread', { method: 'POST', body: JSON.stringify({ articleIds: ids }) });
    console.log(`reset ${ids.length} reads`);
  }

  // ---------- Phone: touch swipes via CDP ----------
  const iphone = devices['iPhone 14'];
  await run('phone iPhone 14', { ...iphone }, async (page, token, label) => {
    const st = await commonChecks(page, label);
    await page.screenshot({ path: path.join(OUT, 'phone-p1.png') });
    const client = await page.context().newCDPSession(page);
    const vp = page.viewportSize();
    async function swipeUp(distance = vp.height * 0.6, speed = 1200) {
      await client.send('Input.synthesizeScrollGesture', { x: vp.width / 2, y: vp.height / 2, yDistance: -distance, gestureSourceType: 'touch', speed });
    }
    async function swipeDown(distance = vp.height * 0.6, speed = 1200) {
      await client.send('Input.synthesizeScrollGesture', { x: vp.width / 2, y: vp.height / 2, yDistance: distance, gestureSourceType: 'touch', speed });
    }
    await swipeUp();
    await settle(page);
    let s = await pageState(page);
    check(s.page === 1, `${label}: one swipe = one page (page ${s.page})`);
    check(Math.abs(s.scrollTop - s.clientHeight) < 1, `${label}: snapped to page 2 top (scrollTop ${s.scrollTop} / ${s.clientHeight})`);
    let reads = await readIds(token);
    check(reads.size === s.pages[0].ids, `${label}: page 1 (${s.pages[0].ids} rows) read after the swipe (${reads.size})`);
    await page.screenshot({ path: path.join(OUT, 'phone-p2-toast.png') });

    // Hard fling: snap-stop always should hold it to one page
    await sleep(700);
    await swipeUp(vp.height * 0.85, 8000);
    await settle(page);
    s = await pageState(page);
    check(s.page === 2, `${label}: hard fling still moves one page (page ${s.page})`);
    reads = await readIds(token);
    check(reads.size === s.pages[0].ids + s.pages[1].ids, `${label}: page 2 marked after leaving (${reads.size})`);

    // Back up: nothing new
    await swipeDown();
    await settle(page);
    s = await pageState(page);
    check(s.page === 1, `${label}: swipe down goes back (page ${s.page})`);
    check((await readIds(token)).size === reads.size, `${label}: going back marks nothing new`);

    // Rotate to landscape: repack, stay on a valid page
    await page.setViewportSize({ width: vp.height, height: vp.width });
    await sleep(900);
    s = await pageState(page);
    check(s.page <= s.pageCount && Math.abs(s.scrollTop - s.page * s.clientHeight) < 1, `${label}: after rotation page ${s.page}/${s.pageCount} aligned (scrollTop ${s.scrollTop}, h ${s.clientHeight})`);
    check(s.pages.slice(0, s.pageCount).every((p) => p.overflow === 0), `${label}: landscape pages don't clip rows`);
    await page.screenshot({ path: path.join(OUT, 'phone-landscape.png') });
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await sleep(900);

    // Row swipe-left (mark read) still works inside the paged list: move to an unread page first
    await sleep(700);
    await swipeUp();
    await settle(page);
    s = await pageState(page);
    const row = await page.locator(`[data-page-index="${s.page}"] article`).first().boundingBox();
    const unreadBefore = s.pages[s.page].unreadDots;
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: row.x + row.width - 20, y: row.y + row.height / 2 }] });
    for (let i = 1; i <= 8; i++) {
      await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: row.x + row.width - 20 - i * 14, y: row.y + row.height / 2 }] });
      await sleep(16);
    }
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(500);
    s = await pageState(page);
    check(s.pages[s.page].unreadDots === unreadBefore - 1, `${label}: row swipe-left still marks one row read (${unreadBefore} → ${s.pages[s.page].unreadDots})`);
  });

  {
    const auth = await login();
    const all = await api(auth.token, '/articles?limit=100&bucket=today');
    const ids = all.articles.filter((a) => a.isRead).map((a) => a.id);
    if (ids.length) await api(auth.token, '/articles/mark-unread', { method: 'POST', body: JSON.stringify({ articleIds: ids }) });
    console.log(`reset ${ids.length} reads`);
  }

  // ---------- Tablet: touch swipe, portrait ----------
  const ipad = devices['iPad (gen 7)'];
  await run('tablet iPad', { ...ipad }, async (page, token, label) => {
    const st = await commonChecks(page, label);
    await page.screenshot({ path: path.join(OUT, 'tablet-p1.png') });
    const client = await page.context().newCDPSession(page);
    const vp = page.viewportSize();
    await client.send('Input.synthesizeScrollGesture', { x: vp.width / 2, y: vp.height / 2, yDistance: -vp.height * 0.6, gestureSourceType: 'touch', speed: 1500 });
    await settle(page);
    const s = await pageState(page);
    check(s.page === 1, `${label}: one swipe = one page (page ${s.page})`);
    const reads = await readIds(token);
    check(reads.size === s.pages[0].ids, `${label}: page 1 (${s.pages[0].ids} rows) read after the swipe (${reads.size})`);
    await page.screenshot({ path: path.join(OUT, 'tablet-p2.png') });
  });

  {
    const auth = await login();
    const all = await api(auth.token, '/articles?limit=100&bucket=today');
    const ids = all.articles.filter((a) => a.isRead).map((a) => a.id);
    if (ids.length) await api(auth.token, '/articles/mark-unread', { method: 'POST', body: JSON.stringify({ articleIds: ids }) });
    console.log(`reset ${ids.length} reads`);
  }

  console.log(`\n${failures.length === 0 ? 'ALL PASS' : failures.length + ' FAILURES'}`);
  failures.forEach((f) => console.log(' - ' + f));
  process.exit(failures.length ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(2); });
