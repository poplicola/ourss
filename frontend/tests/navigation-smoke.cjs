const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const base = new URL(process.env.FRONTEND_URL || 'http://127.0.0.1:5186').origin;
const user = { id: 'navigation-smoke-user', username: 'reader', email: 'reader@example.invalid', displayName: 'Reader', avatar: null, bio: null, hasSeenWelcomeTour: true };

async function prepare(browser, { native = false, failure = null, width = 390, height = 844, digests = false, cachedDigests = false, offline = false } = {}) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const errors = [];
  const apiRequests = [];
  page.on('pageerror', error => { errors.push(error.message); console.error('PAGE ERROR', error.message); });
  await page.setViewport({ width, height });
  await page.evaluateOnNewDocument(({ user, native, failure, cachedDigests, offline }) => {
    const auth = JSON.stringify({ state: { user, token: 'navigation-smoke-token', isAuthenticated: true }, version: 0 });
    if (!native) { localStorage.setItem('ourss-auth', auth); return; }
    localStorage.setItem('ourss-community-v1', JSON.stringify({ origin: 'https://navigation.example', name: 'Test community', mobileSafetyConfigured: true, features: { digests: cachedDigests } }));
    if (offline) Object.defineProperty(navigator, 'onLine', { get: () => false });
    window.CapacitorCustomPlatform = { name: 'ios' };
    const vault = new Map([['ourss-auth:https%3A%2F%2Fnavigation.example', auth]]);
    window.__native = { calls: [], listeners: new Map(), nextId: 0, selected: null, visible: false, maxTabListeners: 0, failure };
    window.Capacitor = {
      PluginHeaders: [
        { name: 'OurssCredentialVault', methods: ['get', 'set', 'remove'].map(name => ({ name, rtype: 'promise' })) },
        { name: 'TabBar', methods: [
          ...['setTabs', 'selectTabById', 'show', 'hide', 'removeListener'].map(name => ({ name, rtype: 'promise' })),
          { name: 'addListener', rtype: 'callback' },
        ] },
        { name: 'App', methods: [{ name: 'getLaunchUrl', rtype: 'promise' }, { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'promise' }] },
      ],
      nativeCallback: (plugin, method, options, callback) => {
        const id = String(++window.__native.nextId);
        window.__native.listeners.set(id, { plugin, callback });
        window.__native.maxTabListeners = Math.max(window.__native.maxTabListeners, [...window.__native.listeners.values()].filter(x => x.plugin === 'TabBar').length);
        return id;
      },
      nativePromise: async (plugin, method, options = {}) => {
        if (method === 'removeListener') { window.__native.listeners.delete(options.callbackId); return {}; }
        if (plugin === 'OurssCredentialVault') {
          if (method === 'get') return { value: vault.get(options.key) ?? null };
          if (method === 'set') vault.set(options.key, options.value);
          if (method === 'remove') vault.delete(options.key);
          return {};
        }
        if (plugin === 'TabBar') {
          window.__native.calls.push({ method, ...options });
          if (window.__native.failure === method) throw new Error('Synthetic plugin failure');
          if (method === 'selectTabById') window.__native.selected = options.id;
          if (method === 'show') window.__native.visible = true;
          if (method === 'hide') window.__native.visible = false;
        }
        return {};
      },
    };
  }, { user, native, failure, cachedDigests, offline });
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/socket.io')) return request.abort();
    if (!url.pathname.startsWith('/api/')) return request.continue();
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS' };
    if (request.method() === 'OPTIONS') return request.respond({ status: 204, headers });
    const route = url.pathname;
    apiRequests.push(route);
    if (offline && route === '/api/instance') return request.abort();
    let result = {};
    if (route === '/api/instance') result = { name: 'Test community', allowRegistration: false, apiVersions: ['1'], capabilities: ['moderation', 'account-deletion'], mobileSafetyConfigured: true, features: { digests } };
    else if (route === '/api/auth/me') result = user;
    else if (route === '/api/articles') result = { articles: [], total: 0 };
    else if (route === '/api/articles/layout-test') result = { id: 'layout-test', title: 'Reader layout test', url: 'https://example.invalid/article', content: '<p>' + 'LongWord'.repeat(80) + '</p><table><tr><td>' + 'cell'.repeat(100) + '</td></tr></table><pre>' + 'code'.repeat(100) + '</pre>', feed: { id: 'test', title: 'Test feed' }, isRead: true, comments: [], shares: [], _count: { likes: 0 } };
    else if (route === '/api/articles/unread-count') result = { count: 0 };
    else if (route === '/api/notifications') result = { notifications: [], unreadCount: 0 };
    else if (route === '/api/announcements/active') result = { announcements: [] };
    else if (route === '/api/digests') result = { digests: [] };
    else if (route === '/api/digests/first-digest-status') result = { hasDigests: true, canGenerate: false, requirements: Object.fromEntries(['feeds', 'shares', 'likes'].map(key => [key, { required: 1, current: 1, met: true }])) };
    else if (['/api/feeds', '/api/folders', '/api/social/shares', '/api/social/conversations', '/api/social/users'].includes(route)) result = [];
    else if (route === '/api/lenses') result = { mine: [], community: [] };
    else if (route === '/api/discover/popular') result = { feeds: [] };
    else if (route === '/api/discover/footnotes') result = { sources: [] };
    else if (route === '/api/discover/neighborhood') result = { sites: [] };
    else if (route === '/api/discover/directory') result = { feeds: [], topics: [], hasMore: false };
    else if (route === '/api/social/since-last-visit') result = { lastVisitAt: null, newSharesCount: 0, newCommentsCount: 0, highlights: [] };
    else if (route === '/api/moderation/blocks') result = { blocks: [] };
    else if (route === '/api/mastodon/status') result = { connected: false };
    request.respond({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(result) });
  });
  await page.goto(`${base}/read`);
  await page.waitForSelector('.app-content');
  return { page, context, errors, apiRequests };
}
async function emitTab(page, id) {
  await page.evaluate(id => {
    for (const listener of window.__native.listeners.values()) if (listener.plugin === 'TabBar') listener.callback({ id });
  }, id);
}
async function navigate(page, path) {
  await page.evaluate(path => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')); }, path);
}
async function nativeReady(page, id) {
  await page.waitForFunction(id => window.__native.visible && window.__native.selected === id && document.documentElement.classList.contains('native-tabs'), {}, id);
}
async function filterState(page) {
  return page.evaluate(async () => {
    const { useArticlesStore, useFeedsStore } = await import('/src/store/useStore.ts');
    return { filter: useArticlesStore.getState().filter, bucket: useArticlesStore.getState().bucket, feed: useFeedsStore.getState().selectedFeedId };
  });
}
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: process.env.CI ? ['--no-sandbox'] : [] });
  try {
    const { page, context, errors } = await prepare(browser, { native: true });
    await nativeReady(page, 'read');
    assert.equal(await page.$('nav[aria-label="Main navigation"]'), null, 'successful native tabs replace web tabs');
    assert.deepEqual(await page.evaluate(() => window.__native.calls.find(call => call.method === 'setTabs').tabs.map(tab => tab.id)), ['read', 'friends', 'discover', 'me'], 'native tabs expose supported features only');
    await page.evaluate(async () => {
      const { useArticlesStore, useFeedsStore } = await import('/src/store/useStore.ts');
      useArticlesStore.getState().setFilter('all');
      useArticlesStore.getState().setBucket(null);
      useFeedsStore.getState().setSelectedFeedId('chosen-feed');
    });
    await emitTab(page, 'friends');
    await page.waitForFunction(() => location.pathname === '/friends');
    await nativeReady(page, 'friends');
    // Opening a portal modal (ShareLinkModal) must hide the native iOS TabBar and restore it on close.
    const shareBtn = await page.$('button[aria-label="Share a link"], button');
    if (shareBtn) {
      const clicked = await page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find(b => /Share a link/i.test(b.textContent || ''));
        if (btn) { btn.click(); return true; }
        return false;
      });
      if (clicked) {
        await page.waitForSelector('[role="dialog"][aria-modal="true"]');
        await page.waitForFunction(() => !window.__native.visible);
        await page.keyboard.press('Escape');
        await page.waitForSelector('[role="dialog"][aria-modal="true"]', { hidden: true });
        await nativeReady(page, 'friends');
      }
    }
    await emitTab(page, 'read');
    await page.waitForFunction(() => location.pathname === '/read');
    await nativeReady(page, 'read');
    assert.deepEqual(await filterState(page), { filter: 'all', bucket: null, feed: 'chosen-feed' }, 'Read preserves reader choices');
    for (const unsupported of ['/digest', '/collaborate']) {
      await navigate(page, unsupported);
      await page.waitForFunction(() => location.pathname === '/read');
      await nativeReady(page, 'read');
    }
    await navigate(page, '/settings');
    await nativeReady(page, 'me');
    await emitTab(page, 'discover');
    await page.waitForFunction(() => location.pathname === '/discover');
    await nativeReady(page, 'discover');
    await navigate(page, '/settings');
    await nativeReady(page, 'me');
    await page.click('.mobile-header button[aria-label="Search your articles"]');
    await page.waitForSelector('[role="dialog"][aria-label="Search and commands"]');
    await page.waitForFunction(() => !window.__native.visible);
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"][aria-label="Search and commands"]', { hidden: true });
    await nativeReady(page, 'me');
    await page.evaluate(() => document.documentElement.style.setProperty('--safe-bottom', '80px'));
    assert.equal(await page.$eval('.app-content', el => getComputedStyle(el).paddingBottom), '80px', 'native bar inset must not get an extra web tab allowance');
    for (let i = 0; i < 2; i++) {
      await page.setViewport({ width: 1180, height: 820 });
      await page.waitForFunction(() => !window.__native.visible && !document.documentElement.classList.contains('native-tabs') && [...window.__native.listeners.values()].every(x => x.plugin !== 'TabBar'));
      assert.equal(await page.$eval('aside', el => /Digest|Collaborative posts/.test(el.textContent)), false, 'native sidebar omits unsupported features');
      await page.setViewport({ width: 744, height: 1133 });
      await nativeReady(page, 'me');
    }
    assert.equal(await page.evaluate(() => window.__native.maxTabListeners), 1, 'rotation/StrictMode must never duplicate tab listeners');
    await page.evaluate(async () => (await import('/src/store/useStore.ts')).useAuthStore.getState().clearAuth());
    await page.waitForFunction(() => location.pathname === '/login' && !window.__native.visible && [...window.__native.listeners.values()].every(x => x.plugin !== 'TabBar'));
    assert.deepEqual(errors, []);
    await context.close();
    console.log('PASS native route/tab sync, search restoration, Read state preservation, inset ownership, rotation lifecycle, logout cleanup');

    for (const config of [
      { digests: true, cachedDigests: false, expected: true },
      { digests: false, cachedDigests: true, expected: false },
      { digests: true, cachedDigests: true, offline: true, expected: true },
      { digests: true, cachedDigests: false, offline: true, expected: false },
    ]) {
      const { page, context, errors, apiRequests } = await prepare(browser, { native: true, ...config });
      await nativeReady(page, 'read');
      const tabs = await page.evaluate(() => window.__native.calls.find(call => call.method === 'setTabs').tabs.map(tab => tab.id));
      assert.equal(tabs.includes('digest'), config.expected, `server refresh/offline cache controls tabs: ${JSON.stringify(config)}`);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ourss-community-v1')).features.digests), config.expected);
      await navigate(page, '/digest');
      if (config.expected) {
        await nativeReady(page, 'digest');
        await page.waitForFunction(() => document.body.textContent.includes('These digests are generated by your community'));
        assert.equal(await page.evaluate(() => document.body.textContent.includes('Generate my first digest')), false);
        assert.equal(apiRequests.includes('/api/digests/first-digest-status'), false, 'native viewing never loads generation controls');
        assert.ok(apiRequests.includes('/api/digests'), 'enabled native digest route fetches existing summaries');
      } else {
        await page.waitForFunction(() => location.pathname === '/read');
        assert.equal(apiRequests.includes('/api/digests'), false, 'disabled native route never requests digests');
      }
      await page.setViewport({ width: 1180, height: 820 });
      await page.waitForFunction(() => !window.__native.visible);
      assert.equal(await page.$eval('aside', el => /Digest/.test(el.textContent)), config.expected);
      await navigate(page, '/settings');
      assert.equal(apiRequests.includes('/api/digests/preferences'), false, 'native does not expose AI generation preferences');
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('PASS server-enabled/disabled digest routes and tabs, stale metadata refresh, cached offline behavior, native viewing without generation');

    for (const failure of ['setTabs', 'show']) {
      const { page, context, errors } = await prepare(browser, { native: true, failure });
      await page.waitForFunction(failure => window.__native.calls.some(call => call.method === failure), {}, failure);
      await page.waitForSelector('nav[aria-label="Main navigation"]');
      await page.waitForFunction(() => [...window.__native.listeners.values()].every(x => x.plugin !== 'TabBar'));
      await page.click('nav[aria-label="Main navigation"] button[aria-label="Table"]');
      await page.waitForFunction(() => location.pathname === '/friends');
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('native-tabs')), false);
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('PASS native plugin initialization/display failures preserve functional web fallback and remove listeners');

    for (const viewport of [{ width: 390, height: 844 }, { width: 744, height: 1133 }]) {
      const { page, context, errors } = await prepare(browser, viewport);
      await page.waitForSelector('.reader-toolbar');
      assert.ok(await page.$('nav[aria-label="Main navigation"] button[aria-label="Digest"]'), 'web digest navigation remains available');
      const metrics = await page.evaluate(() => {
        const nav = document.querySelector('nav[aria-label="Main navigation"]');
        const bar = nav.getBoundingClientRect();
        const content = document.querySelector('.app-content').getBoundingClientRect();
        const targets = [...document.querySelectorAll('.mobile-tab, .mobile-header-action, .reader-primary-tab, .reader-filter-menu summary')].map(el => { const r = el.getBoundingClientRect(); return { text: el.getAttribute('aria-label') || el.textContent.trim(), width: r.width, height: r.height }; });
        return { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, bar: { bottom: bar.bottom, width: bar.width }, content: { top: content.top, bottom: content.bottom }, targets };
      });
      assert.ok(metrics.scrollWidth <= viewport.width, 'page must not scroll horizontally');
      assert.equal(metrics.bar.bottom, viewport.height, 'web tab bar anchors to viewport bottom');
      assert.equal(metrics.bar.width, viewport.width);
      for (const target of metrics.targets) assert.ok(target.width >= 44 && target.height >= 44, `${target.text} target is ${target.width}×${target.height}`);
      await page.click('.reader-filter-menu summary');
      await page.waitForSelector('.reader-filter-menu[open]');
      await page.evaluate(() => [...document.querySelectorAll('.reader-filter-options button')].find(x => x.textContent.trim() === 'All articles').click());
      await page.waitForFunction(() => !document.querySelector('.reader-filter-menu').open);
      assert.equal((await filterState(page)).filter, 'all');
      await page.click('nav[aria-label="Main navigation"] button[aria-label="Read"]');
      assert.equal((await filterState(page)).filter, 'all');
      await page.waitForFunction(() => document.body.textContent.includes('No feeds yet'));
      await page.screenshot({ path: `/tmp/ourss-navigation-${viewport.width}.png`, fullPage: true });
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('PASS iPhone/iPad-mini web shell overflow, bottom alignment, touch targets, compact filters, Read state preservation');

    {
      const { page, context, errors } = await prepare(browser, { native: true, width: 390, height: 844 });
      await nativeReady(page, 'read');
      await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
      await page.waitForFunction(() => getComputedStyle(document.documentElement).fontSize === '32px');
      const metrics = await page.evaluate(() => {
        const header = document.querySelector('.mobile-header').getBoundingClientRect();
        const content = document.querySelector('.app-content');
        const targets = [...document.querySelectorAll('.mobile-header-action, .reader-primary-tab, .reader-filter-menu summary')].map(el => {
          const rect = el.getBoundingClientRect();
          return { label: el.getAttribute('aria-label') || el.textContent.trim(), left: rect.left, right: rect.right, height: rect.height, width: rect.width };
        });
        return { scrollWidth: document.documentElement.scrollWidth, headerHeight: header.height, paddingTop: parseFloat(getComputedStyle(content).paddingTop), targets };
      });
      assert.ok(metrics.scrollWidth <= 390, `200% text must not overflow horizontally (width ${metrics.scrollWidth})`);
      assert.ok(Math.abs(metrics.paddingTop - metrics.headerHeight) <= 1, `content padding ${metrics.paddingTop} must match header ${metrics.headerHeight}`);
      for (const target of metrics.targets) {
        assert.ok(target.left >= 0 && target.right <= 390, `${target.label} must stay within screen at 200% text: ${JSON.stringify(target)}`);
        assert.ok(target.width >= 44 && target.height >= 44, `${target.label} must remain a usable touch target`);
      }
      await page.click('.reader-filter-menu summary');
      await page.waitForSelector('.reader-filter-menu[open]');
      const popup = await page.$eval('.reader-filter-options', el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right }; });
      assert.ok(popup.left >= 0 && popup.right <= 390, 'large-text filter menu must fit screen');
      await page.evaluate(() => [...document.querySelectorAll('.reader-filter-options button')].find(x => x.textContent.trim() === 'All articles').click());
      await page.waitForFunction(() => document.body.textContent.includes('No feeds yet'));
      assert.equal((await filterState(page)).filter, 'all');
      await page.screenshot({ path: '/tmp/ourss-navigation-large-text.png', fullPage: true });
      await page.evaluate(async () => (await import('/src/store/useStore.ts')).useAuthStore.getState().clearAuth());
      await page.waitForSelector('.auth-shell');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'large-text sign-in screen must fit viewport');
      assert.deepEqual(errors, []);
      await context.close();
      console.log('PASS 200% root text: no overflow, header/content offset alignment, usable controls, filter actions and auth shell');
    }
    for (const width of [320, 390, 768, 1280]) {
      const { page, context, errors } = await prepare(browser, { native: true, width });
      await navigate(page, '/article/layout-test');
      await page.waitForSelector('.article-content');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'article fits viewport');
      if (width < 1024) {
        assert.ok(await page.$eval('.article-toolbar', el => el.getBoundingClientRect().height < 70), 'compact article toolbar');
        await page.click('.article-actions-toggle');
        await page.waitForSelector('.article-actions.is-open');
      }
      const actions = await page.$$eval('.article-toolbar button, .article-toolbar a', els => els.filter(el => el.getBoundingClientRect().width).map(el => { const r = el.getBoundingClientRect(); return { text: el.textContent, left: r.left, right: r.right, height: r.height }; }));
      for (const action of actions) {
        assert.ok(action.left >= 0 && action.right <= width, `action fits: ${JSON.stringify(action)}`);
        assert.ok(action.height >= 44, 'action has touch height');
      }
      assert.ok(actions.some(x => x.text.includes('Download')), 'download remains accessible');
      await page.screenshot({ path: `/tmp/ourss-article-layout-${width}.png` });
      assert.deepEqual(errors, []);
      await context.close();
      console.log(`PASS article layout and actions at ${width}px`);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
