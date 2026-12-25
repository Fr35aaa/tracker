import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Run after the rest of the site has been staged, before publishing _site.
export const EXAMS = ['cape', 'cdep', 'cdsa', 'cjca', 'cpts', 'cwee', 'cwes', 'cwpe'];
const TRACKERS = ['coae', ...EXAMS];
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const GUARD = `// Account isolation is a convenience for shared browsers; Supabase RLS is the security boundary.
if (window.parent === window || !/^coae-account:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(window.name)) {
  window.location.replace(new URL('../../', window.location.href).href);
  throw new Error('Open the tracker from the authenticated workspace.');
}
const ACCOUNT_PREFIX = window.name + ':';
`;

// Text-only sharing does not depend on upstream progress pages or card scripts.
const SHARE = `/* ---------- Share progress ---------- */
(function(){
  const $ = id => document.getElementById(id);
  let lastDefault = "";
  const body = () => $("shareTxt").value.trim();
  function hrefs(){
    $("shX").href = "https://x.com/intent/post?text=" + encodeURIComponent(body());
    $("shReddit").href = "https://www.reddit.com/submit?type=TEXT&text=" + encodeURIComponent(body());
  }
  $("shareBtn").onclick = () => {
    const st = computeStats(), pct = overallPct(st);
    const def = pct + "% through my HTB " + SHARE_CODE + " study plan. " + st.doneDays + "/" + DAYS.length + " days done. #HackTheBox #" + SHARE_CODE;
    if (def !== lastDefault || !body()) $("shareTxt").value = def;
    lastDefault = def;
    $("shNote").textContent = "Share or copy your progress text.";
    hrefs(); $("shareDlg").showModal();
  };
  $("shareTxt").oninput = hrefs;
  $("shCopy").onclick = async () => {
    let ok = false;
    try { await navigator.clipboard.writeText(body()); ok = true; } catch (_) {
      $("shareTxt").select();
      try { ok = document.execCommand("copy"); } catch (_) {}
    }
    $("shNote").textContent = ok ? "Progress text copied." : "Couldn't copy. Select the text above and copy it.";
    $("shNote").classList.toggle("ok", ok);
  };
  backdropClose($("shareDlg"));
})();
`;

function replaceOnce(text, before, after, label) {
  const first = text.indexOf(before);
  if (first < 0 || text.indexOf(before, first + before.length) !== -1) {
    throw new Error(`Expected exactly one ${label}`);
  }
  return text.slice(0, first) + after + text.slice(first + before.length);
}

function replaceMatchOnce(text, pattern, after, label) {
  const matches = [...text.matchAll(pattern)];
  if (matches.length !== 1) throw new Error(`Expected exactly one ${label}`);
  return text.replace(pattern, after);
}

// Match known constructs individually so layout drift cannot silently leave broken UI.
function removeUpstream(html, exam) {
  const code = exam.toUpperCase();
  const base = 'https://cnmoseman.github.io/htb-study-trackers/';
  for (const tag of [
    `<link rel="canonical" href="${base}${exam}/tracker/">`,
    `<meta property="og:url" content="${base}${exam}/tracker/">`,
    `<meta property="og:image" content="${base}assets/share/${exam}-tracker.png">`,
  ]) html = replaceOnce(html, tag + '\n', '', 'upstream metadata');
  html = replaceMatchOnce(html, /<script>\n  \/\* page-view counter \(GoatCounter, no cookies\); live site only, never in downloaded copies \*\/[\s\S]*?\n<\/script>\n/g, '', 'analytics script');
  html = replaceOnce(html, `    <a class="home" href="${base}${exam}/">&larr; ${code} Study Kit</a>\n`, '', 'Study Kit link');
  html = replaceOnce(html, `Also on its own page: <a href="${base}${exam}/resources/" target="_blank" rel="noopener">${code} Resources</a>. `, '', 'standalone resources link');
  html = replaceMatchOnce(html, /    <div class="res-suggest">[^\n]*<\/div>\n/g, '', 'resource suggestions');
  html = replaceOnce(html, `"issues": "https://github.com/cnmoseman/htb-study-trackers/issues/new", `, '', 'practice issues URL');
  html = replaceMatchOnce(html, /    h \+= '<p class="pb-sug">Know a box that should be here\?[^\n]*\n      ' or <a href="' \+ P\.issues[^\n]*\n/g, '', 'practice suggestions');
  html = replaceOnce(html, 'Pick where to post. It opens with your text filled in, and the link shows this card.', 'Share your progress as text.', 'share description');
  html = replaceOnce(html, `      <img id="shareImg" alt="Your ${code} progress card" width="1200" height="630">\n`, '', 'share image');
  html = replaceOnce(html, '        <a class="btn" id="shLinkedIn" target="_blank" rel="noopener">LinkedIn</a>\n', '', 'LinkedIn share link');
  html = replaceOnce(html, '<p class="shnote" id="shNote" role="status">LinkedIn and Discord can\'t take pre-filled text, so those copy it for you to paste.</p>', '<p class="shnote" id="shNote" role="status">Share or copy your progress text.</p>', 'share instructions');
  html = replaceOnce(html, '<button type="button" class="btn" id="shPassed">I passed the exam</button>', '', 'passed card button');
  html = replaceMatchOnce(html, /\/\* ---------- Share progress ---------- \*\/\n\(function\(\)\{[\s\S]*?\n\}\)\(\);\n(?=<\/script>)/g, SHARE.replaceAll('SHARE_CODE', JSON.stringify(code)), 'share implementation');
  if (/cnmoseman\.github\.io|github\.com\/cnmoseman\/htb-study-trackers|study\s+kit|cnmoseman\.goatcounter\.com/i.test(html)) {
    throw new Error('Unexpected upstream reference; review tracker before building');
  }
  return html;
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
  return { html: removeUpstream(html, exam), total };
}

export async function buildExams(root = ROOT) {
  root = resolve(root);
  const site = join(root, '_site');
  const outputs = [];
  const totals = {};
  // Validate every input before writing anything, including the totals manifest.
  for (const exam of TRACKERS) {
    try {
      const source = await readFile(join(root, exam, 'tracker', 'index.html'), 'utf8');
      // COAE is already scoped in its source; do not apply the eight-exam guard twice.
      const result = exam === 'coae' ? { html: removeUpstream(source, exam) } : transformExam(source, exam);
      if (exam !== 'coae') totals[exam] = result.total;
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