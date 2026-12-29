const assert = require('assert'); const { env, H, MIN, user, start, beer, test, done, boot } = require('./lib');
const nights = require('./fixtures/nights.json');
(async () => {
  console.log('BAC');
  await test('200 random nights: never below the independent reference, always within 0.005', async () => {
    let low = 0, far = 0, worst = 0;
    for (const n of nights) {
      const t0 = Date.parse('2026-12-01T12:00:00-08:00'); env.now = t0;
      const c = await user({ weightLb: String(n.weightLb), sex: n.sex, servers: [] });
      n.sessions.forEach((s, i) => {
        env.now = t0 + s.start * MIN; start(c);
        for (const [t, oz, abv] of s.drinks) { env.now = t0 + t * MIN; c._add('D' + oz + '-' + abv, '🍺', oz * abv / 100 / 0.6, '', abv); }
        env.now = t0 + s.end * MIN;
        if (i < n.sessions.length - 1) { c.renderVals().endSession(); c.renderVals().finishSummary(); }
      });
      env.now = t0 + n.readAt * MIN;
      const got = c._stats().bac || 0, d = got - n.bac;
      if (d < -1e-6) low++; if (Math.abs(d) > 0.005) far++; worst = Math.max(worst, Math.abs(d));
    }
    assert.deepStrictEqual({ low, far }, { low: 0, far: 0 }, `low readings ${low}/200, off by more than 0.005: ${far}/200, worst gap ${worst.toFixed(3)}`);
  });
  await test('no BAC is shown until weight and sex are entered', async () => {
    const c = await user({ weightLb: '', sex: null }); start(c); beer(c);
    const v = c.renderVals(); assert.strictEqual(v.showBac, false); assert.strictEqual(v.needsProfile, true);
    assert.strictEqual(c._stats().bac, null);
  });
  await test('an entered sex without a weight still shows no BAC', async () => {
    const c = await user({ weightLb: '', sex: 'f' }); start(c); beer(c); assert.strictEqual(c.renderVals().showBac, false);
  });
  await test('Discord posts leave BAC out until weight and sex are entered', async () => {
    const c = await user({ weightLb: '', sex: null }); start(c); beer(c); c.renderVals().undoLast(); await 0;
    assert.ok(env.posts.length >= 2); assert.ok(!JSON.stringify(env.posts).includes('BAC'));
  });
  await test('old saves with the untouched 180 lb male default are asked for weight and sex', async () => {
    env.store = { ontap_v1: JSON.stringify({ configured: true, ageOk: true, servers: [], userName: 'S', weightLb: '180', bodyR: 0.68, lastSeen: env.now }) };
    const c = await boot(); assert.strictEqual(c.state.weightLb, ''); assert.strictEqual(c.state.sex, null);
  });
  await test('weight and sex survive a refresh', async () => {
    const c = await user({ weightLb: '205', sex: 'm' }); c.setState({ lastSeen: env.now });
    const r = await boot(); assert.strictEqual(r.state.weightLb, '205'); assert.strictEqual(r.state.sex, 'm');
  });
  await test('drink times survive a refresh, so BAC does not jump', async () => {
    const c = await user(); start(c); beer(c); env.now += 2 * H; beer(c); beer(c); env.now += H;
    const before = c._stats().bac; const r = await boot(); assert.ok(before > 0); assert.ok(Math.abs(r._stats().bac - before) < 1e-9);
  });
  await test('sober mode does not hide BAC while alcohol is still on board', async () => {
    const c = await user(); start(c); for (let i = 0; i < 4; i++) beer(c); c.renderVals().toggleNa(); assert.strictEqual(c.renderVals().showBac, true);
  });
  done();
})();
