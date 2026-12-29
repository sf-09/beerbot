// Headless harness: replicates support.js __setLogicState semantics exactly
// (synchronous state patch — see support.js:866-871), stubs browser APIs,
// and exercises every feature path in the On Tap component.
const fs = require('fs');

// ── browser stubs ──
const posts = [];                       // every Discord POST captured here
let fetchShouldFail = false;
let rejectEmbeds = false;               // simulate a server that 400s embed payloads
global.FormData = class { constructor(){ this._d = {}; } append(k, v){ this._d[k] = v; } };
global.fetch = (url, opts) => {
  if (fetchShouldFail) return Promise.reject(new Error('network'));
  const multipart = opts.body instanceof global.FormData;
  const body = multipart ? JSON.parse(opts.body._d.payload_json) : JSON.parse(opts.body);
  if (rejectEmbeds && body.embeds) return Promise.resolve({ ok: false, status: 400 });
  posts.push({ url, body, multipart });
  return Promise.resolve({ ok: true, status: 204 });
};
// flatten a captured post (plain or embed) to searchable text
const T = p => p.body.content || (p.body.embeds || []).map(e =>
  [e.author && e.author.name, e.title, e.description,
   ...(e.fields || []).map(f => f.name + ': ' + f.value),
   e.footer && e.footer.text].filter(Boolean).join(' · ')).join(' · ');
const store = {};
global.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; }
};
global.setInterval = () => 0;
global.clearInterval = () => {};
global.navigator = global.navigator || { vibrate: () => {} };
global.setTimeout = () => 0;
global.clearTimeout = () => {};
// intercept the dynamic import of drinks-db so the small fallback DB is used
global.__realImport = null;

// ── DCLogic base with the runtime's exact setState semantics ──
class DCLogic {
  constructor(props) { this.props = props || {}; this.state = {}; }
  setState(update, cb) {
    const patch = typeof update === 'function' ? update(this.state) : update;
    this.state = { ...this.state, ...patch };   // SYNCHRONOUS, like support.js:869
    cb && cb();
  }
  forceUpdate() {}
  componentDidMount() {}
  componentWillUnmount() {}
  renderVals() { return {}; }
}

// ── load component (route its dynamic import to the real db) ──
const path = require('path');
const PUB = path.join(__dirname, '..', 'public');
let src = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8').match(/data-dc-script[^>]*>([\s\S]*?)<\/script>/)[1];
src = src.replace("import('./drinks-db.js')", "global.__dbImport()");
global.__dbImport = async () => ({ default: new Function(fs.readFileSync(path.join(PUB, 'drinks-db.js'), 'utf8').replace('export default DRINKS_DB;', 'return DRINKS_DB;'))() });
const Component = new Function('DCLogic', src + '\n;return Component;')(DCLogic);

// ── tiny assert ──
let pass = 0, fail = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  PASS', label); }
  else { fail++; console.log('  FAIL', label, extra !== undefined ? JSON.stringify(extra) : ''); }
}

async function main() {
  const c = new Component({});
  c.componentDidMount(); if (c.state.screen === 'splash') c._advanceSplash();
  await new Promise(r => setImmediate(r));   // let db import settle
  let v = c.renderVals();

  console.log('\n== 1. Setup flow ==');
  ok(v.isSetup === true, 'starts on setup screen (no saved hook)');
  ok(v.needsAgeGate === true && v.showSetupForm === false, 'age gate blocks the form first');
  v.denyAge();
  ok(c.state.ageDenied === true, 'under-21 answer shows the denial message');
  c.renderVals().attestAge();
  c.renderVals().onWeight({ target: { value: '180' } }); c.renderVals().setMale();
  v = c.renderVals();
  ok(v.needsAgeGate === false && v.showSetupForm === true && c.state.ageDenied === false, 'attesting 21+ reveals the form');
  v.doTest();
  v = c.renderVals();
  ok(c.state.testState === 'error', 'test with empty webhook shows error state', c.state.testState);
  c.setState({ setupHook: 'https://discord.com/api/webhooks/1/abc', setupName: 'Sam' });
  c.renderVals().doTest();
  await new Promise(r => setImmediate(r));
  ok(c.state.testState === 'sent', 'test post succeeds');
  ok(posts.length === 1 && posts[0].body.content.includes('Sam'), 'test message reached webhook', posts[0]);
  c.renderVals().saveSetup();
  ok(c.state.consentErr === true && c.state.screen === 'setup' && c.state.servers.length === 0, 'save blocked without sharing consent');
  c.renderVals().toggleConsent({ target: { checked: true } });
  c.renderVals().saveSetup();
  const snap = JSON.parse(store['ontap_v1'] || 'null');
  ok(snap && snap.servers && snap.servers[0].hook === 'https://discord.com/api/webhooks/1/abc', 'server persisted in snapshot');
  ok(snap.ageOk === true && snap.shareConsent === true, 'attestation + consent persisted');
  ok(c.state.screen === 'home' && c.state.servers.length === 1 && c.state.servers[0].hook.includes('webhooks'), 'landed on home with first server created');

  console.log('\n== 2. Returning user restore ==');
  const c2 = new Component({});
  c2.componentDidMount(); if (c2.state.screen === 'splash') c2._advanceSplash();
  ok(c2.state.screen === 'home' && c2.state.servers[0].hook === 'https://discord.com/api/webhooks/1/abc', 'saved user skips setup');
  // migration path: users of the previously deployed build have only the old keys
  const backup = store['ontap_v1'];
  delete store['ontap_v1'];
  store['ontap_hook'] = 'https://discord.com/api/webhooks/9/old';
  store['ontap_name'] = 'OldUser';
  const cOld = new Component({});
  cOld.componentDidMount(); if (cOld.state.screen === 'splash') cOld._advanceSplash();
  ok(cOld.state.screen === 'setup' && cOld.renderVals().needsAgeGate, 'pre-gate users see the 21+ screen once');
  cOld.renderVals().attestAge();
  ok(cOld.state.screen === 'home' && cOld.state.servers[0].hook.endsWith('/9/old') && cOld.state.userName === 'OldUser', 'attesting applies the migrated state');
  // single-hook v1 snapshots (previous build) also migrate
  const backup2 = store['ontap_v1'];
  store['ontap_v1'] = JSON.stringify({ hook: 'https://discord.com/api/webhooks/8/v1old', userName: 'V1User' });
  const cV1 = new Component({});
  cV1.componentDidMount(); if (cV1.state.screen === 'splash') cV1._advanceSplash();
  cV1.renderVals().attestAge();
  ok(cV1.state.servers.length === 1 && cV1.state.servers[0].hook.endsWith('/8/v1old'), 'v1 single-hook snapshot migrates to servers');
  ok(cV1.state.shareConsent === true, 'pre-consent users already posting keep posting');
  store['ontap_v1'] = backup2;
  delete store['ontap_hook']; delete store['ontap_name'];
  store['ontap_v1'] = backup;

  console.log('\n== 3. Drink logging + Discord numbering ==');
  posts.length = 0;
  c.renderVals().startSession();
  c._add('Rainier', '🍺', 1.0, '', 4.6);
  await new Promise(r => setImmediate(r));
  ok(posts.length === 1, 'drink posted to Discord');
  const num1 = posts[0] && T(posts[0]).match(/[Dd]rink #(\d+)/);
  ok(num1 && num1[1] === '1', 'FIRST drink posts as drink #1', posts[0] && T(posts[0]));
  c._add('Rainier', '🍺', 1.0, '', 4.6);
  await new Promise(r => setImmediate(r));
  const num2 = posts[1] && T(posts[1]).match(/[Dd]rink #(\d+)/);
  ok(num2 && num2[1] === '2', 'second drink posts as drink #2', posts[1] && T(posts[1]));
  ok(c.state.session.length === 1 && c.state.session[0].count === 2, 'same drink+size merges into one chip');

  console.log('\n== 4. Undo ==');
  c.renderVals().undoLast();
  ok(c.state.session[0].count === 1, 'undo decrements the drink');
  v = c.renderVals();
  v.logWater();
  ok(c.state.waters === 1, 'water logged');
  c.renderVals().undoLast();
  ok(c.state.waters === 0, 'undo removes water');

  console.log('\n== 5. Pour sizes & custom drinks ==');
  c.setState({ pending: { name: 'Old Fashioned', emoji: '🥃', abv: 32 } });
  v = c.renderVals();
  ok(v.pourOptions.length === 2 && v.pourOptions[0].label.includes('Shot'), 'spirit gets shot/double options');
  c.setState({ pending: null, query: 'flaming moe' });
  v = c.renderVals();
  ok(v.noResults === true, 'unknown drink shows no-results');
  v.logCustom();
  ok(c.state.pending && c.state.pending.name === 'Flaming moe', 'custom drink capitalized & pending');
  c.setState({ pending: null, query: '' });

  console.log('\n== 6. Session summary & recap ==');
  posts.length = 0;
  c.renderVals().endSession();
  ok(c.state.screen === 'summary' && c.state.summary.total === 1, 'summary math: 1 drink', c.state.summary);
  c.renderVals().postRecap();
  await new Promise(r => setImmediate(r));
  ok(c.state.summaryPosted === true, 'recap marked posted');
  ok(posts.length === 1 && T(posts[0]).includes('last call'), 'recap posted', posts[0] && T(posts[0]));
  const histBefore = c.state.history.length;
  c.renderVals().finishSummary();
  ok(c.state.history.length === histBefore + 1, 'night added to history');
  console.log('    history entry:', JSON.stringify(c.state.history[0]));

  console.log('\n== 7. Failed post handling ==');
  fetchShouldFail = true;
  c.renderVals().startSession();
  c._add('Modelo Especial', '🍺', 1.0, '', 4.4);
  await new Promise(r => setImmediate(r));
  ok(c.state.session.length === 1, 'drink still logs locally when Discord is down');
  c.renderVals().endSession();
  c.renderVals().postRecap();
  await new Promise(r => setImmediate(r));
  ok(c.state.summaryPosted === 'error', 'recap failure shows retry state', c.state.summaryPosted);
  fetchShouldFail = false;
  c.renderVals().postRecap();
  await new Promise(r => setImmediate(r));
  ok(c.state.summaryPosted === true, 'recap retry succeeds');
  c.renderVals().finishSummary();

  console.log('\n== 8. NA mode ==');
  c.setState({ naMode: true, query: '' });
  v = c.renderVals();
  console.log('    naMode popular drinks shown:', v.popResults.length, '| hasPop:', v.hasPop);
  ok(v.popResults.length > 0, 'NA mode still shows drinks in the picker (popular list not empty)', v.popResults.length);
  c.setState({ naMode: false });

  console.log('\n== 9. BAC sanity ==');
  c.setState({ session: [{ name: 'x', emoji: '🍺', count: 4, std: 1, size: '' }], sessionStart: Date.now(), weightLb: '180', sex: 'm', recent: [] });
  v = c.renderVals();
  console.log('    4 std drinks, 180lb male, t=0 ->', v.bacLabel);
  const bacNum = parseFloat(v.bacLabel.replace(/[~%]/g, ''));
  ok(bacNum > 0.05 && bacNum < 0.15, 'BAC in plausible range', bacNum);

  console.log('\n== 10. Search dedupe ==');
  c.setState({ session: [], query: 'jägermeister', naMode: false });
  v = c.renderVals();
  const jcount = v.popResults.concat(v.moreResults).filter(d => d.name === 'Jägermeister').length;
  ok(jcount === 1, 'Jägermeister appears once in results', jcount);


  console.log('\n== 11. Refresh mid-session (persistence) ==');
  // c has an idle home state; start a fresh session with two drinks
  c.renderVals().startSession();
  c._add('Guinness Draught', '🍺', 1.0, '', 4.2);
  c._add('Margarita', '🍹', 1.3, '', 20);
  await new Promise(r => setImmediate(r));
  const cR = new Component({});          // simulates a page refresh
  cR.componentDidMount(); if (cR.state.screen === 'splash') cR._advanceSplash();
  ok(cR.state.screen === 'tracker', 'refresh mid-session resumes on tracker', cR.state.screen);
  ok(cR.state.session.reduce((a,d)=>a+d.count,0) === 2, 'both drinks survive refresh', cR.state.session);
  ok(cR.state.sessionStart === c.state.sessionStart, 'session clock survives refresh');

  console.log('\n== 12. Stale session not resumed ==');
  c.setState(st => ({ sessionStart: Date.now() - 14*3600000, session: st.session.map(d => ({ ...d, times: d.times.map(t => t - 13*3600000) })) }));
  const cS = new Component({});
  cS.componentDidMount(); if (cS.state.screen === 'splash') cS._advanceSplash();
  ok(cS.state.screen === 'home' && cS.state.session.length === 0, 'session with no drink in 12h lands on home', cS.state.screen);
  c.setState({ sessionStart: Date.now() });               // restore for later tests

  console.log('\n== 13. Undo posts a correction ==');
  posts.length = 0;
  c._add('Rainier', '🍺', 1.0, '', 4.6);
  await new Promise(r => setImmediate(r));
  c.renderVals().undoLast();
  await new Promise(r => setImmediate(r));
  const undoPost = posts.find(p => T(p).includes('scratched'));
  ok(!!undoPost && undoPost.body.content && !undoPost.body.embeds, 'undo stays plain text', posts.map(T));

  console.log('\n== 14. Honest posted counter ==');
  posts.length = 0;
  c.renderVals().startSession();
  c._add('Rainier', '🍺', 1.0, '', 4.6);
  await new Promise(r => setImmediate(r));
  fetchShouldFail = true;
  c._add('Rainier', '🍺', 1.0, '', 4.6);
  await new Promise(r => setImmediate(r));
  fetchShouldFail = false;
  v = c.renderVals();
  ok(v.total === 2 && v.posted === 1, 'posted counts only successful posts (2 drinks, 1 posted)', {total: v.total, posted: v.posted});

  console.log('\n== 15. History label is a real date ==');
  c.renderVals().endSession();
  ok(c.state.summary.posts === 1, 'summary carries honest post count', c.state.summary.posts);
  c.renderVals().finishSummary();
  ok(c.state.history[0].label !== 'Tonight' && /\w{3}, \w{3} \d/.test(c.state.history[0].label), 'history label is a date', c.state.history[0]);
  ok(c.state.history[0].detail.includes('1 post') && c.state.history[0].detail.includes('2 drinks'), 'history detail: 2 drinks, 1 post', c.state.history[0].detail);

  console.log('\n== 16. Photo flag ==');
  posts.length = 0;
  c.renderVals().startSession();
  c.renderVals().togglePhoto();
  c._add('Rainier', '🍺', 1.0, '', 4.6);
  await new Promise(r => setImmediate(r));
  ok(T(posts[0]).includes('📷'), 'photo marker included in post');
  ok(c.state.photoNext === false, 'photo flag resets after one drink');
  c.renderVals().endSession(); c.renderVals().finishSummary();

  console.log('\n== 17. Webhook validation ==');
  const c3 = new Component({});
  c3.componentDidMount(); if (c3.state.screen === 'splash') c3._advanceSplash();
  c3.setState({ screen: 'setup', setupHook: 'https://evil.example.com/steal', setupName: 'X' });
  c3.renderVals().doTest();
  ok(c3.state.testState === 'error', 'non-Discord URL rejected without posting');
  c3.setState({ setupHook: '/.netlify/functions/discord', testState: false });
  c3.renderVals().doTest();
  await new Promise(r => setImmediate(r));
  ok(c3.state.testState === 'error', 'relative path refused: there is no relay');


  console.log('\n== 18. Multi-server fan-out ==');
  posts.length = 0;
  c.setState({ servers: [
    { label: 'The Boys', hook: 'https://discord.com/api/webhooks/1/abc', on: true },
    { label: 'Trivia Crew', hook: 'https://discord.com/api/webhooks/2/def', on: true }
  ]});
  c.renderVals().startSession();
  c._add('Rainier', '🍺', 1.0, '', 4.6);
  await new Promise(r => setImmediate(r));
  ok(posts.length === 2, 'one drink posts to both active servers', posts.length);
  ok(new Set(posts.map(p => p.url)).size === 2, 'posts hit distinct webhooks');
  ok(c.state.postedCount === 1, 'postedCount increments once per drink, not per server', c.state.postedCount);
  v = c.renderVals();
  ok(v.footerLabel.includes('The Boys') && v.footerLabel.includes('Trivia Crew'), 'footer names both servers', v.footerLabel);

  console.log('\n== 19. Server toggle & remove ==');
  posts.length = 0;
  v.serverRows[1].toggle();
  c._add('Rainier', '🍺', 1.0, '', 4.6);
  await new Promise(r => setImmediate(r));
  ok(posts.length === 1 && posts[0].url.endsWith('/1/abc'), 'toggled-off server receives nothing');
  v = c.renderVals();
  ok(v.serverRows[1].state === 'OFF', 'toggled server shows OFF');
  v.serverRows[1].remove();
  ok(c.state.servers.length === 1, 'server removed');
  const snap2 = JSON.parse(store['ontap_v1']);
  ok(snap2.servers.length === 1, 'server changes persist');
  c.renderVals().endSession(); c.renderVals().finishSummary();

  console.log('\n== 20. Add server via form ==');
  v = c.renderVals();
  v.toggleAddServer();
  c.renderVals().onNewServerHook({ target: { value: 'https://not-discord.example.com/x' } });
  c.renderVals().addServer();
  ok(c.state.serverErr === true && c.state.servers.length === 1, 'bad webhook rejected with error flag');
  c.renderVals().onNewServerLabel({ target: { value: 'Ski House' } });
  c.renderVals().onNewServerHook({ target: { value: 'https://discord.com/api/webhooks/3/ghi' } });
  c.renderVals().addServer();
  ok(c.state.servers.length === 2 && c.state.servers[1].label === 'Ski House' && c.state.servers[1].on, 'valid server added and active');
  ok(c.state.showAddServer === false && c.state.newServerHook === '', 'form closes and clears');
  c.setState({ servers: c.state.servers.slice(0, 1) });

  console.log('\n== 21. Custom drinks (My drinks) ==');
  v = c.renderVals();
  v.toggleAddDrink();
  c.renderVals().onNewDrinkName({ target: { value: 'paradise creek pale' } });
  c.renderVals().onNewDrinkAbv({ target: { value: '5.4' } });
  c.renderVals().drinkTypes[0].pick();   // Beer
  c.renderVals().addDrink();
  ok(c.state.myDrinks.length === 1 && c.state.myDrinks[0].name === 'Paradise creek pale' && c.state.myDrinks[0].abv === 5.4, 'custom drink saved', c.state.myDrinks);
  c.setState({ query: 'paradise' });
  v = c.renderVals();
  const hit = v.popResults[0] || {};
  ok(hit.name === 'Paradise creek pale' && hit.meta.includes('Mine'), 'custom drink tops search with Mine flair', hit);
  c.setState({ query: '' });
  v = c.renderVals();
  ok(v.popResults.some(d => d.name === 'Paradise creek pale'), 'custom drink shows in popular list');
  c.renderVals().onNewDrinkName({ target: { value: 'bad' } });
  c.renderVals().onNewDrinkAbv({ target: { value: '150' } });
  c.renderVals().addDrink();
  ok(c.state.myDrinks.length === 1, 'ABV > 100 rejected');
  v = c.renderVals();
  v.myDrinkRows[0].remove();
  ok(c.state.myDrinks.length === 0, 'custom drink removable');

  console.log('\n== 22. NA mode filters boozy customs ==');
  c.setState({ myDrinks: [{ name: 'Garage Hazy', emoji: '🍺', abv: 6.8 }], naMode: true, query: '' });
  v = c.renderVals();
  ok(!v.popResults.some(d => d.name === 'Garage Hazy'), 'boozy custom hidden in sober mode');
  c.setState({ naMode: false, myDrinks: [] });

  console.log('\n== 23. No fake phone chrome; no-server footer ==');
  v = c.renderVals();
  ok(v.clock === undefined, 'simulated status-bar clock removed', v.clock);
  const savedServers = c.state.servers;
  c.setState({ servers: [] });
  v = c.renderVals();
  ok(v.noServers === true && v.footerLabel.includes('not posting'), 'no-server state surfaces in footer');
  c.setState({ servers: savedServers });

  console.log('\n== 24. Fresh install has no fake data ==');
  for (const k of Object.keys(store)) delete store[k];
  const cNew = new Component({});
  cNew.componentDidMount(); if (cNew.state.screen === 'splash') cNew._advanceSplash();
  ok(cNew.state.history.length === 0, 'no demo history rows');
  ok(cNew.state.myDrinks.length === 0 && cNew.state.servers.length === 0, 'no demo drinks or servers');
  ok(cNew.state.screen === 'setup' && cNew.renderVals().needsAgeGate, 'fresh install starts at the 21+ gate');


  console.log('\n== 25. Rich drink post ==');
  posts.length = 0;
  c.setState({ recent: [] }); // nothing on board from earlier nights in this file
  c.renderVals().startSession();
  c._add('Blue Moon Belgian White', '🍺', 1.4, '16 oz', 5.4);
  await new Promise(r => setImmediate(r));
  const em = posts[0].body.embeds && posts[0].body.embeds[0];
  console.log('    embed:', JSON.stringify(em));
  ok(!!em, 'drink posts as an embed');
  ok(em.description === 'Drink #1 tonight', 'numbering in description');
  ok(em.title.includes('Blue Moon Belgian White · 16 oz'), 'title carries drink + size');
  ok(em.author && em.author.name === 'Sam', 'author is the drinker');
  const fld = n => (em.fields || []).find(f => f.name === n);
  ok(fld('ABV') && fld('ABV').value === '5.4%', 'ABV field');
  ok(fld('This pour') && fld('This pour').value === '1.4 std', 'per-pour std field');
  ok(fld('Est. BAC') && /~0\.\d{3}%/.test(fld('Est. BAC').value), 'BAC field');
  ok(em.color === 0xffe3b0, 'neutral color at low BAC, never green', em.color);
  ok(!isNaN(Date.parse(em.timestamp)), 'native timestamp set');
  ok(em.footer.text.includes('On Tap'), 'footer branded');
  // second drink: tonight-total grows
  c._add('Blue Moon Belgian White', '🍺', 1.4, '16 oz', 5.4);
  await new Promise(r => setImmediate(r));
  const f2 = (posts[1].body.embeds[0].fields || []).find(f => f.name === 'Tonight');
  ok(f2 && f2.value === '2.8 std', 'running std total grows', f2);

  console.log('\n== 26. Chip re-add keeps ABV ==');
  posts.length = 0;
  c.renderVals().chips[0].add();
  await new Promise(r => setImmediate(r));
  ok(T(posts[0]).includes('ABV: 5.4%'), 'ABV survives chip re-add', T(posts[0]));

  console.log('\n== 27. Undo notice carries BAC ==');
  posts.length = 0;
  c.renderVals().undoLast();
  await new Promise(r => setImmediate(r));
  const un = posts.find(p => T(p).includes('scratched'));
  ok(un && /est\. BAC ~0\.\d{3}%/.test(un.body.content), 'undo includes updated BAC', un && un.body.content);

  console.log('\n== 28. Rich recap ==');
  posts.length = 0;
  c.setState({ sessionStart: Date.now() - 2.5 * 3600000 });  // pretend a 2h30m night
  c.renderVals().endSession();
  const sm = c.state.summary;
  ok(sm.dur > 0 && sm.start && sm.bac != null, 'summary carries dur/start/bac', {dur: sm.dur, bac: sm.bac});
  ok(sm.pace != null, 'pace computed for a long session', sm.pace);
  c.renderVals().postRecap();
  await new Promise(r => setImmediate(r));
  const rem = posts[0].body.embeds && posts[0].body.embeds[0];
  console.log('    recap embed:', JSON.stringify(rem));
  ok(!!rem && rem.title.includes('last call'), 'recap is an embed');
  const rf = n => (rem.fields || []).find(f => f.name === n);
  ok(rf('Session') && /\d{1,2}:\d{2}\s?[AP]M to \d{1,2}:\d{2}\s?[AP]M/.test(rf('Session').value), 'session time field');
  ok(rf('Duration') && rf('Duration').value === '2h 30m', 'duration field');
  ok(rf('Est. BAC at close') && /~0\.\d{3}%/.test(rf('Est. BAC at close').value), 'closing BAC field');
  ok(rf('Pace') && rf('Pace').value.includes('std/hr'), 'pace field');
  ok(rf('Top pour') && rf('Top pour').value === 'Blue Moon Belgian White', 'top pour field');
  ok(rem.footer.text.includes('never drive after drinking'), 'safe-drinking disclaimer in recap footer');
  ok(rem.description && /^[A-Z]/.test(rem.description), 'verdict capitalized in description', rem.description);
  v = c.renderVals();
  ok(/\d{1,2}:\d{2}\s?[AP]M to .* · 2h 30m/.test(v.sumTime), 'summary screen shows session time', v.sumTime);
  ok(v.sumBac.startsWith('~0.'), 'summary screen shows closing BAC', v.sumBac);
  c.renderVals().finishSummary();

  console.log('\n== 29. Short/sober edges ==');
  posts.length = 0;
  c.setState({ recent: [] }); // nothing on board from earlier nights in this file
  c.renderVals().startSession();
  c.renderVals().logWater();
  c.renderVals().endSession();
  c.renderVals().postRecap();
  await new Promise(r => setImmediate(r));
  const dry = posts[0].body.embeds[0];
  ok(!(dry.fields || []).some(f => f.name.includes('BAC')), 'zero-drink recap omits BAC field');
  ok(!(dry.fields || []).some(f => f.name === 'Pace'), 'short session omits pace field');
  ok(dry.color === 0x4dd8ff, 'sober recap gets the water-blue strip', dry.color);
  c.renderVals().finishSummary();
  // ABV-less legacy entry (pre-update persisted session) must not print "undefined"
  posts.length = 0;
  c.renderVals().startSession();
  c._add('Mystery Pour', '🍺', 1.0, '');
  await new Promise(r => setImmediate(r));
  ok(!JSON.stringify(posts[0].body).includes('undefined'), 'no undefined anywhere in ABV-less post');
  ok(!(posts[0].body.embeds[0].fields || []).some(f => f.name === 'ABV'), 'ABV field omitted for legacy entry');
  c.renderVals().endSession(); c.renderVals().finishSummary();


  console.log('\n== 30. Zone colors escalate ==');
  posts.length = 0;
  c.renderVals().startSession();
  c.setState({ session: [{ name: 'Old Fashioned', emoji: '🥃', count: 5, std: 1.6, size: '', abv: 32 }], sessionStart: Date.now() });
  c._add('Old Fashioned', '🥃', 1.6, '', 32);
  await new Promise(r => setImmediate(r));
  const hot = posts[0].body.embeds[0];
  ok(hot.color === 0xff4d8d, 'pink strip at 0.08+ BAC', hot.color);
  ok(hot.footer.text.includes('safe ride'), 'high-BAC footer nudges a safe ride home', hot.footer.text);
  c.renderVals().endSession(); c.renderVals().finishSummary();

  console.log('\n== 31. Embed rejection falls back to plain text ==');
  posts.length = 0;
  rejectEmbeds = true;
  c.renderVals().startSession();
  c._add('Rainier', '🍺', 1.0, '', 4.6);
  await new Promise(r => setImmediate(r));
  rejectEmbeds = false;
  ok(posts.length === 1 && !posts[0].body.embeds, 'retry landed as plain text');
  ok(posts[0].body.content.includes('4.6% ABV') && posts[0].body.content.includes('drink #1'), 'fallback keeps the full stats line', posts[0].body.content);
  ok(c.state.postedCount === 1, 'fallback still counts as posted');

  console.log('\n== 32. Photo renders inside the embed ==');
  posts.length = 0;
  c._photoBlob = { type: 'image/jpeg' };
  c.setState({ photoNext: true });
  c._add('Rainier', '🍺', 1.0, '', 4.6);
  await new Promise(r => setImmediate(r));
  ok(posts[0].multipart === true, 'photo post is multipart');
  ok(posts[0].body.embeds[0].image && posts[0].body.embeds[0].image.url === 'attachment://photo.jpg', 'embed references the attachment');
  ok(posts[0].body.embeds[0].description.includes('📷'), 'camera marker kept');
  c.renderVals().endSession(); c.renderVals().finishSummary();

  console.log('\n== 33. Test post and setup stay plain ==');
  posts.length = 0;
  const c4 = new Component({});
  c4.componentDidMount(); if (c4.state.screen === 'splash') c4._advanceSplash();
  c4.setState({ screen: 'setup', setupHook: 'https://discord.com/api/webhooks/5/test', setupName: 'Z', testState: false });
  c4.renderVals().doTest();
  await new Promise(r => setImmediate(r));
  ok(posts[0].body.content && !posts[0].body.embeds, 'setup test is plain content');


  console.log('\n== 34. Mid-session restore still walks the gate for pre-gate saves ==');
  c.renderVals().startSession();
  c._add('Rainier', '🍺', 1.0, '', 4.6);
  await new Promise(r => setImmediate(r));
  // simulate a snapshot written by the previous build (strip ageOk)
  const legacySnap = JSON.parse(store['ontap_v1']);
  delete legacySnap.ageOk; delete legacySnap.shareConsent;
  store['ontap_v1'] = JSON.stringify(legacySnap);
  const cG = new Component({});
  cG.componentDidMount(); if (cG.state.screen === 'splash') cG._advanceSplash();
  ok(cG.state.screen === 'setup' && cG.renderVals().needsAgeGate, 'live session held behind the gate');
  cG.renderVals().attestAge();
  ok(cG.state.screen === 'tracker' && cG.state.session.length === 1, 'attesting drops the user back into their session', cG.state.screen);

  console.log('\n== 35. Tracker-only mode: no webhook, no consent needed ==');
  for (const k of Object.keys(store)) delete store[k];
  const cT = new Component({});
  cT.componentDidMount(); if (cT.state.screen === 'splash') cT._advanceSplash();
  cT.renderVals().attestAge();
  cT.setState({ setupName: 'Quiet', setupHook: '' });
  cT.renderVals().saveSetup();
  ok(cT.state.screen === 'home' && cT.state.servers.length === 0 && cT.state.consentErr === false, 'tracker-only setup saves without consent');
  const cT2 = new Component({});
  cT2.componentDidMount(); if (cT2.state.screen === 'splash') cT2._advanceSplash();
  ok(cT2.state.screen === 'home' && cT2.state.userName === 'Quiet', 'tracker-only user restores (no servers required)');
  // later connecting a server from settings requires consent
  cT.renderVals().onNewServerHook({ target: { value: 'https://discord.com/api/webhooks/7/late' } });
  cT.renderVals().addServer();
  ok(cT.state.consentErr === true && cT.state.servers.length === 0, 'settings add-server blocked without consent');
  ok(cT.renderVals().needShareConsent === true, 'consent checkbox surfaces in the form');
  cT.renderVals().toggleConsent({ target: { checked: true } });
  cT.renderVals().addServer();
  ok(cT.state.servers.length === 1, 'consented add-server succeeds');

  console.log('\n== 36. Privacy screen navigation ==');
  cT.setState({ screen: 'settings' });
  cT.renderVals().openPrivacy();
  ok(cT.state.screen === 'privacy' && cT.renderVals().isPrivacy, 'policy opens from settings');
  cT.renderVals().closePrivacy();
  ok(cT.state.screen === 'settings', 'back returns to settings');
  cT.setState({ screen: 'setup', ageOk: false });
  cT.renderVals().openPrivacy();
  cT.renderVals().closePrivacy();
  ok(cT.state.screen === 'setup', 'policy readable from the age gate and returns there');

  console.log('\n== 37. Delete all app data ==');
  cT.setState({ ageOk: true, screen: 'settings' });
  cT.renderVals().doWipe();
  ok(cT.state.confirmWipe === true && store['ontap_v1'], 'first tap only arms the confirm');
  cT.renderVals().doWipe();
  ok(cT.state.screen === 'setup' && cT.renderVals().needsAgeGate, 'wipe returns to a gated fresh setup');
  ok(cT.state.servers.length === 0 && cT.state.history.length === 0 && cT.state.shareConsent === false, 'all state cleared');
  const wiped = JSON.parse(store['ontap_v1'] || 'null');
  ok(!wiped || (!wiped.configured && (wiped.servers || []).length === 0 && !wiped.ageOk), 'storage holds nothing restorable');
  const cW = new Component({});
  cW.componentDidMount(); if (cW.state.screen === 'splash') cW._advanceSplash();
  ok(cW.state.screen === 'setup' && cW.renderVals().needsAgeGate, 'post-wipe reload is a true fresh install');


  console.log('\n== 38. Per-session drink-and-drive disclaimer ==');
  for (const k of Object.keys(store)) delete store[k];
  const cD = new Component({});
  cD.componentDidMount(); if (cD.state.screen === 'splash') cD._advanceSplash();
  await new Promise(r => setImmediate(r));
  cD.renderVals().attestAge();
  cD.setState({ setupName: 'Dee', setupHook: '' });
  cD.renderVals().saveSetup();
  ok(cD.state.screen === 'home', 'landed on home');
  // tapping start opens the disclaimer, does NOT start a session
  cD.renderVals().askDisclaimer();
  let v2 = cD.renderVals();
  ok(v2.showDisclaimer === true && cD.state.screen === 'home', 'start button opens disclaimer, session not begun');
  ok(v2.disclaimerAck === false, 'acknowledgment starts unchecked each time');
  // confirming without checking the box is blocked
  cD.renderVals().confirmStart();
  ok(cD.state.disclaimerErr === true && cD.state.screen === 'home', 'cannot start without acknowledging');
  // check the box, then confirm
  cD.renderVals().toggleDisclaimerAck({ target: { checked: true } });
  cD.renderVals().confirmStart();
  ok(cD.state.screen === 'tracker' && cD.state.showDisclaimer === false, 'acknowledging starts the session');
  ok(cD.state.sessionStart && cD.state.session.length === 0, 'session initialised cleanly');

  console.log('\n== 39. Disclaimer re-appears every session ==');
  cD.renderVals().endSession();
  cD.renderVals().finishSummary();
  ok(cD.state.screen === 'home', 'back home after a night');
  cD.renderVals().askDisclaimer();
  ok(cD.state.showDisclaimer === true && cD.renderVals().disclaimerAck === false, 'second session must acknowledge again');
  // cancel path leaves everything untouched
  cD.renderVals().cancelDisclaimer();
  ok(cD.state.showDisclaimer === false && cD.state.screen === 'home', 'Not now dismisses without starting');


  console.log('\n== 40. Splash: first open ==');
  for (const k of Object.keys(store)) delete store[k];
  const cSp = new Component({});
  cSp.componentDidMount();
  ok(cSp.state.screen === 'splash', 'first open shows the splash', cSp.state.screen);
  ok(cSp.renderVals().isSplash === true, 'isSplash true on splash');
  ok(cSp.renderVals().splashTag.includes('your night'), 'newcomer sees the tagline', cSp.renderVals().splashTag);
  cSp.renderVals().advanceSplash();
  ok(cSp.state.screen === 'setup' && cSp.renderVals().needsAgeGate, 'tapping through lands on the 21+ gate', cSp.state.screen);

  console.log('\n== 41. Splash: away threshold ==');
  const base = { configured:true, ageOk:true, servers:[], userName:'R' };
  store['ontap_v1'] = JSON.stringify(Object.assign({}, base, { lastSeen: Date.now() - 60000 }));
  const cRecent = new Component({}); cRecent.componentDidMount();
  ok(cRecent.state.screen === 'home', 'recent returning user skips the splash', cRecent.state.screen);
  store['ontap_v1'] = JSON.stringify(Object.assign({}, base, { lastSeen: Date.now() - 9*3600000 }));
  const cAway = new Component({}); cAway.componentDidMount();
  ok(cAway.state.screen === 'splash', 'away >8h shows the splash again');
  ok(cAway.renderVals().splashTag === 'welcome back', 'returning user sees welcome back', cAway.renderVals().splashTag);
  cAway.renderVals().advanceSplash();
  ok(cAway.state.screen === 'home', 'splash advances a returning user to home');

  console.log('\n== 42. Splash never interrupts a live session ==');
  store['ontap_v1'] = JSON.stringify(Object.assign({}, base, { lastSeen: Date.now() - 9*3600000, sessionStart: Date.now() - 1000, session:[{name:'x',emoji:'🍺',count:1,std:1,size:'',abv:5}], waters:0 }));
  const cLive = new Component({}); cLive.componentDidMount();
  ok(cLive.state.screen === 'tracker', 'live session resumes straight to the tracker', cLive.state.screen);

  console.log('\n== 43. Splash never bypasses the gate for pre-gate returning users ==');
  store['ontap_v1'] = JSON.stringify({ configured:true, servers:[{label:'B',hook:'https://discord.com/api/webhooks/1/a',on:true}], userName:'Pre', lastSeen: Date.now() - 9*3600000 });
  const cPre = new Component({}); cPre.componentDidMount();
  ok(cPre.state.screen === 'splash', 'pre-gate user still greeted by splash');
  cPre.renderVals().advanceSplash();
  ok(cPre.state.screen === 'setup' && cPre.renderVals().needsAgeGate, 'splash routes pre-gate user to the gate, not home');
  cPre.renderVals().attestAge();
  ok(cPre.state.screen === 'home' && cPre.state.servers.length === 1, 'attesting then lands home with data restored');


  console.log('\n== 44. Safety nudges fire once per crossing ==');
  for (const k of Object.keys(store)) delete store[k];
  const cNg = new Component({}); cNg.componentDidMount(); await new Promise(r=>setImmediate(r));
  cNg.setState({ ageOk:true, configured:true, userName:'Nud', weightLb:'160', sex:'m' });
  cNg.renderVals().startSession();
  // ~0.05 crossing: log enough std to cross. 160lb male: bac ≈ totalStd*14/(160*453.592*0.68)*100
  cNg._add('Strong', '🍺', 3.0, '', 8);  // ~0.085 -> crosses .05 then .08
  ok(!!cNg.state.nudge, 'a nudge fires after a big pour', cNg.state.nudge);
  const firstNudge = cNg.state.nudge;
  ok(cNg.state.nudged05 === true, 'the 0.05 flag latches');
  // clear the transient banner, log a water-weight small drink — should not refire same threshold
  cNg.setState({ nudge:null });
  cNg._add('Light', '🍺', 0.1, '', 4);
  ok(cNg.renderVals().soberBy === undefined, 'no sober-by time is ever shown');

  console.log('\n== 45. Pre-commit limit warns and resets each session ==');
  for (const k of Object.keys(store)) delete store[k];
  const cLm = new Component({}); cLm.componentDidMount(); await new Promise(r=>setImmediate(r));
  cLm.setState({ ageOk:true, configured:true, userName:'Lim' });
  cLm.renderVals().askDisclaimer();
  ok(cLm.state.limitType === 'none', 'limit resets to none when the disclaimer opens');
  cLm.renderVals().setLimitDrinks();
  ok(cLm.state.limitType === 'drinks' && cLm.state.limitVal === '4', 'drinks limit defaults to 4');
  cLm.renderVals().onLimitVal({ target:{ value:'2' } });
  cLm.renderVals().toggleDisclaimerAck({ target:{ checked:true } });
  cLm.renderVals().confirmStart();
  ok(cLm.state.screen === 'tracker' && cLm.state.limitType === 'drinks' && cLm.state.limitVal === '2', 'limit carries into the session');
  cLm._add('Beer', '🍺', 1.2, '', 5);
  ok(cLm.state.nudge === null, 'no limit nudge below the target');
  cLm._add('Beer', '🍺', 1.2, '', 5);
  ok(/2-drink limit/.test(cLm.state.nudge || ''), 'limit nudge fires at the target', cLm.state.nudge);
  ok(cLm.renderVals().limitProgress === '2 of 2 drinks tonight', 'limit progress reads correctly', cLm.renderVals().limitProgress);

  console.log('\n== 46. Edit any logged drink (not just last) ==');
  for (const k of Object.keys(store)) delete store[k];
  const cEd = new Component({}); cEd.componentDidMount(); await new Promise(r=>setImmediate(r));
  cEd.setState({ ageOk:true, configured:true });
  cEd.renderVals().startSession();
  cEd._add('Lager', '🍺', 1, '', 5);
  cEd._add('IPA', '🍺', 1.5, '', 7);
  cEd._add('Lager', '🍺', 1, '', 5);   // Lager now count 2
  ok(cEd.state.session.find(d=>d.name==='Lager').count === 2, 'lager logged twice');
  cEd._removeOne('Lager', '');
  ok(cEd.state.session.find(d=>d.name==='Lager').count === 1, 'removeOne decrements the right chip');
  cEd._removeOne('IPA', '');
  ok(!cEd.state.session.find(d=>d.name==='IPA'), 'removing the last of a chip drops it');
  ok(cEd.state.session.length === 1, 'other chips untouched');

  console.log('\n== 47. kg/lb weight toggle converts, stores lb ==');
  const cWt = new Component({}); cWt.componentDidMount(); await new Promise(r=>setImmediate(r));
  cWt.setState({ weightLb:'176', weightUnit:'lb' });
  ok(cWt.renderVals().weightDisplay === '176', 'lb display shows stored lb');
  cWt.renderVals().setKg();
  ok(cWt.renderVals().weightDisplay === '80', 'kg display converts 176lb→80kg', cWt.renderVals().weightDisplay);
  cWt.renderVals().onWeight({ target:{ value:'90' } });
  ok(cWt.state.weightLb === '198', '90kg stored as 198lb', cWt.state.weightLb);
  cWt.renderVals().setLb();
  ok(cWt.renderVals().weightDisplay === '198', 'back to lb shows 198');

  console.log('\n== 48. Trends aggregate structured history ==');
  const cTr = new Component({}); cTr.componentDidMount(); await new Promise(r=>setImmediate(r));
  const now = Date.now(), DAY = 86400000;
  cTr.setState({ sex:'m', history:[
    { std:5, drinks:3, when: now-1*DAY, waters:1 },
    { std:4, drinks:2, when: now-3*DAY, waters:0 },
    { std:6, drinks:4, when: now-10*DAY, waters:2 },     // outside 7d, inside 30d
    { label:'old', detail:'x' }                          // legacy entry, no numbers
  ]});
  const tv = cTr.renderVals();
  ok(tv.trendStdWeek === 9, 'week std = 5+4 = 9', tv.trendStdWeek);
  ok(tv.trendStdMonth === 15, 'month std = 5+4+6 = 15', tv.trendStdMonth);
  ok(tv.trendDrinkingDays === '2', 'two drinking days in last 7');
  ok(tv.trendDryDays === '5', 'five dry days in last 7');
  ok(tv.trendNights === '3', 'legacy entry excluded from counts');
  ok(tv.trendGuide === 15, 'men: 15 a week is heavy drinking');
  ok(/15 or more/.test(tv.trendGuideNote), 'guide note states the definition');
  cTr.setState({ sex:'f' });
  ok(cTr.renderVals().trendGuide === 8, 'women: 8 a week is heavy drinking');
  cTr.setState({ screen:'home' });
  cTr.renderVals().openTrends();
  ok(cTr.state.screen === 'trends', 'trends screen opens');
  cTr.renderVals().closeTrends();
  ok(cTr.state.screen === 'home', 'trends closes back');

  console.log('\n== 49. Backup export + restore ==');
  for (const k of Object.keys(store)) delete store[k];
  const cBk = new Component({}); cBk.componentDidMount(); await new Promise(r=>setImmediate(r));
  let downloaded = null;
  global.Blob = class { constructor(parts){ this._t = parts.join(''); } };
  global.URL = { createObjectURL: b => { downloaded = b._t; return 'blob:x'; }, revokeObjectURL(){} };
  global.document = global.document || {};
  global.document.createElement = () => ({ click(){}, remove(){}, set href(v){}, set download(v){}, style:{} });
  global.document.body = { appendChild(){}, removeChild(){} };
  cBk.setState({ ageOk:true, configured:true, userName:'Backup', servers:[{label:'B',hook:'https://discord.com/api/webhooks/1/a',on:true}], history:[{std:3,drinks:2,when:Date.now()}] });
  cBk.renderVals().exportData();
  ok(/Backup/.test(downloaded || ''), 'export writes the snapshot to a blob');
  ok(cBk.state.importMsg === 'Backup downloaded to your device.', 'export confirms');
  // restore into a fresh instance
  const cRs = new Component({}); cRs.componentDidMount(); await new Promise(r=>setImmediate(r));
  let onload;
  global.FileReader = class { set onload(f){ onload=f; } readAsText(){ this.result = downloaded; onload(); } };
  cRs.renderVals().onImportFile({ target:{ files:[{}], value:'x' } });
  ok(cRs.state.userName === 'Backup' && cRs.state.servers.length === 1, 'restore applies the backup', cRs.state.userName);
  ok(cRs.state.importMsg === 'Backup restored.', 'restore confirms');
  // reject junk
  global.FileReader = class { set onload(f){ onload=f; } readAsText(){ this.result = '{"foo":1}'; onload(); } };
  cRs.renderVals().onImportFile({ target:{ files:[{}], value:'x' } });
  ok(/doesn.t look like/.test(cRs.state.importMsg), 'non-backup json is rejected');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
