// Turns a workout into steps to follow one at a time, and works out where a timer is. No page, no storage.
// Timers are lists of parts, {say, sec, hard, ...}, and are read from the clock, so a locked phone never loses its place.

import { stepText } from './custom.js';

/** A timer from routine.json, {lead, say, rounds, on, off, sets, between}, as a list of parts. */
export function timerParts({ lead = 0, say = 'Go', rounds = 0, on, off, sets = 1, between = 0 }) {
  const parts = lead ? [{ say: rounds ? 'Easy' : say, sec: lead }] : [];
  for (let s = 0; s < sets && rounds; s++) {
    if (s && between) parts.push({ say: 'Rest', sec: between });
    for (let r = 1; r <= rounds; r++) {
      const where = (sets > 1 ? `Round ${s + 1} of ${sets}, ` : '') + `${r} of ${rounds}`;
      parts.push({ say, sec: on, hard: true, where }, { say: 'Easy', sec: off, where });
    }
  }
  return parts;
}

/** An EMOM as parts: one move a minute (or whatever every is), around the list as many times as rounds.
 *  work, if set, is how many seconds to work before resting. warmSec is a warm-up first, lead a countdown to get ready,
 *  and between a rest after each round. */
export function emomParts({ rounds, every = 60, moves, work = 0, lead = 0, between = 0, warmSec = 0, warmName }) {
  const parts = Array.from({ length: rounds }, (_, r) => moves.map((m, i) => {
    const stop = m.sec || work;
    return { say: m.name, amount: m.amount || '', sec: every, hard: true, stopAt: stop < every ? stop : 0,
      where: moves.length > 1 ? `Round ${r + 1} of ${rounds}, move ${i + 1} of ${moves.length}` : `Round ${r + 1} of ${rounds}` };
  }).concat(between && r + 1 < rounds ? [{ say: 'Rest', sec: between, where: `Round ${r + 1} of ${rounds} done` }] : [])).flat();
  return [...(warmSec ? [{ say: warmName || 'Warm-up', sec: warmSec, where: 'Warm-up' }] : []),
    ...(lead ? [{ say: 'Get ready', sec: lead, lead: true, where: '' }] : []), ...parts];
}

export const totalSec = parts => parts.reduce((n, p) => n + p.sec, 0);
/** Seconds from the start to the beginning of part i. */
export const startOf = (parts, i) => totalSec(parts.slice(0, Math.max(0, i)));

/** Where a timer is after ms: {i, left, into, over}. left is what a clock should show, rounded up. */
export function timerAt(parts, ms) {
  let at = Math.max(0, ms) / 1000;
  for (let i = 0; i < parts.length; i++) {
    if (at < parts[i].sec) return { i, into: at, left: Math.ceil(parts[i].sec - at), over: false };
    at -= parts[i].sec;
  }
  return { i: parts.length - 1, into: 0, left: 0, over: true };
}

/** A clock that can be paused: {base, from}. from is 0 while it is stopped. */
export const elapsed = (clock, now = Date.now()) => clock.base + (clock.from ? now - clock.from : 0);

// "45 seconds each side" and "25 minutes" can be timed. "8 slow reps" can't.
const timeIn = text => {
  const m = /(\d+)(?: to \d+)? (second|minute)s?( each side)?/i.exec(text);
  if (!m) return null;
  const sec = +m[1] * (/min/i.test(m[2]) ? 60 : 1);
  return m[3] ? [{ say: 'First side', sec }, { say: 'Change sides', sec: 8 }, { say: 'Second side', sec }] : [{ say: 'Go', sec }];
};

/** One line of a session, {name, how, dose, timer, interval, emom}, as one or more steps. */
function itemSteps(item, group, did) {
  const base = { group, name: item.name, how: item.how || '' }, dose = item.dose || '';
  let steps;
  const many = /^(\d+) (sets?|walks?|holds?|rounds?) of (.+)$/i.exec(dose);
  if (item.emom) steps = [{ ...base, kind: 'emom', emom: item.emom }];
  else if (item.timer) steps = [{ ...base, kind: 'timer', dose: stepText(item), timer: item.timer, parts: timerParts(item.timer) }];
  else if (item.interval) steps = [{ ...base, kind: 'timer', dose, parts: timerParts({ ...item.interval, rounds: parseInt(dose) || 6 }) }];
  else if (many) steps = Array.from({ length: +many[1] }, (_, n) => {
    const time = timeIn(many[3]) || /seconds? a set/i.test(item.name) && timeIn(item.name);
    return { ...base, kind: time ? 'timer' : 'do', dose: many[3], ...(time ? { parts: time } : {}), n: n + 1, of: +many[1], word: many[2].replace(/s$/i, '').toLowerCase(), rest: n + 1 < +many[1] ? item.rest ?? (time ? 20 : 60) : 0 };
  });
  else { const time = timeIn(dose); steps = [{ ...base, kind: time ? 'timer' : 'do', dose, ...(time ? { parts: time, ...(time.length === 1 ? { timer: { lead: time[0].sec } } : {}) } : {}) }]; }
  if (did) steps.at(-1).did = did;
  return steps;
}

/** Every step of a workout from buildWorkout, in order. Sets carry key "exercise-set", as the list form names them. */
export function workoutSteps(w) {
  if (w.items) return w.items.flatMap((it, i) => itemSteps(it, it.name, 'did-' + i));
  const warm = (w.warmupSteps || w.warmup.map(name => ({ name }))).flatMap(it => itemSteps(it, 'Warm-up'));
  const sets = w.exercises.flatMap((e, i) => Array.from({ length: e.sets }, (_, n) => ({
    kind: 'set', group: e.name, name: e.name, how: e.how, key: `${i}-${n}`, ex: e.ex, i, n: n + 1, of: e.sets, word: 'set',
    timed: e.unit === 'seconds', unit: e.unit, reps: e.target.reps, why: e.target.why,
    rest: i === w.exercises.length - 1 && n === e.sets - 1 ? 0 : e.restSec })));
  const end = [...(w.cardioAfter ? [{ name: 'Easy cardio', dose: w.cardioAfter + ' minutes' }] : []), ...(w.finishSteps || (w.finish ? [{ name: 'Finisher', how: w.finish.replace(/^Finisher: /, '') }] : []))];
  return [...warm, ...sets, ...end.flatMap(it => itemSteps(it, 'Finisher'))];
}

/** An EMOM on its own. Its warm-up is part of the same timer. */
export const emomSteps = e => [{ kind: 'emom', group: e.name, name: e.name, how: '', emom: e }];

/** Reads moves typed one per line: "KB swings 15", "Farmer carry 40 seconds" or "min 2: 14 swing lunges". */
export const readMoves = text => String(text || '').split('\n').map(l => l.trim()).filter(l => l && !/^\d+ ?min(ute)?s? emom$/i.test(l)).slice(0, 30).map(l => {
  l = l.replace(/^min(ute)? ?\d+ ?[:.-] ?/i, '');
  const first = /^(\d+(?: ?(?:to|-) ?\d+)?)x? ((?!sec|min)[a-z].*)$/i.exec(l);
  if (first) return { name: first[2].slice(0, 80), amount: first[1] };
  const m = /^(\D.*?)[\s,:-]+x? ?(\d.*)$/i.exec(l), name = (m ? m[1] : l).slice(0, 80), amount = m ? m[2].slice(0, 40) : '';
  const s = /^(\d+) ?s(ec|econds?)?\b/i.exec(amount);
  return { name, amount: s ? s[1] + ' seconds' : amount, ...(s ? { sec: +s[1] } : {}) };
});
export const writeMoves = moves => moves.map(m => [m.name, m.amount].filter(Boolean).join(' ')).join('\n');
