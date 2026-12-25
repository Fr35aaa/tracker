import { MODULES, PRACTICE } from './data.js';

export const DURATIONS = [30, 35, 45, 70, 140];
export const TASKS = MODULES.flatMap(module => module.topics.map((title, index) => ({ id: `${module.id}:${index}`, title, module: module.title, moduleId: module.id, phase: module.phase })));
export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00`);
  return Number.isFinite(date.getTime()) && localDate(date) === value;
}
export function addDays(value, days) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return date;
}
export function dayDifference(a, b) {
  const parts = s => s.split('-').map(Number);
  const [ay, am, ad] = parts(a), [by, bm, bd] = parts(b);
  return Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86400000);
}
export function makeSchedule(duration, tasks = TASKS) {
  return Array.from({ length: duration }, (_, i) => ({ number: i + 1, tasks: tasks.slice(Math.floor(i * tasks.length / duration), Math.floor((i + 1) * tasks.length / duration)) }));
}
export function defaultState() { return { version: 1, start: localDate(), duration: 30, completed: {}, notes: {}, practice: {} }; }
export function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !validDate(raw.start) || !DURATIONS.includes(Number(raw.duration))) throw new Error('Invalid tracker backup.');
  const taskIds = new Set(TASKS.map(task => task.id)), practiceIds = new Set(PRACTICE.map(item => item.id));
  const checked = (obj, ids) => Object.fromEntries(Object.entries(obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {}).filter(([key, value]) => ids.has(key) && value === true));
  const notes = Object.fromEntries(Object.entries(raw.notes && typeof raw.notes === 'object' && !Array.isArray(raw.notes) ? raw.notes : {}).filter(([key, value]) => taskIds.has(key) && typeof value === 'string').map(([key, value]) => [key, value.slice(0, 10000)]));
  return { version: 1, start: raw.start, duration: Number(raw.duration), completed: checked(raw.completed, taskIds), notes, practice: checked(raw.practice, practiceIds) };
}
export function metrics(state, now = localDate()) {
  const schedule = makeSchedule(state.duration);
  const done = TASKS.filter(task => state.completed[task.id]).length;
  let streak = 0, best = 0, daysDone = 0;
  for (const day of schedule) {
    const complete = day.tasks.length > 0 && day.tasks.every(task => state.completed[task.id]);
    if (complete) { daysDone++; streak++; best = Math.max(best, streak); } else if (day.tasks.length) streak = 0;
  }
  const index = dayDifference(now, state.start);
  return { schedule, done, percent: Math.round(done / TASKS.length * 100), daysDone, best, index };
}