import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildWorkout, getSplit, roundOf, suggestToday } from '../site/routine.js';
import { workoutSteps } from '../site/steps.js';
import { PARTS, carry, editMin, readDose, rowMin, shorten, stepText, toEdit, writeDose } from '../site/custom.js';
const R = JSON.parse(fs.readFileSync(new URL('../site/routine.json', import.meta.url))), T = '2027-01-10';
const build = (day, edits, logs = [], phase = 'build', more = {}) => buildWorkout(R, { ...R.profile, ...more, edits }, day, phase, logs, T);
const DAYS = R.splits[0].days.map(d => d.id), L = (id, date, day) => ({ id, date, time: '18:00', plan: { split: 'daily-7', day, phase: 'build' }, sets: [] });

test('changing nothing gives the same workout back', () => {
  for (const split of R.splits) for (const d of split.days) for (const phase of Object.keys(R.phases)) {
    const at = edits => buildWorkout(R, { ...R.profile, split: split.id, edits }, d.id, phase, [], T), w = at(), e = toEdit(w), again = at({ days: { [w.key]: e } });
    assert.equal(again.minutes, w.minutes, d.id); assert.equal(again.edited, true);
    const plain = x => workoutSteps(x).map(s => [s.kind, s.name, s.ex, s.reps, s.of, s.group]);
    assert.deepEqual(plain(again), plain(w), d.id + phase); assert.ok(!/undefined|NaN/.test(JSON.stringify([again, e])), d.id);
  }
});
test('minutes add up, and shorter versions fit and keep a main lift', () => {
  for (const id of DAYS) {
    const e = toEdit(build(id)), sum = PARTS.flatMap(p => (e[p] || []).map(r => rowMin(p, r))).reduce((a, b) => a + b, 0);
    assert.equal(editMin(e), sum);
    for (const n of [45, 30, 20]) {
      const s = shorten(e, n); assert.ok(editMin(s) <= n, `${id} ${n} ${editMin(s)}`);
      if (s.lifts) assert.ok(s.lifts.some(l => l.main && !l.off), id);
      assert.ok(PARTS.some(p => s[p]?.some(r => !r.off)));
    }
    assert.deepEqual(shorten(e, 500), e);
  }
  const s = shorten(toEdit(build('daily-lower-a')), 45); assert.ok(s.finish.every(r => r.off)); assert.equal(s.lifts[0].sets, 4);
});
test('a version for today wins today and is gone tomorrow', () => {
  const e = toEdit(build('daily-lower-a')), short = shorten(e, 30), mine = { ...e, lifts: [{ ...e.lifts[0], sets: 6, restSec: 90 }] };
  const edits = { days: { 'daily-lower-a': mine }, today: { date: T, days: { 'daily-lower-a': short } } };
  assert.ok(build('daily-lower-a', edits).minutes <= 30);
  assert.equal(buildWorkout(R, { ...R.profile, edits }, 'daily-lower-a', 'easy', [], '2027-01-11').exercises[0].sets, 6); // stays as set, even in an easy week
});
test('weights still move up in your own version, and what to go easy on still counts', () => {
  const e = toEdit(build('daily-lower-b')), log = { id: 'a', date: '2027-01-05', time: '18:00', plan: { split: 'daily-7', day: 'daily-lower-b', phase: 'build' }, sets: [8, 8, 8, 8].map(reps => ({ ex: 'barbell-bench', reps, lb: 200 })) };
  const w = build('daily-lower-b', { days: { 'daily-lower-b': e } }, [log]); assert.equal(w.exercises.find(x => x.ex === 'barbell-bench').target.lb, 205);
  assert.ok(build('daily-lower-b', { days: { 'daily-lower-b': e } }, [], 'build', { avoid: ['back'] }).exercises.some(x => x.ex === 'glute-bridge'));
});
test('the dynamic day can be picked, and an own day can be added', () => {
  assert.equal(build('daily-dynamic').version, 'emom'); assert.equal(build('daily-dynamic', { today: { date: T, pick: { 'daily-dynamic': 'main' } } }).version, 'main');
  const edits = { days: { 'my-lift-1': { name: 'Arms', kind: 'lift', warm: [], lifts: [{ ex: 'cable-curl', sets: 3, reps: [8, 12], restSec: 60 }], finish: [] } }, order: { 'daily-7': ['my-lift-1', ...DAYS.slice(0, 2)] } }, p = { ...R.profile, edits };
  assert.deepEqual(getSplit(R, p).days.map(d => d.name), ['Arms', 'Legs', 'Push']);
  const s = suggestToday(R, p, T, [], T); assert.deepEqual([s.workout.name, s.kind, s.workout.exercises.length], ['Arms', 'lift', 1]);
});
test('changing the days keeps the place in the round', () => {
  const logs = DAYS.slice(0, 3).map((d, i) => L('x' + i, `2027-01-0${i + 7}`, d)), p = { ...R.profile }, at = roundOf(getSplit(R, p), logs, T);
  const since = { 'daily-7': { date: '2027-01-09', rounds: 4, done: at.done, seen: ['x2'] } }, go = (order, more = []) => roundOf(getSplit(R, { ...p, edits: { order: { 'daily-7': order }, since } }), [...logs, ...more], T);
  assert.deepEqual([go(DAYS).rounds, go(DAYS).done.length, go(DAYS).left[0]], [4, 3, DAYS[3]]);
  assert.deepEqual([go(DAYS.slice(1)).done.length, go(DAYS.slice(0, 3)).rounds, go(DAYS.slice(0, 3)).left.length], [2, 5, 3]); // taking out what was left ends the round
  assert.equal(go(DAYS, [L('y', T, DAYS[3])]).done.length, 4);
});
test('changing a workout halfway keeps every set already done', () => {
  const w = build('daily-lower-a'), from = workoutSteps(w), e = toEdit(w); e.lifts = [e.lifts[1], { ...e.lifts[0], sets: 1 }]; // moved, and cut to one set
  const values = { note: 'n', 'ok-0-0': '1', 'lb-0-0': '200', 'reps-0-0': '5', 'ok-0-1': '1', 'lb-0-1': '205', 'reps-0-1': '4', 'ok-1-0': '1', 'lb-1-0': '40', 'reps-1-0': '10' };
  const out = carry(from, values, [0, 1], workoutSteps(build('daily-lower-a', { days: { 'daily-lower-a': e } })), {});
  assert.deepEqual([out.values['lb-1-0'], out.values['lb-0-0'], out.values['ok-0-0'], out.values.note, out.passed], ['200', '40', '1', 'n', [0, 1]]);
  assert.deepEqual(JSON.parse(out.values.more), [{ ex: 'barbell-squat', reps: 4, lb: 205 }]);
});
test('doses read and write back the same', () => {
  for (const d of ['3 sets of 5', '1 round of 5 each way', '8 slow reps', '45 seconds each side', '2 holds of 45 seconds']) assert.equal(writeDose(readDose(d)), d);
  assert.equal(stepText({ timer: { lead: 300, rounds: 5, on: 20, off: 40 } }), '5 min easy, then 5 x 20 sec, 40 sec easy'); assert.equal(stepText({ timer: { lead: 45 } }), '45 sec');
});
