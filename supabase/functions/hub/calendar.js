// Reads someone's own calendar address (iCalendar) and lists what is on it for the next few weeks.
const HOSTS = [/^calendar\.google\.com$/, /(^|\.)icloud\.com$/, /^outlook\.(live|office|office365)\.com$/];

/** The address to fetch, or null if it isn't a calendar service we know. */
export const calendarUrl = (raw) => {
  try {
    const u = new URL(String(raw).trim().replace(/^webcal:/i, "https:"));
    return u.protocol === "https:" && !u.port && !u.username && HOSTS.some((h) => h.test(u.hostname)) ? u.href : null;
  } catch { return null; }
};

/** Fetch a calendar, checking every redirect against the same list. */
export const fetchCalendar = async (raw) => {
  let url = calendarUrl(raw);
  for (let hop = 0; url && hop < 4; hop++) {
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(12000) });
    if (r.status >= 300 && r.status < 400) { url = calendarUrl(new URL(r.headers.get("location") ?? "", url).href); await r.body?.cancel(); continue; }
    if (!r.ok) throw new Error("calendar answered " + r.status);
    const text = await r.text();
    if (text.length > 15e6 || !text.trimStart().startsWith("BEGIN:VCALENDAR")) throw new Error("not a calendar");
    return text;
  }
  throw new Error("calendar address not allowed");
};

const DAY = 864e5, utc = (day) => Date.parse(day + "T00:00:00Z"), isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** Everything between `from` (YYYY-MM-DD) and `days` later, as {title, date, time, end, place} in time zone `tz`. */
export const expand = (ICAL, text, from, days, tz) => {
  const root = new ICAL.Component(ICAL.parse(text)), out = [], first = utc(from), last = first + days * DAY;
  for (const z of root.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(z);
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  // Google files often name a zone without describing it, so fall back to the platform's own zones.
  const instant = (t, prop) => {
    const id = prop?.getParameter("tzid");
    if (id && t.zone?.tzid !== id || t.zone === ICAL.Timezone.localTimezone) {
      const wall = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
      const off = (ms, zone) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(ms).map((x) => [x.type, +x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms; };
      let zone = id || tz; try { new Intl.DateTimeFormat("en", { timeZone: zone }); } catch { zone = tz; }
      const guess = wall - off(wall, zone); return wall - off(guess, zone);
    }
    return t.toJSDate().getTime();
  };
  const add = (ev, start, end) => {
    if (ev.component.getFirstPropertyValue("status") === "CANCELLED") return;
    const base = { title: String(ev.summary || "Busy").slice(0, 200), place: String(ev.location || "").slice(0, 200) };
    if (start.isDate) {
      const a = utc(start.toString().slice(0, 10)), b = Math.max(a + DAY, utc(end.toString().slice(0, 10)));
      for (let d = Math.max(a, first); d < Math.min(b, last); d += DAY) out.push({ ...base, date: isoDay(d), time: "" });
      return;
    }
    const prop = ev.component.getFirstProperty("dtstart"), at = fmt.format(instant(start, prop)).split(", ");
    if (utc(at[0]) >= first && utc(at[0]) < last) out.push({ ...base, date: at[0], time: at[1] });
  };
  const all = root.getAllSubcomponents("vevent").map((c) => new ICAL.Event(c)).filter((e) => e.startDate);
  const masters = new Set(all.filter((e) => !e.isRecurrenceException()).map((e) => e.uid));
  for (const ev of all) {
    try {
      if (ev.isRecurrenceException()) { if (!masters.has(ev.uid)) add(ev, ev.startDate, ev.endDate); continue; }
      if (!ev.isRecurring()) { add(ev, ev.startDate, ev.endDate); continue; }
      for (const x of all) if (x.uid === ev.uid && x.isRecurrenceException()) ev.relateException(x);
      const it = ev.iterator(); let t, n = 0;
      while ((t = it.next()) && n++ < 20000) {
        if (utc(t.toString().slice(0, 10)) > last + 60 * DAY) break; // a moved one can start earlier than its slot
        const o = ev.getOccurrenceDetails(t); add(o.item, o.startDate, o.endDate);
      }
    } catch (e) { console.warn("skipped an event:", e.message); }
  }
  return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).slice(0, 500);
};
