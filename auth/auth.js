import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const TOTALS = { coae: 190, cape: 290, cdep: 324, cdsa: 212, cjca: 213, cpts: 444, cwee: 237, cwes: 231, cwpe: 163 };
const EXAM_NAMES = { coae: 'Offensive AI Expert', cape: 'Active Directory Pentesting Expert', cdep: 'Detection Engineering Principal', cdsa: 'Defensive Security Analyst', cjca: 'Junior Cybersecurity Associate', cpts: 'Penetration Testing Specialist', cwee: 'Web Exploitation Expert', cwes: 'Web Exploitation Specialist', cwpe: 'Wi-Fi Pentesting Expert' };
const EXAMS = Object.keys(TOTALS);
function examInfo(code) {
  if (!Object.hasOwn(TOTALS, code)) throw new Error('Unknown study path.');
  return { code, title: `${code}-tracker-v1`, meta: code === 'coae' ? 'sync-meta-v1' : `${code}-sync-meta-v1`,
    keys: [`${code}_tracker_v2`, `${code}_practice_v1`, `${code}_cost_v1`, `${code.toUpperCase()}_resources_open`, `${code.toUpperCase()}_resources_tab`] };
}
const BUCKET = 'tracker-backups';
const $ = id => document.getElementById(id);
const panels = ['auth-panel', 'recovery-panel', 'dashboard', 'workspace', 'retry-panel'];
let client, current = null, generation = 0, authEpoch = 0, recovery = false, recoveryUserId = null, recoveryGeneration = 0, authBusy = false;
let dashboard = null, navigating = false, navigationId = 0;
let statusPending = false, statusTimer;
function beginNavigation() { navigating = true; return ++navigationId; }
function endNavigation(id) {
  if (id !== navigationId) return;
  navigating = false;
  $('frame-container').inert = false;
  if (current) controls(current);
}
function cancelNavigation() { navigationId++; navigating = false; $('frame-container').inert = false; }

function status(message, kind = '') {
  $('status').textContent = message;
  $('status').dataset.kind = kind;
  statusPending = true;
  renderNotices();
}
function renderNotices() {
  clearTimeout(statusTimer);
  const ctx = current;
  const conflict = !!(ctx?.conflict && !ctx.dismissedConflict);
  const migration = !!(!conflict && ctx?.migration && !ctx.dismissedMigration);
  $('conflict').hidden = !conflict;
  $('migration').hidden = !migration;
  $('notice-toggle').hidden = !(ctx?.conflict || ctx?.migration);
  $('notice-toggle').textContent = ctx?.conflict ? 'Review sync conflict' : 'Review import choice';
  const showStatus = statusPending && !conflict && !migration;
  $('status-toast').hidden = !showStatus;
  if (showStatus && $('status').dataset.kind !== 'error') {
    statusTimer = setTimeout(() => { statusPending = false; renderNotices(); }, 5000);
  }
}
function show(id) { for (const panel of panels) $(panel).hidden = panel !== id; }
function message(error) { return error?.message || String(error || 'Unknown error'); }
function validConfig() {
  try {
    const url = new URL(SUPABASE_URL);
    if (typeof SUPABASE_ANON_KEY !== 'string' || /YOUR_SUPABASE|PLACEHOLDER|^sb_secret_/i.test(SUPABASE_URL + SUPABASE_ANON_KEY) || SUPABASE_ANON_KEY.startsWith('sb_secret_')) return false;
    const parts = SUPABASE_ANON_KEY.split('.');
    if (parts.length === 3 && JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))).role === 'service_role') return false;
    return url.protocol === 'https:' && !!url.hostname && SUPABASE_ANON_KEY.trim().length > 20;
  } catch { return false; }
}
function active(ctx) { return current === ctx && ctx.generation === generation; }
function snapshot(ctx, prefix = ctx.prefix) { return Object.fromEntries(ctx.exam.keys.map(key => [key, localStorage.getItem(prefix + key)])); }
function same(ctx, a, b) { return !!a && !!b && ctx.exam.keys.every(key => a[key] === b[key]); }
function validateSnapshot(ctx, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== ctx.exam.keys.length || !ctx.exam.keys.every(key => Object.hasOwn(value, key) && (value[key] === null || typeof value[key] === 'string'))) {
    throw new Error('Invalid snapshot: expected all five tracker keys with string or null values.');
  }
  return Object.fromEntries(ctx.exam.keys.map(key => [key, value[key]]));
}
function validRevision(n) { return Number.isSafeInteger(n) && n >= 0 && n < 2147483647; }
function readMeta(ctx) {
  const raw = localStorage.getItem(ctx.prefix + ctx.exam.meta);
  if (raw === null) return null;
  const meta = JSON.parse(raw);
  if (!meta || meta.version !== 1 || typeof meta.dirty !== 'boolean' || typeof meta.conflict !== 'boolean' || !(meta.revision === null || validRevision(meta.revision))) throw new Error('Invalid local sync metadata; local data has not been changed.');
  validateSnapshot(ctx, meta.base);
  return meta;
}
function saveMeta(ctx) {
  localStorage.setItem(ctx.prefix + ctx.exam.meta, JSON.stringify({ version: 1, revision: ctx.revision, base: ctx.base, dirty: ctx.dirty, conflict: ctx.conflict }));
}
function capture(ctx) {
  const data = snapshot(ctx);
  if (!same(ctx, data, ctx.base)) ctx.dirty = true;
  return data;
}
function removeFrame() { $('frame-container').replaceChildren(); }
function openFrame(ctx) {
  if (!active(ctx) || ctx.migration) return;
  removeFrame();
  const frame = document.createElement('iframe');
  frame.name = `coae-account:${ctx.userId}`;
  frame.title = `${ctx.exam.code.toUpperCase()} study tracker`;
  frame.src = `./${ctx.exam.code}/tracker/`;
  $('frame-container').append(frame);
}
function controls(ctx) {
  if (!active(ctx)) return;
  if (ctx.conflict && !ctx.wasConflict) ctx.dismissedConflict = false;
  if (ctx.migration && !ctx.wasMigration) ctx.dismissedMigration = false;
  ctx.wasConflict = ctx.conflict;
  ctx.wasMigration = ctx.migration;
  renderNotices();
  for (const id of ['sync', 'upload', 'download', 'reload-cloud', 'overwrite', 'migrate', 'skip-migration', 'back-dashboard']) $(id).disabled = !!ctx.busy || navigating;
}
function closeContext() {
  if (current?.ready) {
    clearTimeout(current.timer);
    try { capture(current); saveMeta(current); } catch { /* Reported by the operation that failed. */ }
  }
  current = null;
  generation++;
  removeFrame();
  statusPending = false;
  renderNotices();
}
function reportStorage(error) {
  status(`Local storage is unavailable or full: ${message(error)}. Keep this page open and free space; changes may not be durable.`, 'error');
}
function setDirty(ctx) {
  ctx.dirty = true;
  try { saveMeta(ctx); } catch (error) { reportStorage(error); return false; }
  if (!ctx.conflict && !ctx.migration) {
    if (ctx.busy) ctx.resync = true;
    else schedule(ctx);
  }
  return true;
}
function finish(ctx) {
  if (!active(ctx)) return;
  ctx.busy = false;
  controls(ctx);
  if (ctx.resync && !ctx.conflict && !ctx.migration) schedule(ctx);
  ctx.resync = false;
}
function schedule(ctx) {
  clearTimeout(ctx.timer);
  ctx.timer = setTimeout(() => sync(ctx), 800);
}
async function fetchCloud(ctx) {
  const { data, error } = await client.from('user_data').select('content,revision').eq('user_id', ctx.userId).eq('title', ctx.exam.title).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  if (!validRevision(data.revision)) throw new Error('Cloud revision is invalid or exhausted.');
  return { revision: data.revision, content: validateSnapshot(ctx, data.content) };
}
// Replacements only touch the account namespace. Roll back if local storage rejects a write.
function replaceSnapshot(ctx, data) {
  const previous = snapshot(ctx);
  try {
    for (const key of ctx.exam.keys) {
      if (data[key] === null) localStorage.removeItem(ctx.prefix + key);
      else localStorage.setItem(ctx.prefix + key, data[key]);
    }
  } catch (error) {
    for (const key of ctx.exam.keys) {
      try { if (previous[key] === null) localStorage.removeItem(ctx.prefix + key); else localStorage.setItem(ctx.prefix + key, previous[key]); } catch { /* Best effort only. */ }
    }
    throw error;
  }
}
function emptySnapshot(ctx) { return Object.fromEntries(ctx.exam.keys.map(key => [key, null])); }
function markConflict(ctx, text = 'Cloud data changed elsewhere. Saving is paused until you choose a version.') {
  ctx.conflict = true;
  ctx.dirty = true;
  clearTimeout(ctx.timer);
  try { saveMeta(ctx); } catch (error) { reportStorage(error); controls(ctx); return; }
  controls(ctx);
  status(text, 'error');
}
// Read the actual curriculum without executing tracker source; its IDs define what
// the tracker counts, including old or malformed saved checkmarks that it ignores.
async function taskIds(exam) {
  const response = await fetch(`./${exam.code}/tracker/`);
  if (!response.ok) throw new Error(`Tracker curriculum unavailable (${response.status}).`);
  const html = await response.text();
  const matches = [...html.matchAll(/\bconst CURRICULUM = (\[[\s\S]*?\n\]);/g)];
  if (matches.length !== 1) throw new Error('Tracker curriculum could not be read.');
  const days = JSON.parse(matches[0][1]);
  if (!Array.isArray(days) || days.some(day => !Number.isInteger(day.d) || !Array.isArray(day.tasks))) throw new Error('Invalid tracker curriculum.');
  const ids = days.flatMap(day => day.tasks.map((_, i) => `${day.d}-${i}`));
  if (ids.length !== TOTALS[exam.code] || new Set(ids).size !== ids.length) throw new Error('Curriculum total changed; rebuild or update the dashboard.');
  return ids;
}
function progress(ctx, data, ids) {
  const raw = data[ctx.exam.keys[0]];
  if (raw === null) return 0;
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid tracker progress.');
  const done = parsed.done;
  if (done == null) return 0;
  if (typeof done !== 'object' || Array.isArray(done)) throw new Error('Invalid tracker checkmarks.');
  return ids.reduce((count, id) => count + (done[id] ? 1 : 0), 0);
}
function showDashboard(user) {
  closeContext();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id)) {
    dashboard = null; show(null); status('The account ID is not a valid UUID. No tracker data was opened.', 'error'); return;
  }
  const view = { user, entries: new Map() };
  dashboard = view;
  $('account-email').textContent = user.email || user.id;
  $('account').hidden = false;
  show('dashboard');
  $('path-grid').replaceChildren();
  for (const code of EXAMS) {
    const exam = examInfo(code);
    const ctx = { userId: user.id, prefix: `coae-account:${user.id}:`, exam };
    const card = document.createElement('article');
    card.className = 'path-card';
    const label = document.createElement('p'); label.className = 'eyebrow'; label.textContent = 'STUDY PATH';
    const heading = document.createElement('h3'); heading.textContent = code.toUpperCase();
    const name = document.createElement('p'); name.className = 'path-name'; name.textContent = EXAM_NAMES[code];
    const state = document.createElement('p'); state.className = 'path-state'; state.textContent = 'Checking cloud and local progress…';
    const meter = document.createElement('progress'); meter.max = TOTALS[code]; meter.value = 0; meter.hidden = true; meter.setAttribute('aria-label', `${code.toUpperCase()} completed tasks`);
    const detail = document.createElement('p'); detail.className = 'path-detail'; detail.textContent = `— / ${TOTALS[code]} tasks`;
    const button = document.createElement('button'); button.className = 'button path-button'; button.type = 'button'; button.disabled = true; button.textContent = 'Loading…';
    button.addEventListener('click', () => {
      if (dashboard !== view || navigating || button.disabled) return;
      const id = beginNavigation(); button.disabled = true;
      loadAccount(user, code).finally(() => endNavigation(id));
    });
    card.append(label, heading, name, state, meter, detail, button);
    $('path-grid').append(card);
    view.entries.set(code, { card, state, meter, detail, button });
    Promise.allSettled([fetchCloud(ctx), taskIds(exam)]).then(([cloudResult, idsResult]) => {
      if (dashboard !== view || current) return;
      if (cloudResult.status === 'rejected') {
        let localState = '';
        try {
          const local = snapshot(ctx), meta = readMeta(ctx);
          if (meta?.dirty || meta?.conflict || (meta && !same(ctx, local, meta.base)) || (!meta && exam.keys.some(key => local[key] !== null))) localState = 'Local draft retained · ';
          else if (meta || exam.keys.some(key => local[key] !== null)) localState = 'Local path retained · ';
        } catch { localState = 'Local state unavailable · '; }
        state.textContent = `${localState}Cloud unavailable: ${message(cloudResult.reason)}`;
        state.classList.add('path-error'); button.textContent = 'Refresh to retry'; return;
      }
      try {
        const cloud = cloudResult.value;
        const local = snapshot(ctx), meta = readMeta(ctx);
        const hasLocal = exam.keys.some(key => local[key] !== null);
        const draft = meta ? meta.dirty || meta.conflict || !same(ctx, local, meta.base) : hasLocal;
        const selected = !!cloud || !!meta || hasLocal;
        state.textContent = draft ? (cloud ? 'Selected · local draft' : 'Selected · local draft, not in cloud') : cloud ? 'Selected · cloud' : selected ? 'Local path · not in cloud' : 'New path';
        const data = draft || !cloud ? local : cloud.content;
        if (idsResult.status === 'rejected') throw idsResult.reason;
        const done = progress(ctx, data, idsResult.value);
        meter.value = done; meter.hidden = false;
        detail.textContent = `${done} / ${TOTALS[code]} tasks · ${Math.round(done / TOTALS[code] * 100)}%`;
        button.textContent = selected ? 'Open path' : 'Start path';
        button.disabled = false;
      } catch (error) {
        state.textContent = `Progress unavailable: ${message(error)}`;
        state.classList.add('path-error');
        // Never create a selection when the tracker or its curriculum is unavailable.
        const missingTracker = idsResult.status === 'rejected';
        button.textContent = missingTracker ? 'Refresh to retry' : 'Open path';
        button.disabled = missingTracker;
      }
    });
  }
  status('Choose a study path.');
}
async function loadAccount(user, code) {
  closeContext();
  dashboard = null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id)) {
    $('account').hidden = false;
    $('account-email').textContent = user.email || '';
    show(null);
    status('The account ID is not a valid UUID. No tracker data was opened.', 'error');
    return;
  }
  const ctx = { userId: user.id, prefix: `coae-account:${user.id}:`, exam: examInfo(code), generation, revision: null, dirty: false, conflict: false, migration: false, busy: false, ready: false, resync: false, conflictVersion: 0, timer: null };
  ctx.base = emptySnapshot(ctx);
  current = ctx;
  $('account-email').textContent = user.email || user.id;
  $('account').hidden = false;
  show(null);
  status('Loading your account data…');
  try {
    const meta = readMeta(ctx);
    const local = snapshot(ctx);
    const cloud = await fetchCloud(ctx);
    if (!active(ctx)) return;
    // Re-read local state after the network request: another tab may have edited it.
    const latestMeta = readMeta(ctx);
    const latest = snapshot(ctx);
    const effectiveMeta = latestMeta || meta;
    const hasLocal = ctx.exam.keys.some(key => latest[key] !== null);
    if (effectiveMeta) {
      ctx.revision = effectiveMeta.revision;
      ctx.base = effectiveMeta.base;
      ctx.dirty = effectiveMeta.dirty || !same(ctx, latest, effectiveMeta.base);
      ctx.conflict = effectiveMeta.conflict;
      // An absent row after a previously observed revision may be a deletion or
      // a restrictive SELECT policy. Preserve the local copy until resolved.
      if (!cloud && ctx.revision !== null) { ctx.dirty = true; ctx.conflict = true; }
      if (ctx.dirty && ((cloud?.revision ?? null) !== ctx.revision || (cloud && !same(ctx, cloud.content, ctx.base)))) ctx.conflict = true;
      if (!ctx.dirty && !ctx.conflict) {
        replaceSnapshot(ctx, cloud?.content || emptySnapshot(ctx));
        ctx.revision = cloud?.revision ?? null;
        ctx.base = cloud?.content || emptySnapshot(ctx);
        ctx.migration = !cloud && ctx.exam.keys.some(key => localStorage.getItem(key) !== null);
      }
    } else if (hasLocal || !same(ctx, local, latest)) {
      ctx.dirty = true;
      ctx.conflict = !!cloud;
    } else {
      replaceSnapshot(ctx, cloud?.content || emptySnapshot(ctx));
      ctx.revision = cloud?.revision ?? null;
      ctx.base = cloud?.content || emptySnapshot(ctx);
      ctx.migration = !cloud && ctx.exam.keys.some(key => localStorage.getItem(key) !== null);
    }
    ctx.selectionPending = !cloud && ctx.revision === null;
    if (ctx.selectionPending && !ctx.migration && !ctx.conflict) ctx.dirty = true;
    saveMeta(ctx);
    ctx.ready = true;
    show('workspace');
    $('workspace-title').textContent = `${ctx.exam.code.toUpperCase()} study tracker`;
    $('backup-note').hidden = ctx.exam.code === 'coae';
    controls(ctx);
    openFrame(ctx);
    if (ctx.conflict) status('A local draft and cloud data need your attention. Saving is paused.', 'error');
    else if (ctx.migration) status('Choose whether to import unscoped local data before opening the tracker.');
    else if (ctx.dirty) { status('Local draft recovered; waiting to sync.'); schedule(ctx); }
    else status('Account data loaded and up to date.', 'success');
  } catch (error) {
    if (!active(ctx)) return;
    show('retry-panel');
    status(`Could not safely load account data: ${message(error)}`, 'error');
  }
}
async function writeSnapshot(ctx, data, expected) {
  if (expected === null) {
    const { error } = await client.from('user_data').insert({ user_id: ctx.userId, title: ctx.exam.title, content: data, revision: 0 }).select('revision').single();
    if (error) { if (error.code === '23505') return null; throw error; }
    return 0;
  }
  if (!validRevision(expected + 1)) throw new Error('Cloud revision limit reached.');
  const { data: row, error } = await client.from('user_data').update({ content: data, revision: expected + 1 }).eq('user_id', ctx.userId).eq('title', ctx.exam.title).eq('revision', expected).select('revision').maybeSingle();
  if (error) throw error;
  return row ? expected + 1 : null;
}
async function sync(ctx, overwrite = false) {
  if (!active(ctx) || ctx.busy || ctx.migration || (ctx.conflict && !overwrite)) return;
  try { capture(ctx); saveMeta(ctx); } catch (error) { reportStorage(error); return; }
  if (!ctx.dirty && !overwrite) { status('Everything is up to date.', 'success'); return; }
  ctx.busy = true; controls(ctx);
  clearTimeout(ctx.timer);
  status(overwrite ? 'Checking latest cloud revision before overwrite…' : 'Saving changes…');
  try {
    let expected = ctx.revision;
    if (overwrite) {
      const cloud = await fetchCloud(ctx);
      if (!active(ctx)) return;
      expected = cloud?.revision ?? null;
    }
    const conflictVersion = ctx.conflictVersion;
    const data = capture(ctx);
    const revision = await writeSnapshot(ctx, data, expected);
    if (!active(ctx)) return;
    if (revision === null) { markConflict(ctx); return; }
    // Do not clear a conflict raised by another tab while this write was in flight.
    if ((ctx.conflict && !overwrite) || ctx.conflictVersion !== conflictVersion) { markConflict(ctx); return; }
    ctx.revision = revision;
    ctx.base = data;
    ctx.conflict = false;
    ctx.selectionPending = false;
    ctx.dirty = !same(ctx, snapshot(ctx), data);
    saveMeta(ctx);
    if (ctx.dirty) { status('Saved; newer local changes are waiting to sync.'); schedule(ctx); }
    else status('All changes synced.', 'success');
  } catch (error) {
    if (active(ctx)) status(`Save failed or could not be confirmed: ${message(error)}. Your local draft is retained; retry sync.`, 'error');
  } finally { finish(ctx); }
}
async function reloadCloud(ctx) {
  if (!active(ctx) || ctx.busy || !ctx.conflict || !confirm('Discard this account’s local draft and replace it with the latest cloud data?')) return;
  ctx.busy = true; controls(ctx);
  try {
    const localAtConfirmation = snapshot(ctx);
    const conflictVersion = ctx.conflictVersion;
    const cloud = await fetchCloud(ctx);
    if (!active(ctx)) return;
    if (!same(ctx, localAtConfirmation, snapshot(ctx)) || conflictVersion !== ctx.conflictVersion) throw new Error('Local data changed while loading. Review the draft and try again.');
    removeFrame();
    replaceSnapshot(ctx, cloud?.content || emptySnapshot(ctx));
    ctx.revision = cloud?.revision ?? null;
    ctx.base = cloud?.content || emptySnapshot(ctx);
    ctx.selectionPending = !cloud;
    ctx.dirty = !cloud; ctx.conflict = false;
    saveMeta(ctx);
    if (ctx.dirty) ctx.resync = true;
    openFrame(ctx);
    status('Latest cloud data loaded.', 'success');
  } catch (error) { if (active(ctx)) { ctx.conflict = true; ctx.dirty = true; openFrame(ctx); status(`Cloud reload failed: ${message(error)}. Saving remains paused.`, 'error'); } }
  finally { finish(ctx); }
}
async function backup(ctx, upload) {
  if (!active(ctx) || ctx.busy || ctx.migration) return;
  ctx.busy = true; controls(ctx);
  try {
    const path = ctx.exam.code === 'coae' ? `${ctx.userId}/backup.json` : `${ctx.userId}/${ctx.exam.code}/backup.json`;
    if (upload) {
      const data = capture(ctx);
      if (ctx.dirty) saveMeta(ctx);
      const body = new Blob([JSON.stringify({ format: `${ctx.exam.code}-tracker-backup-v1`, content: data })], { type: 'application/json' });
      const { error } = await client.storage.from(BUCKET).upload(path, body, { contentType: 'application/json', upsert: true });
      if (error) throw error;
      if (active(ctx)) status('Current local snapshot uploaded to your private backup.', 'success');
    } else {
      const { data, error } = await client.storage.from(BUCKET).download(path);
      if (error) throw error;
      const parsed = JSON.parse(await data.text());
      if (!active(ctx)) return;
      if (!parsed || parsed.format !== `${ctx.exam.code}-tracker-backup-v1`) throw new Error('Unrecognized backup format for this path.');
      const content = validateSnapshot(ctx, parsed.content);
      if (!confirm('Replace this account’s local tracker data with the cloud backup? This creates an unsynced draft.')) return;
      removeFrame();
      replaceSnapshot(ctx, content);
      if (!setDirty(ctx)) throw new Error('Could not persist the local draft metadata.');
      openFrame(ctx);
      status(ctx.conflict ? 'Backup imported as a local draft; resolve the cloud conflict before saving.' : 'Backup imported as a local draft; syncing shortly.');
    }
  } catch (error) { if (active(ctx)) { if (!upload) openFrame(ctx); status(`Backup ${upload ? 'upload' : 'import'} failed: ${message(error)}`, 'error'); } }
  finally { finish(ctx); }
}

window.addEventListener('storage', event => {
  const ctx = current;
  if (!ctx || !ctx.ready || event.storageArea !== localStorage || !active(ctx)) return;
  if (event.key === ctx.prefix + ctx.exam.meta) {
    // Another wrapper tab is managing this account. Never silently clear its or our draft.
    ctx.conflict = true; ctx.dirty = true; ctx.conflictVersion++;
    clearTimeout(ctx.timer);
    try {
      const shared = readMeta(ctx);
      if (shared && (!shared.dirty || !shared.conflict)) {
        shared.dirty = true; shared.conflict = true;
        localStorage.setItem(ctx.prefix + ctx.exam.meta, JSON.stringify(shared));
      }
    } catch (error) { reportStorage(error); }
    controls(ctx);
    status('Another tab changed this account’s sync state. Saving is paused; choose a version.', 'error');
  } else if (event.key === null || ctx.exam.keys.some(key => event.key === ctx.prefix + key)) {
    if (setDirty(ctx)) status(ctx.conflict ? 'Local data changed; resolve the conflict before syncing.' : 'Local changes pending sync.');
  }
});
window.addEventListener('beforeunload', event => {
  if (!current?.ready) return;
  try { capture(current); saveMeta(current); } catch { current.dirty = true; }
  if (current.dirty || current.busy || current.conflict || current.migration) { event.preventDefault(); event.returnValue = ''; }
});

$('sync').addEventListener('click', () => current && sync(current));
$('dismiss-status').addEventListener('click', () => { statusPending = false; renderNotices(); });
for (const type of ['conflict', 'migration']) {
  $('dismiss-' + type).addEventListener('click', () => {
    if (!current) return;
    current[type === 'conflict' ? 'dismissedConflict' : 'dismissedMigration'] = true;
    renderNotices();
    $('notice-toggle').focus();
  });
}
$('notice-toggle').addEventListener('click', () => {
  if (!current) return;
  if (current.conflict) current.dismissedConflict = false;
  else if (current.migration) current.dismissedMigration = false;
  renderNotices();
  $(current.conflict ? 'dismiss-conflict' : 'dismiss-migration').focus();
});
$('overwrite').addEventListener('click', () => { if (current && confirm('Overwrite the latest cloud version with this account’s local draft?')) sync(current, true); });
$('reload-cloud').addEventListener('click', () => current && reloadCloud(current));
$('upload').addEventListener('click', () => current && backup(current, true));
$('download').addEventListener('click', () => current && backup(current, false));
$('migrate').addEventListener('click', () => {
  const ctx = current;
  if (!ctx || !ctx.migration || ctx.busy) return;
  try {
    replaceSnapshot(ctx, snapshot(ctx, ''));
    ctx.migration = false;
    if (!setDirty(ctx)) throw new Error('Could not persist the local draft metadata.');
    controls(ctx); openFrame(ctx);
    status('Legacy data copied into this account as a local draft.');
  } catch (error) { reportStorage(error); }
});
$('skip-migration').addEventListener('click', () => {
  const ctx = current;
  if (!ctx || !ctx.migration || ctx.busy) return;
  ctx.migration = false;
  if (ctx.selectionPending && !setDirty(ctx)) return;
  controls(ctx); openFrame(ctx);
  status('Tracker opened without importing legacy data.');
});
$('retry-load').addEventListener('click', () => { if (current && !navigating) { const ctx = current, id = beginNavigation(); loadAccount({ id: ctx.userId, email: $('account-email').textContent }, ctx.exam.code).finally(() => endNavigation(id)); } });
$('retry-dashboard').addEventListener('click', () => { if (current && !current.ready && !navigating) showDashboard({ id: current.userId, email: $('account-email').textContent }); });
$('refresh-paths').addEventListener('click', () => { if (dashboard && !navigating && !authBusy) showDashboard(dashboard.user); });
$('back-dashboard').addEventListener('click', async () => {
  const ctx = current;
  if (!ctx || !active(ctx) || navigating) return;
  if (ctx.busy || ctx.conflict || ctx.migration) { status('Finish the cloud operation or resolve the outstanding choice before changing paths.', 'error'); return; }
  const id = beginNavigation();
  $('frame-container').inert = true;
  controls(ctx);
  try {
    capture(ctx); saveMeta(ctx);
    if (ctx.dirty) await sync(ctx);
    if (!active(ctx)) return;
    capture(ctx); saveMeta(ctx);
    if (ctx.busy || ctx.dirty || ctx.conflict || ctx.migration) {
      status('Path not changed. Save the retained draft and resolve any sync issue first.', 'error'); return;
    }
    const user = { id: ctx.userId, email: $('account-email').textContent };
    showDashboard(user);
    $('dashboard-title').focus();
  } catch (error) { if (active(ctx)) reportStorage(error); }
  finally { endNavigation(id); }
});

async function authAction(action) {
  if (!client || authBusy) return;
  authBusy = true;
  try {
    const epoch = authEpoch;
    const email = $('email').value.trim(), password = $('password').value;
    if (!email || (action !== 'reset' && !password)) throw new Error('Enter your email' + (action === 'reset' ? '.' : ' and password.'));
    let result;
    if (action === 'signin') result = await client.auth.signInWithPassword({ email, password });
    if (action === 'signup') result = await client.auth.signUp({ email, password, options: { emailRedirectTo: new URL('./', location.href).href } });
    if (action === 'reset') result = await client.auth.resetPasswordForEmail(email, { redirectTo: new URL('./', location.href).href });
    if (result.error) throw result.error;
    $('password').value = '';
    if (action === 'reset' && epoch === authEpoch) status('If this email is registered, check it for a password reset link.', 'success');
    if (action === 'signup' && epoch === authEpoch && !result.data?.session && !current && !dashboard && !recovery) status('If signup is enabled, check your email for a confirmation link, then sign in.', 'success');
  } catch (error) { if (!current && !dashboard && !recovery) status(`Authentication: ${message(error)}`, 'error'); }
  finally { authBusy = false; }
}
$('auth-form').addEventListener('submit', event => { event.preventDefault(); authAction('signin'); });
$('signup').addEventListener('click', () => authAction('signup'));
$('reset').addEventListener('click', () => authAction('reset'));
$('sign-out').addEventListener('click', async () => {
  if (!client || authBusy || navigating) return;
  const ctx = current;
  const startEpoch = authEpoch;
  if (ctx?.busy) { status('Please wait for the current cloud operation to finish before signing out.'); return; }
  authBusy = true;
  $('sign-out').disabled = true;
  $('workspace').inert = true;
  $('dashboard').inert = true;
  try {
    if (ctx?.ready) { capture(ctx); saveMeta(ctx); }
    if (ctx && (ctx.dirty || ctx.conflict) && !confirm('You have unsynced changes. Sign out anyway? The local draft remains on this device.')) return;
    clearTimeout(ctx?.timer);
    status('Signing out…');
    const { error } = await client.auth.signOut({ scope: 'local' });
    if (error && ((ctx && active(ctx)) || (!ctx && authEpoch === startEpoch))) throw error;
    // SIGNED_OUT normally closes the context; also handle clients that omit the event.
    if ((ctx && current === ctx) || (!ctx && !current && authEpoch === startEpoch)) {
      recovery = false; recoveryUserId = null;
      closeContext(); dashboard = null; $('account').hidden = true; show('auth-panel');
    }
    if (!current && !dashboard && !recovery) status(error ? 'Signed out locally; server session revocation could not be confirmed.' : 'Signed out. Sign in to open your tracker.');
  } catch (error) { if ((ctx && active(ctx)) || (!ctx && authEpoch === startEpoch)) status(`Could not sign out safely: ${message(error)}`, 'error'); }
  finally {
    $('workspace').inert = false;
    $('dashboard').inert = false;
    $('sign-out').disabled = false;
    authBusy = false;
    if (ctx && active(ctx) && ctx.dirty && !ctx.conflict && !ctx.migration && !ctx.busy) schedule(ctx);
  }
});
$('recovery-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!client || authBusy) return;
  authBusy = true;
  const ticket = recoveryGeneration;
  try {
    const { data, error } = await client.auth.updateUser({ password: $('new-password').value });
    if (error) throw error;
    // USER_UPDATED can fire during updateUser; a different account or sign-out must win.
    if (!recovery || ticket !== recoveryGeneration || data.user?.id !== recoveryUserId) return;
    $('new-password').value = '';
    recovery = false;
    if (data.user) showDashboard(data.user);
    else status('Password updated. Sign in to continue.', 'success');
  } catch (error) { if (recovery && ticket === recoveryGeneration) status(`Password update failed: ${message(error)}`, 'error'); }
  finally { authBusy = false; }
});

async function start() {
  if (!validConfig()) {
    show(null);
    status('Supabase is not configured. Set the public HTTPS project URL and public anon/publishable key in auth/config.js. No authentication request was made.', 'error');
    return;
  }
  try {
    // Dynamic import ensures no external request is made while configuration is missing.
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.8/+esm');
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    client.auth.onAuthStateChange((event, session) => {
      const epoch = ++authEpoch;
      if (event === 'PASSWORD_RECOVERY') { recoveryGeneration++; recovery = true; recoveryUserId = session?.user?.id || null; }
      else if (!session?.user || (recovery && session.user.id !== recoveryUserId)) { if (recovery) recoveryGeneration++; recovery = false; recoveryUserId = null; }
      // Invalidate in-flight work immediately, before the deferred UI callback.
      if (event === 'PASSWORD_RECOVERY' || !session?.user || (current && current.userId !== session.user.id) || (dashboard && dashboard.user.id !== session.user.id)) { cancelNavigation(); closeContext(); dashboard = null; }
      // Avoid calling Supabase synchronously inside its auth callback.
      setTimeout(() => {
        if (epoch !== authEpoch) return;
        if (recovery && session?.user) {
          $('account').hidden = false;
          $('account-email').textContent = session?.user?.email || '';
          show('recovery-panel'); status('Enter a new password.'); return;
        }
        if (!session?.user) {
          $('account').hidden = true;
          show('auth-panel'); status('Sign in to open your tracker.'); return;
        }
        if (current?.userId === session.user.id || dashboard?.user.id === session.user.id) return;
        showDashboard(session.user);
      }, 0);
    });
  } catch (error) { show(null); status(`Could not initialize Supabase: ${message(error)}`, 'error'); }
}
start();