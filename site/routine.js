// Works out today's workout from routine.json and the workout log. No dependencies, no storage, no DOM.
// Dates are local "YYYY-MM-DD" strings. A strength log entry is a normal workout entry plus:
//   plan: {split, day, phase}   sets: [{ex, reps, lb}]   (reps holds seconds for timed exercises; lb is 0 for bodyweight)
const noon = day => new Date(day + 'T12:00:00');
const daysBetween = (a, b) => Math.round((noon(b) - noon(a)) / 864e5);
const newestFirst = (a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''));
const lifted = (logs, today) => logs.filter(l => l.plan && l.date <= today).sort(newestFirst);

export const getSplit = (routine, profile) => routine.splits.find(s => s.id === profile.split);

/** Program week for a start date. After the easy week it loops back to week 2. */
export function weekOf(routine, startDate, today, profile = routine.profile) {
  const last = Math.max(...Object.values(routine.phases).flatMap(p => p.weeks));
  const from = routine.repeatFromWeek;
  let week = Math.max(1, Math.floor(daysBetween(startDate, today) / 7) + 1);
  if (profile.experience === 'regular') week++; // skips the learning week
  if (week > last) week = from + (week - from) % (last - from + 1);
  const phase = Object.keys(routine.phases).find(k => routine.phases[k].weeks.includes(week));
  return { week, phase };
}

/** The exercise to use for a movement, given equipment and anything to go easy on. */
export function pickExercise(routine, profile, move) {
  const m = routine.movements[move];
  const area = (profile.avoid || []).find(a => m.gentle[a]);
  if (area) return m.gentle[area];
  if (m.starter && profile.experience === 'new' && profile.equipment === 'gym') return m.starter; // no barbell yet
  return m[profile.equipment];
}

/** Next weight and reps for one exercise, from what was logged last time. */
export function nextTarget(routine, exId, reps, logs, { phase, comeback = false } = {}) {
  const ex = routine.exercises[exId], r = routine.rules, [lo, hi] = reps;
  // Easy weeks are light on purpose, so they never count as progress or as a stall.
  const past = logs.filter(l => l.plan && l.plan.phase !== 'easy').sort(newestFirst)
    .map(l => (l.sets || []).filter(s => s.ex === exId && s.reps > 0)).filter(s => s.length);
  if (!past.length) return { lb: null, reps, why: ex.stepLb ? 'Pick a weight you could lift about ' + (hi + 3) + ' times.' : 'Start with what feels comfortable.' };

  const top = Math.max(...past[0].map(s => s.lb || 0));
  const factor = comeback ? r.comebackFactor : routine.phases[phase]?.weightFactor;
  const lower = f => Math.max(0, Math.min(top - 5, Math.floor(top * f / 5) * 5));
  if (factor) return { lb: top && lower(factor), reps, why: comeback ? 'Welcome back. A little lighter today.' : 'Easy week, lighter on purpose.' };

  const work = sets => sets.filter(s => (s.lb || 0) === top);
  const all = (sets, n) => sets.length >= 2 && sets.every(s => (s.lb || 0) === top && s.reps >= n);
  if (!top) return all(past[0], hi)
    ? { lb: 0, reps, harder: true, why: 'You reached the top. Make it harder: slower, a loaded backpack, a stronger band, or one side at a time.' }
    : { lb: 0, reps, why: 'Try for one more on each set.' };

  let step = ex.stepLb || 5;
  if (step / top > r.maxJump) step = 5;
  const goal = step / top > r.maxJump ? hi + r.extraRepsBeforeBigJump : hi;
  if (all(past[0], goal)) return { lb: top + step, reps, why: 'You hit every rep last time. Add ' + step + ' lb.' };
  const missed = past.slice(0, r.stallSessions);
  if (missed.length === r.stallSessions && missed.every(s => work(s).some(x => x.reps < lo)))
    return { lb: lower(r.stallFactor), reps, why: 'Two tough sessions in a row. Drop back a little and build up again.' };
  return { lb: top, reps: [lo, goal], why: 'Same weight. Try for one more rep on each set.' };
}

/** One lifting day with exercises, sets and targets filled in. */
export function buildWorkout(routine, profile, dayId, phase, logs = [], today) {
  const split = getSplit(routine, profile), day = split.days.find(d => d.id === dayId);
  const goal = routine.goals[profile.goal], last = today && lifted(logs, today)[0];
  const comeback = !!last && daysBetween(last.date, today) >= routine.rules.comebackAfterDays;
  const p = routine.phases[comeback ? 'learn' : phase];
  const seen = new Set(), exercises = [];
  for (const slot of day.slots) {
    const ex = pickExercise(routine, profile, slot.move);
    if (seen.has(ex)) continue; // two movements can share one gentle swap
    seen.add(ex);
    const info = routine.exercises[ex];
    let reps = slot.main && goal.mainReps && info.stepLb ? goal.mainReps : slot.reps;
    if (info.unit === 'seconds') reps = [20, 45]; else if (slot.move === 'plank') reps = [8, 12];
    const sets = Math.min(p.maxSets ?? 9, slot.sets + (slot.main ? p.extraMainSets : goal.extraAccessorySets || 0));
    exercises.push({ ex, name: info.name, how: info.how, unit: info.unit, main: slot.main, sets,
      restSec: slot.main && goal.mainRestSec || slot.restSec, target: nextTarget(routine, ex, reps, logs, { phase, comeback }) });
  }
  const seconds = exercises.reduce((n, e) => n + e.sets * (40 + e.restSec) + 60, 360);
  return { dayId, name: day.name, phase, comeback, say: p.say, repsLeft: p.repsLeft, warmup: routine.warmup,
    minutes: Math.round(seconds / 300) * 5, cardioAfter: split.cardio.afterLifting[comeback ? 'learn' : phase], exercises };
}

/** What to do today: {kind: 'lift' | 'cardio' | 'rest' | 'done', workout, minutes}. workout is always the next one in line. */
export function suggestToday(routine, profile, startDate, logs, today) {
  const split = getSplit(routine, profile), { week, phase } = weekOf(routine, startDate, today, profile);
  const mine = lifted(logs, today).filter(l => l.plan.split === split.id);
  const at = mine.length ? split.days.findIndex(d => d.id === mine[0].plan.day) : -1;
  const workout = buildWorkout(routine, profile, split.days[(at + 1) % split.days.length].id, phase, logs, today);
  const base = { week, phase, workout };
  if (mine[0]?.date === today) return { ...base, kind: 'done' };

  // Missed days are not doubled up: the next workout simply moves to the next day that suits it.
  const dow = noon(today).getDay();
  const thisWeek = mine.filter(l => daysBetween(l.date, today) <= dow).length;
  const planned = split.weekdays.filter(d => d >= Math.max(0, dow - daysBetween(startDate, today)) && d <= dow).length;
  const rested = !mine.length || daysBetween(mine[0].date, today) > 1;
  if (thisWeek < planned && (split.backToBack || rested)) return { ...base, kind: 'lift' };
  const i = split.cardio.weekdays.indexOf(dow);
  if (i >= 0) return { ...base, kind: 'cardio', minutes: split.cardio.minutes[phase][i] + (routine.goals[profile.goal].extraCardioMinutes || 0) };
  return { ...base, kind: 'rest' };
}
