import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { buildCoaePages, transformCoaePage } from '../scripts/build-coae-pages.js';
import { buildExams, EXAMS } from '../scripts/build-exams.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const forbidden = /cnmoseman\.github\.io|github\.com\/cnmoseman\/htb-study-trackers|goatcounter|study[\s-]+kit/i;
const source = page => readFile(join(root, 'coae', page), 'utf8');

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'coae-pages-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await cp(join(root, 'coae'), join(dir, 'coae'), { recursive: true });
  await mkdir(join(dir, '_site'), { recursive: true });
  await cp(join(dir, 'coae'), join(dir, '_site', 'coae'), { recursive: true });
  return dir;
}

test('stages all auxiliary routes, preserving tracker and source; scripts parse', async t => {
  const dir = await fixture(t);
  const trackerPath = 'coae/tracker/index.html';
  const tracker = await readFile(join(dir, '_site', trackerPath));
  const pages = await buildCoaePages(dir);
  assert.equal(pages.length, 16);
  assert.ok(!pages.includes('tracker/index.html'));
  assert.deepEqual(await readFile(join(dir, '_site', trackerPath)), tracker);
  for (const page of pages) {
    const original = await source(page);
    assert.equal(await readFile(join(dir, 'coae', page), 'utf8'), original);
    const html = await readFile(join(dir, '_site', 'coae', page), 'utf8');
    assert.equal(html, transformCoaePage(original, page));
    assert.doesNotMatch(html, forbidden, page);
    assert.match(html, /<!doctype html>/i, page);
    assert.match(html, /<\/html>/i, page);
    for (const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      if (!/\bsrc\s*=/.test(script[1])) assert.doesNotThrow(() => new Script(script[2], { filename: page }), page);
    }
    if (page === 'passed/index.html' || page.startsWith('progress/')) {
      const target = page.startsWith('progress/') ? '../../../' : '../../';
      assert.match(html, new RegExp(`location\\.replace\\("${target.replaceAll('.', '\\.')}"\\)`));
      assert.ok(html.includes(`href="${target}"`));
      assert.equal(resolve(dirname(join(dir, '_site', 'coae', page)), target), join(dir, '_site'));
      assert.doesNotMatch(html, /og:image|twitter:image/i);
    }
  }
  const home = await readFile(join(dir, '_site/coae/index.html'), 'utf8');
  assert.match(home, /href="\.\.\/">Open workspace/);
  assert.doesNotMatch(home, /assets\/|\.\.\/picker\/|\.\.\/faq\/|passed\.js|coae_tracker_v2/);
  for (const name of ['notes', 'practice', 'resources']) {
    assert.ok(home.includes(`href="./${name}/"`));
    const html = await readFile(join(dir, `_site/coae/${name}/index.html`), 'utf8');
    assert.match(html, /href="\.\.\/">&larr; COAE RESOURCES/);
    assert.match(html, /href="\.\.\/\.\.\/">OPEN WORKSPACE/);
  }
  const practice = await readFile(join(dir, '_site/coae/practice/index.html'), 'utf8');
  assert.match(practice, /const PRACTICE = /);
  assert.match(practice, /id="exportBtn"/);
  assert.doesNotMatch(practice, /P\.issues/);
  const resources = await readFile(join(dir, '_site/coae/resources/index.html'), 'utf8');
  assert.match(resources, /const RL = /);
  const notes = await readFile(join(dir, '_site/coae/notes/index.html'), 'utf8');
  assert.match(notes, /Duplicate to Notion/);
  assert.doesNotMatch(notes, /href="\.\.\/\.\.\/vaults\//);
});

test('fails closed on unknown references, changed constructs and unknown routes', async () => {
  const home = await source('index.html');
  assert.throws(() => transformCoaePage(home + '<a href="https://cnmoseman.github.io/other">x</a>', 'index.html'), /Residual upstream/);
  assert.throws(() => transformCoaePage(home + '<script>var goatcounter = 1</script>', 'index.html'), /Residual upstream/);
  assert.throws(() => transformCoaePage(home + '<a href="https://cnmoseman&#46;github&#46;io">x</a>', 'index.html'), /Residual upstream/);
  assert.throws(() => transformCoaePage(home + '<script>let x="github.com\\x2fcnmoseman\\x2fhtb-study-trackers"</script>', 'index.html'), /Residual upstream/);
  assert.throws(() => transformCoaePage(home + '<p>Study&nbsp;Kit</p>', 'index.html'), /Residual upstream/);
  assert.throws(() => transformCoaePage(home.replace('page-view counter', 'different analytics'), 'index.html'), /analytics script/);
  assert.throws(() => transformCoaePage(home, 'new/index.html'), /Unrecognized/);
  assert.throws(() => transformCoaePage(home, 'tracker/index.html'), /Unrecognized/);
});

test('validates all inputs before changing staging', async t => {
  const dir = await fixture(t);
  const last = join(dir, 'coae/resources/index.html');
  await writeFile(last, (await readFile(last, 'utf8')) + '<a href="https://cnmoseman.github.io/new">x</a>');
  const staged = join(dir, '_site/coae/index.html');
  const before = await readFile(staged);
  await assert.rejects(buildCoaePages(dir), /Residual upstream/);
  assert.deepEqual(await readFile(staged), before);
  await writeFile(last, await source('resources/index.html'));
  await writeFile(join(dir, 'coae/unreviewed.html'), '<!DOCTYPE html>');
  await assert.rejects(buildCoaePages(dir), /Unrecognized/);
  assert.deepEqual(await readFile(staged), before);
  assert.ok((await readdir(join(dir, '_site/coae'))).includes('tracker'));
});

test('composes with exam build and refuses staged symlinks', async t => {
  const dir = await fixture(t);
  for (const exam of EXAMS) await cp(join(root, exam), join(dir, exam), { recursive: true });
  await buildExams(dir);
  const tracker = await readFile(join(dir, '_site/coae/tracker/index.html'));
  assert.doesNotMatch(tracker.toString(), forbidden);
  await buildCoaePages(dir);
  assert.deepEqual(await readFile(join(dir, '_site/coae/tracker/index.html')), tracker);
  const original = await readFile(join(dir, 'coae/notes/index.html'));
  const stagedNotes = join(dir, '_site/coae/notes/index.html');
  await rm(stagedNotes);
  await symlink(join(dir, 'coae/notes/index.html'), stagedNotes);
  await assert.rejects(buildCoaePages(dir), /Unsafe staging path/);
  assert.deepEqual(await readFile(join(dir, 'coae/notes/index.html')), original);
});