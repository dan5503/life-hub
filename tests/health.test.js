import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, readDays, readWorkouts } from '../supabase/functions/health/read.js';
// Made-up data in the shape Health Auto Export documents.
const W = (over = {}) => ({ id: 'A1', name: 'Traditional Strength Training', start: '2027-01-04 23:30:00 -0500', end: '2027-01-05 00:20:00 -0500', duration: 3000,
  activeEnergyBurned: { qty: 310.4, units: 'kcal' }, avgHeartRate: { qty: 121.6, units: 'count/min' }, maxHeartRate: { qty: 158, units: 'count/min' }, ...over });
const read = (...w) => readWorkouts({ data: { workouts: w } }, 1);
const none = { seen: [], workouts: [], health: {} };

test('a workout keeps the wearer\'s own day and clock', () => {
  assert.deepEqual(read(W())[0], { id: 'watch-A1', type: 'Traditional Strength Training', date: '2027-01-04', time: '23:30', minutes: 50, distance: '', effort: '', note: '', source: 'watch', created: 1, kcal: 310, avgHr: 122, maxHr: 158 });
  const run = read(W({ id: 'B', name: 'Outdoor Run', duration: undefined, distance: { qty: 3.104, units: 'mi' }, activeEnergyBurned: { qty: 1255.2, units: 'kJ' }, avgHeartRate: undefined, maxHeartRate: undefined, heartRate: { avg: { qty: 150 }, max: { qty: 171 } } }))[0];
  assert.deepEqual([run.minutes, run.distance, run.kcal, run.avgHr, run.maxHr], [50, '3.1 mi', 300, 150, 171]);
});
test('odd or empty input is skipped, not fatal', () => {
  for (const b of [null, {}, { data: {} }, { data: { workouts: 'x', metrics: 'x' } }, { data: { workouts: [null, {}, { name: 'Run' }], metrics: [null, { name: 'step_count' }] } }]) {
    assert.deepEqual(readWorkouts(b), []); assert.deepEqual(readDays(b).days, []);
  }
});
test('a planned session and its Watch workout become one', () => {
  const mine = { id: 'p1', type: 'Strength', date: '2027-01-04', time: '23:00', minutes: 45, plan: { day: 'x' } };
  const p = plan(read(W(), W({ id: 'A2', start: '2027-01-04 06:00:00 -0500' }), W({ id: 'R', name: 'Outdoor Walk' })), [], { ...none, workouts: [mine] });
  assert.deepEqual(p.joined, [{ id: 'p1', watch: true, time: '23:30', minutes: 50, distance: '', kcal: 310, avgHr: 122, maxHr: 158 }]);
  assert.deepEqual(p.added.map(w => w.id), ['watch-A2', 'watch-R']);
});
test('nothing is added twice, or after being deleted', () => {
  assert.equal(plan(read(W(), W()), [], none).added.length, 1);
  assert.equal(plan(read(W()), [], { ...none, seen: ['watch-A1'] }).added.length, 0);
  assert.equal(plan(read(W()), [], { ...none, workouts: [{ id: 'z', source: 'watch', date: '2027-01-04', time: '23:30', type: 'Strength' }] }).added.length, 0);
});
test('daily numbers', () => {
  const at = (d, h = '00') => `${d} ${h}:00:00 -0500`;
  const { days, ignored } = readDays({ data: { metrics: [
    { name: 'step_count', units: 'count', data: [{ date: at('2027-01-04'), qty: 4000.4 }, { date: at('2027-01-04', '12'), qty: 3000 }] },
    { name: 'active_energy', units: 'kJ', data: [{ date: at('2027-01-04'), qty: 4184 }] },
    { name: 'resting_heart_rate', units: 'count/min', data: [{ date: at('2027-01-04'), qty: 56 }, { date: at('2027-01-04', '12'), qty: 58 }] },
    { name: 'weight_body_mass', units: 'kg', data: [{ date: at('2027-01-04', '12'), qty: 80 }, { date: at('2027-01-04'), qty: 81 }] },
    { name: 'sleep_analysis', units: 'hr', data: [{ date: at('2027-01-04'), totalSleep: 7.24, sleepEnd: at('2027-01-05', '06') }] },
    { name: 'dietary_water', units: 'oz', data: [{ date: at('2027-01-04'), qty: 1 }] }] } });
  assert.deepEqual(days, [{ date: '2027-01-04', steps: 7000, kcal: 1000, restingHr: 57, weightLb: 176.4 }, { date: '2027-01-05', sleepHours: 7.2 }]);
  assert.deepEqual(ignored, ['dietary_water']);
  const parts = readDays({ data: { metrics: [{ name: 'sleep_analysis', data: [['Core', 4], ['REM', 1.5], ['Awake', 1], ['In Bed', 8]].map(([value, qty]) => ({ value, qty, endDate: at('2027-01-05', '06') })) }] } });
  assert.deepEqual(parts.days, [{ date: '2027-01-05', sleepHours: 5.5 }]);
});
test('part of a day never lowers its total', () => {
  const p = plan([], [{ date: '2027-01-04', steps: 200, restingHr: 55 }], { ...none, health: { '2027-01-04': { steps: 9000, restingHr: 60 } } });
  assert.deepEqual(p.days, [{ date: '2027-01-04', steps: 9000, restingHr: 55 }]);
});
