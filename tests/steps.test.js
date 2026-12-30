import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildWorkout } from '../site/routine.js';
import { bumpTune, readTune } from '../site/tune.js';
import { elapsed, emomParts, emomSteps, readMoves, startOf, timerAt, timerParts, totalSec, workoutSteps, writeMoves } from '../site/steps.js';
const R = JSON.parse(fs.readFileSync(new URL('../site/routine.json', import.meta.url))), build = (day, phase = 'build', p = R.profile) => buildWorkout(R, p, day, phase);

test('the row warm-up and the sprints last as long as the board says', () => {
  assert.equal(totalSec(timerParts({ lead: 300, rounds: 5, on: 20, off: 40 })), 600);
  const sprint = timerParts({ rounds: 4, on: 20, off: 40, sets: 2, between: 120, say: 'Sprint' });
  assert.equal(totalSec(sprint), 600); assert.equal(sprint.filter(p => p.say === 'Sprint').length, 8); assert.equal(sprint[8].say, 'Rest');
});
test('an EMOM changes move every minute, and is right after the phone was locked', () => {
  const parts = emomParts({ ...R.emoms[0], warmSec: 0 }), at = s => { const t = timerAt(parts, s * 1000); return [parts[t.i].say, t.left, t.over]; };
  assert.equal(totalSec(parts), 21 * 60);
  assert.deepEqual(at(0), ['Kettlebell swings', 60, false]);
  assert.deepEqual(at(59.5), ['Kettlebell swings', 1, false]);
  assert.deepEqual(at(60), ['Goblet squats', 60, false]);
  assert.deepEqual(at(7 * 60 + 15), ['Kettlebell swings', 45, false]);
  assert.equal(parts[7].where, 'Round 2 of 3, move 1 of 7'); assert.equal(parts[6].stopAt, 40);
  assert.deepEqual(at(21 * 60)[2], true);
  assert.equal(startOf(parts, 2), 120);
  assert.equal(elapsed({ base: 5000, from: 1000 }, 4000), 8000); assert.equal(elapsed({ base: 5000, from: 0 }, 4000), 5000);
});
test('an EMOM can have a countdown and a work and rest split', () => {
  const parts = emomParts({ rounds: 4, every: 60, work: 40, lead: 10, moves: [{ name: 'Go' }] });
  assert.deepEqual([parts.length, parts[0].sec, parts[1].stopAt, totalSec(parts)], [5, 10, 40, 250]); assert.equal(parts[1].where, 'Round 1 of 4');
});
test('an EMOM warm-up, countdown and rests between rounds are all one timer', () => {
  const parts = emomParts({ ...R.emoms[0], rounds: 2, lead: 10, between: 30 });
  assert.deepEqual(parts.slice(0, 3).map(p => [p.say, p.sec]), [['Row', 600], ['Get ready', 10], ['Kettlebell swings', 60]]);
  assert.deepEqual([parts[9].say, parts[9].sec, parts.at(-1).say, totalSec(parts)], ['Rest', 30, 'Farmer carry, 2 kettlebells', 600 + 10 + 14 * 60 + 30]);
  assert.equal(emomParts({ ...R.emoms[0], warmSec: 0 })[0].say, 'Kettlebell swings');
});
test('your own version of an EMOM is the one the dynamic day uses', () => {
  const w = build('daily-dynamic', 'push', { ...R.profile, emoms: [{ ...R.emoms[0], rounds: 2, warmSec: 300 }] });
  assert.deepEqual([w.items[0].emom.rounds, w.items[0].emom.warmSec], [2, 300]); assert.match(w.items[0].dose, /^5 minute warm-up, then 2 rounds/);
});
test('times can be typed or tapped', () => {
  assert.deepEqual(['10', '1:30', '90 sec', '0', 'none', 'abc', '99999'].map(t => readTune('warmSec', t, 600)), [600, 90, 90, 0, 0, 600, 3600]);
  assert.deepEqual([readTune('every', '45', 60), readTune('every', '2 min', 60), readTune('rounds', '', 3), readTune('rounds', '4', 3)], [45, 120, 3, 4]);
  assert.deepEqual([bumpTune('warmSec', 600, -1), bumpTune('warmSec', 60, -1), bumpTune('warmSec', 30, -1), bumpTune('warmSec', 0, 1), bumpTune('warmSec', 60, 1), bumpTune('work', 0, 1), bumpTune('work', 5, -1), bumpTune('lead', 10, 1)], [540, 30, 0, 30, 120, 40, 0, 15]);
});
test('pull day is warm-up, every set in order, then sprints and halos', () => {
  const s = workoutSteps(build('daily-upper-b'));
  assert.deepEqual(s.slice(0, 3).map(x => x.kind), ['timer', 'timer', 'do']);
  const sets = s.filter(x => x.kind === 'set');
  assert.equal(sets.length, 18); assert.deepEqual([sets[0].key, sets[1].key, sets[2].key], ['0-0', '0-1', '1-0']); assert.equal(sets.at(-1).rest, 0);
  assert.deepEqual(s.slice(-3).map(x => [x.kind, x.name.split(' ')[0]]), [['timer', 'Sprints'], ['do', 'Halo'], ['do', 'Halo']]);
});
test('every day of every plan becomes steps that can be followed', () => {
  for (const split of R.splits) for (const d of split.days) for (const phase of Object.keys(R.phases)) for (const equipment of ['gym', 'home']) {
    const w = build(d.id, phase, { ...R.profile, split: split.id, equipment }), s = workoutSteps(w);
    assert.ok(s.length); for (const x of s) { assert.ok(x.name && !/undefined|NaN/.test(JSON.stringify(x)), d.id); if (x.kind === 'timer') assert.ok(totalSec(x.parts) > 0, x.name); }
    if (w.items) assert.deepEqual(s.map(x => x.did).filter(Boolean), w.items.map((_, i) => 'did-' + i));
  }
});
test('timed moves get a clock, both sides included', () => {
  const s = workoutSteps(build('daily-mobility')), find = n => s.filter(x => x.name === n);
  assert.deepEqual(find('Hip flexor stretch')[0].parts.map(p => p.sec), [45, 8, 45]);
  assert.equal(find('Deep squat hold').length, 2); assert.equal(find('Cat-cow')[0].kind, 'do'); assert.equal(find('Easy walk')[0].parts[0].sec, 1500);
});
test('typed moves are read the way people write them', () => {
  assert.deepEqual(readMoves('KB swings 15\n\nPush ups x20\nBox jumps: 10\nFarmer carry 40 sec\nRow'), [
    { name: 'KB swings', amount: '15' }, { name: 'Push ups', amount: '20' }, { name: 'Box jumps', amount: '10' }, { name: 'Farmer carry', amount: '40 seconds', sec: 40 }, { name: 'Row', amount: '' }]);
  assert.deepEqual(readMoves('20 min EMOM\nmin 1: 16 Romanian DL\nmin 2: 12 Snatch (left)\n40 sec plank').slice(0, 2), [{ name: 'Romanian DL', amount: '16' }, { name: 'Snatch (left)', amount: '12' }]);
  const m = readMoves('Clean and press 4 left, 4 right'); assert.deepEqual(readMoves(writeMoves(m)), m); assert.equal(m[0].name, 'Clean and press');
  assert.equal(emomSteps(R.emoms[0]).length, 1);
});
