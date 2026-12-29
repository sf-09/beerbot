// Real Chromium: phone layout, install, offline after one visit, updates, live-site upgrade.
// Needs Playwright. Run: node tests/browser.test.js [folder for screenshots]
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { chromium } = require('playwright');
const { test, done } = (() => { let pass = 0; const f = []; return { test: async (n, fn) => { try { await fn(); pass++; console.log('  PASS', n); } catch (e) { f.push(n); console.log('  FAIL', n, '\n       ', e.message.split('\n').slice(0, 8).join(' ')); } }, done: () => { console.log('\n' + pass + ' passed, ' + f.length + ' failed'); process.exitCode = f.length ? 1 : 0; } }; })();
const SHOTS = process.argv[2];
const T = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ontap-')); fs.cpSync(path.join(__dirname, '..', 'public'), dir, { recursive: true });
let srv; const up = () => new Promise(r => { srv = http.createServer((q, s) => { let u = q.url.split('?')[0]; if (u === '/') u = '/index.html'; const f = path.join(dir, u); if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream', 'cache-control': 'max-age=3600' }); s.end(fs.readFileSync(f)); }).listen(8099, r); });
const down = () => new Promise(r => { srv.closeAllConnections(); srv.close(r); });
const URL = 'http://localhost:8099/';
const night = (o = {}) => { const now = Date.now(); return { configured: true, ageOk: true, shareConsent: false, servers: [], userName: 'Sam', weightLb: '180', sex: 'm', lastSeen: now, ddContact: '509-555-0100', sessionStart: now - 36e5, waters: 1, limitType: 'drinks', limitVal: '6', history: [{ label: 'Sat, Dec 26', detail: '3 drinks · 0 posts', when: now - 3 * 864e5, std: 3.2, drinks: 3 }], session: [{ name: 'Rainier Beer', emoji: '🍺', count: 3, std: 0.94, size: '', abv: 4.7, times: [now - 3e6, now - 2e6, now - 1e6] }, { name: 'Margarita', emoji: '🍹', count: 2, std: 2, size: '', abv: 25, times: [now - 15e5, now - 5e5] }], ...o }; };
(async () => {
  await up(); const b = await chromium.launch();
  const open = async (w, h, save, extra = {}) => { const c = await b.newContext({ viewport: { width: w, height: h }, isMobile: w < 500, hasTouch: w < 500, ...extra }); const p = await c.newPage(); p.errs = []; p.out = []; p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => m.type() === 'error' && p.errs.push(m.text())); p.on('request', r => { if (!/^(http:\/\/localhost:8099|data:|blob:)/.test(r.url())) p.out.push(r.url()); }); if (save) await p.addInitScript(s => localStorage.getItem('ontap_v1') || localStorage.setItem('ontap_v1', s), JSON.stringify(save)); await p.goto(URL); await p.waitForTimeout(900); return p; };
  const shot = (p, n) => SHOTS && p.screenshot({ path: path.join(SHOTS, n + '.png') });
  const fits = p => p.evaluate(() => { const vis = [...document.querySelectorAll('button,a,label')].filter(x => x.offsetParent && x.getBoundingClientRect().width); const box = document.querySelector('.frame').getBoundingClientRect(); return { sideways: document.documentElement.scrollWidth > innerWidth, frame: [Math.round(box.width), Math.round(box.height)], clippedX: vis.filter(x => { const r = x.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; }).map(x => x.innerText), small: vis.filter(x => { const r = x.getBoundingClientRect(); return r.height < 43.5 || r.width < 43.5; }).map(x => (x.innerText || x.getAttribute('aria-label')).trim()) }; });
  for (const [w, h] of [[320, 568], [360, 640], [375, 667], [390, 844], [412, 915], [430, 932]]) await test(`${w}x${h}: tracker fills the screen, Log a drink is visible`, async () => {
    const p = await open(w, h, night()); await shot(p, `tracker-${w}x${h}`); const f = await fits(p); const bt = await p.getByText('Log a drink').boundingBox();
    assert.ok(bt.y + bt.height <= h, 'Log a drink ends at ' + (bt.y + bt.height)); assert.deepStrictEqual(f.frame, [w, h]); assert.strictEqual(f.sideways, false); assert.deepStrictEqual(f.clippedX, []); assert.deepStrictEqual(f.small, []); assert.deepStrictEqual(p.errs, []); assert.deepStrictEqual(p.out, [], 'outside requests'); await p.context().close();
  });
  await test('first run by hand: age gate, setup, disclaimer, drink, minus, undo, end, trends', async () => {
    const p = await open(360, 640); await p.locator('.osplash').click(); await shot(p, 'gate'); await p.getByText("I'm 21 or older").click(); await p.waitForTimeout(150); await shot(p, 'setup');
    await p.getByPlaceholder('e.g. Alex').fill('Sam'); await p.getByPlaceholder('Weight').fill('190'); await p.getByRole('button', { name: /^Male/ }).click(); await p.getByText('Save & get started').click();
    await p.getByRole('button', { name: 'Start a session' }).click(); await p.waitForTimeout(150); await shot(p, 'disclaimer'); await p.getByRole('button', { name: 'BAC', exact: true }).click(); await p.getByText('I will not drink and drive').click(); await p.getByRole('button', { name: /start session/ }).click();
    await p.getByRole('button', { name: 'Log a drink' }).click(); await p.getByPlaceholder(/Search/).fill('cutwater long'); await p.getByText('Cutwater Long Island').click(); await p.waitForTimeout(200); await shot(p, 'pour'); await p.getByText('Can · 12 oz').click(); await p.waitForTimeout(200); await shot(p, 'logged');
    assert.match(await p.locator('.frame').innerText(), /2\.4 std drinks/); await p.getByRole('button', { name: /^Remove one/ }).click(); await p.getByText('Undo').click(); assert.match(await p.locator('.frame').innerText(), /2\.4 std drinks/);
    await p.getByText('End', { exact: true }).click(); await p.waitForTimeout(150); await shot(p, 'summary'); await p.getByText(/done|finish|home/i).first().click().catch(() => {}); assert.deepStrictEqual(p.errs, []); await p.context().close();
  });
  await test('settings, trends and privacy fit a small phone', async () => {
    const p = await open(360, 640, night({ session: [], sessionStart: null, waters: 0 })); await shot(p, 'home');
    await p.getByLabel('Settings').click(); await p.waitForTimeout(150); await shot(p, 'settings'); let f = await fits(p); assert.strictEqual(f.sideways, false); assert.deepStrictEqual(f.clippedX, []);
    await p.getByLabel('Back').click(); await p.getByLabel('View your trends').click(); await p.waitForTimeout(150); await shot(p, 'trends'); assert.match(await p.locator('.frame').innerText(), /CDC/); await p.context().close();
  });
  // text sitting on the beer must bring its own dark background
  const backed = (p, txt) => p.getByText(txt).first().evaluate(el => { for (let e = el; e && !e.classList.contains('frame'); e = e.parentElement) { const m = getComputedStyle(e).backgroundColor.match(/[\d.]+/g).map(Number); if ((m[3] === undefined ? 1 : m[3]) >= 0.7 && m[0] + m[1] + m[2] < 150) return true; } return false; });
  await test('warnings and safety notes are readable over the beer', async () => {
    const p = await open(360, 640, night()); assert.ok(await backed(p, 'over the legal driving limit'), 'tracker warning'); assert.ok(await backed(p, 'of 6 drinks tonight'), 'limit line'); assert.ok(await backed(p, /not posting/i), 'footer');
    await p.getByText('End', { exact: true }).click(); assert.ok(await backed(p, /BAC is a rough estimate/), 'summary note'); await p.context().close();
    const q = await open(360, 640); await q.locator('.osplash').click(); await q.getByText("I'm 21 or older").click(); assert.ok(await backed(q, /Leave blank/), 'setup form'); await q.context().close();
  });
  await test('the Logged popup does not cover Log a drink', async () => {
    for (const h of [640, 844]) { const p = await open(390, h, night()); await p.getByRole('button', { name: /^Add another Margarita/ }).evaluate(e => e.click()); await p.waitForTimeout(150); const a = await p.getByText('Undo').boundingBox(), b = await p.getByRole('button', { name: 'Log a drink' }).boundingBox(); assert.ok(a.y + a.height < b.y || a.y > b.y + b.height, 'overlap at height ' + h); await p.context().close(); }
  });
  await test('the logo stays on one line at 320px', async () => { const p = await open(320, 568, night()); const x = await p.getByText('ON TAP', { exact: true }).first().boundingBox(); assert.ok(x.height < 80, 'height ' + x.height); await p.context().close(); });
  await test('works offline after a single visit', async () => {
    const p = await open(390, 844, night()); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(500); await down(); await p.goto(URL); await p.waitForTimeout(900);
    const t = await p.locator('.frame').innerText(); const fonts = await p.evaluate(async () => { await document.fonts.ready; return ['Monoton', 'Phosphor', 'Space Grotesk'].map(n => [...document.fonts].some(f => f.family.replace(/"/g, '') === n && f.status === 'loaded')); });
    await shot(p, 'offline'); await up(); assert.match(t, /log a drink/i); assert.deepStrictEqual(fonts, [true, true, true]); await p.context().close();
  });
  await test('an update shows up on the next visit', async () => {
    const p = await open(390, 844, night()); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(500); await p.reload(); await p.waitForTimeout(500);
    const f = path.join(dir, 'index.html'), o = fs.readFileSync(f, 'utf8'); fs.writeFileSync(f, o.replace('<title>On Tap</title>', '<title>On Tap v2</title>')); await p.goto(URL); const t = await p.title(); fs.writeFileSync(f, o); assert.strictEqual(t, 'On Tap v2'); await p.context().close();
  });
  await test('Chrome finds nothing wrong with the install manifest', async () => { const p = await open(390, 844); const c = await p.context().newCDPSession(p); const m = await c.send('Page.getAppManifest'); assert.ok(m.url); assert.deepStrictEqual(m.errors, []); assert.deepStrictEqual((await c.send('Page.getInstallabilityErrors')).installabilityErrors.filter(e => e.errorId !== 'in-incognito'), []); await p.context().close(); });
  await test('desktop: framed card fits a short laptop window', async () => { const p = await open(1366, 700, night()); await shot(p, 'desktop'); const x = await p.locator('.frame').boundingBox(); assert.ok(x.y >= 0 && x.y + x.height <= 700); await p.context().close(); });
  await b.close(); await down(); fs.rmSync(dir, { recursive: true }); done();
})().catch(e => { console.error(e); process.exit(2); });
