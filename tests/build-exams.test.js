import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script, runInNewContext } from 'node:vm';
import { buildExams, EXAMS, transformExam } from '../scripts/build-exams.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const expected = { cape: 290, cdep: 324, cdsa: 212, cjca: 213, cpts: 444, cwee: 237, cwes: 231, cwpe: 163 };
const userA = '01234567-89ab-cdef-0123-456789abcdef';
const userB = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'exam-build-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const exam of EXAMS) {
    const target = join(dir, exam, 'tracker');
    await mkdir(target, { recursive: true });
    await writeFile(join(target, 'index.html'), await readFile(join(root, exam, 'tracker', 'index.html')));
  }
  return dir;
}

function program(html, exam) {
  const guard = html.match(/\/\/ Account isolation[\s\S]*?const ACCOUNT_PREFIX = window\.name \+ ':';/)?.[0];
  const declarations = [
    html.match(/const OPEN_KEY = ACCOUNT_PREFIX[^\n]+/),
    ...['PRACTICE_KEY', 'STORE_KEY', 'COST_KEY'].map(name => html.match(new RegExp(`const ${name} = ACCOUNT_PREFIX[^\\n]+`))),
  ];
  assert.ok(guard);
  assert.ok(declarations.every(Boolean));
  return `${guard}\nconst RL = {code: ${JSON.stringify(exam.toUpperCase())}};\n${declarations.map(m => m[0]).join('\n')}\n[STORE_KEY, PRACTICE_KEY, COST_KEY, OPEN_KEY, TAB_KEY]`;
}

function runKeys(code, name, framed = true) {
  let redirected;
  const window = { name, location: { href: 'https://example.test/base/cape/tracker/', replace: url => { redirected = url; } } };
  window.parent = framed ? {} : window;
  try { return { keys: runInNewContext(code, { window, URL }), redirected }; }
  catch (error) { return { error, redirected }; }
}

test('builds only the eight trackers and totals without touching sources or other staged files', async t => {
  const dir = await fixture(t);
  await mkdir(join(dir, '_site', 'auth'), { recursive: true });
  await writeFile(join(dir, '_site', 'auth', 'keep.txt'), 'keep');
  const before = Object.fromEntries(await Promise.all(EXAMS.map(async exam => [exam, await readFile(join(dir, exam, 'tracker', 'index.html'), 'utf8')])));
  assert.deepEqual(await buildExams(dir), expected);
  assert.deepEqual(JSON.parse(await readFile(join(dir, '_site', 'auth', 'exam-totals.json'), 'utf8')), expected);
  assert.equal(await readFile(join(dir, '_site', 'auth', 'keep.txt'), 'utf8'), 'keep');
  assert.deepEqual((await readdir(join(dir, '_site'))).sort(), ['auth', ...EXAMS].sort());

  for (const exam of EXAMS) {
    const source = before[exam];
    const output = await readFile(join(dir, '_site', exam, 'tracker', 'index.html'), 'utf8');
    assert.equal(await readFile(join(dir, exam, 'tracker', 'index.html'), 'utf8'), source);
    assert.deepEqual(await readdir(join(dir, '_site', exam, 'tracker')), ['index.html']);
    assert.equal(transformExam(source, exam).html, output);

    // The curriculum is JSON, and the tracker sums each master day's task array.
    const curriculum = JSON.parse(source.match(/const CURRICULUM = (\[[\s\S]*?\n\]);/)[1]);
    assert.equal(curriculum.flatMap(day => day.tasks).length, expected[exam]);
    for (const script of output.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(script[1]);

    // Apart from the guard and five key expressions, all tracker bytes are unchanged.
    let restored = output.replace(/\/\/ Account isolation[\s\S]*?const ACCOUNT_PREFIX = window\.name \+ ':';\n/, '');
    restored = restored.replaceAll('ACCOUNT_PREFIX + RL.code', 'RL.code');
    for (const suffix of ['tracker_v2', 'practice_v1', 'cost_v1']) {
      restored = restored.replace(`ACCOUNT_PREFIX + "${exam}_${suffix}"`, `"${exam}_${suffix}"`);
    }
    assert.equal(restored, source);
  }
  assert.deepEqual(await buildExams(dir), expected); // repeatable; no double prefixing
});

test('regenerates totals when a curriculum task is added', async t => {
  const dir = await fixture(t);
  const path = join(dir, 'cape', 'tracker', 'index.html');
  const source = await readFile(path, 'utf8');
  const changed = source.replace('"tasks": [', '"tasks": [\n      "A new task",');
  assert.notEqual(changed, source);
  await writeFile(path, changed);
  assert.equal((await buildExams(dir)).cape, expected.cape + 1);
  const manifest = JSON.parse(await readFile(join(dir, '_site', 'auth', 'exam-totals.json'), 'utf8'));
  assert.equal(manifest.cape, expected.cape + 1);
});

test('guard and all five exact keys isolate accounts, while unrelated keys remain untouched', async () => {
  const storage = new Map([['unrelated', 'preserved']]);
  for (const exam of EXAMS) {
    const source = await readFile(join(root, exam, 'tracker', 'index.html'), 'utf8');
    const code = program(transformExam(source, exam).html, exam);
    const a = runKeys(code, `coae-account:${userA}`).keys;
    const b = runKeys(code, `coae-account:${userB}`).keys;
    const raw = [`${exam}_tracker_v2`, `${exam}_practice_v1`, `${exam}_cost_v1`, `${exam.toUpperCase()}_resources_open`, `${exam.toUpperCase()}_resources_tab`];
    assert.deepEqual(Array.from(a), raw.map(key => `coae-account:${userA}:${key}`));
    assert.deepEqual(Array.from(b), raw.map(key => `coae-account:${userB}:${key}`));
    a.forEach((key, index) => storage.set(key, `A${index}`));
    b.forEach((key, index) => storage.set(key, `B${index}`));
    assert.deepEqual(a.map(key => storage.get(key)).join(','), 'A0,A1,A2,A3,A4');
    assert.deepEqual(b.map(key => storage.get(key)).join(','), 'B0,B1,B2,B3,B4');
    for (const key of raw) assert.equal(storage.has(key), false);

    for (const [name, framed] of [['', true], ['coae-account:not-a-uuid', true], [`coae-account:${userA}extra`, true], [`coae-account:${userA}`, false]]) {
      const result = runKeys(code, name, framed);
      assert.match(result.error.message, /authenticated workspace/);
      assert.equal(result.redirected, 'https://example.test/base/');
    }
    assert.ok(runKeys(code, `coae-account:${userA.toUpperCase()}`).keys);
  }
  assert.equal(storage.get('unrelated'), 'preserved');
});

test('rejects source drift before writing any output', async t => {
  const dir = await fixture(t);
  const path = join(dir, 'cwpe', 'tracker', 'index.html');
  const original = await readFile(path, 'utf8');
  const sentinel = join(dir, '_site', 'auth', 'exam-totals.json');
  await mkdir(dirname(sentinel), { recursive: true });
  await writeFile(sentinel, 'existing');
  for (const broken of [
    original.replace('const COST_KEY = "cwpe_cost_v1";', 'const COST_KEY = "unexpected";'),
    original.replace('const TOTAL_TASKS = CURRICULUM.reduce((s,d)=>s+d.tasks.length,0);', 'const TOTAL_TASKS = 42;'),
    original.replace('const CURRICULUM = [', 'const CURRICULUM = [ invalid,'),
    original.replace('const COST_KEY =', 'localStorage.clear();\nconst COST_KEY ='),
    original.replace('code: "CWPE"', 'code: "WRONG"'),
  ]) {
    assert.notEqual(broken, original);
    await writeFile(path, broken);
    await assert.rejects(buildExams(dir), /cwpe:/);
    assert.equal(await readFile(sentinel, 'utf8'), 'existing');
    assert.deepEqual(await readdir(join(dir, '_site')), ['auth']);
  }
  assert.throws(() => transformExam(original, '../cwpe'), /Unsupported exam/);
});