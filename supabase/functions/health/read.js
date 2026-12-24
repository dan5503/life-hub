// Turns what the phone sends into the hub's own workouts and daily numbers. Two senders are understood:
// the hub's own iPhone shortcut (body.samples), and the Health Auto Export app (body.data).
// Health Auto Export's format: https://help.healthyapps.dev/en/health-auto-export/export-format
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
  exercise_estimate: ["exerciseEst", "sum", 0], // our own, see exerciseMinutes
};
const TOTALS = ["steps", "kcal", "exerciseMin", "exerciseEst", "sleepHours"];

const daily = (metrics) => {
  const days = {}, ignored = [];
  for (const m of metrics) {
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

export const readDays = (body) => daily([...list(body?.data?.metrics), ...shortcutMetrics(body?.samples)]);

/* ---------- the iPhone shortcut ----------
   Each group is a few strings with one line per sample: {start, value, end?, source?, unit?}. */
/** Kinds the shortcut reads one at a time after the main ones, surest first. */
export const EXTRAS = ["sleep", "resting_heart_rate", "hrv", "exercise", "weight"];
/** The same for the newer shortcut, which also reads the heart (beats, with distance beside it) this way, since that
 *  takes longest. Exercise is left out, because iPhones that give no access to it would stop there: exerciseMinutes
 *  stands in. Weight waits until the heart is known to arrive. The shortcut can still read both, so putting them back
 *  here is all it takes. */
export const JOBS = ["sleep", "resting_heart_rate", "hrv", "beats"];
/** One of those arrives as {kind, samples: {one: {...}, two: {...}}}; everything after this reads it under its own name. */
export const named = (body) => {
  const { one, two } = body?.samples ?? {};
  // The shortcut's fields keep what the kind before left in them, so only the ones each kind fills are used.
  if (body?.kind === "beats") return { ...body, samples: { heart_rate: { start: one?.start, value: one?.value }, distance: two } };
  return EXTRAS.includes(body?.kind) ? { ...body, samples: { [body.kind]: one } } : body;
};
/** How many of the newest readings to ask for, given the hours since the last ones came. At rest a Watch takes about 22 an
 *  hour and in a workout 12 a minute, so this covers the gap and a workout. The most is what a phone can take: one stopped at 3000. */
const MOST = 1200;
export const howMany = (hours) => {
  const beats = hours === null || hours === undefined ? MOST : Math.round(Math.min(MOST, Math.max(1000, 300 + 50 * hours)));
  return { beats, miles: Math.round(beats / 3) };
};
/** True when a send from the shortcut holds no reading at all, so its owner isn't told that all is well. */
export const blank = (body) => !!body?.samples && !Object.values(body.samples).some((g) => rows(g).length);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const two = (n) => String(n).padStart(2, "0");

/** A date as the phone wrote it, kept as wall-clock time: ISO, or what a US iPhone shows by default. */
const readWhen = (s) => {
  s = String(s ?? "").replace(/\s+/g, " ").trim();
  let m = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d))?/.exec(s);
  if (m) return { date: m[1], time: m[2] ?? "" };
  m = /^(?:[A-Za-z]+, )?([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})(?:,? (?:at )?(\d{1,2}):(\d\d)(?::\d\d)? ?([AP])M)?/i.exec(s);
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : 0;
  if (!month) return { date: "", time: "" };
  return { date: `${m[3]}-${two(month)}-${two(+m[2])}`, time: m[4] ? `${two(+m[4] % 12 + (/p/i.test(m[6]) ? 12 : 0))}:${m[5]}` : "" };
};
const lines = (x) => (Array.isArray(x) ? x.map(String) : String(x ?? "").split(/\r?\n/)).map((l) => l.trim());
const figure = (s) => { const m = /-?\d[\d,]*(?:\.\d+)?/.exec(s ?? ""); return m ? +m[0].replace(/,/g, "") : null; };
const rows = (g) => {
  if (!g || typeof g !== "object") return [];
  const start = lines(g.start), value = lines(g.value), end = lines(g.end), source = lines(g.source);
  if (start.length !== value.length) return []; // the lines no longer pair up, so none can be trusted
  const paired = (a) => a.length === start.length ? a : [];
  return start.map((at, i) => ({ at: readWhen(at), end: readWhen(paired(end)[i]), text: value[i], n: figure(value[i]), source: paired(source)[i] ?? "" })).filter((r) => r.at.date)
    .sort((a, b) => stampOf(a.at).localeCompare(stampOf(b.at))); // the phone sends the newest first
};
// The phone and the Watch both count steps and distance. Adding them would double it, so the busier one is used.
const busiest = (rs) => {
  const by = new Map();
  for (const r of rs) by.set(r.source, [...(by.get(r.source) ?? []), r]);
  const sum = (a) => a.reduce((n, r) => n + r.n, 0);
  return [...by.values()].sort((a, b) => sum(b) - sum(a))[0] ?? [];
};
const NAMES = { steps: "step_count", active_energy: "active_energy", exercise: "apple_exercise_time", resting_heart_rate: "resting_heart_rate", hrv: "heart_rate_variability", weight: "weight_body_mass", vo2: "vo2_max" };
// "The last 7 days" starts partway through a day, so the oldest day's total would be too low.
const wholeDays = (days) => days.size > 1 ? [...days].sort((a, b) => a[0].localeCompare(b[0])).slice(1) : [...days];
const stampOf = (w) => `${w.date} ${w.time || "00:00"}`;

const shortcutMetrics = (samples) => {
  const out = [];
  for (const [group, name] of Object.entries(NAMES)) {
    const rs = rows(samples?.[group]).filter((r) => r.n !== null);
    const days = Map.groupBy(rs, (r) => r.at.date), adds = METRICS[name][1] === "sum";
    const unit = samples?.[group]?.unit || (rs[0]?.text.match(/[a-z]+/i)?.[0] ?? "");
    out.push({ name, units: unit, data: (adds ? wholeDays(days) : [...days]).flatMap(([, d]) => adds ? busiest(d) : d).map((r) => ({ date: stampOf(r.at), qty: r.n })) });
  }
  const nights = Map.groupBy(rows(samples?.sleep).filter((r) => r.end.date && /^(asleep|core|rem|deep|unspecified)/i.test(r.text)), (r) => r.end.date);
  out.push({ name: "sleep_analysis", data: wholeDays(nights).map(([day, rs]) => ({ date: day + " 12:00", totalSleep: covered(rs) / 60 })) });
  out.push({ name: "exercise_estimate", data: exerciseMinutes(samples) });
  return out;
};
const minuteOf = (w) => Date.parse(`${w.date}T${w.time || "00:00"}Z`) / 6e4;
// Minutes covered by any stretch, so two trackers saying the same thing count once.
const covered = (rs) => {
  let total = 0, upTo = -Infinity;
  for (const [a, b] of rs.map((r) => [minuteOf(r.at), minuteOf(r.end)]).sort((x, y) => x[0] - y[0])) {
    if (b > upTo) { total += b - Math.max(a, upTo); upTo = b; }
  }
  return total;
};

/** Shortcuts can't read workouts, but the Watch checks the heart every few seconds during one and only every few
 *  minutes otherwise. A long enough run of busy minutes is a workout. The newest Watches check that often all day,
 *  so on those a minute only counts when the heart is also working well above its usual rate. */
const BUSY = 3, PAUSE = 5, SHORTEST = 10, WORKING = 30, EASY = 95;
const mean = (rs) => rs.reduce((n, r) => n + r.n, 0) / rs.length;
const middle = (a) => a.sort((x, y) => x - y)[a.length >> 1];
const stretches = (samples) => {
  const beats = rows(samples?.heart_rate).filter((r) => r.n > 20 && r.n < 250);
  const minutes = Map.groupBy(beats, (r) => minuteOf(r.at)), rate = (m) => mean(minutes.get(m));
  const all = [...minutes.keys()].sort((a, b) => a - b), blocks = [];
  const busy = all.filter((m) => minutes.get(m).length >= BUSY);
  const allDay = busy.length > 0.3 * (all.at(-1) - all[0] + 1) && busy.length > 240;
  const usual = middle(all.map(rate));
  const active = allDay ? busy.filter((m) => rate(m) >= Math.max(EASY, usual + WORKING)) : busy;
  for (const m of active) {
    const last = blocks.at(-1);
    if (last && m - last.to <= PAUSE) last.to = m; else blocks.push({ from: m, to: m });
  }
  return { beats, minutes, all, allDay, blocks: blocks.filter((b) => b.to - b.from + 1 >= SHORTEST) };
};

export const findWorkouts = (samples, now = Date.now()) => {
  const { beats, all, blocks } = stretches(samples);
  const km = /km|kilom/i.test(samples?.distance?.unit ?? "") || /\bkm\b/i.test(lines(samples?.distance?.value)[0]);
  const far = rows(samples?.distance).filter((r) => r.n !== null);
  return blocks.filter((b) => b.from - all[0] > PAUSE // may have begun before the first sample sent
    && all.at(-1) - b.to > PAUSE) // may still be going; the next send has the rest
    .map((b) => {
      const inside = (r) => { const m = minuteOf(r.at); return m >= b.from && m <= b.to; };
      const hr = beats.filter(inside), length = b.to - b.from + 1;
      const miles = busiest(far.filter(inside)).reduce((n, r) => n + r.n, 0) * (km ? 0.621371 : 1), mph = miles / (length / 60);
      const moved = miles >= 0.5 && mph >= 2;
      return {
        id: `heart-${hr[0].at.date}-${hr[0].at.time || "00:00"}`, type: moved ? (mph > 4.5 ? "Run" : "Walk") : "Workout",
        date: hr[0].at.date, time: hr[0].at.time || "00:00", minutes: length, distance: moved ? `${round(miles, 2)} mi` : "",
        effort: "", note: "", source: "watch", created: now, found: true,
        avgHr: Math.round(mean(hr)), maxHr: Math.round(Math.max(...hr.map((r) => r.n))),
      };
    });
};

/** Stands in for Apple's Exercise Minutes, which the shortcut can't always read: the minutes of a workout when the
 *  heart was working well above its resting rate. Exercise outside a workout is read too rarely to count, so the real
 *  number may be higher, and a day without a workout gets no number instead of a zero. */
const DAWN = 5 * 60;
const exerciseMinutes = (samples) => {
  const { minutes, all, allDay, blocks } = stretches(samples);
  if (!all.length) return [];
  // Long workouts would raise the usual rate, so it comes from the quiet minutes when there are any.
  const quiet = allDay ? all : all.filter((m) => minutes.get(m).length < BUSY);
  const enough = Math.max(EASY, (quiet.length ? middle(quiet.map((m) => mean(minutes.get(m)))) : 0) + WORKING);
  const dayOf = (m) => new Date(m * 6e4).toISOString().slice(0, 10), oldest = dayOf(all[0]);
  const cut = all[0] % 1440 > DAWN; // the oldest day began before these samples do
  return all.filter((m) => blocks.some((b) => m >= b.from && m <= b.to) && mean(minutes.get(m)) >= enough && !(cut && dayOf(m) === oldest))
    .map((m) => ({ date: dayOf(m) + " 12:00", qty: 1 }));
};

const overlap = (a, b, slack = 0) => {
  if (!a.time || !b.time) return false;
  const from = (x) => minuteOf(x), to = (x) => from(x) + Math.max(5, +x.minutes || 0);
  return from(a) < to(b) + slack && from(b) < to(a) + slack;
};

/** Decides what to save, given what is already there: {seen, workouts, health}. */
export const plan = (workouts, days, have) => {
  const seen = new Set(have.seen), added = [], joined = [], taken = new Set();
  for (const w of workouts) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    const kind = kindOf(w.type);
    // The same workout may already be here from the other sender, or pasted in by hand.
    if (have.workouts.some((x) => (x.watch || x.source === "watch") && x.date === w.date && overlap(x, w))) continue;
    // One found from heart rate has no kind of its own, so it meets a planned session by the clock instead.
    const mine = have.workouts.find((x) => x.plan && !x.watch && !taken.has(x.id) && x.date === w.date
      && (w.found ? overlap(x, w, 30) : kind && kindOf(x.type ?? "") === kind));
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
