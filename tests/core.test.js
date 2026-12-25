import test from 'node:test';
import assert from 'node:assert/strict';
import { TASKS, DURATIONS, addDays, dayDifference, defaultState, localDate, makeSchedule, metrics, normalizeState, validDate } from '../core.js';

test('all timelines contain each task once and in the same order', () => {
  for (const duration of DURATIONS) {
    const days = makeSchedule(duration);
    assert.equal(days.length, duration);
    assert.deepEqual(days.flatMap(day => day.tasks.map(task => task.id)), TASKS.map(task => task.id));
  }
});

test('calendar math handles year boundaries and leap days', () => {
  assert.equal(localDate(addDays('2024-02-28', 1)), '2024-02-29');
  assert.equal(localDate(addDays('2026-12-31', 1)), '2027-01-01');
  assert.equal(dayDifference('2027-01-01', '2026-12-31'), 1);
  assert.equal(validDate('2025-02-29'), false);
});

test('completion metrics follow tasks across timelines', () => {
  const state = defaultState();
  makeSchedule(30)[0].tasks.forEach(task => { state.completed[task.id] = true; });
  assert.equal(metrics(state, state.start).daysDone, 1);
  assert.equal(metrics(state, state.start).done, 4);
  state.duration = 140;
  assert.equal(metrics(state, state.start).done, 4);
  assert.ok(metrics(state, state.start).daysDone > 1);
});

test('backup validation rejects invalid dates and strips unknown data', () => {
  assert.throws(() => normalizeState({ start: '2025-02-29', duration: 30 }));
  const state = defaultState();
  const sanitized = normalizeState({ ...state, completed: { [TASKS[0].id]: true, unknown: true }, notes: { [TASKS[0].id]: 'hello', unknown: 'ignored' } });
  assert.deepEqual(sanitized.completed, { [TASKS[0].id]: true });
  assert.deepEqual(sanitized.notes, { [TASKS[0].id]: 'hello' });
});