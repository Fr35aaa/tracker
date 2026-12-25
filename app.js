import { MODULES, PRACTICE, RESOURCES } from './data.js';
import { TASKS, addDays, defaultState, localDate, makeSchedule, metrics, normalizeState, validDate } from './core.js';

const KEY = 'be33y-study-tracker-v1';
const $ = selector => document.querySelector(selector);
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const shortDate = date => date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fullDate = date => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
let state;
try { state = normalizeState(JSON.parse(localStorage.getItem(KEY))); } catch { state = defaultState(); }
let tab = 'plan', hideDone = false, practiceFilter = 'all', searchText = '', openWeeks = new Set([0]), undoState = null;
let toastTimer;
function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('visible'), 4000); }
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { toast('Unable to save in this browser. Export a backup.'); } }
function setChecked(map, id, checked) { if (checked) map[id] = true; else delete map[id]; }
function tasksDone(tasks) { return tasks.filter(task => state.completed[task.id]).length; }
function progress(tasks) { return tasks.length ? Math.round(tasksDone(tasks) / tasks.length * 100) : 0; }
function miniBar(value) { return `<span class="mini-bar"><span class="mini-fill" style="width:${value}%"></span></span>`; }

function renderDashboard() {
  const m = metrics(state), end = addDays(state.start, state.duration - 1);
  $('#start-date').value = state.start; $('#timeline').value = state.duration;
  $('#plan-summary').textContent = `✧  Your ${state.duration}-day plan ends ${fullDate(end)} · ${TASKS.length} personal study tasks · progress is saved on this device`;
  $('#percent').textContent = `${m.percent}%`; $('#task-count').textContent = `${m.done} / ${TASKS.length} tasks`;
  $('#progress-bar').style.width = `${m.percent}%`;
  $('#progress-message').textContent = m.percent === 100 ? 'You made it through your study plan. ✦' : m.done ? 'Keep going. Every small step counts.' : 'Every journey begins somewhere.';
  $('#finish').textContent = fullDate(end); $('#pace').textContent = m.index < 0 ? 'Your plan has not started yet' : m.index >= state.duration ? 'Scheduled end has passed' : `${state.duration - 1 - m.index} days left in your plan`;
  $('#days-done').textContent = m.daysDone; $('#days-total').textContent = `of ${state.duration} calendar days`;
  $('#streak').textContent = m.best;
  $('#current-day').textContent = m.index < 0 ? 'Not started' : m.index >= state.duration ? 'Plan ended' : `Day ${m.index + 1}`;
  $('#current-phase').textContent = m.schedule[m.index]?.tasks[0]?.phase || (m.index >= 0 && m.index < state.duration ? 'Rest & catch up' : 'Your plan, your pace');
  const weeks = [];
  for (let i = 0; i < m.schedule.length; i += 7) weeks.push(m.schedule.slice(i, i + 7));
  $('#weekly-progress').innerHTML = weeks.map((week, i) => { const p = progress(week.flatMap(day => day.tasks)); return `<div class="weekly-item" title="Week ${i + 1}: ${p}%"><div class="weekly-track"><span style="height:${p}%"></span></div><small>W${i + 1}</small></div>`; }).join('');
  const phases = [...new Set(MODULES.map(module => module.phase))];
  $('#phase-progress').innerHTML = phases.map(phase => { const p = progress(TASKS.filter(task => task.phase === phase)); return `<div class="phase-row"><div><span>${esc(phase)}</span><b>${p}%</b></div>${miniBar(p)}</div>`; }).join('');
}
function renderPlan() {
  const m = metrics(state), weeks = [];
  for (let i = 0; i < m.schedule.length; i += 7) weeks.push(m.schedule.slice(i, i + 7));
  return `<div class="content-head"><div><div class="section-label">YOUR PATH <span>✦</span></div><h2 class="content-heading">The study plan.</h2><p class="muted">A flexible guide for steady progress, not the official HTB curriculum.</p></div><div class="toolbar"><button class="button subtle" data-action="expand">Expand all</button><button class="button subtle" data-action="collapse">Collapse all</button><label class="checkbox-line"><input type="checkbox" id="hide-done" ${hideDone ? 'checked' : ''}> Hide completed days</label></div></div>
  <details class="module-picker panel"><summary>Already studied a topic? <span>Mark a focus area complete ↗</span></summary><p class="muted">Select the areas you have covered, then mark their tasks complete. You can undo this action.</p><div class="module-grid">${MODULES.map(mod => `<label class="checkbox-line"><input type="checkbox" name="module" value="${esc(mod.id)}"> ${esc(mod.title)}</label>`).join('')}</div><div class="toolbar"><button class="button primary" data-action="mark-modules">Mark selected complete</button>${undoState ? '<button class="button subtle" data-action="undo">Undo</button>' : ''}</div></details>
  ${weeks.map((week, w) => { const all = week.flatMap(day => day.tasks), visible = week.filter(day => !hideDone || !day.tasks.length || tasksDone(day.tasks) !== day.tasks.length); return `<details class="week panel" data-week="${w}" ${openWeeks.has(w) ? 'open' : ''}><summary class="week-summary"><span class="week-no">${String(w + 1).padStart(2, '0')}</span><span class="week-meta"><span class="section-label">WEEK ${w + 1}</span><strong>${esc(all[0]?.phase || 'Rest & review')}</strong><small>Days ${week[0].number}–${week.at(-1).number} · ${all.length} tasks</small></span><span class="week-percent">${progress(all)}% ${miniBar(progress(all))}</span><span class="chevron">⌄</span></summary><div class="week-days">${visible.length ? visible.map(day => renderDay(day, m.index)).join('') : '<p class="empty">All days in this week are complete. ✦</p>'}</div></details>`; }).join('')}`;
}
function renderDay(day, todayIndex) {
  const done = tasksDone(day.tasks), complete = day.tasks.length && done === day.tasks.length, today = day.number === todayIndex + 1;
  const names = [...new Set(day.tasks.map(task => task.module))];
  const noteKey = day.tasks[0]?.id;
  return `<article class="day" id="day-${day.number}"><div class="day-top"><div><div class="day-number">DAY ${day.number} ${today ? '<span class="tag">TODAY</span>' : ''} ${complete ? '<span class="tag">COMPLETE</span>' : ''}</div><h3 class="day-title">${esc(names.join(' · ') || 'Rest, reflect & catch up')}</h3></div><div class="day-date">${shortDate(addDays(state.start, day.number - 1))}<br>${day.tasks.length ? `${done}/${day.tasks.length} complete` : 'REST DAY'}</div></div>${day.tasks.length ? `<div class="task-list">${day.tasks.map(task => `<label class="task"><input type="checkbox" data-task="${esc(task.id)}" ${state.completed[task.id] ? 'checked' : ''}><span>${esc(task.title)}</span></label>`).join('')}</div><div class="day-actions"><button class="text-button" data-day="${day.number}" data-action="toggle-day">${complete ? '↶ Clear day' : '✓ Complete day'}</button><details class="notes"><summary>✎ &nbsp; Notes & journal${state.notes[noteKey] ? ' · saved' : ''}</summary><label><span class="sr-only">Notes for day ${day.number}</span><textarea data-note="${esc(noteKey)}" maxlength="10000" placeholder="Thoughts, questions, little victories…">${esc(state.notes[noteKey] || '')}</textarea></label><small>Notes follow the first task when you change timelines.</small></details></div>` : '<p class="muted">Take a breather, or revisit anything that needs a little more time.</p>'}</article>`;
}
function renderPractice() {
  const count = PRACTICE.filter(item => state.practice[item.id]).length;
  return `<div class="content-head"><div><div class="section-label">BEYOND THE CHECKLIST <span>✦</span></div><h2 class="content-heading">Put it into practice.</h2><p class="muted">Optional starting points for authorized practice. ${count} / ${PRACTICE.length} complete.</p></div></div><div class="filter-row"><button class="button ${practiceFilter === 'all' ? 'primary' : 'subtle'}" data-filter="all">All</button><button class="button ${practiceFilter === 'todo' ? 'primary' : 'subtle'}" data-filter="todo">To do</button><button class="button ${practiceFilter === 'done' ? 'primary' : 'subtle'}" data-filter="done">Done</button><input class="search" id="practice-search" type="search" placeholder="Search practice…" aria-label="Search practice"></div><div class="item-grid">${PRACTICE.filter(item => practiceFilter === 'all' || (practiceFilter === 'done') === !!state.practice[item.id]).map(item => `<article class="panel item-card searchable" data-search="${esc(`${item.title} ${item.category} ${item.description}`.toLowerCase())}"><div class="section-label">${esc(item.category)} <span>✦</span></div><h3 class="item-title">${esc(item.title)}</h3><p class="item-body">${esc(item.description)}</p><div class="item-bottom"><label class="checkbox-line"><input type="checkbox" data-practice="${esc(item.id)}" ${state.practice[item.id] ? 'checked' : ''}> Done</label><a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">Explore ↗</a></div></article>`).join('')}</div><p class="empty" id="filter-empty" hidden>No matching items.</p>`;
}
function renderResources() {
  const categories = [...new Set(RESOURCES.map(item => item.category))];
  return `<div class="content-head"><div><div class="section-label">THE LIBRARY <span>✦</span></div><h2 class="content-heading">Keep exploring.</h2><p class="muted">A small collection of independent resources to support your studies.</p></div></div><div class="filter-row"><input class="search" id="resource-search" type="search" placeholder="Search resources…" aria-label="Search resources"><select id="resource-category" aria-label="Resource category"><option value="">All topics</option>${categories.map(c => `<option>${esc(c)}</option>`).join('')}</select><span class="muted">${RESOURCES.length} resources</span></div><div class="item-grid">${RESOURCES.map(item => `<article class="panel item-card searchable" data-category="${esc(item.category)}" data-search="${esc(`${item.title} ${item.category} ${item.description}`.toLowerCase())}"><div class="section-label">${esc(item.category)} <span>✦</span></div><h3 class="item-title">${esc(item.title)}</h3><p class="item-body">${esc(item.description)}</p><div class="item-bottom"><a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">Visit resource ↗</a></div></article>`).join('')}</div><p class="empty" id="filter-empty" hidden>No matching resources.</p>`;
}
function renderCosts() {
  return `<div class="content-head"><div><div class="section-label">PLAN AHEAD <span>✦</span></div><h2 class="content-heading">Make room for the journey.</h2><p class="muted">Estimate your own costs using current prices from the official provider.</p></div></div><div class="panel info-card"><p>Prices, discounts, subscriptions and exam policies can change. Enter the amounts that apply to you; no prices here are presented as official quotes.</p><div class="cost-grid"><label>MONTHLY SUBSCRIPTION (USD)<input type="number" id="monthly-cost" min="0" step="0.01" value="0"></label><label>NUMBER OF MONTHS<input type="number" id="cost-months" min="0" step="1" value="${Math.ceil(state.duration / 30)}"></label><label>EXAM / VOUCHER (USD)<input type="number" id="exam-cost" min="0" step="0.01" value="0"></label><label>OTHER COSTS (USD)<input type="number" id="other-cost" min="0" step="0.01" value="0"></label></div><div class="cost-result"><span>YOUR ESTIMATE · BEFORE TAX</span><strong id="cost-total">$0.00</strong></div><a href="https://academy.hackthebox.com/" target="_blank" rel="noopener noreferrer">Check official pricing ↗</a></div>`;
}
function renderAbout() {
  return `<div class="content-head"><div><div class="section-label">THE DESTINATION <span>✦</span></div><h2 class="content-heading">About this journey.</h2><p class="muted">A little preparation goes a long way.</p></div></div><div class="item-grid"><article class="panel info-card"><div class="section-label">01 / THE GOAL</div><h3>Study with intention.</h3><p>This independent tracker organizes general AI security concepts, assessment planning and reporting into manageable tasks. It is not affiliated with Hack The Box, and does not reproduce or replace its official learning path.</p></article><article class="panel info-card"><div class="section-label">02 / THE EXAM</div><h3>Check the source.</h3><p>Requirements, format, eligibility, exam duration, pricing and retake policies may change. Always consult the official certification page before making plans.</p><a href="https://www.hackthebox.com/" target="_blank" rel="noopener noreferrer">Visit Hack The Box ↗</a></article><article class="panel info-card"><div class="section-label">03 / YOUR PRIVACY</div><h3>Your space, your data.</h3><p>Your checklist and notes live in this browser. They do not sync between devices. Export a backup before clearing browser data or switching devices.</p></article></div>`;
}
function renderContent() {
  $('#content').innerHTML = ({ plan: renderPlan, practice: renderPractice, resources: renderResources, costs: renderCosts, about: renderAbout })[tab]();
  document.querySelectorAll('.tab').forEach(button => { button.classList.toggle('active', button.dataset.tab === tab); button.setAttribute('aria-current', button.dataset.tab === tab ? 'page' : 'false'); });
}
function render() { renderDashboard(); renderContent(); }
function updateFilters() {
  const input = $('#resource-search') || $('#practice-search');
  if (!input) return;
  const query = input.value.toLowerCase().trim(), category = $('#resource-category')?.value || '';
  let visible = 0;
  document.querySelectorAll('.searchable').forEach(card => { const show = card.dataset.search.includes(query) && (!category || card.dataset.category === category); card.hidden = !show; if (show) visible++; });
  $('#filter-empty').hidden = visible > 0;
}
function updateCost() {
  const num = id => Math.max(0, Number($(`#${id}`)?.value) || 0);
  $('#cost-total').textContent = (num('monthly-cost') * num('cost-months') + num('exam-cost') + num('other-cost')).toLocaleString(undefined, { style: 'currency', currency: 'USD' });
}

document.addEventListener('toggle', event => { if (event.target.matches?.('details[data-week]')) { const n = Number(event.target.dataset.week); if (event.target.open) openWeeks.add(n); else openWeeks.delete(n); } }, true);
document.addEventListener('click', async event => {
  const button = event.target.closest('button'); if (!button) return;
  if (button.dataset.tab) { tab = button.dataset.tab; renderContent(); return; }
  if (button.dataset.filter) { practiceFilter = button.dataset.filter; renderContent(); return; }
  const action = button.dataset.action;
  if (action === 'expand' || action === 'collapse') { openWeeks = new Set(action === 'expand' ? Array.from({ length: Math.ceil(state.duration / 7) }, (_, i) => i) : []); renderContent(); }
  if (action === 'toggle-day') { const day = makeSchedule(state.duration)[Number(button.dataset.day) - 1]; const mark = tasksDone(day.tasks) !== day.tasks.length; day.tasks.forEach(task => setChecked(state.completed, task.id, mark)); save(); render(); }
  if (action === 'mark-modules') { const selected = [...document.querySelectorAll('input[name="module"]:checked')].map(el => el.value); if (!selected.length) { toast('Choose at least one focus area.'); return; } undoState = { ...state.completed }; TASKS.filter(task => selected.includes(task.moduleId)).forEach(task => { state.completed[task.id] = true; }); save(); render(); toast('Selected focus areas marked complete.'); }
  if (action === 'undo' && undoState) { state.completed = undoState; undoState = null; save(); render(); toast('Bulk change undone.'); }
  if (button.id === 'today') { const m = metrics(state); if (m.index < 0 || m.index >= state.duration) { toast('Today is outside your scheduled plan.'); return; } tab = 'plan'; hideDone = false; openWeeks.add(Math.floor(m.index / 7)); renderContent(); requestAnimationFrame(() => $(`#day-${m.index + 1}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })); }
  if (button.id === 'export') { const blob = new Blob([JSON.stringify({ app: 'be33y-study-tracker', exportedAt: new Date().toISOString(), ...state }, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `study-tracker-${localDate()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast('Backup downloaded.'); }
  if (button.id === 'import') $('#import-file').click();
  if (button.id === 'reset' && confirm('Reset your plan, notes and practice progress? This cannot be undone. Export a backup first.')) { state = defaultState(); undoState = null; openWeeks = new Set([0]); save(); render(); toast('Your plan has been reset.'); }
  if (button.id === 'share') { const m = metrics(state), text = `My study journey: ${m.percent}% complete (${m.done}/${TASKS.length} tasks). One day at a time. ✦`; try { if (navigator.share) await navigator.share({ text }); else { await navigator.clipboard.writeText(text); toast('Progress copied to clipboard.'); } } catch (error) { if (error.name !== 'AbortError') toast('Sharing is unavailable in this browser.'); } }
});
document.addEventListener('change', async event => {
  const el = event.target;
  if (el.id === 'start-date') { if (validDate(el.value)) { state.start = el.value; save(); render(); } else { el.value = state.start; toast('Please choose a valid date.'); } }
  else if (el.id === 'timeline') { state.duration = Number(el.value); openWeeks = new Set([0]); save(); render(); }
  else if (el.id === 'hide-done') { hideDone = el.checked; renderContent(); }
  else if (el.dataset.task) { setChecked(state.completed, el.dataset.task, el.checked); save(); render(); }
  else if (el.dataset.practice) { setChecked(state.practice, el.dataset.practice, el.checked); save(); renderContent(); }
  else if (el.id === 'resource-category') updateFilters();
  else if (el.id === 'import-file' && el.files[0]) { try { if (el.files[0].size > 2_000_000) throw new Error('Backup is too large.'); const raw = JSON.parse(await el.files[0].text()); if (raw.app !== 'be33y-study-tracker' || raw.version !== 1) throw new Error('This is not a supported tracker backup.'); const imported = normalizeState(raw); if (confirm('Import this backup and replace all current tracker data?')) { state = imported; undoState = null; openWeeks = new Set([0]); save(); render(); toast('Backup imported.'); } } catch (error) { toast(`Could not import: ${error.message}`); } finally { el.value = ''; } }
});
document.addEventListener('input', event => {
  const el = event.target;
  if (el.dataset.note) { if (el.value) state.notes[el.dataset.note] = el.value; else delete state.notes[el.dataset.note]; save(); }
  if (el.id === 'resource-search' || el.id === 'practice-search') updateFilters();
  if (['monthly-cost', 'cost-months', 'exam-cost', 'other-cost'].includes(el.id)) updateCost();
});
document.addEventListener('keydown', event => { if (event.key === '/' && tab === 'resources' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { event.preventDefault(); $('#resource-search')?.focus(); } });
window.addEventListener('storage', event => { if (event.key !== KEY || !event.newValue) return; try { state = normalizeState(JSON.parse(event.newValue)); undoState = null; render(); toast('Progress updated from another tab.'); } catch { /* Ignore malformed external changes. */ } });
render();