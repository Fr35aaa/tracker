/* Standalone browser integration test. No network Supabase requests or repository builds.
 * Run: node tests/multipath-browser.cjs
 * Override PLAYWRIGHT_PATH or CHROMIUM_PATH if necessary. Stubbed authorization is
 * deliberately not evidence of live RLS, Storage policies, or Supabase behavior.
 */
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { chromium } = require(process.env.PLAYWRIGHT_PATH || '/tmp/be33y-tracker-test/node_modules/playwright');

const root = path.resolve(__dirname, '..');
const A = { id: '01234567-89ab-cdef-0123-456789abcdef', email: 'a@example.test' };
const B = { id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', email: 'b@example.test' };
const codes = ['coae', 'cape', 'cdep', 'cdsa', 'cjca', 'cpts', 'cwee', 'cwes', 'cwpe'];
const title = code => `${code}-tracker-v1`;
const keys = code => [`${code}_tracker_v2`, `${code}_practice_v1`, `${code}_cost_v1`, `${code.toUpperCase()}_resources_open`, `${code.toUpperCase()}_resources_tab`];
const snapshot = (code, done = {}) => Object.fromEntries(keys(code).map((k, i) => [k, i === 0 ? JSON.stringify({ done, notes: {}, mode: 30 }) : null]));
const empty = code => Object.fromEntries(keys(code).map(k => [k, null]));
const prefix = user => `coae-account:${user.id}:`;

// Served instead of the CDN module. A persistent localStorage database survives reloads;
// operations are asynchronous, revision-conditional and scoped to the initiating user.
// Gates can suspend specific reads/writes before the backend processes them.
const stub = `
const DB = '__multipath_stub_db', SESSION = '__multipath_stub_session';
const state = window.__sb = {
  log: [], gates: [], failures: [], callbacks: [],
  db() { return JSON.parse(localStorage.getItem(DB) || '{}'); },
  put(user, title, row) { const db = this.db(); db[user + '|' + title] = structuredClone(row); localStorage.setItem(DB, JSON.stringify(db)); },
  row(user, title) { return this.db()[user + '|' + title] || null; },
  fail(op, title, count = 1) { this.failures.push({op, title, count}); },
  hold(op, title) { const gate = {op, title, waiting: 0, release: null}; gate.promise = new Promise(r => gate.release = r); this.gates.push(gate); return this.gates.length - 1; },
  release(n) { this.gates[n].release(); },
  switchUser(user, event = user ? 'SIGNED_IN' : 'SIGNED_OUT') {
    if (user) localStorage.setItem(SESSION, JSON.stringify(user)); else localStorage.removeItem(SESSION);
    this.callbacks.forEach(cb => cb(event, user ? {user} : null));
  },
  async request(op, filters, body) {
    const user = JSON.parse(localStorage.getItem(SESSION) || 'null');
    const title = filters.title || body?.title, id = filters.user_id || body?.user_id;
    const record = {op, title, id, actor: user?.id || null, filters: structuredClone(filters)};
    this.log.push(record);
    await new Promise(r => setTimeout(r, 20));
    const gate = this.gates.find(g => !g.used && g.op === op && (!g.title || g.title === title));
    if (gate) { gate.used = true; gate.waiting++; await gate.promise; }
    const fail = this.failures.find(f => f.count && f.op === op && (!f.title || f.title === title));
    if (fail) { fail.count--; record.result = 'error'; return {data: null, error: {message: 'Simulated network failure'}}; }
    if (!user || user.id !== id) { record.result = 'denied'; return {data: null, error: {message: 'Stub account mismatch'}}; }
    const db = this.db(), key = id + '|' + title, old = db[key];
    if (op === 'select') { record.result = 'ok'; return {data: old ? structuredClone(old) : null, error: null}; }
    if (op === 'insert') {
      if (old) { record.result = 'duplicate'; return {data: null, error: {code: '23505', message: 'duplicate'}}; }
      db[key] = {content: structuredClone(body.content), revision: body.revision};
    } else {
      if (!old || old.revision !== filters.revision) { record.result = 'stale'; return {data: null, error: null}; }
      db[key] = {content: structuredClone(body.content), revision: body.revision};
    }
    localStorage.setItem(DB, JSON.stringify(db)); record.result = 'ok';
    return {data: {revision: db[key].revision}, error: null};
  }
};
class Query {
  constructor() { this.filters = {}; this.op = 'select'; }
  select() { return this; }
  eq(k, v) { this.filters[k] = v; return this; }
  insert(body) { this.op = 'insert'; this.body = body; return this; }
  update(body) { this.op = 'update'; this.body = body; return this; }
  maybeSingle() { return state.request(this.op, this.filters, this.body); }
  single() { return this.maybeSingle(); }
}
export function createClient() {
  return {
    from(name) { if (name !== 'user_data') throw Error('Unexpected table'); return new Query(); },
    storage: {from() { return {async upload(path, blob) { state.backups ||= {}; state.backups[path] = await blob.text(); return {error: null}; }, async download(path) { return state.backups?.[path] ? {data: new Blob([state.backups[path]]), error: null} : {data: null, error: {message: 'No stub backup'}}; }}; }},
    auth: {
      onAuthStateChange(cb) { state.callbacks.push(cb); setTimeout(() => { const user = JSON.parse(localStorage.getItem(SESSION) || 'null'); cb('INITIAL_SESSION', user ? {user} : null); }, 0); },
      async signInWithPassword({email}) { await new Promise(r => setTimeout(r, 20)); const user = email.startsWith('b@') ? ${JSON.stringify(B)} : ${JSON.stringify(A)}; state.switchUser(user); return {data: {user, session: {user}}, error: null}; },
      async signUp(args) { state.signupArgs = args; await new Promise(r => setTimeout(r, 20)); return {data: {user: {email: args.email}, session: null}, error: null}; },
      async resetPasswordForEmail() { return {data: {}, error: null}; },
      async signOut() { await new Promise(r => setTimeout(r, 20)); state.switchUser(null); return {error: null}; }
    }
  };
}`;

let server, browser, base, deployment, deploymentTemp;
const results = [], pageErrors = [];
const pause = ms => new Promise(r => setTimeout(r, ms));
async function setupServer() {
  const { transformExam } = await import(pathToFileURL(path.join(root, 'scripts/build-exams.js')).href);
  const built = {};
  for (const code of codes.slice(1)) built[`/${code}/tracker/index.html`] = transformExam(await fs.readFile(path.join(root, code, 'tracker/index.html'), 'utf8'), code).html;
  // Execute the actual Pages preparation block in a disposable copy, never in the repo.
  // The workflow is trusted project code and may itself invoke build commands.
  deploymentTemp = await fs.mkdtemp(path.join(os.tmpdir(), 'multipath-deploy-'));
  const checkout = path.join(deploymentTemp, 'checkout');
  await fs.cp(root, checkout, {recursive:true, filter: source => !['.git','node_modules','_site'].includes(path.basename(source))});
  const workflow = await fs.readFile(path.join(checkout,'.github/workflows/pages.yml'),'utf8');
  const block = workflow.match(/- name: Prepare tracker site\s*\n\s*run: \|\s*\n((?: {10}.+\n)+)/);
  if (!block) throw Error('Cannot locate Pages preparation script; update the deployment test.');
  await promisify(execFile)('/bin/sh',['-eu','-c',block[1].replace(/^ {10}/gm,'')],{cwd:checkout,timeout:60000});
  deployment = path.join(checkout,'_site');
  server = http.createServer(async (req, res) => {
    try {
      let pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      const deployed = pathname.startsWith('/deployed/');
      if (deployed) pathname = pathname.slice('/deployed'.length);
      if (pathname === '/' && !deployed) pathname = '/auth/index.html';
      else if (pathname.endsWith('/')) pathname += 'index.html';
      const site = deployed ? deployment : root;
      const file = path.resolve(site, '.' + pathname);
      if (!file.startsWith(site + path.sep)) { res.writeHead(403).end(); return; }
      let body = deployed ? undefined : built[pathname];
      if (body === undefined && pathname === '/auth/config.js') body = "export const SUPABASE_URL = 'https://stub.example.test'; export const SUPABASE_ANON_KEY = 'public-test-key-long-enough-for-config';";
      if (body === undefined) body = await fs.readFile(file);
      res.writeHead(200, { 'content-type': pathname.endsWith('.html') ? 'text/html; charset=utf-8' : pathname.endsWith('.js') ? 'text/javascript' : pathname.endsWith('.css') ? 'text/css' : 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404).end('Not found'); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
}
async function makePage(options = {}) {
  const context = await browser.newContext(options);
  await context.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.8/+esm', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: stub }));
  // Avoid external fonts/assets and any unintended outbound requests.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => route.request().url().includes('@supabase/supabase-js@2.49.8/+esm') ? route.fallback() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('dialog', dialog => {
    const handler = page.__nextDialog;
    page.__nextDialog = null;
    if (handler) handler(dialog);
    else dialog.dismiss().catch(() => {});
  });
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__sb);
  return { context, page };
}
async function visible(page, selector) { await page.locator(selector).waitFor({ state: 'visible', timeout: 8000 }); }
async function signIn(page, user = A) {
  await visible(page, '#auth-panel');
  await page.fill('#email', user.email); await page.fill('#password', 'example-password');
  await page.locator('#auth-form button[type=submit]').click();
  await visible(page, '#dashboard');
  await ready(page);
}
async function ready(page) { await page.waitForFunction(() => [...document.querySelectorAll('.path-button')].length === 9 && [...document.querySelectorAll('.path-button')].every(b => b.textContent !== 'Loading…'), null, {timeout: 10000}); }
function card(page, code) { return page.locator('.path-card').filter({ has: page.getByRole('heading', { name: code.toUpperCase(), exact: true }) }); }
async function open(page, code) { await card(page, code).locator('button').click(); await visible(page, '#workspace'); }
async function frame(page) { await page.locator('#frame-container iframe').waitFor({state:'attached'}); return page.frameLocator('#frame-container iframe'); }
async function checkedTask(page, index = 0) {
  const f = await frame(page); await f.locator('#expandAll').click();
  const checkbox = f.locator('.tasks input[type=checkbox]').nth(index);
  const id = await checkbox.getAttribute('data-id'); await checkbox.check(); return id;
}
async function waitRow(page, user, code, predicate = () => true) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const row = await page.evaluate(({id,t}) => window.__sb.row(id,t), {id:user.id,t:title(code)});
    if (row && predicate(row)) return row;
    await pause(50);
  }
  throw new Error(`Timed out waiting for ${code} row`);
}
async function goBack(page) { await page.click('#back-dashboard'); await visible(page, '#dashboard'); await ready(page); }
async function run(name, fn) {
  const started = Date.now(); let fixture;
  try { fixture = await makePage(name.includes('mobile') ? {viewport:{width:375,height:812}, isMobile:true, hasTouch:true} : {}); const details = await fn(fixture.page); results.push({name, status:'PASS', ms:Date.now()-started, details}); }
  catch (error) { results.push({name, status:'FAIL', ms:Date.now()-started, error:String(error.stack || error).split('\n').slice(0, 5).join('\n')}); }
  finally { if (fixture) await fixture.context.close(); }
}

async function main() {
  await setupServer();
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless:true, args:['--no-sandbox']});

  await run('dashboard selection persists and all nine real curricula load', async p => {
    await signIn(p);
    for (let i=0; i<codes.length; i++) {
      const pathCard = card(p,codes[i]);
      assert.equal(await pathCard.locator('.path-icon').getAttribute('aria-hidden'), 'true');
      assert.ok(await pathCard.locator('.path-icon').innerText());
      await pathCard.locator('.path-icon').waitFor({state:'visible'});
      assert.equal(await pathCard.locator('progress, .path-detail').count(), 0);
      assert.equal(await card(p,codes[i]).locator('button').innerText(), 'Start path');
    }
    await open(p,'cape'); await waitRow(p,A,'cape');
    assert.deepEqual((await p.evaluate(({id,t}) => window.__sb.row(id,t), {id:A.id,t:title('cape')})).content, empty('cape'));
    await goBack(p); assert.equal(await card(p,'cape').locator('button').innerText(),'Open path');
    await p.reload(); await visible(p,'#dashboard'); await ready(p);
    assert.equal(await card(p,'cape').locator('button').innerText(),'Open path');
    assert.equal(await card(p,'coae').locator('button').innerText(),'Start path');
    return 'Nine icons shown without progress; empty CAPE row survives reload.';
  });

  await run('COAE existing cloud row and legacy namespace remain compatible', async p => {
    const content = snapshot('coae', {'1-0':true});
    await p.evaluate(({a,t,c}) => { window.__sb.put(a,t,{content:c,revision:7}); localStorage.setItem('unrelated','keep'); }, {a:A.id,t:title('coae'),c:content});
    await signIn(p); assert.equal(await card(p,'coae').locator('button').innerText(), 'Open path');
    await open(p,'coae'); const f = await frame(p); await f.locator('#expandAll').click();
    assert.equal(await f.locator('.tasks input[data-id="1-0"]').isChecked(), true);
    assert.equal(await p.evaluate(k => JSON.parse(localStorage.getItem(k)).revision, prefix(A)+'sync-meta-v1'),7);
    await f.locator('.tasks input').nth(1).check(); await waitRow(p,A,'coae', r => r.revision === 8);
    const row = await p.evaluate(({id,t}) => window.__sb.row(id,t), {id:A.id,t:title('coae')});
    assert.equal(JSON.parse(row.content.coae_tracker_v2).done['1-0'],true);
    assert.equal(await p.evaluate(() => localStorage.getItem('unrelated')),'keep');
    return 'Existing coae-tracker-v1 revision 7 loaded, edited and saved as revision 8.';
  });

  await run('unscoped COAE import and skip are explicit', async p => {
    const legacy = snapshot('coae', {'1-0':true}).coae_tracker_v2;
    await p.evaluate(v => localStorage.setItem('coae_tracker_v2', v), legacy);
    await signIn(p); await open(p,'coae'); await visible(p,'#migration');
    assert.equal(await p.locator('iframe').count(),0);
    assert.equal(await p.evaluate(({id,t}) => window.__sb.row(id,t),{id:A.id,t:title('coae')}),null);
    await p.click('#skip-migration'); await frame(p); await waitRow(p,A,'coae');
    assert.equal(await p.evaluate(() => localStorage.getItem('coae_tracker_v2')),legacy);
    await p.click('#sign-out'); await visible(p,'#auth-panel'); await signIn(p,B);
    await open(p,'coae'); await visible(p,'#migration'); await p.click('#migrate');
    await waitRow(p,B,'coae',r => !!r.content.coae_tracker_v2);
    assert.equal(JSON.parse(await p.evaluate(k => localStorage.getItem(k),prefix(B)+'coae_tracker_v2')).done['1-0'],true);
    assert.equal(await p.evaluate(() => localStorage.getItem('coae_tracker_v2')),legacy);
    return 'Skipped for A, copied explicitly for B; original unchanged.';
  });

  await run('exam isolation, progress and path switching', async p => {
    await signIn(p); await open(p,'coae'); await waitRow(p,A,'coae');
    const id1 = await checkedTask(p); await waitRow(p,A,'coae',r => r.revision >= 1);
    await goBack(p); assert.equal(await card(p,'coae').locator('button').innerText(), 'Open path');
    await open(p,'cpts'); await waitRow(p,A,'cpts');
    assert.equal(await p.locator('#upload').isDisabled(),false); assert.equal(await p.locator('#download').isDisabled(),false);
    const id2 = await checkedTask(p); await waitRow(p,A,'cpts',r => r.revision >= 1);
    await p.click('#upload'); await p.waitForFunction(path => !!window.__sb.backups?.[path], A.id+'/cpts/backup.json');
    await goBack(p); assert.equal(await card(p,'cpts').locator('button').innerText(), 'Open path');
    assert.equal(await card(p,'coae').locator('button').innerText(), 'Open path');
    await open(p,'coae'); const f = await frame(p); await f.locator('#expandAll').click(); assert.equal(await f.locator(`input[data-id="${id1}"]`).isChecked(),true);
    await p.click('#upload'); await p.waitForFunction(path => !!window.__sb.backups?.[path], A.id+'/backup.json');
    const backups = await p.evaluate(() => window.__sb.backups);
    assert.equal(JSON.parse(backups[A.id+'/backup.json']).format,'coae-tracker-backup-v1');
    assert.equal(JSON.parse(backups[A.id+'/cpts/backup.json']).format,'cpts-tracker-backup-v1');
    const rows = await p.evaluate(({id,a,b}) => [window.__sb.row(id,a),window.__sb.row(id,b)],{id:A.id,a:title('coae'),b:title('cpts')});
    assert.equal(JSON.parse(rows[0].content.coae_tracker_v2).done[id1],true); assert.equal(JSON.parse(rows[1].content.cpts_tracker_v2).done[id2],true);
    assert.equal(Object.keys(rows[0].content).some(k => k.startsWith('cpts')),false);
    return {coae:id1,cpts:id2};
  });

  await run('all nine exam iframes save and display isolated progress', async p => {
    await signIn(p);
    for (let i=0; i<codes.length; i++) {
      const code = codes[i]; await open(p,code); await waitRow(p,A,code);
      const task = await checkedTask(p); await waitRow(p,A,code,r => r.revision >= 1);
      const row = await p.evaluate(({id,t}) => window.__sb.row(id,t),{id:A.id,t:title(code)});
      assert.equal(JSON.parse(row.content[`${code}_tracker_v2`]).done[task],true,code);
      assert.deepEqual(Object.keys(row.content).sort(),keys(code).sort(),code);
      await goBack(p); assert.equal(await card(p,code).locator('button').innerText(),'Open path',code);
    }
    assert.equal(Object.keys(await p.evaluate(() => window.__sb.db())).length,9);
    return 'Each real iframe saved a task into its own row and remains selectable.';
  });

  await run('open failure retains local state and retry recovers', async p => {
    await signIn(p); await p.evaluate(t => window.__sb.fail('select',t),title('cdep'));
    await card(p,'cdep').locator('button').click(); await visible(p,'#retry-panel');
    assert.match(await p.locator('#status').innerText(),/Could not safely load account data.*Simulated network failure/);
    assert.equal(await p.locator('iframe').count(),0);
    assert.equal(await p.evaluate(({id,t}) => window.__sb.row(id,t),{id:A.id,t:title('cdep')}),null);
    await p.click('#retry-load'); await visible(p,'#workspace'); await waitRow(p,A,'cdep');
    return 'Failed path load shows retry without applying cloud data; retry opens and persists selection.';
  });

  await run('invalid cloud snapshot is not applied or overwritten', async p => {
    await p.evaluate(({id,t}) => window.__sb.put(id,t,{revision:2,content:{cdep_tracker_v2:'invalid'}}),{id:A.id,t:title('cdep')});
    await signIn(p);
    assert.match(await card(p,'cdep').locator('.path-state').innerText(),/Cloud unavailable: Invalid snapshot/);
    assert.equal(await card(p,'cdep').locator('button').isDisabled(),true);
    assert.equal(await p.evaluate(k => localStorage.getItem(k),prefix(A)+'cdep_tracker_v2'),null);
    const row = await p.evaluate(({id,t}) => window.__sb.row(id,t),{id:A.id,t:title('cdep')});
    assert.equal(row.revision,2); assert.deepEqual(row.content,{cdep_tracker_v2:'invalid'});
    return 'Malformed remote row leaves local state untouched and path disabled.';
  });

  await run('in-flight save blocks signout and path navigation until settled', async p => {
    await signIn(p); await open(p,'cwpe'); await waitRow(p,A,'cwpe');
    const gate = await p.evaluate(t => window.__sb.hold('update',t),title('cwpe'));
    await checkedTask(p); await p.waitForFunction(n => window.__sb.gates[n].waiting,gate);
    assert.equal(await p.locator('#back-dashboard').isDisabled(),true);
    await p.click('#sign-out'); assert.match(await p.locator('#status').innerText(),/wait for the current cloud operation/i);
    assert.equal(await p.locator('#workspace').isVisible(),true);
    await p.evaluate(n => window.__sb.release(n),gate); await waitRow(p,A,'cwpe',r => r.revision >= 1);
    await goBack(p); return 'Busy operation blocks navigation and signout; navigation succeeds after save.';
  });

  await run('offline dashboard and failed save retain draft; switching and signout confirmation', async p => {
    await signIn(p); await p.evaluate(t => window.__sb.fail('select',t),title('cape'));
    await p.click('#refresh-paths'); await ready(p);
    assert.match(await card(p,'cape').locator('.path-state').innerText(),/Cloud unavailable/);
    assert.equal(await card(p,'cape').locator('button').isDisabled(),true);
    await p.click('#refresh-paths'); await ready(p); await open(p,'cape'); await waitRow(p,A,'cape');
    await p.evaluate(t => window.__sb.fail('update',t,5),title('cape'));
    const id = await checkedTask(p); await p.waitForFunction(() => document.querySelector('#status').textContent.includes('Save failed'),null,{timeout:10000});
    await p.click('#back-dashboard'); await p.waitForFunction(() => document.querySelector('#status').textContent.includes('Path not changed'));
    assert.equal(await p.locator('#workspace').isVisible(),true);
    let prompt = ''; p.__nextDialog = async d => {prompt=d.message(); await d.dismiss();};
    await p.click('#sign-out'); assert.match(prompt,/unsynced changes/i); assert.equal(await p.locator('#workspace').isVisible(),true);
    p.__nextDialog = d => d.accept(); await p.click('#sign-out'); await visible(p,'#auth-panel');
    assert.equal(JSON.parse(await p.evaluate(k => localStorage.getItem(k),prefix(A)+'cape_tracker_v2')).done[id],true);
    await p.evaluate(() => window.__sb.failures=[]); await signIn(p); assert.match(await card(p,'cape').locator('.path-state').innerText(),/local draft/i);
    await open(p,'cape'); await waitRow(p,A,'cape',r => r.revision >= 1);
    return 'Failed reads disable opening; failed writes block path switch and preserve draft across signout.';
  });

  await run('conflict detects stale version; cancel and reload cloud', async p => {
    await signIn(p); await open(p,'coae'); await waitRow(p,A,'coae');
    const gate = await p.evaluate(t => window.__sb.hold('update',t),title('coae'));
    await checkedTask(p); await p.waitForFunction(n => window.__sb.gates[n].waiting,gate);
    const remote = snapshot('coae', {'1-1':true});
    await p.evaluate(({id,t,c,n}) => { window.__sb.put(id,t,{content:c,revision:4}); window.__sb.release(n); },{id:A.id,t:title('coae'),c:remote,n:gate});
    await visible(p,'#conflict');
    assert.equal((await p.evaluate(({id,t}) => window.__sb.row(id,t),{id:A.id,t:title('coae')})).revision,4);
    p.__nextDialog = d => d.dismiss(); await p.click('#reload-cloud'); assert.equal(await p.locator('#conflict').isVisible(),true);
    p.__nextDialog = d => d.accept(); await p.click('#reload-cloud'); await p.locator('#conflict').waitFor({state:'hidden'});
    const restored = JSON.parse(await p.evaluate(k => localStorage.getItem(k),prefix(A)+'coae_tracker_v2'));
    assert.equal(restored.done['1-1'],true); assert.notEqual(restored.done['1-0'],true);
    assert.ok((await p.evaluate(({id,t}) => window.__sb.row(id,t),{id:A.id,t:title('coae')})).revision >= 4);
    return 'Stale conditional update rejected; canceled reload retains draft; confirmed reload applies remote.';
  });

  await run('conflict overwrite requires confirmation and uses newest revision', async p => {
    await signIn(p); await open(p,'cape'); await waitRow(p,A,'cape');
    const gate = await p.evaluate(t => window.__sb.hold('update',t),title('cape'));
    const task = await checkedTask(p); await p.waitForFunction(n => window.__sb.gates[n].waiting,gate);
    await p.evaluate(({id,t,n,c}) => {window.__sb.put(id,t,{content:c,revision:3});window.__sb.release(n);},{id:A.id,t:title('cape'),n:gate,c:snapshot('cape',{'1-1':true})});
    await visible(p,'#conflict'); p.__nextDialog = d => d.dismiss(); await p.click('#overwrite');
    assert.equal((await p.evaluate(({id,t}) => window.__sb.row(id,t),{id:A.id,t:title('cape')})).revision,3);
    p.__nextDialog = d => d.accept(); await p.click('#overwrite'); await p.locator('#conflict').waitFor({state:'hidden'});
    const row = await waitRow(p,A,'cape',r => r.revision === 4);
    assert.equal(JSON.parse(row.content.cape_tracker_v2).done[task],true);
    return 'Confirmed overwrite advanced remote revision 3 to 4 with local draft.';
  });

  await run('signup without session displays confirmation and does not enter dashboard', async p => {
    await visible(p,'#auth-panel'); await p.fill('#email','new@example.test'); await p.fill('#password','test-password'); await p.click('#signup');
    await p.waitForFunction(() => document.querySelector('#status').textContent.includes('confirmation link'));
    assert.equal(await p.locator('#dashboard').isVisible(),false); assert.equal(await p.locator('#password').inputValue(),'');
    const args = await p.evaluate(() => window.__sb.signupArgs);
    assert.equal(args.email,'new@example.test'); assert.equal(args.options.emailRedirectTo,base);
    return 'No session; confirmation message and redirect verified.';
  });

  await run('auth switch during delayed path load ignores stale result', async p => {
    await signIn(p); const gate = await p.evaluate(t => window.__sb.hold('select',t),title('cape'));
    await card(p,'cape').locator('button').click(); await p.waitForFunction(n => window.__sb.gates[n].waiting,gate);
    await p.evaluate(b => window.__sb.switchUser(b),B); await visible(p,'#dashboard'); await ready(p);
    assert.equal(await p.locator('#account-email').innerText(),B.email);
    await p.evaluate(n => window.__sb.release(n),gate); await pause(300);
    assert.equal(await p.locator('#dashboard').isVisible(),true); assert.equal(await p.locator('iframe').count(),0);
    await open(p,'cpts'); await waitRow(p,B,'cpts'); assert.equal(await p.locator('iframe').getAttribute('name'),`coae-account:${B.id}`);
    return 'A’s delayed load cannot replace B’s dashboard or frame.';
  });

  await run('auth switch during delayed write isolates accounts and retains old draft', async p => {
    await signIn(p); await open(p,'coae'); await waitRow(p,A,'coae');
    const gate = await p.evaluate(t => window.__sb.hold('update',t),title('coae'));
    const task = await checkedTask(p); await p.waitForFunction(n => window.__sb.gates[n].waiting,gate);
    await p.evaluate(b => window.__sb.switchUser(b),B); await visible(p,'#dashboard'); await ready(p);
    await open(p,'cape'); await waitRow(p,B,'cape'); await p.evaluate(n => window.__sb.release(n),gate); await pause(300);
    assert.equal(await p.locator('#workspace-title').innerText(),'CAPE study tracker');
    assert.equal(await p.locator('iframe').getAttribute('name'),`coae-account:${B.id}`);
    const values = await p.evaluate(({a,b,t,k}) => ({a:window.__sb.row(a,t),b:window.__sb.row(b,t),draft:localStorage.getItem(k)}),{a:A.id,b:B.id,t:title('coae'),k:prefix(A)+'coae_tracker_v2'});
    assert.equal(values.b,null); assert.equal(JSON.parse(values.draft).done[task],true); assert.equal(JSON.parse(values.a.content.coae_tracker_v2).done[task],true);
    return 'In-flight request commits only to initiating A; B remains on CAPE and A draft is retained.';
  });

  await run('mobile dashboard, workspace and task interaction', async p => {
    await signIn(p); let size = await p.evaluate(() => ({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
    assert.ok(size.scroll <= size.width + 1, JSON.stringify(size));
    await open(p,'cpts'); await waitRow(p,A,'cpts'); const id = await checkedTask(p); await waitRow(p,A,'cpts',r => r.revision >= 1);
    size = await p.evaluate(() => ({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})); assert.ok(size.scroll <= size.width+1,JSON.stringify(size));
    const f = await frame(p); const inner = await f.locator('html').evaluate(el => ({width:el.clientWidth,scroll:el.scrollWidth})); assert.ok(inner.scroll<=inner.width+1,JSON.stringify(inner));
    await goBack(p); assert.equal(await card(p,'cpts').locator('button').innerText(),'Open path');
    return {viewport:375, task:id, wrapper:size, tracker:inner};
  });

  await run('current Pages workflow publishes every exam page', async p => {
    await p.goto(base+'deployed/', {waitUntil:'domcontentloaded'}); await p.waitForFunction(() => window.__sb);
    await signIn(p);
    const states = {};
    for (const code of codes) states[code] = await card(p,code).locator('.path-state').innerText();
    const unavailable = Object.entries(states).filter(([,state]) => state.includes('Progress unavailable')).map(([code]) => code);
    assert.equal(await card(p,'cape').locator('button').isEnabled(),true);
    const response = p.waitForResponse(r => r.url().endsWith('/deployed/cape/tracker/') && r.status() === 200);
    await open(p,'cape'); await response; await waitRow(p,A,'cape');
    assert.deepEqual(unavailable, [], `Pages-workflow staging omits tracker curricula: ${unavailable.join(', ')}; dashboard states: ${JSON.stringify(states)}`);
    return states;
  });

  await run('published paths contain no original project links', async p => {
    await p.goto(base+'deployed/', {waitUntil:'domcontentloaded'}); await p.waitForFunction(() => window.__sb);
    await signIn(p);
    for (const code of codes) {
      await open(p, code); await waitRow(p, A, code);
      const f = await frame(p);
      await f.locator('.tab[data-tab="resources"]').click();
      await f.locator('.tab[data-tab="practice"]').click();
      await f.locator('#shareBtn').click();
      assert.equal(await f.locator('#shareDlg').evaluate(el => el.open), true, code);
      const links = await f.locator('a[href]').evaluateAll(nodes => nodes.map(n => n.href));
      assert.equal(links.filter(href => /cnmoseman\.github\.io|github\.com\/cnmoseman\/htb-study-trackers/i.test(href)).length, 0, code);
      assert.equal(await f.getByText(/study kit/i).count(), 0, code);
      await f.locator('#shareDlg button[value="cancel"]').click();
      await goBack(p);
    }
    return 'All nine published paths, resource and practice tabs, and text sharing checked.';
  });

  await run('published site files contain no original project references', async () => {
    async function check(dir) {
      for (const entry of await fs.readdir(dir, {withFileTypes:true})) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) await check(file);
        else if (/\.(?:html?|js|css|json)$/i.test(entry.name)) {
          const text = await fs.readFile(file, 'utf8');
          assert.doesNotMatch(text, /cnmoseman\.github\.io|github\.com\/cnmoseman\/htb-study-trackers|study\s+kit/i, path.relative(deployment, file));
        }
      }
    }
    await check(deployment);
    return 'All staged HTML, JavaScript, CSS, and JSON checked.';
  });
}

main().catch(e => { results.push({name:'harness',status:'FAIL',error:String(e.stack || e)}); }).finally(async () => {
  if (browser) await browser.close();
  if (server) await new Promise(r => server.close(r));
  if (deploymentTemp) await fs.rm(deploymentTemp, {recursive:true,force:true});
  console.log(JSON.stringify({results, pageErrors:[...new Set(pageErrors)], limitations:'All Supabase behavior is simulated; this does not test live RLS, Storage policies, delivery, or real network failures.'}, null, 2));
  if (results.some(r => r.status === 'FAIL') || pageErrors.length) process.exitCode = 1;
});