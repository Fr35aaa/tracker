import { readFile, readdir, mkdir, writeFile, lstat, mkdtemp, rename, rm } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Run after coae/ is copied to _site. Sources are never rewritten.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'https://cnmoseman.github.io/htb-study-trackers/';
const FORBIDDEN = /cnmoseman\.github\.io|github\.com\/cnmoseman\/htb-study-trackers|goatcounter|study[\s-]+kit/i;

function hasForbiddenReference(html) {
  // Decode common HTML, URL and JS escapes before scanning; never execute source.
  let text = html;
  for (let i = 0; i < 3; i++) {
    text = text.replace(/&#(?:x([\da-f]+)|(\d+));?/gi, (whole, hex, dec) => {
      const value = Number.parseInt(hex || dec, hex ? 16 : 10);
      return value <= 0x10ffff ? String.fromCodePoint(value) : whole;
    }).replace(/&(period|sol|colon|tab|newline|nbsp);/gi, (_, name) => ({ period: '.', sol: '/', colon: ':', tab: '\t', newline: '\n', nbsp: ' ' })[name.toLowerCase()])
      .replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\(?:x([\da-f]{2})|u([\da-f]{4})|([/]))/gi, (_, x, u, slash) => slash || String.fromCharCode(parseInt(x || u, 16)));
    if (FORBIDDEN.test(text)) return true;
  }
  return false;
}

function once(text, before, after, label) {
  const index = text.indexOf(before);
  if (index < 0 || text.indexOf(before, index + before.length) !== -1) throw new Error(`Expected exactly one ${label}`);
  return text.slice(0, index) + after + text.slice(index + before.length);
}

function matchOnce(text, pattern, after, label) {
  if ([...text.matchAll(pattern)].length !== 1) throw new Error(`Expected exactly one ${label}`);
  return text.replace(pattern, () => after);
}

function cleanMetadata(html) {
  // Only remove complete tags, never pieces of scripts or attributes.
  return html.replace(/^<(?:link|meta)\b[^>]*(?:cnmoseman\.github\.io)[^>]*>\s*\n/gim, '')
    .replace(/^<meta (?:property="og:image:(?:width|height|alt)"|name="twitter:card")[^>]*>\s*\n/gim, '');
}

function cleanAnalytics(html) {
  return matchOnce(html, /<script>\n  \/\* page-view counter \(GoatCounter, no cookies\); live site only(?:, never in downloaded copies)? \*\/[\s\S]*?\n<\/script>\n/g, '', 'analytics script');
}

function cleanMain(html) {
  html = cleanAnalytics(cleanMetadata(html));
  html = once(html, '  .band.rev{grid-template-columns:1fr 1.15fr}', '  .band,.band.rev{grid-template-columns:1fr}', 'single-column layout');
  html = html.replace(/study kit/gi, match => match === match.toUpperCase() ? 'STUDY RESOURCES' : 'study resources');
  html = once(html, '<title>COAE study resources</title>', '<title>COAE Study Resources</title>', 'title');
  html = matchOnce(html, /    <div class="bar"><a href="\.\.\/">[\s\S]*?<\/div>\n/g,
    '    <div class="bar"><a href="../">&larr; WORKSPACE</a></div>\n', 'main navigation');
  html = matchOnce(html, /    <footer>[^\n]*<\/footer>/g,
    '    <footer>Independent study aids, not affiliated with or endorsed by Hack The Box.</footer>', 'main footer');
  html = html.replace(/^<link rel="(?:icon|apple-touch-icon)"[^>]*>\n/gm, '');
  html = matchOnce(html, /      <img src="\.\.\/assets\/badges\/coae\.png"[^>]*>\n/g, '', 'badge');
  html = matchOnce(html, /<div class="shot"><img src="\.\.\/assets\/shots\/coae-tracker\.webp"[^>]*><\/div>/g, '', 'tracker screenshot');
  for (const name of ['notes', 'practice', 'resources']) {
    html = matchOnce(html, new RegExp(`<div class="shot art"><img src="\\.\\.\\/assets\\/shots\\/coae-${name}\\.webp"[^>]*><\\/div>`, 'g'), '', `${name} screenshot`);
  }
  html = once(html, '<a class="primary" id="open" href="./tracker/">Open tracker &rarr;</a><a class="ghost" href="./tracker/index.html" download="coae-study-tracker.html">Download .html</a>', '<a class="primary" id="open" href="../">Open workspace &rarr;</a>', 'tracker actions');
  html = once(html, '<li>Works offline and saves in your browser</li><li>Export a backup whenever you want</li>', '<li>Track your progress in the workspace</li><li>Export a backup whenever you want</li>', 'tracker description');
  html = once(html, 'Same progress here and in the tracker\'s Practice Boxes tab', 'Practice progress is saved in this browser', 'practice description');
  html = once(html, '<script src="../assets/js/passed.js?v=2"></script>\n', '', 'passed card script');
  html = matchOnce(html, /  document\.getElementById\("passed"\)\.onclick = function \(\) \{[\s\S]*?  \};\n/g, '', 'passed card handler');
  html = matchOnce(html, /  \/\* returning users: show tracker progress[\s\S]*?  \}\)\(\);\n/g, '', 'unscoped tracker progress');
  return html;
}

function cleanDetail(html, page) {
  html = cleanAnalytics(cleanMetadata(html));
  html = once(html, `<div class="bar"><a href="${BASE}coae/">&larr; COAE STUDY KIT</a><a href="${BASE}coae/tracker/">OPEN TRACKER &rarr;</a></div>`,
    '<div class="bar"><a href="../">&larr; COAE RESOURCES</a><a href="../../">OPEN WORKSPACE &rarr;</a></div>', 'detail navigation');
  if (page === 'notes') {
    html = matchOnce(html, /<footer>Something wrong in the notes\?[\s\S]*?<br>(Independent study aid,[\s\S]*?)<\/footer>/g,
      '<footer>Independent study aid, not affiliated with or endorsed by Hack The Box. Notion and CherryTree are their makers&rsquo; trademarks.</footer>', 'notes footer');
    for (const [file, label] of [['coae-prep-vault.zip', 'Obsidian'], ['coae-prep-notes.ctd', 'CherryTree']]) {
      html = once(html, `<a class="primary" href="../../vaults/${file}" download>Download .${file.split('.').pop()}</a>`, `<span class="primary">${label} download unavailable</span>`, `${label} download`);
    }
    html = once(html, '<div class="how"><small>HOW TO OPEN</small><ol><li>Unzip it anywhere.</li><li>In Obsidian, pick <code>Open folder as vault</code>.</li><li>Start at Home.</li></ol></div>', '<div class="how">The vault is not included in this site.</div>', 'Obsidian instructions');
    html = once(html, '<div class="how"><small>HOW TO OPEN</small><ol><li>Download the file.</li><li>In CherryTree, pick <code>File &rsaquo; Open</code>.</li><li>Start at the top node.</li></ol></div>', '<div class="how">The notes file is not included in this site.</div>', 'CherryTree instructions');
  } else if (page === 'resources') {
    html = matchOnce(html, /<footer>Know a write-up or video[\s\S]*?<br>Independent study aid, not affiliated with or endorsed by Hack The Box\.<\/footer>/g,
      '<footer>Independent study aid, not affiliated with or endorsed by Hack The Box.</footer>', 'resources footer');
  } else if (page === 'practice') {
    html = once(html, `"issues": "https://github.com/cnmoseman/htb-study-trackers/issues/new", `, '', 'practice issues URL');
    html = matchOnce(html, /    h \+= '<p class="pb-sug">Know a box that should be here\?[^\n]*\n      ' or <a href="' \+ P\.issues[^\n]*\n/g, '', 'practice suggestions');
  } else throw new Error(`Unsupported detail page: ${page}`);
  return html;
}

function cleanShare(html, page) {
  html = cleanMetadata(html);
  const workspace = page === 'passed/index.html' ? '../../' : '../../../';
  html = once(html, `<script>location.replace("${BASE}coae/")</script>`, `<script>location.replace(${JSON.stringify(workspace)})</script>`, 'share redirect');
  html = once(html, `<a href="${BASE}coae/">COAE Study Kit</a>`, `<a href="${workspace}">Open workspace</a>`, 'share fallback');
  return html;
}

// page is the path relative to coae/, using forward slashes.
export function transformCoaePage(html, page) {
  if (typeof html !== 'string' || typeof page !== 'string') throw new TypeError('Expected HTML and a relative page path');
  if (page === 'index.html') html = cleanMain(html);
  else if (/^(notes|practice|resources)\/index\.html$/.test(page)) html = cleanDetail(html, page.split('/')[0]);
  else if (page === 'passed/index.html' || /^progress\/\d+\/index\.html$/.test(page)) html = cleanShare(html, page);
  else throw new Error(`Unrecognized COAE auxiliary page: ${page}`);
  if (hasForbiddenReference(html)) throw new Error(`Residual upstream reference in ${page}`);
  return html;
}

async function findPages(dir, prefix = '') {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const name = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Unexpected symlink in COAE sources: ${name}`);
    if (entry.isDirectory()) {
      if (name !== 'tracker') files.push(...await findPages(join(dir, entry.name), name));
    } else if (entry.isFile() && /\.html?$/i.test(entry.name)) files.push(name);
  }
  return files.sort();
}

async function checkStagePath(path, directory) {
  let stat;
  try { stat = await lstat(path); } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())) {
    throw new Error(`Unsafe staging path: ${path}`);
  }
}

export async function buildCoaePages(root = ROOT) {
  root = resolve(root);
  const source = join(root, 'coae'), site = join(root, '_site', 'coae');
  const pages = await findPages(source);
  for (const required of ['index.html', 'notes/index.html', 'practice/index.html', 'resources/index.html', 'passed/index.html', ...Array.from({ length: 11 }, (_, i) => `progress/${i * 10}/index.html`)]) {
    if (!pages.includes(required)) throw new Error(`Missing COAE page: ${required}`);
  }
  // Validate every page before writing any. Unknown new pages must be reviewed.
  const outputs = [];
  for (const page of pages) {
    try { outputs.push([page, transformCoaePage(await readFile(join(source, ...page.split('/')), 'utf8'), page)]); }
    catch (error) { throw new Error(`${page}: ${error.message}`, { cause: error }); }
  }
  // Refuse staged symlinks before writing; replace files rather than following hard links.
  await checkStagePath(join(root, '_site'), true);
  await checkStagePath(site, true);
  for (const [page] of outputs) {
    const parts = page.split('/');
    const destination = join(site, ...parts);
    if (relative(site, destination).startsWith(`..${sep}`)) throw new Error('Invalid destination');
    for (let i = 1; i < parts.length; i++) await checkStagePath(join(site, ...parts.slice(0, i)), true);
    await checkStagePath(destination, false);
  }
  await mkdir(site, { recursive: true });
  const temp = await mkdtemp(join(site, '.coae-build-'));
  try {
    for (let i = 0; i < outputs.length; i++) await writeFile(join(temp, String(i)), outputs[i][1]);
    for (let i = 0; i < outputs.length; i++) {
      const destination = join(site, ...outputs[i][0].split('/'));
      await mkdir(dirname(destination), { recursive: true });
      await rename(join(temp, String(i)), destination);
    }
  } finally { await rm(temp, { recursive: true, force: true }); }
  return pages;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  buildCoaePages().then(pages => console.log(`Built ${pages.length} COAE auxiliary pages.`)).catch(error => {
    console.error(`COAE pages build failed: ${error.message}`);
    process.exitCode = 1;
  });
}