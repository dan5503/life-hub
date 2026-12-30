// Your own version of a workout: how it is kept, how long it takes, and how it gets shorter. No page, no storage.
// A version is {name, kind, warm, lifts, finish} on lifting days, or {name, kind, items} on the rest.
//   lifts: {ex, move, main, sets, reps:[low, high], restSec}   steps: {name, how, dose, timer, rest, emom, gentle}
// off:true leaves a row out for the day but keeps it in the list, so it can be put back.
const copy = x => JSON.parse(JSON.stringify(x));
const clock = n => Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
export const PARTS = ['warm', 'lifts', 'finish', 'items'];
export const timerSec = t => (t.lead || 0) + (t.rounds ? t.rounds * (t.on + t.off) * (t.sets || 1) + ((t.sets || 1) - 1) * (t.between || 0) : 0);
/** Seconds an EMOM takes, countdown left out. */
export const emomSec = e => (e.warmSec || 0) + e.rounds * e.moves.length * (e.every || 60) + (e.rounds - 1) * (e.between || 0);

/** "3 sets of 5" in parts: {sets, word, amount}. A dose with no sets is one set of itself. */
export const readDose = dose => {
  const m = /^(\d+) (sets?|walks?|holds?|rounds?) of (.+)$/i.exec(dose || '');
  return m ? { sets: +m[1], word: m[2].toLowerCase().replace(/s$/, ''), amount: m[3] } : { sets: 1, word: '', amount: dose || '' };
};
export const writeDose = ({ sets, word, amount }) => sets > 1 || word ? `${sets} ${word || 'set'}${sets === 1 ? '' : 's'} of ${amount || '1'}` : amount;
const amountSec = text => {
  const m = /(\d+)(?: to \d+)? ?(sec|min)[a-z]*( each side)?/i.exec(text || '');
  return m ? m[1] * (/min/i.test(m[2]) ? 60 : 1) * (m[3] ? 2 : 1) : 0;
};
const plainMinutes = dose => /^(\d+) (minutes?|seconds?)$/i.exec(dose || '');

/** A step in the shape the editor works with. "25 minutes" becomes a timer, and old style intervals too. */
export function cleanStep({ name, how, dose, timer, interval, emom, gentle, rest, off }) {
  const t = plainMinutes(dose), out = { name, how: how || '' };
  if (emom) out.emom = copy(emom);
  else if (timer) out.timer = { ...timer };
  else if (interval) out.timer = { ...interval, rounds: parseInt(dose) || 6 };
  else if (t) out.timer = { lead: t[1] * (/min/i.test(t[2]) ? 60 : 1) };
  else if (dose) out.dose = dose;
  if (gentle && Object.keys(gentle).length) out.gentle = gentle;
  if (rest != null) out.rest = rest;
  if (off) out.off = true;
  return out;
}

export const stepSec = s => {
  if (s.emom) return emomSec(s.emom);
  if (s.timer) return timerSec(s.timer);
  const d = readDose(s.dose), one = amountSec(d.amount) || amountSec(s.name) || (s.dose ? 40 : 120);
  return d.sets * one + (d.sets - 1) * (s.rest ?? (amountSec(d.amount) ? 20 : 60)) + 15;
};
/** A set takes about 40 seconds, and moving to the next exercise about a minute. */
export const liftSec = l => l.sets * 40 + (l.sets - 1) * l.restSec + 60;
const rowSec = (part, r) => part === 'lifts' ? liftSec(r) : stepSec(r);
const minutes = sec => Math.max(1, Math.round(sec / 60));
export const rowMin = (part, r) => minutes(rowSec(part, r));
/** The whole workout, to the minute, so that it always matches the rows added together. */
export const editMin = e => PARTS.flatMap(p => (e[p] || []).filter(r => !r.off).map(r => rowMin(p, r))).reduce((a, b) => a + b, 0);

/** What a step asks for, in a few words. */
export const stepText = s => {
  if (s.emom) return `${s.emom.warmSec ? clock(s.emom.warmSec) + ' warm-up, ' : ''}${s.emom.rounds} ${s.emom.rounds === 1 ? 'round' : 'rounds'} of ${s.emom.moves.length} moves`;
  const t = s.timer;
  if (!t) return s.dose || '';
  const lead = !t.lead ? '' : t.lead < 60 ? t.lead + ' sec' : t.lead % 60 ? clock(t.lead) : t.lead / 60 + ' min';
  return t.rounds ? [lead && lead + ' easy', `${(t.sets || 1) > 1 ? t.sets + ' x ' : ''}${t.rounds} x ${t.on} sec, ${t.off} sec easy`].filter(Boolean).join(', then ') : lead;
};
export const liftText = (l, unit = 'reps') => `${l.sets} x ${l.reps[0]}${l.reps[1] > l.reps[0] ? ' to ' + l.reps[1] : ''}${unit === 'seconds' ? ' sec' : ''}`;

/** Turns a built workout into a version that can be changed. */
export function toEdit(w) {
  if (w.items) return { name: w.name, kind: w.kind, items: w.items.map(cleanStep) };
  const cardio = w.cardioAfter ? [{ name: 'Easy cardio', timer: { lead: w.cardioAfter * 60 } }] : [];
  return { name: w.name, kind: 'lift', warm: (w.warmupSteps || w.warmup.map(name => ({ name }))).map(cleanStep),
    lifts: w.exercises.map(e => ({ ex: e.ex, ...(e.move ? { move: e.move } : {}), main: !!e.main, sets: e.sets, reps: [...e.range], restSec: e.restSec })),
    finish: [...cardio, ...(w.finishSteps || (w.finish ? [{ name: 'Finisher', how: w.finish.replace(/^Finisher: /, '') }] : []))].map(cleanStep) };
}

/** A shorter version that fits. It keeps the main lifts and drops the smaller things first. */
export function shorten(edit, target) {
  const e = copy(edit), fits = () => editMin(e) <= target, on = p => (e[p] || []).filter(r => !r.off);
  for (const p of PARTS) for (const r of e[p] || []) delete r.off;
  const dropped = [], drop = r => { if (!fits()) { r.off = true; dropped.push(r); } };
  const ease = (r, sec) => { // a long steady timer gives up only what is needed
    if (fits() || !r.timer) return;
    if (r.timer.rounds) { if (timerSec(r.timer) > sec) r.timer = { lead: sec, say: 'Keep moving' }; } else r.timer.lead = Math.max(Math.min(sec, r.timer.lead), r.timer.lead - (editMin(e) - target) * 60);
  };
  if (e.items) {
    for (const r of on('items')) while (r.emom && !fits()) {
      if (r.emom.warmSec > 300) r.emom.warmSec = Math.max(300, r.emom.warmSec - (editMin(e) - target) * 60);
      else if (r.emom.rounds > 1) r.emom.rounds--; else if (r.emom.warmSec) r.emom.warmSec = 0; else break;
    }
    const alone = on('items').length === 1;
    for (const r of on('items').filter(r => r.timer && !r.timer.rounds).reverse()) ease(r, alone ? 300 : 600);
    for (const r of on('items').filter(r => r.dose && !r.timer).reverse()) { const d = readDose(r.dose); if (!fits() && d.sets > 2) r.dose = writeDose({ ...d, sets: 2 }); }
    for (const r of on('items').filter(r => r.timer?.rounds > 4).reverse()) if (!fits()) r.timer.rounds = 4;
    for (const r of on('items').slice(alone ? 1 : 2).reverse()) drop(r);
  } else {
    const [row] = on('warm'), extra = on('lifts').filter(l => !l.main).reverse(), main = on('lifts').filter(l => l.main).reverse();
    for (const r of on('finish').reverse()) drop(r);
    if (row) ease(row, 300);
    for (const l of extra) drop(l);
    for (const r of on('warm').slice(1)) ease(r, 180);
    for (const l of main) if (!fits() && l.sets > 3) l.sets = 3;
    for (const l of main) if (!fits() && l.sets > 2) l.sets = 2;
    for (const l of main.slice(0, -1)) drop(l);
    for (const r of on('warm').slice(1)) drop(r);
  }
  // Something small may fit back in once a big one is gone.
  for (const r of dropped.reverse().sort((a, b) => !!b.main - !!a.main)) { delete r.off; if (!fits()) r.off = true; }
  return e;
}

/** Moves what you have done so far to a changed version of the same workout. Sets with no place to go are kept in more. */
export function carry(from, values, passed, to, first) {
  const same = (a, b) => a.group === b.group && a.name === b.name && (a.n || 1) === (b.n || 1);
  const out = { ...first }, used = new Set();
  for (const [k, v] of Object.entries(values)) if (!/^(lb|reps|ok|did)-/.test(k)) out[k] = v;
  const spot = (s, all) => { const i = all.findIndex((x, n) => !used.has(n) && x.key && x.ex === s.ex && x.n === s.n); if (i >= 0) used.add(i); return all[i]; };
  for (const s of to) {
    if (s.key) { const old = spot(s, from); if (old && (values['ok-' + old.key] || values['lb-' + old.key])) for (const f of ['lb', 'reps', 'ok']) if (values[`${f}-${old.key}`] != null) out[`${f}-${s.key}`] = values[`${f}-${old.key}`]; }
    else if (s.did) { const old = from.find(x => x.did && same(x, s)); if (old && values[old.did]) out[s.did] = values[old.did]; }
  }
  const more = JSON.parse(values.more || '[]');
  from.forEach((s, i) => { if (s.key && !used.has(i) && values['ok-' + s.key]) more.push({ ex: s.ex, reps: Math.round(parseFloat(values['reps-' + s.key]) || 0), lb: Math.max(0, parseFloat(values['lb-' + s.key]) || 0) }); });
  if (more.length) out.more = JSON.stringify(more);
  return { values: out, passed: to.flatMap((s, i) => passed.some(p => from[p] && same(from[p], s)) ? [i] : []) };
}
