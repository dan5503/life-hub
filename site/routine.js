// Works out today's workout from routine.json and the workout log. No dependencies, no storage, no DOM.
// Dates are local "YYYY-MM-DD" strings. A strength log entry is a normal workout entry plus:
//   plan: {split, day, phase}   sets: [{ex, reps, lb}]   (reps holds seconds for timed exercises; lb is 0 for bodyweight)
const noon = day => new Date(day + 'T12:00:00');
const daysBetween = (a, b) => Math.round((noon(b) - noon(a)) / 864e5);
const newestFirst = (a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''));
const lifted = (logs, today) => logs.filter(l => l.plan && l.date <= today).sort(newestFirst);

export const getSplit = (routine, profile) => routine.splits.find(s => s.id === profile.split);

/** Rolling splits: which sessions of the current round are done, and how many rounds are finished.
 *  Nothing expires. Sessions can be done in any order, and a round ends once all of them are done. */
export function roundOf(split, logs, today) {
  const done = new Set(); let rounds = 0;
  for (const l of lifted(logs, today).reverse()) {
    if (l.plan.split !== split.id || !split.days.some(d => d.id === l.plan.day)) continue;
    done.add(l.plan.day);
    if (done.size === split.days.length) { rounds++; done.clear(); }
  }
  return { rounds, done: [...done], left: split.days.filter(d => !done.has(d.id)).map(d => d.id) };
}

/** Program week for a start date. After the easy week it loops back to week 2. */
export function weekOf(routine, startDate, today, profile = routine.profile) {
  return phaseAt(routine, Math.max(1, Math.floor(daysBetween(startDate, today) / 7) + 1), profile);
}

function phaseAt(routine, week, profile) {
  const last = Math.max(...Object.values(routine.phases).flatMap(p => p.weeks));
  const from = routine.repeatFromWeek;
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

/** Estimated one-rep max (Epley). Only a guide, and rough above about 10 reps. */
export const estimateMax = (lb, reps) => reps <= 1 ? lb : lb * (1 + reps / 30);

/** Every session of one lift, oldest first, with new records marked. For progress charts and record messages.
 *  heaviest and bestMax are null until something is logged. Lifts with added weight have no estimated max. */
export function liftHistory(routine, exId, logs) {
  const ex = routine.exercises[exId];
  let heaviest = null, bestMax = null;
  const sessions = logs.filter(l => l.plan).sort(newestFirst).reverse().flatMap(l => {
    const sets = (l.sets || []).filter(s => s.ex === exId && s.reps > 0);
    if (!sets.length) return [];
    const top = sets.reduce((a, b) => (b.lb || 0) > (a.lb || 0) || (b.lb || 0) === (a.lb || 0) && b.reps > a.reps ? b : a);
    const max = ex.addedWeight || !top.lb ? null : Math.round(Math.max(...sets.map(s => estimateMax(s.lb || 0, s.reps))));
    // The first session sets the baseline, so it is not called a record.
    const record = !heaviest ? null : top.lb > heaviest.lb ? 'weight' : (top.lb || 0) === heaviest.lb && top.reps > heaviest.reps ? 'reps' : bestMax && max > bestMax.lb ? 'max' : null;
    if (!heaviest || record === 'weight' || record === 'reps') heaviest = { lb: top.lb || 0, reps: top.reps, date: l.date };
    if (max && (!bestMax || max > bestMax.lb)) bestMax = { lb: max, date: l.date };
    const volume = sets.reduce((n, s) => n + (s.lb || 0) * s.reps, 0);
    return [{ date: l.date, lb: top.lb || 0, reps: top.reps, max, volume, record, easy: l.plan.phase === 'easy' }];
  });
  return { name: ex.name, sessions, heaviest, bestMax };
}

/** Next weight and reps for one exercise, from what was logged last time.
 *  current is an optional recent set, {lb, reps}, used to pick the first weight. */
export function nextTarget(routine, exId, reps, logs, { phase, comeback = false, current } = {}) {
  const ex = routine.exercises[exId], r = routine.rules, [lo, hi] = reps;
  // Easy weeks are light on purpose, so they never count as progress or as a stall.
  const past = logs.filter(l => l.plan && l.plan.phase !== 'easy').sort(newestFirst)
    .map(l => (l.sets || []).filter(s => s.ex === exId && s.reps > 0)).filter(s => s.length);
  if (!past.length && current?.lb && !ex.addedWeight) {
    const lb = Math.floor(estimateMax(current.lb, current.reps) / (1 + (hi + 3) / 30) / 5) * 5;
    return { lb, reps, why: 'Worked out from your ' + current.lb + ' lb for ' + current.reps + '. It should leave a few reps to spare.' };
  }
  if (!past.length && ex.addedWeight) return { lb: 0, reps, why: 'Start with bodyweight. Add weight once every set reaches ' + hi + '.' };
  if (!past.length) return { lb: null, reps, why: ex.stepLb ? 'Pick a weight you could lift about ' + (hi + 3) + ' times.' : 'Start with what feels comfortable.' };

  const top = Math.max(...past[0].map(s => s.lb || 0));
  const factor = comeback ? r.comebackFactor : routine.phases[phase]?.weightFactor;
  const lower = f => Math.max(0, Math.min(top - 5, Math.floor(top * f / 5) * 5));
  if (factor) return { lb: top && lower(factor), reps, why: comeback ? 'Welcome back. A little lighter today.' : 'Easy week, lighter on purpose.' };

  const work = sets => sets.filter(s => (s.lb || 0) === top);
  const all = (sets, n) => sets.length >= 2 && sets.every(s => (s.lb || 0) === top && s.reps >= n);
  if (ex.addedWeight && all(past[0], hi)) return { lb: top + ex.stepLb, reps, why: 'You hit every rep last time. Add ' + ex.stepLb + ' lb.' };
  if (!top) return all(past[0], hi)
    ? { lb: 0, reps, harder: true, why: 'You reached the top. Make it harder: slower, a loaded backpack, a stronger band, or one side at a time.' }
    : { lb: 0, reps, why: 'Try for one more on each set.' };

  let step = ex.stepLb || 5;
  if (step / top > r.maxJump) step = 5;
  const goal = !ex.addedWeight && step / top > r.maxJump ? hi + r.extraRepsBeforeBigJump : hi;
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
  const now = comeback ? 'learn' : phase, p = routine.phases[now];
  if (day.items) {
    // Days with more than one version take turns. The others need a gym and nothing to go easy on.
    const turns = [...(profile.equipment === 'gym' && !profile.avoid?.length && day.others || []), day];
    const done = logs.filter(l => l.plan?.split === split.id && l.plan.day === dayId).length;
    return buildSession(routine, { ...day, ...turns[done % turns.length] }, profile, now, comeback);
  }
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
      restSec: slot.main && goal.mainRestSec || slot.restSec, target: nextTarget(routine, ex, reps, logs, { phase, comeback, current: profile.current?.[ex] }) });
  }
  const seconds = exercises.reduce((n, e) => n + e.sets * (40 + e.restSec) + 60, ((day.warmupMinutes || 6) + (day.finishMinutes || 0)) * 60);
  return { dayId, name: day.name, kind: 'lift', phase, comeback, say: p.say, repsLeft: p.repsLeft, warmup: day.warmup || routine.warmup,
    minutes: Math.round(seconds / 300) * 5, cardioAfter: split.cardio?.afterLifting[comeback ? 'learn' : phase] || 0, finish: day.finish?.[now], warmupSteps: day.warmupSteps, finishSteps: day.finishSteps?.map(s => ({ ...s, dose: s.dose?.[now], timer: s.timer?.[now] })), exercises };
}

/** Dynamic, mobility and cardio days: a checklist rather than sets and weights. */
function buildSession(routine, day, profile, phase, comeback) {
  const items = day.items.map(i => {
    const area = (profile.avoid || []).find(a => i.gentle[a]);
    const name = area ? i.gentle[area] : i[profile.equipment] || i.name;
    const mine = i.emom && profile.emoms?.find(e => e.id === i.emom.id); // changed by hand, so its rounds stay as set
    return { name: mine?.name || name, how: name === i.name ? i.how : '', timer: i.timer, interval: i.interval,
      dose: mine ? `${mine.warmSec ? `${Math.round(mine.warmSec / 6) / 10} minute warm-up, then ` : ''}${mine.rounds} ${mine.rounds === 1 ? 'round' : 'rounds'}: ${mine.moves.map(m => [m.name, m.amount].filter(Boolean).join(' ')).join('; ')}` : i.dose[phase],
      emom: i.emom && (mine || { ...routine.emoms.find(e => e.id === i.emom.id), rounds: i.emom.rounds[phase] }) };
  });
  return { dayId: day.id, name: day.name, kind: day.kind, phase, comeback, say: day.say, minutes: day.minutes[phase], items };
}

/** What to do today: {kind: 'lift' | 'dynamic' | 'mobility' | 'cardio' | 'rest' | 'done', workout, minutes}.
 *  workout is always the next one in line. Rolling splits also return round: {rounds, done, left}. */
export function suggestToday(routine, profile, startDate, logs, today) {
  const split = getSplit(routine, profile);
  if (split.rolling) {
    // Rounds, not calendar weeks, move the program on, so missed days never skip a step.
    const round = roundOf(split, logs, today), at = phaseAt(routine, round.rounds + 1, profile);
    const workout = buildWorkout(routine, profile, round.left[0], at.phase, logs, today);
    const doneToday = logs.some(l => l.date === today && l.plan?.split === split.id);
    return { ...at, round, workout, kind: doneToday ? 'done' : workout.kind, minutes: workout.minutes };
  }
  const { week, phase } = weekOf(routine, startDate, today, profile);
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
