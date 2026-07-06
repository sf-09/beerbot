// Headless harness: replicates support.js __setLogicState semantics exactly
// (synchronous state patch — see support.js:866-871), stubs browser APIs,
// and exercises every feature path in the On Tap component.
const fs = require('fs');

// ── browser stubs ──
const posts = [];                       // every Discord POST captured here
let fetchShouldFail = false;
global.fetch = (url, opts) => {
  if (fetchShouldFail) return Promise.reject(new Error('network'));
  posts.push({ url, body: JSON.parse(opts.body) });
  return Promise.resolve({ ok: true, status: 204 });
};
const store = {};
global.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; }
};
global.setInterval = () => 0;
global.clearInterval = () => {};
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
let src = fs.readFileSync('component.js', 'utf8');
src = src.replace("import('./drinks-db.js')", "global.__dbImport()");
global.__dbImport = () => import('/home/claude/beerbot/netlify-deploy/drinks-db.js');
const Component = new Function('DCLogic', src + '\n;return Component;')(DCLogic);

// ── tiny assert ──
let pass = 0, fail = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  PASS', label); }
  else { fail++; console.log('  FAIL', label, extra !== undefined ? JSON.stringify(extra) : ''); }
}

async function main() {
  const c = new Component({});
  c.componentDidMount();
  await new Promise(r => setImmediate(r));   // let db import settle
  let v = c.renderVals();

  console.log('\n== 1. Setup flow ==');
  ok(v.isSetup === true, 'starts on setup screen (no saved hook)');
  v.doTest();
  v = c.renderVals();
  ok(c.state.testState === 'error', 'test with empty webhook shows error state', c.state.testState);
  c.setState({ setupHook: 'https://discord.com/api/webhooks/1/abc', setupName: 'Sam' });
  c.renderVals().doTest();
  await new Promise(r => setImmediate(r));
  ok(c.state.testState === 'sent', 'test post succeeds');
  ok(posts.length === 1 && posts[0].body.content.includes('Sam'), 'test message reached webhook', posts[0]);
  c.renderVals().saveSetup();
  const snap = JSON.parse(store['ontap_v1'] || 'null');
  ok(snap && snap.servers && snap.servers[0].hook === 'https://discord.com/api/webhooks/1/abc', 'server persisted in snapshot');
  ok(c.state.screen === 'home' && c.state.servers.length === 1 && c.state.servers[0].hook.includes('webhooks'), 'landed on home with first server created');

  console.log('\n== 2. Returning user restore ==');
  const c2 = new Component({});
  c2.componentDidMount();
  ok(c2.state.screen === 'home' && c2.state.servers[0].hook === 'https://discord.com/api/webhooks/1/abc', 'saved user skips setup');
  // migration path: users of the previously deployed build have only the old keys
  const backup = store['ontap_v1'];
  delete store['ontap_v1'];
  store['ontap_hook'] = 'https://discord.com/api/webhooks/9/old';
  store['ontap_name'] = 'OldUser';
  const cOld = new Component({});
  cOld.componentDidMount();
  ok(cOld.state.screen === 'home' && cOld.state.servers[0].hook.endsWith('/9/old') && cOld.state.userName === 'OldUser', 'old-format keys migrate to servers');
  // single-hook v1 snapshots (previous build) also migrate
  const backup2 = store['ontap_v1'];
  store['ontap_v1'] = JSON.stringify({ hook: 'https://discord.com/api/webhooks/8/v1old', userName: 'V1User' });
  const cV1 = new Component({});
  cV1.componentDidMount();
  ok(cV1.state.servers.length === 1 && cV1.state.servers[0].hook.endsWith('/8/v1old'), 'v1 single-hook snapshot migrates to servers');
  store['ontap_v1'] = backup2;
  delete store['ontap_hook']; delete store['ontap_name'];
  store['ontap_v1'] = backup;

  console.log('\n== 3. Drink logging + Discord numbering ==');
  posts.length = 0;
  c.renderVals().startSession();
  c._add('Rainier', '🍺', 1.0, '');
  await new Promise(r => setImmediate(r));
  ok(posts.length === 1, 'drink posted to Discord');
  const num1 = posts[0] && posts[0].body.content.match(/drink #(\d+)/);
  ok(num1 && num1[1] === '1', 'FIRST drink posts as drink #1', posts[0] && posts[0].body.content);
  c._add('Rainier', '🍺', 1.0, '');
  await new Promise(r => setImmediate(r));
  const num2 = posts[1] && posts[1].body.content.match(/drink #(\d+)/);
  ok(num2 && num2[1] === '2', 'second drink posts as drink #2', posts[1] && posts[1].body.content);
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
  ok(posts.length === 1 && posts[0].body.content.includes('last call'), 'recap content posted', posts[0] && posts[0].body.content);
  const histBefore = c.state.history.length;
  c.renderVals().finishSummary();
  ok(c.state.history.length === histBefore + 1, 'night added to history');
  console.log('    history entry:', JSON.stringify(c.state.history[0]));

  console.log('\n== 7. Failed post handling ==');
  fetchShouldFail = true;
  c.renderVals().startSession();
  c._add('Modelo Especial', '🍺', 1.0, '');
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
  c.setState({ session: [{ name: 'x', emoji: '🍺', count: 4, std: 1, size: '' }], sessionStart: Date.now(), weightLb: '180', bodyR: 0.68 });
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
  c._add('Guinness Draught', '🍺', 1.0, '');
  c._add('Margarita', '🍹', 1.3, '');
  await new Promise(r => setImmediate(r));
  const cR = new Component({});          // simulates a page refresh
  cR.componentDidMount();
  ok(cR.state.screen === 'tracker', 'refresh mid-session resumes on tracker', cR.state.screen);
  ok(cR.state.session.reduce((a,d)=>a+d.count,0) === 2, 'both drinks survive refresh', cR.state.session);
  ok(cR.state.sessionStart === c.state.sessionStart, 'session clock survives refresh');

  console.log('\n== 12. Stale session not resumed ==');
  c.setState({ sessionStart: Date.now() - 13*3600000 });  // 13h ago
  const cS = new Component({});
  cS.componentDidMount();
  ok(cS.state.screen === 'home' && cS.state.session.length === 0, 'session older than 12h lands on home', cS.state.screen);
  c.setState({ sessionStart: Date.now() });               // restore for later tests

  console.log('\n== 13. Undo posts a correction ==');
  posts.length = 0;
  c._add('Rainier', '🍺', 1.0, '');
  await new Promise(r => setImmediate(r));
  c.renderVals().undoLast();
  await new Promise(r => setImmediate(r));
  const undoPost = posts.find(p => p.body.content.includes('scratched'));
  ok(!!undoPost, 'undo notice reached Discord', posts.map(p=>p.body.content));

  console.log('\n== 14. Honest posted counter ==');
  posts.length = 0;
  c.renderVals().startSession();
  c._add('Rainier', '🍺', 1.0, '');
  await new Promise(r => setImmediate(r));
  fetchShouldFail = true;
  c._add('Rainier', '🍺', 1.0, '');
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
  c._add('Rainier', '🍺', 1.0, '');
  await new Promise(r => setImmediate(r));
  ok(posts[0].body.content.includes('📷'), 'photo marker included in post');
  ok(c.state.photoNext === false, 'photo flag resets after one drink');
  c.renderVals().endSession(); c.renderVals().finishSummary();

  console.log('\n== 17. Webhook validation ==');
  const c3 = new Component({});
  c3.componentDidMount();
  c3.setState({ screen: 'setup', setupHook: 'https://evil.example.com/steal', setupName: 'X' });
  c3.renderVals().doTest();
  ok(c3.state.testState === 'error', 'non-Discord URL rejected without posting');
  c3.setState({ setupHook: '/.netlify/functions/discord', testState: false });
  c3.renderVals().doTest();
  await new Promise(r => setImmediate(r));
  ok(c3.state.testState === 'sent', 'relative proxy path accepted');


  console.log('\n== 18. Multi-server fan-out ==');
  posts.length = 0;
  c.setState({ servers: [
    { label: 'The Boys', hook: 'https://discord.com/api/webhooks/1/abc', on: true },
    { label: 'Trivia Crew', hook: 'https://discord.com/api/webhooks/2/def', on: true }
  ]});
  c.renderVals().startSession();
  c._add('Rainier', '🍺', 1.0, '');
  await new Promise(r => setImmediate(r));
  ok(posts.length === 2, 'one drink posts to both active servers', posts.length);
  ok(new Set(posts.map(p => p.url)).size === 2, 'posts hit distinct webhooks');
  ok(c.state.postedCount === 1, 'postedCount increments once per drink, not per server', c.state.postedCount);
  v = c.renderVals();
  ok(v.footerLabel.includes('The Boys') && v.footerLabel.includes('Trivia Crew'), 'footer names both servers', v.footerLabel);

  console.log('\n== 19. Server toggle & remove ==');
  posts.length = 0;
  v.serverRows[1].toggle();
  c._add('Rainier', '🍺', 1.0, '');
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

  console.log('\n== 23. Clock & no-server footer ==');
  v = c.renderVals();
  ok(/^\d{1,2}:\d{2}$/.test(v.clock), 'clock renders live time', v.clock);
  const savedServers = c.state.servers;
  c.setState({ servers: [] });
  v = c.renderVals();
  ok(v.noServers === true && v.footerLabel.includes('not posting'), 'no-server state surfaces in footer');
  c.setState({ servers: savedServers });

  console.log('\n== 24. Fresh install has no fake data ==');
  for (const k of Object.keys(store)) delete store[k];
  const cNew = new Component({});
  cNew.componentDidMount();
  ok(cNew.state.history.length === 0, 'no demo history rows');
  ok(cNew.state.myDrinks.length === 0 && cNew.state.servers.length === 0, 'no demo drinks or servers');
  ok(cNew.state.screen === 'setup', 'fresh install starts at setup');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
}
main().catch(e => { console.error('HARNESS ERROR', e); process.exit(2); });
