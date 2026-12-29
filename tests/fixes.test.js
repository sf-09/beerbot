const assert = require('assert'); const fs = require('fs'), path = require('path');
const { env, H, MIN, PUB, html, HOOK, boot, user, start, beer, text, settle, test, done } = require('./lib');
const eq = assert.strictEqual;
(async () => {
  console.log('Limits and nudges');
  await test('a pre-set limit survives a refresh', async () => {
    const c = await user(); start(c, { type: 'drinks', val: 3 }); beer(c); const r = await boot();
    eq(r.state.limitType, 'drinks'); eq(r.state.limitVal, '3');
  });
  await test('a refresh does not repeat a warning already given', async () => {
    const c = await user({ weightLb: '120' }); start(c); for (let i = 0; i < 4; i++) beer(c); const r = await boot(); eq(r.state.nudged08, true);
  });
  await test('hitting a drink limit over the legal limit warns about driving', async () => {
    const c = await user({ weightLb: '120', sex: 'f' }); start(c, { type: 'drinks', val: 3 }); for (let i = 0; i < 3; i++) beer(c);
    assert.match(c.state.nudge, /3-drink limit/); assert.match(c.state.nudge, /Do not drive/);
  });
  await test('the limit message never praises the pace', async () => {
    const c = await user(); start(c, { type: 'drinks', val: 1 }); beer(c); assert.doesNotMatch(c.state.nudge, /nice pacing/i);
  });
  await test('a 0.05 legal limit setting moves the driving warning down', async () => {
    const c = await user(); c.renderVals().setLegal05(); start(c); beer(c); beer(c);
    assert.ok(c._stats().bac > 0.05 && c._stats().bac < 0.08); assert.match(c.state.nudge, /Do not drive/); eq((await boot()).state.legalLimit, 0.05);
  });
  await test('a ride home is offered from the first drink', async () => { const c = await user(); start(c); eq(c.renderVals().showRide, false); beer(c); eq(c.renderVals().showRide, true); });

  console.log('Nothing that sounds like permission to drive');
  await test('no sober-by time, and no all-clear wording', async () => {
    assert.doesNotMatch(html(), /Sober around|pace looks fine|kept it chill|soberBy/);
  });
  await test('low BAC posts are not green', async () => { const c = await user(); start(c); beer(c); await settle(); assert.notStrictEqual(env.posts[0].body.embeds[0].color, 0x4ade80); });

  console.log('Pour sizes');
  const pours = (c, name) => { c.setState({ query: name }); const v = c.renderVals(); const r = v.popResults.concat(v.moreResults).find(d => d.name === name); assert.ok(r, name + ' not in search'); r.pick(); return c.renderVals().pourOptions; };
  await test('a canned cocktail defaults to a 12 oz can', async () => {
    const c = await user(); start(c); const p = pours(c, 'Cutwater Long Island Iced Tea'); assert.match(p[0].label, /12 oz/); p[0].pick(); assert.ok(Math.abs(c._stats().totalStd - 2.4) < 0.01);
  });
  await test('common bar cocktails are searchable with real-recipe strength', async () => {
    const want = { 'Old Fashioned': 1.5, 'Margarita': 2, 'Long Island Iced Tea': 2.5, 'Espresso Martini': 1.5, 'Moscow Mule': 1.3, 'Mojito': 1.3, 'Gin & Tonic': 1.3, 'Manhattan': 1.7, 'Martini': 1.8 };
    for (const [n, min] of Object.entries(want)) { const c = await user(); start(c); pours(c, n)[0].pick(); assert.ok(c._stats().totalStd >= min, n + ' logs only ' + c._stats().totalStd.toFixed(2)); }
  });
  await test('beer offers a 24 oz tallboy', async () => { const c = await user(); start(c); assert.ok(pours(c, 'Rainier Beer').some(p => /24 oz/.test(p.label))); });

  console.log('Sessions');
  await test('a night you never ended is saved to history', async () => {
    const c = await user(); start(c); beer(c); beer(c); const last = env.now; env.now += 13 * H; const r = await boot();
    eq(r.state.history.length, 1); eq(r.state.history[0].drinks, 2); eq(r.state.history[0].when, last); eq(r.state.session.length, 0); eq((await boot()).state.history.length, 1);
  });
  await test('a long night with a recent drink is resumed, not closed', async () => {
    const c = await user(); start(c); beer(c); env.now += 11 * H; beer(c); env.now += 2 * H; eq((await boot()).state.screen, 'tracker');
  });
  await test('alcohol from an ended session still counts in the next one', async () => {
    const c = await user(); start(c); for (let i = 0; i < 4; i++) beer(c); const b = c._stats().bac; c.renderVals().endSession(); c.renderVals().finishSummary(); start(c); assert.ok(Math.abs(c._stats().bac - b) < 1e-9);
  });
  await test('opening settings mid-session returns to the session', async () => {
    const c = await user({ weightLb: '' }); start(c); beer(c); c.renderVals().openSettings(); c.renderVals().closeSettings(); eq(c.state.screen, 'tracker'); eq(c.state.session.length, 1);
  });

  console.log('Undo');
  await test('Undo after the minus button puts the drink back', async () => {
    const c = await user(); start(c); beer(c); env.now += H; beer(c); const b = c._stats().bac; c.renderVals().chips[0].removeOne(); eq(c.renderVals().total, 1); c.renderVals().undoLast();
    eq(c.renderVals().total, 2); assert.ok(Math.abs(c._stats().bac - b) < 1e-9); await settle(); assert.ok(!env.posts.map(text).join().includes('undefined'));
  });
  await test('Undo removes the drink just logged, not an earlier one', async () => {
    const c = await user(); start(c); beer(c); env.now += H; const b = c._stats().bac; beer(c); c.renderVals().undoLast(); assert.ok(Math.abs(c._stats().bac - b) < 1e-9);
  });

  console.log('Setup, privacy and data');
  const setup = async hook => { env.store = {}; const c = await boot(); c.renderVals().attestAge(); c.setState({ setupName: 'Sam', setupHook: hook, shareConsent: true }); c.renderVals().saveSetup(); return c; };
  await test('a mistyped webhook is refused at setup', async () => { const c = await setup('https://example.com/hook'); eq(c.state.screen, 'setup'); eq(c.renderVals().hookErr, true); });
  await test('a webhook pasted without https is accepted', async () => { const c = await setup('discord.com/api/webhooks/123/abc'); eq(c.state.screen, 'home'); eq(c.state.servers[0].hook, 'https://discord.com/api/webhooks/123/abc'); });
  await test('setup saves weight and sex', async () => {
    env.store = {}; const c = await boot(); c.renderVals().attestAge(); c.renderVals().onWeight({ target: { value: '190' } }); c.renderVals().setMale(); c.renderVals().saveSetup(); eq(c.state.weightLb, '190'); eq(c.state.sex, 'm');
  });
  await test('delete all app data leaves nothing behind', async () => {
    const c = await user({ ddContact: '509-555-0100', weightUnit: 'kg', legalLimit: 0.05 }); start(c, { type: 'drinks', val: 2 }); beer(c); c.renderVals().doWipe(); c.renderVals().doWipe();
    eq(Object.keys(env.store).length, 0); eq(c.state.ddContact, ''); eq(c.state.limitType, 'none'); eq(c.state.recent.length, 0);
  });
  await test('restoring a backup does not switch on Discord posting by itself', async () => {
    const c = await user({ shareConsent: false, servers: [] });
    global.FileReader = class { readAsText() { this.result = JSON.stringify({ configured: true, servers: [{ label: 'x', hook: HOOK, on: true }], history: [] }); this.onload(); } };
    c.renderVals().onImportFile({ target: { files: [1] } }); eq(c.state.shareConsent, false); eq(c.state.servers[0].on, false);
  });
  await test('restoring a damaged backup changes nothing', async () => {
    const c = await user(); const before = JSON.stringify(c.state.servers);
    global.FileReader = class { readAsText() { this.result = '{"configured":true,"servers":"oops","history":5}'; this.onload(); } };
    c.renderVals().onImportFile({ target: { files: [1] } }); eq(JSON.stringify(c.state.servers), before); assert.ok(Array.isArray(c.state.history)); assert.match(c.state.importMsg, /doesn.t look like/);
  });
  await test('data from the live site is not erased by closing the app at the age gate', async () => {
    const live = JSON.stringify({ configured: true, servers: [{ label: 'x', hook: HOOK, on: true }], userName: 'Sam', weightLb: '180', bodyR: 0.68, history: [{ label: 'Sat', detail: '3 drinks' }], session: [], waters: 0, myDrinks: [] });
    env.store = { ontap_v1: live }; await boot(); const again = await boot(); again.renderVals().attestAge(); eq(again.state.history.length, 1); eq(again.state.servers.length, 1);
  });
  await test('Discord posts can never ping anyone', async () => { const c = await user({ userName: '@everyone' }); start(c); beer(c); c.renderVals().undoLast(); await settle(); assert.ok(env.posts.length >= 2 && env.posts.every(p => p.body.allowed_mentions && p.body.allowed_mentions.parse.length === 0)); });
  await test('a dropped connection is not posted twice', async () => { const c = await user(); let n = 0; env.fetchImpl = () => { n++; return Promise.reject(new TypeError('offline')); }; start(c); beer(c); await settle(); env.fetchImpl = null; eq(n, 1); });
  await test('the privacy page matches what is stored', () => { const h = html(); assert.doesNotMatch(h, /ADD YOUR CONTACT EMAIL/); assert.match(h, /ride contact/); });

  console.log('Trends');
  await test('days before you started tracking are not counted as alcohol-free', async () => { const c = await user({ history: [{ std: 2, drinks: 2, when: env.now - 24 * H, label: '', detail: '' }] }); eq(c.renderVals().trendDryDays, '1'); });
  await test('the weekly note uses the CDC heavy-drinking definition', async () => { const c = await user(); assert.match(c.renderVals().trendGuideNote, /CDC/); assert.match(c.renderVals().trendGuideNote, /15 or more/); assert.doesNotMatch(html(), /NIAAA and Dietary Guidelines/); c.setState({ sex: 'f' }); assert.match(c.renderVals().trendGuideNote, /8 or more/); });

  console.log('Page');
  await test('no leftover demo caption', () => assert.doesNotMatch(html(), /Fully interactive|the limit is never shown/));
  await test('no em or en dashes anywhere the user can read', () => {
    const h = html().replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''); const hits = h.split('\n').filter(l => /[—–]/.test(l)).map(l => l.trim().slice(0, 90)); eq(hits.length, 0, hits.length + ' lines, first: ' + hits[0]);
  });
  await test('nothing loads from another website', () => { for (const f of ['index.html', 'sw.js', 'manifest.json']) assert.doesNotMatch(fs.readFileSync(path.join(PUB, f), 'utf8'), /unpkg|googleapis|gstatic/, f); });
  done();
})();
