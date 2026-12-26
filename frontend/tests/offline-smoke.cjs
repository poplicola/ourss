const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: process.env.CI ? ['--no-sandbox'] : [] });
  try {
    const page = await browser.newPage();
    await page.goto(process.env.FRONTEND_URL || 'http://127.0.0.1:5174/login');
    await page.waitForSelector('#usernameOrEmail');
    const results = await page.evaluate(async () => {
      const offline = await import('/src/lib/offline.ts');
      const { useAuthStore } = await import('/src/store/useStore.ts');
      const { flushAuthStorage } = await import('/src/lib/authStorage.ts');
      const { articles } = await import('/src/lib/api.ts');
      const check = (condition, description) => { if (!condition) throw new Error(description); };
      const token = 'test-user-a-token';
      const a = { id: 'offline-user-a', username: 'A', email: 'a@example.invalid', avatar: null, bio: null, displayName: 'A' };
      const b = { ...a, id: 'offline-user-b', username: 'B' };
      let online = false;
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
      const signIn = user => useAuthStore.setState({ user, token: user.id === a.id ? token : 'test-user-b-token', refreshToken: null, isAuthenticated: false });
      signIn(a);
      const fixture = { id: 'article-1', title: 'Downloaded article', content: '<p>Read without a network</p><img src=x onerror=alert(1)>', url: 'https://publisher.example/post', isRead: false, isLiked: false, isStarred: false, feed: { id: 'feed-1', title: 'Journal' }, _count: { likes: 0 } };
      await offline.downloadArticle(fixture);
      check((await offline.listDownloads()).length === 1, 'saved explicit download');
      const cached = await articles.getOne(token, fixture.id);
      check(cached.offlineCopy && !cached.content.includes('onerror'), 'offline getOne reads sanitized downloaded text');
      await offline.setArticleState(fixture.id, { read: true });
      await offline.setArticleState(fixture.id, { read: false, liked: true });
      check((await offline.offlineSummary()).count === 1, 'coalesces desired states by article');
      check((await offline.getDownloadedArticle(fixture.id)).isLiked === true, 'cached copy reflects pending like');
      signIn(b);
      check((await offline.listDownloads()).length === 0, 'user B cannot read user A downloads');
      check((await offline.offlineSummary()).count === 0, 'user B cannot replay user A changes');
      online = true;
      const calls = [];
      const actualFetch = window.fetch;
      window.fetch = async (url, options) => { calls.push({ url: String(url), body: JSON.parse(options.body), token: new Headers(options.headers).get('Authorization') }); return new Response(null, { status: 204 }); };
      await offline.syncOfflineChanges();
      check(calls.length === 0, 'no replay for wrong account');
      signIn(a);
      const nativeDetection = window.Capacitor.isNativePlatform;
      window.Capacitor.isNativePlatform = () => true;
      localStorage.setItem('ourss-community-v1', JSON.stringify({ origin: 'https://other-community.example', name: 'Other' }));
      check((await offline.listDownloads()).length === 0 && (await offline.offlineSummary()).count === 0, 'same user ID on another community is isolated');
      await offline.syncOfflineChanges();
      check(calls.length === 0, 'never replays to another community');
      window.Capacitor.isNativePlatform = nativeDetection;
      localStorage.removeItem('ourss-community-v1');
      await offline.syncOfflineChanges();
      check(calls.length === 1 && calls[0].body.read === false && calls[0].body.liked === true && calls[0].token === `Bearer ${token}`, 'replays final desired state to owning account');
      await offline.syncOfflineChanges();
      check(calls.length === 1 && (await offline.offlineSummary()).count === 0, 'acknowledged replay removed exactly once');

      online = false;
      await offline.setArticleState(fixture.id, { read: true });
      online = true;
      window.fetch = async () => { throw new TypeError('offline'); };
      await offline.syncOfflineChanges();
      check((await offline.offlineSummary()).count === 1, 'network failure retains durable change');
      window.fetch = async () => new Response(null, { status: 404 });
      await offline.syncOfflineChanges();
      check((await offline.offlineSummary()).failed === 1, 'terminal failure visible instead of silent discard');
      window.fetch = async () => new Response(null, { status: 204 });
      await offline.retryOfflineChanges();
      check((await offline.offlineSummary()).count === 0, 'manual retry clears accepted change');

      // Legacy 0.1 servers have no combined state endpoint. Explicit POST/DELETE
      // operations retain desired-state semantics even after a lost response.
      online = false;
      await offline.setArticleState(fixture.id, { read: false, liked: false });
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('ourss-offline-v1');
        request.onsuccess = () => {
          const tx = request.result.transaction('accounts', 'readwrite');
          const store = tx.objectStore('accounts');
          const get = store.get(offline.offlineScope(location.origin, a.id));
          get.onsuccess = () => { const record = get.result; record.outbox[fixture.id].error = 'An article or the state API is no longer available. Review or discard this change.'; store.put(record); };
          tx.oncomplete = () => { request.result.close(); resolve(); };
          tx.onerror = reject;
        };
      });
      online = true;
      const legacyCalls = [];
      let dropLegacyResponse = true;
      window.fetch = async (url, options = {}) => {
        const path = new URL(url).pathname;
        legacyCalls.push({ path, method: options.method || 'GET' });
        if (path === '/api/instance') return Response.json({ name: 'Legacy community', version: '0.1.0', allowRegistration: true });
        if (path.endsWith('/state')) return new Response('Cannot PUT', { status: 404 });
        if (path.endsWith('/like') && dropLegacyResponse) { dropLegacyResponse = false; throw new TypeError('response lost after write'); }
        return new Response(null, { status: 204 });
      };
      await offline.syncOfflineChanges();
      check((await offline.offlineSummary()).count === 1, 'partial legacy batch retains original saved change');
      await offline.retryOfflineChanges();
      check((await offline.offlineSummary()).count === 0, 'old ambiguous saved errors recover on supported legacy community');
      check(legacyCalls.filter(c => c.path.endsWith('/read')).every(c => c.method === 'DELETE'), 'unread is explicit DELETE on every replay');
      check(legacyCalls.filter(c => c.path.endsWith('/like')).length === 2 && legacyCalls.filter(c => c.path.endsWith('/like')).every(c => c.method === 'DELETE'), 'repeated unlike is explicit DELETE, never toggle');
      online = false;
      await offline.setArticleState(fixture.id, { read: true });
      online = true;
      let deletedCalls = 0;
      window.fetch = async () => { deletedCalls++; return Response.json({ error: 'Article not found' }, { status: 404 }); };
      await offline.syncOfflineChanges();
      check(deletedCalls === 1 && (await offline.offlineSummary()).error.includes('article is no longer available'), 'deleted article does not trigger legacy fallback');
      let unknownCalls = [];
      window.fetch = async (url) => { unknownCalls.push(String(url)); return String(url).endsWith('/api/instance') ? Response.json({ name: 'Unknown', allowRegistration: true, version: '9.0.0' }) : new Response(null, { status: 404 }); };
      await offline.retryOfflineChanges();
      check(unknownCalls.length === 2 && (await offline.offlineSummary()).error.includes('server update'), 'unknown server keeps queue and reports unsupported API without guessing semantics');
      window.fetch = async () => new Response(null, { status: 204 });
      await offline.retryOfflineChanges();

      online = false;
      await offline.setArticleState(fixture.id, { read: false });
      online = true;
      let release;
      let entered;
      const requested = new Promise(resolve => { entered = resolve; });
      window.fetch = () => { entered(); return new Promise(resolve => { release = resolve; }); };
      const firstReplay = offline.syncOfflineChanges();
      await requested;
      online = false;
      await offline.setArticleState(fixture.id, { read: true });
      release(new Response(null, { status: 204 }));
      await firstReplay;
      check((await offline.offlineSummary()).count === 1, 'in-flight acknowledgement preserves newer local choice');
      online = true;
      let lastBody;
      window.fetch = async (_url, options) => { lastBody = JSON.parse(options.body); return new Response(null, { status: 204 }); };
      await offline.syncOfflineChanges();
      check(lastBody.read === true && (await offline.offlineSummary()).count === 0, 'newer desired state replayed next');

      online = false;
      for (let index = 2; index <= 50; index++) await offline.downloadArticle({ ...fixture, id: `article-${index}` });
      let bounded = false;
      try { await offline.downloadArticle({ ...fixture, id: 'article-51' }); } catch (error) { bounded = error.message.includes('50'); }
      check(bounded && (await offline.listDownloads()).length === 50, 'download count bound enforced atomically');
      let byteBounded = false;
      try { await offline.downloadArticle({ ...fixture, content: 'x'.repeat(16 * 1024 * 1024) }); } catch (error) { byteBounded = error.message.includes('15 MB'); }
      check(byteBounded && (await offline.getDownloadedArticle(fixture.id)).content.length < 1000, 'byte bound aborts replacement and preserves original');
      const now = Date.now;
      Date.now = () => now() + 31 * 24 * 60 * 60 * 1000;
      check((await offline.listDownloads()).length === 0, 'expired downloads removed after retention window');
      Date.now = now;
      await offline.downloadArticle(fixture);

      await offline.setArticleState(fixture.id, { liked: false });
      online = true;
      let releaseLogout;
      let enteredLogout;
      const startedLogout = new Promise(resolve => { enteredLogout = resolve; });
      window.fetch = () => { enteredLogout(); return new Promise(resolve => { releaseLogout = resolve; }); };
      const logoutReplay = offline.syncOfflineChanges();
      await startedLogout;
      useAuthStore.getState().clearAuth();
      await flushAuthStorage();
      signIn(b);
      releaseLogout(new Response(null, { status: 204 }));
      await logoutReplay;
      signIn(a);
      check((await offline.listDownloads()).length === 0 && (await offline.offlineSummary()).count === 0, 'logout deletes cache/outbox and in-flight response cannot recreate it');
      useAuthStore.getState().clearAuth();
      await flushAuthStorage();
      window.fetch = actualFetch;
      return ['offline article read and sanitized storage', 'per-user and per-community download/outbox isolation', 'coalescing and idempotent replay', 'network/terminal failure, safe legacy replay and retry', 'new intent during in-flight acknowledgement', '50 article / 15 MB capacity and 30-day retention', 'logout cleanup with in-flight request'];
    });
    assert.equal(results.length, 7);
    for (const result of results) console.log(`PASS ${result}`);
    await page.evaluate(async () => {
      const { useAuthStore } = await import('/src/store/useStore.ts');
      const offline = await import('/src/lib/offline.ts');
      useAuthStore.setState({ user: { id: 'ui-user', username: 'reader', email: 'reader@example.invalid', displayName: 'Reader', hasSeenWelcomeTour: true }, token: 'ui-token', refreshToken: null, isAuthenticated: false });
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      await offline.downloadArticle({ id: 'offline-ui-article', title: 'A quiet reading afternoon', content: '<p>This article was downloaded before the connection went away.</p>', url: 'https://publisher.example/afternoon', isRead: false, isLiked: false, feed: { id: 'ui-feed', title: 'Reading Journal' }, _count: { likes: 0 } });
      useAuthStore.setState({ isAuthenticated: true });
    });
    await page.waitForFunction(() => location.pathname === '/read');
    await page.evaluate(() => { history.pushState({}, '', '/downloads'); window.dispatchEvent(new PopStateEvent('popstate')); });
    await page.waitForFunction(() => document.body.textContent.includes('A quiet reading afternoon'));
    await page.click('a[href="/article/offline-ui-article"]');
    await page.waitForFunction(() => document.body.textContent.includes('Reading downloaded text.'));
    await page.setViewport({ width: 390, height: 844 });
    await page.screenshot({ path: '/tmp/ourss-offline-reader.png', fullPage: true });
    console.log('PASS Downloads screen opens cached article in offline reader');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
