const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
(async () => {
  const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: process.env.CI ? ['--no-sandbox'] : [] });
  const admin = { id: '11111111-1111-4111-8111-111111111111', username: 'moderator', email: 'mod@example.invalid', isAdmin: true, role: 'admin', hasSeenWelcomeTour: true };
  const member = { id: '22222222-2222-4222-8222-222222222222', username: 'member', displayName: 'Community Member', avatar: null };
  const articleId = '33333333-3333-4333-8333-333333333333';
  const commentId = '44444444-4444-4444-8444-444444444444';
  const shareId = '55555555-5555-4555-8555-555555555555';
  const reportId = '66666666-6666-4666-8666-666666666666';
  const article = { id: articleId, title: 'A thoughtful article', content: '<p>Article text</p>', url: 'https://publisher.example/post', isRead: true, isLiked: false, feed: { id: 'feed', title: 'Journal' }, _count: { comments: 1, shares: 1, likes: 0 }, comments: [{ id: commentId, content: 'Comment under review', createdAt: new Date().toISOString(), user: member }], shares: [] };
  const share = { id: shareId, note: 'A reading recommendation', isPublic: false, createdAt: new Date().toISOString(), user: member, article };
  const report = { id: reportId, targetType: 'comment', targetUser: { ...member, suspended: false }, content: { content: 'Comment under review' }, reason: 'A reported concern', status: 'open' };
  const submitted = [], actions = [];
  let blocked = false;
  try {
    const page = await browser.newPage();
    page.on('pageerror', error => console.log('PAGE ERROR', error.message));
    await page.setViewport({ width: 390, height: 844 });
    page.on('dialog', dialog => dialog.accept());
    await page.evaluateOnNewDocument(user => { localStorage.setItem('ourss-auth', JSON.stringify({ state: { user, token: 'moderation-smoke-token', isAuthenticated: true }, version: 0 })); }, admin);
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = new URL(request.url());
      if (!url.pathname.startsWith('/api/')) return request.continue();
      let result = {}, status = 200;
      const method = request.method(), route = url.pathname;
      if (route === '/api/social/users') result = blocked ? [] : [member];
      else if (route === '/api/moderation/blocks') result = { blocks: blocked ? [{ blockedUserId: member.id, user: member }] : [] };
      else if (route === `/api/moderation/blocks/${member.id}`) { blocked = method === 'PUT'; actions.push({ method, route }); status = 204; }
      else if (route === '/api/moderation/reports' && method === 'POST') { submitted.push(JSON.parse(request.postData())); result = { id: 'new-report', status: 'open' }; status = 201; }
      else if (route === '/api/moderation/reports') result = { reports: report.status === (url.searchParams.get('status') || 'open') ? [report] : [] };
      else if (route === `/api/moderation/reports/${reportId}`) { actions.push(JSON.parse(request.postData())); report.status = 'resolved'; report.note = 'Removed after review'; status = 204; }
      else if (route === '/api/social/shares') result = [share];
      // No /api/social/conversations here on purpose: this fixture stands in for an older server, so Friends must fall back to shares.
      else if (route === `/api/social/users/${member.id}/shares`) result = { user: member, shares: [share] };
      else if (route === `/api/articles/${articleId}`) result = article;
      else if (route.endsWith('/subscription')) result = { subscribed: false };
      else if (route === '/api/articles/unread-count') result = { count: 0 };
      else if (route === '/api/articles') result = { articles: [], total: 0, limit: 50, offset: 0 };
      else if (route === '/api/feeds' || route === '/api/folders') result = [];
      else if (route === '/api/notifications') result = { notifications: [], unreadCount: 0 };
      else if (route === '/api/announcements/active') result = { announcements: [] };
      else if (route === '/api/auth/me') result = admin;
      else if (route === '/api/mastodon/status') result = { connected: false };
      else result = {};
      const respond = () => request.respond({ status, contentType: 'application/json', body: status === 204 ? '' : JSON.stringify(result) });
      // A successful mutation renders its message before the safety panel's
      // subsequent reload finishes. Keep that busy interval deterministic so
      // this fixture cannot pass only because every mocked GET is instantaneous.
      if (route === '/api/moderation/reports' && method === 'GET' && submitted.length) {
        setTimeout(() => void respond(), 150);
      } else void respond();
    });
    const clickText = async (text) => {
      // HTMLElement.click() silently ignores disabled buttons. Waiting for a
      // success message alone does not mean the previous action has settled.
      await page.waitForFunction(text => [...document.querySelectorAll('button')]
        .some(element => element.textContent.trim() === text && !element.disabled), {}, text);
      await page.evaluate(text => {
        const button = [...document.querySelectorAll('button')].find(element => element.textContent.trim() === text && !element.disabled);
        if (!button) throw new Error(`Missing enabled button ${text}`);
        button.click();
      }, text);
    };
    const base = process.env.FRONTEND_URL || 'http://127.0.0.1:5176';
    await page.goto(`${base}/settings`);
    await page.waitForFunction(() => document.body.textContent.includes('A reported concern')).catch(async error => { console.log(await page.$eval('body', e => e.textContent)); throw error; });
    await page.select('select', member.id);
    await page.type('textarea[placeholder^="Describe what happened"]', 'Please review this community member.');
    await clickText('Send report');
    await page.waitForFunction(() => document.body.textContent.includes('Your report was sent'));
    assert.equal(submitted[0].targetType, 'user');
    await clickText('Block member');
    await page.waitForFunction(() => document.body.textContent.includes('Blocked members'));
    assert.equal(blocked, true);
    await clickText('Unblock');
    await page.waitForFunction(() => !document.body.textContent.includes('Blocked members'));
    assert.equal(blocked, false);
    await page.type('input[maxlength="2000"]', 'Removed after review');
    await clickText('Remove content');
    await page.waitForFunction(() => document.body.textContent.includes('No open reports.'));
    assert.equal(actions.at(-1).action, 'remove-content');
    console.log('PASS safety settings report, block/unblock, and moderation resolution');

    await page.goto(`${base}/friends`);
    await page.waitForSelector('button[aria-label="More actions for this share"]');
    await page.click('button[aria-label="More actions for this share"]');
    await page.waitForSelector('[role="menuitem"]');
    await page.click('[role="menuitem"]');
    await page.type('[role="dialog"] textarea', 'This recommendation needs review.');
    await clickText('Send report');
    await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.textContent.includes('Your report was sent'));
    assert.deepEqual(submitted.at(-1), { targetType: 'share', targetId: shareId, reason: 'This recommendation needs review.' });
    await page.screenshot({ path: '/tmp/ourss-content-report.png', fullPage: true });
    console.log('PASS direct share report targets exact share');

    await page.goto(`${base}/article/${articleId}`);
    await page.waitForSelector('button[aria-label="More actions for this comment"]');
    await page.click('button[aria-label="More actions for this comment"]');
    await page.waitForSelector('[role="menuitem"]');
    await page.click('[role="menuitem"]');
    await page.type('[role="dialog"] textarea', 'Please review this comment.');
    await clickText('Send report');
    await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.textContent.includes('Your report was sent'));
    assert.equal(submitted.at(-1).targetId, commentId);
    assert.equal(submitted.at(-1).targetType, 'comment');
    console.log('PASS direct comment report targets exact comment');
    await page.goto(`${base}/user/${member.id}`);
    await page.waitForSelector('button[aria-label="Report user"]');
    await clickText('Block member');
    await page.waitForFunction(() => location.pathname === '/friends');
    assert.equal(blocked, true);
    console.log('PASS profile block action returns to community feed');

    await page.goto(`${base}/account-deletion`);
    await page.waitForFunction(() => document.body.textContent.includes('Operator backups may retain older copies'));
    assert.ok(await page.$('a[href="/settings"]'));
    console.log('PASS account-deletion page discloses backup retention and links to settings');
    const anonymousContext = await browser.createBrowserContext();
    const anonymous = await anonymousContext.newPage();
    await anonymous.goto(`${base}/account-deletion`);
    await anonymous.waitForFunction(() => document.body.textContent.includes('Delete your ourss account'));
    assert.ok(await anonymous.$('a[href="/login?next=settings"]'));
    console.log('PASS account-deletion information is publicly accessible');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
