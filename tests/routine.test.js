// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildWorkout, liftHistory, nextTarget, pickExercise, roundOf, suggestToday, weekOf } from '../site/routine.js';
const R = JSON.parse(fs.readFileSync(new URL('../site/routine.json', import.meta.url)));
const P = { ...R.profile, split: 'full-3', experience: 'new' }, D7 = R.profile, FIXED = R.splits.filter(s => !s.rolling), log = (date, day, sets = [], phase = 'build') => ({ date, plan: { split: 'full-3', day, phase }, sets });
const S = (ex, lb, ...reps) => reps.map(r => ({ ex, lb, reps: r }));
const MAJOR = ['chest', 'back', 'shoulders', 'quads', 'hamstrings', 'glutes', 'biceps', 'triceps', 'calves', 'core'];

test('every reference points at something real', () => {
  for (const [k, m] of Object.entries(R.movements)) {
    for (const e of ['gym', 'dumbbells', 'home']) assert.ok(R.exercises[m[e]], k + ' ' + e);
    for (const id of Object.values(m.gentle)) assert.ok(R.exercises[id], k);
    if (m.starter) assert.ok(R.exercises[m.starter], k);
  }
  for (const s of R.splits) {
    assert.equal(s.days.length, s.daysPerWeek);
    for (const d of s.days) for (const x of d.slots || []) assert.ok(R.movements[x.move], x.move);
    if (s.rolling) continue;
    assert.equal(s.weekdays.length, s.daysPerWeek);
    assert.ok(!s.cardio.weekdays.some(d => s.weekdays.includes(d)));
    assert.ok(s.weekdays.length + s.cardio.weekdays.length <= 6, 'one full rest day');
  }
});
test('every split trains each muscle on 2+ days, with any equipment', () => {
  for (const s of R.splits) for (const equipment of ['gym', 'dumbbells', 'home']) for (const mus of MAJOR) {
    const n = s.days.filter(d => (d.slots || []).some(x => { const e = R.exercises[pickExercise(R, { equipment, avoid: [] }, x.move)]; return e.muscles.includes(mus) || e.helps.includes(mus); })).length;
    assert.ok(n >= 2, `${s.id} ${equipment} ${mus} ${n}`);
  }
});
test('cardio reaches 150 minutes in the push weeks', () => {
  for (const s of FIXED) assert.ok(s.cardio.minutes.push.reduce((a, b) => a + b) + s.daysPerWeek * s.cardio.afterLifting.push >= 150, s.id);
});
test('every profile builds every day in every phase', () => {
  for (const s of R.splits) for (const d of s.days) for (const phase of Object.keys(R.phases)) for (const goal of Object.keys(R.goals))
    for (const equipment of ['gym', 'dumbbells', 'home']) for (const avoid of [[], ['knee'], ['back'], ['shoulder'], ['knee', 'back', 'shoulder']]) {
      const w = buildWorkout(R, { split: s.id, goal, equipment, avoid, experience: 'new' }, d.id, phase);
      if (w.items) { assert.ok(w.minutes && w.items.every(i => i.name && i.dose)); continue; }
      assert.ok(w.exercises.length >= 3, d.id + avoid); assert.ok(w.minutes >= 15 && w.minutes <= 95, d.id + w.minutes);
      assert.ok(w.exercises.every(e => e.sets >= 2 && e.target.reps[0] < e.target.reps[1]));
    }
});
test('new lifters are not sent to a barbell', () => {
  assert.equal(pickExercise(R, P, 'squat-2'), 'goblet-squat');
  assert.equal(pickExercise(R, { ...P, experience: 'regular' }, 'squat-2'), 'barbell-squat');
});
test('weeks loop from the easy week back to week 2', () => {
  const w = d => weekOf(R, '2026-12-28', d, P);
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
test('rolling: missed days roll over, order is free, rounds move the program on', () => {
  const ids = R.splits.find(s => s.id === 'daily-7').days.map(d => d.id);
  const L = (date, day) => ({ date, plan: { split: 'daily-7', day, phase: 'build' }, sets: [] });
  const go = (logs, day) => suggestToday(R, D7, '2026-12-24', logs, day);
  assert.deepEqual([go([], '2026-12-24').kind, go([], '2026-12-24').phase], ['lift', 'build']);
  const one = [L('2026-12-24', ids[0])];
  assert.equal(go(one, '2026-12-24').kind, 'done');
  for (const d of ['2026-12-25', '2026-12-26', '2026-12-29']) assert.equal(go(one, d).workout.dayId, ids[1]); // waits for you
  const jumped = [...one, L('2026-12-25', ids[6])];
  assert.equal(go(jumped, '2026-12-26').workout.dayId, ids[1]); // doing cardio early does not lose the lift
  assert.equal(go([...one, L('2026-12-25', ids[0])], '2026-12-26').workout.dayId, ids[1]); // a repeat does not either
  assert.equal(go([...one, L('2026-12-25', ids[1])], '2026-12-26').kind, 'dynamic');
  const rounds = n => Array.from({ length: n * 7 }, (_, i) => L(new Date(Date.UTC(2026, 11, 24 + i)).toISOString().slice(0, 10), ids[i % 7]));
  assert.equal(roundOf(R.splits[0], rounds(1), '2027-01-01').rounds, 1);
  assert.equal(go(rounds(3), '2027-01-14').phase, 'push');
  assert.equal(go(rounds(6), '2027-02-04').phase, 'easy');
  assert.equal(go(rounds(7), '2027-02-11').phase, 'build');
  assert.equal(go(one, '2027-01-20').workout.comeback, true);
});
test('each big lift has a main day for an experienced lifter with a gym', () => {
  const mains = ['daily-lower-a', 'daily-upper-a', 'daily-lower-b', 'daily-upper-b'].flatMap(d => buildWorkout(R, D7, d, 'build').exercises.filter(e => e.main).map(e => e.ex));
  for (const id of R.trackedLifts) assert.ok(mains.includes(id), id);
});
test('pull day follows the board, and every lifting day has its shape', () => {
  const pull = buildWorkout(R, D7, 'daily-upper-b', 'build');
  assert.deepEqual(pull.exercises.map(e => e.ex), ['barbell-rdl', 'standing-band-row', 'bench-bridge', 'pull-up', 'barbell-row', 'three-way-curl']);
  assert.deepEqual([pull.exercises[0].sets, pull.exercises[0].target.reps[0]], [2, 6]);
  assert.match(pull.finish, /2 rounds of 4 x 20 second sprints.*halos/);
  assert.match(buildWorkout(R, D7, 'daily-upper-b', 'easy').finish, /relaxed/);
  for (const d of R.splits[0].days.filter(d => d.slots)) { const w = buildWorkout(R, D7, d.id, 'push'); assert.match(w.warmup[0], /Row 10/); assert.ok(w.finish && w.minutes <= 80, d.id + w.minutes); }
  assert.match(buildWorkout(R, P, 'full-3-a', 'build').warmup[0], /walking/);
  assert.deepEqual(buildWorkout(R, D7, 'daily-upper-a', 'build').exercises.map(e => e.ex), ['hex-bar-deadlift', 'dumbbell-bench', 'walking-lunge', 'arnold-press', 'two-way-calf-raise', 'incline-press', 'overhead-extension']);
});
test('the dynamic day takes turns between the EMOM and the power circuit', () => {
  const go = (n, p = D7) => buildWorkout(R, p, 'daily-dynamic', 'build', Array.from({ length: n }, (_, i) => ({ date: '2027-01-0' + (i + 1), plan: { split: 'daily-7', day: 'daily-dynamic', phase: 'build' }, sets: [] })));
  assert.deepEqual([0, 1, 2].map(n => !!go(n).items.at(-1).emom), [true, false, true]);
  assert.deepEqual([go(0).items.at(-1).emom.rounds, go(0).items.at(-1).emom.moves.length, go(0).dayId], [3, 7, 'daily-dynamic']);
  assert.equal(go(0, { ...D7, equipment: 'home' }).items.some(i => i.emom), false);
});
test('a recent set gives a sensible first weight', () => {
  const w = buildWorkout(R, { ...D7, current: { 'barbell-bench': { lb: 185, reps: 5 } } }, 'daily-lower-b', 'build');
  assert.equal(w.exercises.find(e => e.ex === 'barbell-bench').target.lb, 155); // max about 216, set up for 8 with 3 to spare
});
test('pull-ups go from bodyweight to added weight', () => {
  const t = (...sets) => nextTarget(R, 'pull-up', [6, 10], [log('2027-01-04', 'x', sets)], { phase: 'build' });
  assert.equal(t(...S('pull-up', 0, 10, 10, 10)).lb, 5);
  assert.equal(t(...S('pull-up', 0, 10, 8, 7)).lb, 0);
  assert.equal(t(...S('pull-up', 5, 10, 10, 10)).lb, 10);
});
test('history marks real records only', () => {
  const h = liftHistory(R, 'barbell-bench', [
    log('2027-01-15', 'x', S('barbell-bench', 190, 6, 5)), log('2027-01-01', 'x', S('barbell-bench', 185, 6, 6)),
    log('2027-01-08', 'x', S('barbell-bench', 185, 8, 7)), log('2027-01-22', 'x', S('barbell-bench', 170, 8), 'easy')]);
  assert.deepEqual(h.sessions.map(s => s.record), [null, 'reps', 'weight', null]);
  assert.deepEqual(h.heaviest, { lb: 190, reps: 6, date: '2027-01-15' });
  assert.deepEqual(h.bestMax, { lb: 234, date: '2027-01-08' });
  assert.deepEqual(liftHistory(R, 'deadlift', []).sessions, []);
});
