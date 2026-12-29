// Loads the real component out of public/index.html with a controllable clock.
const fs = require('fs'), path = require('path');
const PUB = path.join(__dirname, '..', 'public');
const H = 3600000, MIN = 60000;
const env = { now: Date.parse('2026-12-29T18:00:00-08:00'), posts: [], store: {}, fetchImpl: null };
const RealDate = Date;
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [env.now])); } static now() { return env.now; } };
global.FormData = class { constructor() { this.d = {}; } append(k, v) { this.d[k] = v; } };
global.fetch = (url, o) => {
  if (env.fetchImpl) return env.fetchImpl(url, o);
  env.posts.push({ url, body: JSON.parse(o.body.d ? o.body.d.payload_json : o.body) });
  return Promise.resolve({ ok: true, status: 204 });
};
global.localStorage = { getItem: k => (k in env.store ? env.store[k] : null), setItem: (k, v) => { env.store[k] = String(v); }, removeItem: k => { delete env.store[k]; } };
global.setInterval = () => 0; global.clearInterval = () => {}; global.setTimeout = () => 0; global.clearTimeout = () => {};
class DCLogic {
  constructor(p) { this.props = p || {}; this.state = {}; }
  setState(u, cb) { const x = typeof u === 'function' ? u(this.state) : u; this.state = { ...this.state, ...x }; cb && cb(); }
  forceUpdate() {}
}
const html = () => fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const DB = new Function(fs.readFileSync(path.join(PUB, 'drinks-db.js'), 'utf8').replace('export default DRINKS_DB;', 'return DRINKS_DB;'))();
global.window = { __DRINKS_DB: DB };
const Component = new Function('DCLogic', html().match(/data-dc-script[^>]*>([\s\S]*?)<\/script>/)[1] + ';return Component;')(DCLogic);
const settle = () => new Promise(r => setImmediate(() => setImmediate(r)));
const HOOK = 'https://discord.com/api/webhooks/123456/abc';
async function boot() { const c = new Component({}); c.componentDidMount(); if (c.state.screen === 'splash') c._advanceSplash(); await settle(); return c; }
// a set-up user sitting on the home screen
async function user(over) {
  env.store = {}; env.posts.length = 0; env.fetchImpl = null;
  const c = await boot();
  c.setState({ ageOk: true, configured: true, screen: 'home', userName: 'Sam', weightLb: '180', sex: 'm', shareConsent: true, servers: [{ label: 'Log', hook: HOOK, on: true }], ...over });
  return c;
}
function start(c, limit) {
  c.renderVals().askDisclaimer();
  if (limit) { c.renderVals()[limit.type === 'bac' ? 'setLimitBac' : 'setLimitDrinks'](); c.renderVals().onLimitVal({ target: { value: String(limit.val) } }); }
  c.renderVals().toggleDisclaimerAck({ target: { checked: true } });
  c.renderVals().confirmStart();
}
const beer = c => c._add('Beer', '🍺', 1, '', 5);
const text = p => p.body.content || JSON.stringify(p.body.embeds);
let pass = 0; const fails = [];
async function test(name, fn) { try { await fn(); pass++; console.log('  PASS', name); } catch (e) { fails.push(name); console.log('  FAIL', name, '\n       ', e.message.split('\n').slice(0, 6).join(' ')); } }
function done() { console.log('\n' + pass + ' passed, ' + fails.length + ' failed'); process.exitCode = fails.length ? 1 : 0; }
module.exports = { env, H, MIN, PUB, DB, html, Component, settle, HOOK, boot, user, start, beer, text, test, done };
