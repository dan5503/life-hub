import test from 'node:test';
import assert from 'node:assert/strict';
import { blank, EXTRAS, findWorkouts, howMany, JOBS, named, plan, readDays, readWorkouts } from '../supabase/functions/health/read.js';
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

// ---------- the iPhone shortcut, made-up heart rates ----------
const at = (mins, sec = 0) => new Date(Date.UTC(2027, 0, 4, 0, mins, sec)).toISOString().slice(0, 19) + '-05:00';
const heart = (from, to, busy = []) => { // one sample every 5 minutes, and every 5 seconds inside a workout
  const out = [];
  for (let m = from; m < to; m++) {
    if (busy.some(([a, b]) => m >= a && m < b)) for (let s = 0; s < 60; s += 5) out.push([at(m, s), '130 count/min']);
    else if (m % 5 === 0) out.push([at(m), '65 count/min']);
  }
  return { start: out.map(x => x[0]).join('\n'), value: out.map(x => x[1]).join('\n') };
};
const seen = f => f.map(w => [w.type, w.date, w.time, w.minutes, w.distance]);

test('a workout is found from heart rate alone', () => {
  const f = findWorkouts({ heart_rate: heart(0, 1440, [[1080, 1130]]) }, 1);
  assert.deepEqual(f, [{ id: 'heart-2027-01-04-18:00', type: 'Workout', date: '2027-01-04', time: '18:00', minutes: 50, distance: '', effort: '', note: '', source: 'watch', created: 1, found: true, avgHr: 130, maxHr: 130 }]);
  assert.deepEqual(findWorkouts({ heart_rate: heart(0, 1440) }), []);
  assert.deepEqual(findWorkouts({ heart_rate: heart(0, 1440, [[600, 604]]) }), []); // a glance at the heart rate app
  assert.deepEqual(findWorkouts(undefined), []);
});
test('short gaps join, long ones split, and cut-off workouts wait', () => {
  assert.deepEqual(seen(findWorkouts({ heart_rate: heart(0, 1440, [[600, 620], [623, 640], [700, 720]]) })).map(x => x.slice(2, 4)), [['10:00', 40], ['11:40', 20]]);
  assert.deepEqual(findWorkouts({ heart_rate: heart(0, 640, [[600, 640]]) }), []); // still going
  assert.deepEqual(findWorkouts({ heart_rate: heart(610, 1440, [[600, 640]]) }), []); // began before the first sample
});
test('distance tells a run from a walk, and is not counted twice', () => {
  const distance = (miles, extra = []) => { const r = [...Array.from({ length: 30 }, (_, i) => [at(600 + i), miles / 30 + ' mi', 'Watch']), ...extra]; return { start: r.map(x => x[0]).join('\n'), value: r.map(x => x[1]).join('\n'), source: r.map(x => x[2]).join('\n') }; };
  const go = d => seen(findWorkouts({ heart_rate: heart(0, 1440, [[600, 630]]), distance: d }))[0];
  assert.deepEqual(go(distance(3, [[at(601), '2.5 mi', 'iPhone']])), ['Run', '2027-01-04', '10:00', 30, '3 mi']);
  assert.equal(go(distance(1.5))[0], 'Walk');
  assert.equal(go({ ...distance(4.82803), unit: 'km', value: distance(4.82803).value.replaceAll(' mi', '') })[4], '3 mi');
});
test('phone-style dates work, and lines that do not pair up are refused', () => {
  const start = [], value = [];
  for (let m = 0; m < 60; m++) for (let i = 0; i < (m >= 10 && m < 40 ? 12 : m % 5 ? 0 : 1); i++) { start.push(`Jan 4, 2027 at 6:${String(m).padStart(2, '0')}\u202fPM`); value.push('120'); }
  assert.deepEqual(seen(findWorkouts({ heart_rate: { start: start.join('\n'), value: value.join('\n') } })), [['Workout', '2027-01-04', '18:10', 30, '']]);
  assert.deepEqual(findWorkouts({ heart_rate: { start: start.join('\n'), value: value.slice(1).join('\n') } }), []);
});
test('a found workout joins the planned session at that time, once', () => {
  const [w] = findWorkouts({ heart_rate: heart(0, 1440, [[1080, 1130]]) }), have = x => ({ ...none, workouts: [{ id: 'p', date: '2027-01-04', ...x }] });
  const planned = { type: 'Strength', plan: { day: 'x' }, time: '18:10', minutes: 40 };
  assert.deepEqual(plan([w], [], have(planned)).joined.map(j => [j.id, j.minutes, j.avgHr]), [['p', 50, 130]]);
  assert.equal(plan([w], [], have({ ...planned, time: '07:00' })).added.length, 1);
  const twice = plan([w], [], have({ type: 'Outdoor Run', source: 'watch', time: '18:01', minutes: 48 }));
  assert.deepEqual([twice.added.length, twice.joined.length], [0, 0]);
});
test('daily numbers from the shortcut', () => {
  const { days } = readDays({ samples: {
    steps: { start: [at(60), at(61), at(62)].join('\n'), value: '3,000 count\n2000 count\n4000 count', source: 'Watch\nWatch\niPhone' },
    active_energy: { start: at(0), value: '512.4 kcal' }, weight: { start: at(400), value: '80 kg' },
    resting_heart_rate: { start: at(0), value: '56 count/min' },
    sleep: { start: [at(0), at(60), at(60), at(200)].join('\n'), end: [at(60), at(180), at(180), at(230)].join('\n'), value: 'Core\nREM\nAsleep\nAwake' } } });
  assert.deepEqual(days, [{ date: '2027-01-04', steps: 5000, kcal: 512, restingHr: 56, weightLb: 176.4, sleepHours: 3 }]);
});
test('a Watch that checks every few seconds all day does not make the whole day a workout', () => {
  const start = [], value = [];
  for (let m = 0; m < 1440; m++) for (let s = 0; s < 60; s += 10) { start.push(at(m, s)); value.push(m >= 600 && m < 645 ? '125' : '68'); }
  assert.deepEqual(seen(findWorkouts({ heart_rate: { start: start.join('\n'), value: value.join('\n') } })), [['Workout', '2027-01-04', '10:00', 45, '']]);
});
test('the oldest day of several is left out of totals, since it may be cut short', () => {
  const start = '2027-01-03T14:00:00-05:00\n2027-01-04T00:00:00-05:00', two = value => ({ start, value });
  assert.deepEqual(readDays({ samples: { steps: two('900\n8000'), hrv: two('40\n50') } }).days.sort((a, b) => a.date.localeCompare(b.date)), [{ date: '2027-01-03', hrv: 40 }, { date: '2027-01-04', steps: 8000, hrv: 50 }]);
});
test('samples may come newest first', () => {
  const at = m => `2027-01-04T${String(9 + Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00-05:00`;
  const beats = [0, 5, ...Array.from({ length: 90 }, (_, i) => 20 + Math.floor(i / 3)), 60, 70];
  const send = ms => ({ heart_rate: { start: ms.map(at).join('\n'), value: ms.map(m => m >= 20 && m < 50 ? '140 count/min' : '70 count/min').join('\n') } });
  const [w] = findWorkouts(send([...beats].reverse()), 1);
  assert.deepEqual([w.time, w.minutes], ['09:20', 30]);
  assert.deepEqual(w, findWorkouts(send(beats), 1)[0]);
});
test('a kind sent on its own is read under its own name, and only known kinds are', () => {
  const one = { start: '2027-01-04T07:00:00-05:00', value: '52 count/min', end: '2027-01-04T07:00:00-05:00' };
  assert.deepEqual(readDays(named({ kind: 'resting_heart_rate', samples: { one } })).days, [{ date: '2027-01-04', restingHr: 52 }]);
  assert.deepEqual(readDays(named({ kind: 'weight', samples: { one: { ...one, value: '80 kg' } } })).days, [{ date: '2027-01-04', weightLb: 176.4 }]);
  assert.deepEqual(readDays(named({ kind: 'steps; drop', samples: { one } })).days, []);
  assert.ok(EXTRAS.every(k => !EXTRAS.some(o => o !== k && o.includes(k)))); // the shortcut matches them with "contains"
});
test('a send with no readings is not called up to date', () => {
  const e = { start: '', value: '' };
  assert.equal(blank({ samples: { steps: e, heart_rate: e } }), true);
  assert.equal(blank({ samples: { steps: { start: '2027-01-04T00:00:00-05:00', value: '10' }, heart_rate: e } }), false);
  assert.equal(blank({ data: {} }), false);
});
test('exercise minutes are estimated from workouts, under their own name', () => {
  // [day, from minute, to minute, readings a minute, rate]; a day also has a resting reading every 5 minutes
  const send = (first, busy) => {
    const rs = [], when = m => `2027-01-0${3 + Math.floor(m / 1440)}T${String(Math.floor(m % 1440 / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00-05:00`;
    for (let m = first; m < 2800; m++) { const b = busy.find(([from, to]) => m >= from && m < to); for (let i = 0; i < (b ? 12 : m % 5 ? 0 : 1); i++) rs.push([when(m), b ? b[2] : 65]); }
    rs.reverse(); return { samples: { heart_rate: { start: rs.map(r => r[0]).join('\n'), value: rs.map(r => r[1]).join('\n') } } };
  };
  const est = (...a) => readDays(send(...a)).days.map(d => [d.date, d.exerciseEst, d.exerciseMin]);
  assert.deepEqual(est(0, [[600, 645, 130], [2000, 2030, 140]]).sort(), [['2027-01-03', 45, undefined], ['2027-01-04', 30, undefined]]);
  assert.deepEqual(est(600, [[620, 645, 130], [2000, 2030, 140]]), [['2027-01-04', 30, undefined]]); // the first day is cut short
  assert.deepEqual(est(1700, [[2000, 2120, 130]]), [['2027-01-04', 120, undefined]]); // reaches back to 4:20 AM, so it counts
  assert.deepEqual(est(1900, [[2000, 2120, 130]]), []);
  assert.deepEqual(est(0, [[600, 620, 75], [620, 645, 130]]), [['2027-01-03', 25, undefined]]); // easy minutes don't count
  assert.deepEqual(est(0, []), []);
  assert.deepEqual(est(0, [[2780, 2800, 130]]), [['2027-01-04', 20, undefined]]); // still going
  const day = { date: '2027-01-04', exerciseEst: 20 };
  assert.equal(plan([], [day], { ...none, health: { '2027-01-04': { exerciseEst: 45 } } }).days[0].exerciseEst, 45);
});
test('a Watch that checks all day gets an estimate for the hard part only', () => {
  const start = [], value = [];
  for (let m = 0; m < 1440; m++) for (let s = 0; s < 60; s += 10) { start.push(at(m, s)); value.push(m >= 600 && m < 645 ? '125' : '68'); }
  assert.deepEqual(readDays({ samples: { heart_rate: { start: start.join('\n'), value: value.join('\n') } } }).days, [{ date: '2027-01-04', exerciseEst: 45 }]);
});
test('the newer shortcut sends the heart with distance, and leftovers from other kinds are ignored', () => {
  const at = m => `2027-01-04T${String(9 + Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00-05:00`;
  const ms = [0, 5, ...Array.from({ length: 90 }, (_, i) => 20 + Math.floor(i / 3)), 60, 70], col = f => ms.map(f).join('\n');
  const two = { start: at(30), value: '3 mi', source: 'Watch' }, one = { start: col(at), value: col(m => m >= 20 && m < 50 ? '140' : '70'), end: '2026-01-01T00:00:00-05:00' };
  const body = named({ kind: 'beats', samples: { one, two } });
  assert.deepEqual(findWorkouts(body.samples).map(w => [w.type, w.time, w.minutes, w.distance]), [['Run', '09:20', 30, '3 mi']]);
  assert.deepEqual(readDays(body).days, []); // the first reading is after dawn, so the day is incomplete
  assert.deepEqual(Object.keys(named({ kind: 'weight', samples: { one, two } }).samples), ['weight']);
  assert.ok(JOBS.every(k => ![...JOBS, ...EXTRAS].some(o => o !== k && o.includes(k))));
});
test('days filled in with nothing are dropped', () => {
  const one = { start: '2027-01-03T00:00:00-05:00\n2027-01-04T00:00:00-05:00', value: '0 lb\n181.5 lb' };
  assert.deepEqual(readDays(named({ kind: 'weight', samples: { one } })).days, [{ date: '2027-01-04', weightLb: 181.5 }]);
});
test('the phone is asked for more readings after a longer gap', () => {
  const { beats: most } = howMany(null), asked = [0.1, 24, 48, 500].map(h => howMany(h).beats);
  assert.ok(asked.every((n, i) => n <= most && (!i || n >= asked[i - 1])) && asked.at(-1) === most);
});
