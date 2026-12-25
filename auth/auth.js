import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const KEYS = ['coae_tracker_v2', 'coae_practice_v1', 'coae_cost_v1', 'COAE_resources_open', 'COAE_resources_tab'];
const TITLE = 'coae-tracker-v1';
const BUCKET = 'tracker-backups';
const META = 'sync-meta-v1';
const $ = id => document.getElementById(id);
const panels = ['auth-panel', 'recovery-panel', 'workspace', 'retry-panel'];
let client, current = null, generation = 0, authEpoch = 0, recovery = false, recoveryUserId = null, authBusy = false;
let statusPending = false, statusTimer;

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
function snapshot(prefix) { return Object.fromEntries(KEYS.map(key => [key, localStorage.getItem(prefix + key)])); }
function same(a, b) { return !!a && !!b && KEYS.every(key => a[key] === b[key]); }
function validateSnapshot(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== KEYS.length || !KEYS.every(key => Object.hasOwn(value, key) && (value[key] === null || typeof value[key] === 'string'))) {
    throw new Error('Invalid snapshot: expected all five tracker keys with string or null values.');
  }
  return Object.fromEntries(KEYS.map(key => [key, value[key]]));
}
function validRevision(n) { return Number.isSafeInteger(n) && n >= 0 && n < 2147483647; }
function readMeta(prefix) {
  const raw = localStorage.getItem(prefix + META);
  if (raw === null) return null;
  const meta = JSON.parse(raw);
  if (!meta || meta.version !== 1 || typeof meta.dirty !== 'boolean' || typeof meta.conflict !== 'boolean' || !(meta.revision === null || validRevision(meta.revision))) throw new Error('Invalid local sync metadata; local data has not been changed.');
  validateSnapshot(meta.base);
  return meta;
}
function saveMeta(ctx) {
  localStorage.setItem(ctx.prefix + META, JSON.stringify({ version: 1, revision: ctx.revision, base: ctx.base, dirty: ctx.dirty, conflict: ctx.conflict }));
}
function capture(ctx) {
  const data = snapshot(ctx.prefix);
  if (!same(data, ctx.base)) ctx.dirty = true;
  return data;
}
function removeFrame() { $('frame-container').replaceChildren(); }
function openFrame(ctx) {
  if (!active(ctx) || ctx.migration) return;
  removeFrame();
  const frame = document.createElement('iframe');
  frame.name = `coae-account:${ctx.userId}`;
  frame.title = 'COAE study tracker';
  frame.src = './coae/tracker/';
  $('frame-container').append(frame);
}
function controls(ctx) {
  if (!active(ctx)) return;
  if (ctx.conflict && !ctx.wasConflict) ctx.dismissedConflict = false;
  if (ctx.migration && !ctx.wasMigration) ctx.dismissedMigration = false;
  ctx.wasConflict = ctx.conflict;
  ctx.wasMigration = ctx.migration;
  renderNotices();
  for (const id of ['sync', 'upload', 'download', 'reload-cloud', 'overwrite', 'migrate', 'skip-migration']) $(id).disabled = !!ctx.busy;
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
  const { data, error } = await client.from('user_data').select('content,revision').eq('user_id', ctx.userId).eq('title', TITLE).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  if (!validRevision(data.revision)) throw new Error('Cloud revision is invalid or exhausted.');
  return { revision: data.revision, content: validateSnapshot(data.content) };
}
// Replacements only touch the account namespace. Roll back if local storage rejects a write.
function replaceSnapshot(ctx, data) {
  const previous = snapshot(ctx.prefix);
  try {
    for (const key of KEYS) {
      if (data[key] === null) localStorage.removeItem(ctx.prefix + key);
      else localStorage.setItem(ctx.prefix + key, data[key]);
    }
  } catch (error) {
    for (const key of KEYS) {
      try { if (previous[key] === null) localStorage.removeItem(ctx.prefix + key); else localStorage.setItem(ctx.prefix + key, previous[key]); } catch { /* Best effort only. */ }
    }
    throw error;
  }
}
function emptySnapshot() { return Object.fromEntries(KEYS.map(key => [key, null])); }
function markConflict(ctx, text = 'Cloud data changed elsewhere. Saving is paused until you choose a version.') {
  ctx.conflict = true;
  ctx.dirty = true;
  clearTimeout(ctx.timer);
  try { saveMeta(ctx); } catch (error) { reportStorage(error); controls(ctx); return; }
  controls(ctx);
  status(text, 'error');
}
async function loadAccount(user) {
  closeContext();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id)) {
    $('account').hidden = false;
    $('account-email').textContent = user.email || '';
    show(null);
    status('The account ID is not a valid UUID. No tracker data was opened.', 'error');
    return;
  }
  const ctx = { userId: user.id, prefix: `coae-account:${user.id}:`, generation, revision: null, base: emptySnapshot(), dirty: false, conflict: false, migration: false, busy: false, ready: false, resync: false, conflictVersion: 0, timer: null };
  current = ctx;
  $('account-email').textContent = user.email || user.id;
  $('account').hidden = false;
  show(null);
  status('Loading your account data…');
  try {
    const meta = readMeta(ctx.prefix);
    const local = snapshot(ctx.prefix);
    const cloud = await fetchCloud(ctx);
    if (!active(ctx)) return;
    // Re-read local state after the network request: another tab may have edited it.
    const latestMeta = readMeta(ctx.prefix);
    const latest = snapshot(ctx.prefix);
    const effectiveMeta = latestMeta || meta;
    const hasLocal = KEYS.some(key => latest[key] !== null);
    if (effectiveMeta) {
      ctx.revision = effectiveMeta.revision;
      ctx.base = effectiveMeta.base;
      ctx.dirty = effectiveMeta.dirty || !same(latest, effectiveMeta.base);
      ctx.conflict = effectiveMeta.conflict;
      // An absent row after a previously observed revision may be a deletion or
      // a restrictive SELECT policy. Preserve the local copy until resolved.
      if (!cloud && ctx.revision !== null) { ctx.dirty = true; ctx.conflict = true; }
      if (ctx.dirty && ((cloud?.revision ?? null) !== ctx.revision || (cloud && !same(cloud.content, ctx.base)))) ctx.conflict = true;
      if (!ctx.dirty && !ctx.conflict) {
        replaceSnapshot(ctx, cloud?.content || emptySnapshot());
        ctx.revision = cloud?.revision ?? null;
        ctx.base = cloud?.content || emptySnapshot();
        ctx.migration = !cloud && KEYS.some(key => localStorage.getItem(key) !== null);
      }
    } else if (hasLocal || !same(local, latest)) {
      ctx.dirty = true;
      ctx.conflict = !!cloud;
    } else {
      replaceSnapshot(ctx, cloud?.content || emptySnapshot());
      ctx.revision = cloud?.revision ?? null;
      ctx.base = cloud?.content || emptySnapshot();
      ctx.migration = !cloud && KEYS.some(key => localStorage.getItem(key) !== null);
    }
    saveMeta(ctx);
    ctx.ready = true;
    show('workspace');
    controls(ctx);
    openFrame(ctx);
    if (ctx.conflict) status('A local draft and cloud data need your attention. Saving is paused.', 'error');
    else if (ctx.migration) status('Choose whether to import unscoped local data before opening the tracker.');
    else if (ctx.dirty) { status('Local draft recovered; waiting to sync.'); schedule(ctx); }
    else status(cloud ? 'Account data loaded and up to date.' : 'No cloud data yet. Changes will sync when you edit.', 'success');
  } catch (error) {
    if (!active(ctx)) return;
    show('retry-panel');
    status(`Could not safely load account data: ${message(error)}`, 'error');
  }
}
async function writeSnapshot(ctx, data, expected) {
  if (expected === null) {
    const { error } = await client.from('user_data').insert({ user_id: ctx.userId, title: TITLE, content: data, revision: 0 }).select('revision').single();
    if (error) { if (error.code === '23505') return null; throw error; }
    return 0;
  }
  if (!validRevision(expected + 1)) throw new Error('Cloud revision limit reached.');
  const { data: row, error } = await client.from('user_data').update({ content: data, revision: expected + 1 }).eq('user_id', ctx.userId).eq('title', TITLE).eq('revision', expected).select('revision').maybeSingle();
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
    ctx.dirty = !same(snapshot(ctx.prefix), data);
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
    const localAtConfirmation = snapshot(ctx.prefix);
    const conflictVersion = ctx.conflictVersion;
    const cloud = await fetchCloud(ctx);
    if (!active(ctx)) return;
    if (!same(localAtConfirmation, snapshot(ctx.prefix)) || conflictVersion !== ctx.conflictVersion) throw new Error('Local data changed while loading. Review the draft and try again.');
    removeFrame();
    replaceSnapshot(ctx, cloud?.content || emptySnapshot());
    ctx.revision = cloud?.revision ?? null;
    ctx.base = cloud?.content || emptySnapshot();
    ctx.dirty = false; ctx.conflict = false;
    saveMeta(ctx);
    openFrame(ctx);
    status('Latest cloud data loaded.', 'success');
  } catch (error) { if (active(ctx)) { ctx.conflict = true; ctx.dirty = true; openFrame(ctx); status(`Cloud reload failed: ${message(error)}. Saving remains paused.`, 'error'); } }
  finally { finish(ctx); }
}
async function backup(ctx, upload) {
  if (!active(ctx) || ctx.busy || ctx.migration) return;
  ctx.busy = true; controls(ctx);
  try {
    const path = `${ctx.userId}/backup.json`;
    if (upload) {
      const data = capture(ctx);
      if (ctx.dirty) saveMeta(ctx);
      const body = new Blob([JSON.stringify({ format: 'coae-tracker-backup-v1', content: data })], { type: 'application/json' });
      const { error } = await client.storage.from(BUCKET).upload(path, body, { contentType: 'application/json', upsert: true });
      if (error) throw error;
      if (active(ctx)) status('Current local snapshot uploaded to your private backup.', 'success');
    } else {
      const { data, error } = await client.storage.from(BUCKET).download(path);
      if (error) throw error;
      const parsed = JSON.parse(await data.text());
      if (!active(ctx)) return;
      if (!parsed || parsed.format !== 'coae-tracker-backup-v1') throw new Error('Unrecognized backup format.');
      const content = validateSnapshot(parsed.content);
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
  if (event.key === ctx.prefix + META) {
    // Another wrapper tab is managing this account. Never silently clear its or our draft.
    ctx.conflict = true; ctx.dirty = true; ctx.conflictVersion++;
    clearTimeout(ctx.timer);
    try {
      const shared = readMeta(ctx.prefix);
      if (shared && (!shared.dirty || !shared.conflict)) {
        shared.dirty = true; shared.conflict = true;
        localStorage.setItem(ctx.prefix + META, JSON.stringify(shared));
      }
    } catch (error) { reportStorage(error); }
    controls(ctx);
    status('Another tab changed this account’s sync state. Saving is paused; choose a version.', 'error');
  } else if (event.key === null || KEYS.some(key => event.key === ctx.prefix + key)) {
    if (setDirty(ctx)) status(ctx.conflict ? 'Local data changed; resolve the conflict before syncing.' : 'Local changes pending sync.');
  }
});
window.addEventListener('beforeunload', event => {
  if (!current?.ready) return;
  try { capture(current); saveMeta(current); } catch { current.dirty = true; }
  if (current.dirty || current.busy || current.conflict) { event.preventDefault(); event.returnValue = ''; }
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
    replaceSnapshot(ctx, snapshot(''));
    ctx.migration = false;
    if (!setDirty(ctx)) throw new Error('Could not persist the local draft metadata.');
    controls(ctx); openFrame(ctx);
    status('Legacy data copied into this account as a local draft.');
  } catch (error) { reportStorage(error); }
});
$('skip-migration').addEventListener('click', () => {
  const ctx = current;
  if (!ctx || !ctx.migration || ctx.busy) return;
  ctx.migration = false; controls(ctx); openFrame(ctx);
  status('Tracker opened without importing legacy data.');
});
$('retry-load').addEventListener('click', () => { if (current) loadAccount({ id: current.userId, email: $('account-email').textContent }); });

async function authAction(action) {
  if (!client || authBusy) return;
  authBusy = true;
  try {
    const email = $('email').value.trim(), password = $('password').value;
    if (!email || (action !== 'reset' && !password)) throw new Error('Enter your email' + (action === 'reset' ? '.' : ' and password.'));
    let result;
    if (action === 'signin') result = await client.auth.signInWithPassword({ email, password });
    if (action === 'reset') result = await client.auth.resetPasswordForEmail(email, { redirectTo: new URL('./', location.href).href });
    if (result.error) throw result.error;
    $('password').value = '';
    if (action === 'reset') status('If this email is registered, check it for a password reset link.', 'success');
  } catch (error) { status(`Authentication: ${message(error)}`, 'error'); }
  finally { authBusy = false; }
}
$('auth-form').addEventListener('submit', event => { event.preventDefault(); authAction('signin'); });
$('reset').addEventListener('click', () => authAction('reset'));
$('sign-out').addEventListener('click', async () => {
  if (!client || authBusy) return;
  const ctx = current;
  const startEpoch = authEpoch;
  if (ctx?.busy) { status('Please wait for the current cloud operation to finish before signing out.'); return; }
  authBusy = true;
  $('sign-out').disabled = true;
  $('workspace').inert = true;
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
      closeContext(); $('account').hidden = true; show('auth-panel');
    }
    if (!current) status(error ? 'Signed out locally; server session revocation could not be confirmed.' : 'Signed out. Sign in to open your tracker.');
  } catch (error) { status(`Could not sign out safely: ${message(error)}`, 'error'); }
  finally {
    $('workspace').inert = false;
    $('sign-out').disabled = false;
    authBusy = false;
    if (ctx && active(ctx) && ctx.dirty && !ctx.conflict && !ctx.migration && !ctx.busy) schedule(ctx);
  }
});
$('recovery-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!client || authBusy) return;
  authBusy = true;
  try {
    const { data, error } = await client.auth.updateUser({ password: $('new-password').value });
    if (error) throw error;
    // USER_UPDATED can fire during updateUser; a different account or sign-out must win.
    if (!recovery || data.user?.id !== recoveryUserId) return;
    $('new-password').value = '';
    recovery = false;
    if (data.user) loadAccount(data.user);
    else status('Password updated. Sign in to continue.', 'success');
  } catch (error) { status(`Password update failed: ${message(error)}`, 'error'); }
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
      if (event === 'PASSWORD_RECOVERY') { recovery = true; recoveryUserId = session?.user?.id || null; }
      else if (!session?.user || (recovery && session.user.id !== recoveryUserId)) { recovery = false; recoveryUserId = null; }
      // Invalidate in-flight work immediately, before the deferred UI callback.
      if (event === 'PASSWORD_RECOVERY' || !session?.user || (current && current.userId !== session.user.id)) closeContext();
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
        if (current?.userId === session.user.id) return;
        loadAccount(session.user);
      }, 0);
    });
  } catch (error) { show(null); status(`Could not initialize Supabase: ${message(error)}`, 'error'); }
}
start();