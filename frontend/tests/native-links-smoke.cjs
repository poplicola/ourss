const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');

(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: 390, height: 844 });
    await page.evaluateOnNewDocument(() => {
      window.CapacitorCustomPlatform = { name: 'ios' };
      window.__vault = new Map();
      window.__appLinks = new Map();
      window.__callbackId = 0;
      window.Capacitor = {
        PluginHeaders: [
          { name: 'OurssCredentialVault', methods: ['get', 'set', 'remove'].map(name => ({ name, rtype: 'promise' })) },
          { name: 'App', methods: [{ name: 'getLaunchUrl', rtype: 'promise' }, { name: 'addListener', rtype: 'callback' }, { name: 'removeListener', rtype: 'promise' }] },
          { name: 'Share', methods: [{ name: 'share', rtype: 'promise' }] },
        ],
        nativeCallback: (_plugin, _method, _options, callback) => { const id = String(++window.__callbackId); window.__appLinks.set(id, callback); return id; },
        nativePromise: async (plugin, method, options) => {
          if (plugin === 'App' && method === 'removeListener') { window.__appLinks.delete(options.callbackId); return {}; }
          if (plugin === 'App') return method === 'getLaunchUrl' ? { url: 'ourss://open?community=https%3A%2F%2Freading.example&path=%2Fregister%3Finvite%3DINVITE-123' } : {};
          if (plugin === 'Share') { window.__shared = options; return {}; }
          if (method === 'get') return { value: window.__vault.get(options.key) ?? null };
          if (method === 'set') window.__vault.set(options.key, options.value);
          if (method === 'remove') window.__vault.delete(options.key);
          return {};
        },
      };
    });
    let discoveries = 0;
    await page.setRequestInterception(true);
    page.on('request', request => {
      if (request.url() === 'https://reading.example/api/instance') {
        discoveries++;
        request.respond({ status: 200, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ name: 'Reading together', allowRegistration: false, apiVersions: ['1'], capabilities: ['moderation', 'account-deletion'], mobileSafetyConfigured: true }) });
      } else request.continue();
    });
    await page.goto(process.env.FRONTEND_URL || 'http://127.0.0.1:5174/');
    await page.waitForSelector('dialog[open]');
    assert.match(await page.$eval('dialog', e => e.textContent), /https:\/\/reading.example/);
    assert.equal(discoveries, 0, 'must not contact invitation server before explicit consent');
    await page.click('dialog button:first-of-type');
    await page.waitForFunction(() => !document.querySelector('dialog').open);
    assert.equal(discoveries, 0, 'cancel must not contact or select server');
    await page.evaluate(() => window.__appLinks.forEach(callback => callback({ url: 'ourss://open?community=https%3A%2F%2Freading.example&path=%2Fregister%3Finvite%3DINVITE-123' })));
    await page.waitForSelector('dialog[open]');
    await page.click('dialog button:last-of-type');
    await page.waitForFunction(() => location.pathname === '/register');
    await page.waitForSelector('#inviteCode');
    assert.equal(await page.$eval('#inviteCode', e => e.value), 'INVITE-123');
    assert.ok(discoveries >= 1, 'confirmed community switch contacts server');
    assert.equal(await page.$eval('dialog', e => e.open), false, 'resuming after server switch must not show duplicate link confirmation');
    const shared = await page.evaluate(async () => {
      const { shareArticle } = await import('/src/lib/native.ts');
      const result = await shareArticle({ title: 'Reading together', url: 'https://publisher.example/article' });
      return { result, options: window.__shared };
    });
    assert.equal(shared.result, 'shared');
    assert.equal(shared.options.url, 'https://publisher.example/article');
    assert.equal(shared.options.title, 'Reading together');
    await page.screenshot({ path: '/tmp/ourss-native-invitation.png', fullPage: true });
    console.log('PASS native invitation consent, cancel isolation, confirmed community switch, invite prefill, resume without duplicate dialog, and outgoing native share');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
