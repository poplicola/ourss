const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const base = new URL(process.env.FRONTEND_URL || 'http://127.0.0.1:5174').origin;

(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: process.env.CI ? ['--no-sandbox'] : [] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844 });
    await page.goto(`${base}/login`);
    await page.waitForSelector('#usernameOrEmail');
    assert.match(await page.$eval('h1', e => e.textContent), /Welcome back/);
    const sanitized = await page.evaluate(async () => {
      const { safeHtml } = await import('/src/lib/safeHtml.ts');
      return safeHtml('<img src="x" onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)">bad</a><iframe src="https://evil.example"></iframe><p>Safe article</p>');
    });
    assert.doesNotMatch(sanitized, /onerror|<script|javascript:|<iframe/);
    assert.match(sanitized, /Safe article/);
    console.log('PASS browser login and untrusted article HTML sanitization');
    await page.close();

    const native = await browser.newPage();
    await native.setViewport({ width: 390, height: 844 });
    await native.evaluateOnNewDocument(() => {
      window.CapacitorCustomPlatform = { name: 'ios' };
      window.__vault = new Map();
      window.Capacitor = {
        PluginHeaders: [{ name: 'OurssCredentialVault', methods: ['get', 'set', 'remove'].map(name => ({ name, rtype: 'promise' })) }],
        nativePromise: async (_plugin, method, options) => {
          if (method === 'get') return { value: window.__vault.get(options.key) ?? null };
          if (method === 'set') window.__vault.set(options.key, options.value);
          if (method === 'remove') window.__vault.delete(options.key);
          return {};
        },
      };
      if (!sessionStorage.getItem('smoke-native-initialized')) { localStorage.removeItem('ourss-community-v1'); sessionStorage.setItem('smoke-native-initialized', '1'); }
    });
    let communitySafety = false;
    await native.setRequestInterception(true);
    native.on('request', request => {
      if (request.url() === 'https://community.example/api/instance') request.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ name: 'Book club', description: 'Reading together', allowRegistration: false, apiVersions: ['1'], capabilities: ['moderation', 'account-deletion'], mobileSafetyConfigured: communitySafety }) });
      else request.continue();
    });
    await native.goto(`${base}/`);
    await native.waitForFunction(() => document.body.textContent.includes('Choose where you read'));
    await native.type('input[placeholder="reading.example.org"]', 'community.example');
    await native.click('button[type="submit"]');
    await native.waitForFunction(() => document.body.textContent.includes('needs an update and published privacy'));
    assert.equal(await native.$('section[aria-label="Community preview"]'), null, 'Unsupported communities cannot reach sign-in');
    communitySafety = true;
    await native.click('button[type="submit"]');
    await native.waitForFunction(() => document.body.textContent.includes('Continue to sign in'));
    assert.match(await native.$eval('section[aria-label="Community preview"]', e => e.textContent), /Book club/);
    console.log('PASS native first-run chooser and unauthenticated community discovery');
    const nativeState = await native.evaluate(async () => {
      localStorage.setItem('ourss-community-v1', JSON.stringify({ origin: 'https://community.example', name: 'Book club' }));
      const { authStorage } = await import('/src/lib/authStorage.ts');
      await authStorage.setItem('test-credential', 'secret-test-token');
      return { vault: window.__vault.get('test-credential'), browser: localStorage.getItem('test-credential') };
    });
    assert.equal(nativeState.vault, 'secret-test-token');
    assert.equal(nativeState.browser, null);
    console.log('PASS native credentials use vault, never localStorage');
    await native.screenshot({ path: '/tmp/ourss-community-chooser.png', fullPage: true });
    await native.click('section[aria-label="Community preview"] button');
    await native.waitForSelector('#usernameOrEmail');
    assert.match(await native.$eval('header', e => e.textContent), /Book club/);
    const refresh = await native.evaluate(async () => {
      const { useAuthStore } = await import('/src/store/useStore.ts');
      const { communityFetch } = await import('/src/lib/community.ts');
      useAuthStore.setState({ token: 'old-access', refreshToken: 'old-refresh', isAuthenticated: false });
      let renewals = 0;
      const actualFetch = window.fetch;
      window.fetch = async (url, init) => {
        if (String(url).endsWith('/api/auth/refresh')) {
          renewals++;
          await new Promise(resolve => setTimeout(resolve, 30));
          return Response.json({ token: 'new-access', refreshToken: 'new-refresh' });
        }
        if (String(url).endsWith('/api/test')) return new Headers(init.headers).get('Authorization') === 'Bearer new-access' ? Response.json({ ok: true }) : new Response('{}', { status: 401 });
        return actualFetch(url, init);
      };
      try {
        const responses = await Promise.all([1, 2].map(() => communityFetch('/api/test', { headers: { Authorization: 'Bearer old-access' } })));
        return { renewals, statuses: responses.map(response => response.status), token: useAuthStore.getState().token, refreshToken: useAuthStore.getState().refreshToken };
      } finally { window.fetch = actualFetch; useAuthStore.getState().clearAuth(); }
    });
    assert.deepEqual(refresh, { renewals: 1, statuses: [200, 200], token: 'new-access', refreshToken: 'new-refresh' });
    console.log('PASS selected community survives reload; concurrent refresh rotates once and retries');
    communitySafety = false;
    await native.reload();
    await native.waitForFunction(() => document.body.textContent.includes('needs an update and published privacy'));
    assert.equal(await native.$('#usernameOrEmail'), null, 'Saved selections are reverified after startup');
    await native.goto(`${base}/privacy`);
    await native.waitForFunction(() => document.body.textContent.includes('Your data in ourss'));
    assert.match(await native.$eval('body', element => element.textContent), /Control and deletion/);
    console.log('PASS unsafe saved community blocked; bundled privacy remains accessible');
    await native.close();

    const failed = await browser.newPage();
    await failed.evaluateOnNewDocument(() => {
      window.CapacitorCustomPlatform = { name: 'ios' };
      window.Capacitor = { PluginHeaders: [{ name: 'OurssCredentialVault', methods: [{ name: 'get', rtype: 'promise' }] }], nativePromise: async () => { throw new Error('vault unavailable'); } };
    });
    await failed.goto(`${base}/login`);
    await failed.waitForFunction(() => document.body.textContent.includes('Secure sign-in is unavailable'));
    assert.equal(await failed.$('#usernameOrEmail'), null);
    console.log('PASS missing native vault blocks sign-in');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
