import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Run after the rest of the site has been staged, before publishing _site.
export const EXAMS = ['cape', 'cdep', 'cdsa', 'cjca', 'cpts', 'cwee', 'cwes', 'cwpe'];
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const GUARD = `// Account isolation is a convenience for shared browsers; Supabase RLS is the security boundary.
if (window.parent === window || !/^coae-account:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(window.name)) {
  window.location.replace(new URL('../../', window.location.href).href);
  throw new Error('Open the tracker from the authenticated workspace.');
}
const ACCOUNT_PREFIX = window.name + ':';
`;

function replaceOnce(text, before, after, label) {
  const first = text.indexOf(before);
  if (first < 0 || text.indexOf(before, first + before.length) !== -1) {
    throw new Error(`Expected exactly one ${label}`);
  }
  return text.slice(0, first) + after + text.slice(first + before.length);
}

// These sources embed the curriculum as JSON. Never execute arbitrary source code.
function curriculumTotal(html) {
  const matches = [...html.matchAll(/\bconst CURRICULUM = (\[[\s\S]*?\n\]);/g)];
  if (matches.length !== 1) throw new Error('Expected exactly one JSON curriculum');
  const days = JSON.parse(matches[0][1]);
  if (!Array.isArray(days) || !days.length || days.some(day =>
    !day || !Array.isArray(day.tasks) || day.tasks.some(task => typeof task !== 'string'))) {
    throw new Error('Invalid curriculum task arrays');
  }
  const formula = 'const TOTAL_TASKS = CURRICULUM.reduce((s,d)=>s+d.tasks.length,0);';
  replaceOnce(html, formula, formula, 'tracker task-total formula');
  return days.reduce((sum, day) => sum + day.tasks.length, 0);
}

function checkStorage(html) {
  // Fail rather than silently ship an unscoped key if the upstream storage code changes.
  const calls = [...html.matchAll(/\blocalStorage\.(getItem|setItem|removeItem)\(\s*([\w$]+)\s*[,)]/g)]
    .map(match => `${match[1]}:${match[2]}`).sort();
  const expected = ['getItem:k', 'getItem:PRACTICE_KEY', 'getItem:STORE_KEY', 'getItem:COST_KEY',
    'setItem:k', 'setItem:PRACTICE_KEY', 'setItem:STORE_KEY', 'setItem:COST_KEY',
    'removeItem:PRACTICE_KEY', 'removeItem:STORE_KEY'].sort();
  if ((html.match(/\blocalStorage\b/g) || []).length !== expected.length ||
      JSON.stringify(calls) !== JSON.stringify(expected)) {
    throw new Error('Unexpected localStorage usage; review isolation before building');
  }
}

export function transformExam(html, exam) {
  if (!EXAMS.includes(exam)) throw new Error(`Unsupported exam: ${exam}`);
  checkStorage(html);
  const total = curriculumTotal(html);
  const resourceStart = `(function () {\nconst RL = { code: "${exam.toUpperCase()}", res: RESOURCES, fav: RES_FAV };`;
  html = replaceOnce(html, resourceStart, GUARD + resourceStart, 'resource initializer');
  const resources = 'const OPEN_KEY = RL.code + "_resources_open", TAB_KEY = RL.code + "_resources_tab";';
  const scopedResources = 'const OPEN_KEY = ACCOUNT_PREFIX + RL.code + "_resources_open", TAB_KEY = ACCOUNT_PREFIX + RL.code + "_resources_tab";';
  html = replaceOnce(html, resources, scopedResources, 'resource keys');
  for (const [variable, suffix] of [['PRACTICE_KEY', 'practice_v1'], ['STORE_KEY', 'tracker_v2'], ['COST_KEY', 'cost_v1']]) {
    const declaration = `const ${variable} = "${exam}_${suffix}";`;
    html = replaceOnce(html, declaration, `const ${variable} = ACCOUNT_PREFIX + "${exam}_${suffix}";`, variable);
  }
  return { html, total };
}

export async function buildExams(root = ROOT) {
  root = resolve(root);
  const site = join(root, '_site');
  const outputs = [];
  const totals = {};
  // Validate every input before writing anything, including the totals manifest.
  for (const exam of EXAMS) {
    try {
      const source = await readFile(join(root, exam, 'tracker', 'index.html'), 'utf8');
      const result = transformExam(source, exam);
      totals[exam] = result.total;
      outputs.push([join(site, exam, 'tracker', 'index.html'), result.html]);
    } catch (error) {
      throw new Error(`${exam}: ${error.message}`, { cause: error });
    }
  }
  outputs.push([join(site, 'auth', 'exam-totals.json'), JSON.stringify(totals, null, 2) + '\n']);
  for (const [path, content] of outputs) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  return totals;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  buildExams().then(totals => console.log('Exam task totals:', totals)).catch(error => {
    console.error(`Exam build failed: ${error.message}`);
    process.exitCode = 1;
  });
}