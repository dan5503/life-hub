// Turns what Health Auto Export sends into the hub's own workouts and daily numbers.
// Format: https://help.healthyapps.dev/en/health-auto-export/export-format
const list = (x) => Array.isArray(x) ? x : [];
const num = (x) => { const n = typeof x === "object" && x ? x.qty : x; return n !== null && n !== "" && Number.isFinite(+n) ? +n : null; };
const round = (n, places = 0) => Math.round(n * 10 ** places) / 10 ** places;
// "2024-02-06 14:30:00 -0800" is already in the wearer's own time, so its day and clock are read as written.
const stamp = (s) => /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)/.exec(String(s ?? ""));
const ms = (s) => Date.parse(String(s ?? "").replace(/^(\S+) (\S+) ([+-]\d\d):?(\d\d)$/, "$1T$2$3:$4"));
const kcal = (n, units) => /kj/i.test(units ?? "") ? n / 4.184 : n;

// Same kinds as kindOf in site/app.js, so a Watch workout meets the planned session it belongs to.
export const kindOf = (type) => /strength|weight|lift|core/i.test(type) ? "lift"
  : /hiit|interval|functional|plyo|cross|dynamic|circuit/i.test(type) ? "dynamic"
  : /yoga|stretch|mobility|pilates|flexib/i.test(type) ? "mobility"
  : /run|walk|hik|cycl|bik|swim|row|cardio|ellip|stair/i.test(type) ? "cardio" : "";

export const readWorkouts = (body, now = Date.now()) => list(body?.data?.workouts).flatMap((w) => {
  const at = stamp(w?.start);
  if (!at || !w.name) return [];
  const seconds = num(w.duration) ?? (ms(w.end) - ms(w.start)) / 1000;
  const far = num(w.distance), energy = num(w.activeEnergyBurned) ?? (Array.isArray(w.activeEnergy) ? null : num(w.activeEnergy));
  const avg = num(w.avgHeartRate) ?? num(w.heartRate?.avg), max = num(w.maxHeartRate) ?? num(w.heartRate?.max);
  return [{
    id: "watch-" + String(w.id ?? `${at[1]}-${at[2]}-${w.name}`).slice(0, 150),
    type: String(w.name).slice(0, 80), date: at[1], time: at[2],
    minutes: Number.isFinite(seconds) ? Math.max(0, Math.round(seconds / 60)) : 0,
    distance: far ? `${round(far, 2)} ${String(w.distance.units ?? "").slice(0, 6)}`.trim() : "",
    effort: "", note: "", source: "watch", created: now,
    ...(energy ? { kcal: Math.round(kcal(energy, (w.activeEnergyBurned ?? w.activeEnergy).units)) } : {}),
    ...(avg ? { avgHr: Math.round(avg) } : {}), ...(max ? { maxHr: Math.round(max) } : {}),
  }];
});

// name in the export: [field, how to combine several readings in a day, places]
const METRICS = {
  step_count: ["steps", "sum", 0], active_energy: ["kcal", "sum", 0], apple_exercise_time: ["exerciseMin", "sum", 0],
  resting_heart_rate: ["restingHr", "avg", 0], heart_rate_variability: ["hrv", "avg", 0],
  weight_body_mass: ["weightLb", "last", 1], vo2_max: ["vo2", "last", 1], sleep_analysis: ["sleepHours", "sum", 1],
};
const TOTALS = ["steps", "kcal", "exerciseMin", "sleepHours"];

export const readDays = (body) => {
  const days = {}, ignored = [];
  for (const m of list(body?.data?.metrics)) {
    const how = METRICS[m?.name];
    if (!how) { if (m?.name) ignored.push(String(m.name).slice(0, 60)); continue; }
    const [field, mix, places] = how, found = {};
    for (const x of list(m.data)) {
      let n, day;
      if (field === "sleepHours") {
        if (x.value !== undefined) { // one stretch of sleep, filed under the day it ended
          if (!/^(asleep|core|rem|deep|unspecified)$/i.test(x.value)) continue;
          n = num(x.qty); day = stamp(x.endDate ?? x.end ?? x.date);
        } else { // a night already added up
          n = num(x.totalSleep) || num(x.asleep) || (num(x.core) ?? 0) + (num(x.deep) ?? 0) + (num(x.rem) ?? 0);
          day = stamp(x.sleepEnd ?? x.date);
        }
      } else {
        n = num(x.qty); day = stamp(x.date);
        if (n !== null && field === "kcal") n = kcal(n, m.units);
        if (n !== null && field === "weightLb" && /kg/i.test(m.units ?? "")) n *= 2.20462;
      }
      if (n === null || !(n > 0) || !day) continue;
      (found[day[1]] ??= []).push([String(x.date ?? ""), n]);
    }
    for (const [day, all] of Object.entries(found)) {
      const total = all.reduce((s, [, n]) => s + n, 0);
      const v = mix === "sum" ? total : mix === "avg" ? total / all.length : all.sort((a, b) => a[0].localeCompare(b[0])).at(-1)[1];
      (days[day] ??= { date: day })[field] = round(v, places);
    }
  }
  return { days: Object.values(days), ignored };
};

/** Decides what to save, given what is already there: {seen, workouts, health}. */
export const plan = (workouts, days, have) => {
  const seen = new Set(have.seen), added = [], joined = [], taken = new Set();
  for (const w of workouts) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    const kind = kindOf(w.type);
    const mine = have.workouts.find((x) => x.plan && !x.watch && !taken.has(x.id) && x.date === w.date && kind && kindOf(x.type ?? "") === kind);
    const same = !mine && have.workouts.some((x) => (x.watch || x.source === "watch") && x.date === w.date && x.time === w.time);
    if (same) continue; // already pasted in by hand
    if (!mine) { added.push(w); continue; }
    taken.add(mine.id);
    const { kcal, avgHr, maxHr } = w;
    joined.push(JSON.parse(JSON.stringify({ id: mine.id, watch: true, time: w.time, minutes: w.minutes || mine.minutes, distance: w.distance || mine.distance || "", kcal, avgHr, maxHr })));
  }
  // A phone may send only part of a day. A day's total never goes down, so the larger one is right.
  const kept = days.map((d) => {
    const old = have.health[d.date] ?? {}, out = { ...d };
    for (const k of TOTALS) if (out[k] !== undefined && old[k] > out[k]) out[k] = old[k];
    return out;
  });
  return { added, joined, days: kept, ids: workouts.map((w) => w.id) };
};
