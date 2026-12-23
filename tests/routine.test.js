// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildWorkout, nextTarget, pickExercise, suggestToday, weekOf } from '../site/routine.js';
const R = JSON.parse(fs.readFileSync(new URL('../site/routine.json', import.meta.url)));
const P = R.profile, log = (date, day, sets = [], phase = 'build') => ({ date, plan: { split: 'full-3', day, phase }, sets });
const S = (ex, lb, ...reps) => reps.map(r => ({ ex, lb, reps: r }));
const MAJOR = ['chest', 'back', 'shoulders', 'quads', 'hamstrings', 'glutes', 'biceps', 'triceps', 'calves', 'core'];

test('every reference points at something real', () => {
  for (const [k, m] of Object.entries(R.movements)) {
    for (const e of ['gym', 'dumbbells', 'home']) assert.ok(R.exercises[m[e]], k + ' ' + e);
    for (const id of Object.values(m.gentle)) assert.ok(R.exercises[id], k);
    if (m.starter) assert.ok(R.exercises[m.starter], k);
  }
  for (const s of R.splits) {
    assert.equal(s.days.length, s.daysPerWeek); assert.equal(s.weekdays.length, s.daysPerWeek);
    assert.ok(!s.cardio.weekdays.some(d => s.weekdays.includes(d)));
    assert.ok(s.weekdays.length + s.cardio.weekdays.length <= 6, 'one full rest day');
    for (const d of s.days) for (const x of d.slots) assert.ok(R.movements[x.move], x.move);
  }
});
test('every split trains each muscle on 2+ days, with any equipment', () => {
  for (const s of R.splits) for (const equipment of ['gym', 'dumbbells', 'home']) for (const mus of MAJOR) {
    const n = s.days.filter(d => d.slots.some(x => { const e = R.exercises[pickExercise(R, { equipment, avoid: [] }, x.move)]; return e.muscles.includes(mus) || e.helps.includes(mus); })).length;
    assert.ok(n >= 2, `${s.id} ${equipment} ${mus} ${n}`);
  }
});
test('cardio reaches 150 minutes in the push weeks', () => {
  for (const s of R.splits) assert.ok(s.cardio.minutes.push.reduce((a, b) => a + b) + s.daysPerWeek * s.cardio.afterLifting.push >= 150, s.id);
});
test('every profile builds every day in every phase', () => {
  for (const s of R.splits) for (const d of s.days) for (const phase of Object.keys(R.phases)) for (const goal of Object.keys(R.goals))
    for (const equipment of ['gym', 'dumbbells', 'home']) for (const avoid of [[], ['knee'], ['back'], ['shoulder'], ['knee', 'back', 'shoulder']]) {
      const w = buildWorkout(R, { split: s.id, goal, equipment, avoid, experience: 'new' }, d.id, phase);
      assert.ok(w.exercises.length >= 3, d.id + avoid); assert.ok(w.minutes >= 15 && w.minutes <= 95, d.id + w.minutes);
      assert.ok(w.exercises.every(e => e.sets >= 2 && e.target.reps[0] < e.target.reps[1]));
    }
});
test('new lifters are not sent to a barbell', () => {
  assert.equal(pickExercise(R, P, 'squat-2'), 'goblet-squat');
  assert.equal(pickExercise(R, { ...P, experience: 'regular' }, 'squat-2'), 'barbell-squat');
});
test('weeks loop from the easy week back to week 2', () => {
  const w = d => weekOf(R, '2026-12-28', d);
  assert.deepEqual(w('2026-12-28'), { week: 1, phase: 'learn' });
  assert.deepEqual(w('2027-02-15'), { week: 8, phase: 'easy' });
  assert.deepEqual(w('2027-02-22'), { week: 2, phase: 'build' });
});
test('weight goes up, holds, drops back and eases off', () => {
  const t = (logs, o = { phase: 'build' }) => nextTarget(R, 'chest-press', [8, 12], logs, o);
  assert.equal(t([]).lb, null);
  assert.equal(t([log('2027-01-04', 'x', S('chest-press', 100, 12, 12, 12))]).lb, 105);
  assert.equal(t([log('2027-01-04', 'x', S('chest-press', 100, 12, 11, 10))]).lb, 100);
  const small = t([log('2027-01-04', 'x', S('chest-press', 20, 12, 12, 12))]);
  assert.deepEqual([small.lb, small.reps], [20, [8, 14]]); // 5 lb is a 25% jump, so earn it with reps first
  assert.equal(t([log('2027-01-04', 'x', S('chest-press', 100, 8, 7)), log('2027-01-08', 'x', S('chest-press', 100, 8, 6))]).lb, 90);
  assert.equal(t([log('2027-01-04', 'x', S('chest-press', 100, 12, 12))], { phase: 'easy' }).lb, 90);
  assert.equal(t([log('2027-01-04', 'x', S('chest-press', 100, 12, 12)), log('2027-01-11', 'x', S('chest-press', 90, 12, 12), 'easy')]).lb, 105);
  assert.ok(nextTarget(R, 'push-up', [8, 12], [log('2027-01-04', 'x', S('push-up', 0, 12, 12))], { phase: 'build' }).harder);
});
test('the day suggestion follows the plan and forgives missed days', () => {
  const go = (logs, day) => suggestToday(R, P, '2026-12-28', logs, day), a = log('2026-12-28', 'full-3-a');
  assert.equal(go([], '2026-12-28').workout.dayId, 'full-3-a'); assert.equal(go([], '2026-12-28').kind, 'lift');
  assert.equal(go([a], '2026-12-28').kind, 'done');
  const tue = go([a], '2026-12-29'); assert.deepEqual([tue.kind, tue.minutes, tue.workout.dayId], ['cardio', 20, 'full-3-b']);
  assert.equal(go([a], '2026-12-31').kind, 'lift'); // Wednesday was missed
  assert.equal(go([a, log('2026-12-31', 'full-3-b')], '2027-01-01').kind, 'rest'); // no back-to-back full body days
  assert.equal(go([a], '2027-01-20').workout.comeback, true);
  assert.equal(go([], '2026-12-27').kind, 'rest');
});
