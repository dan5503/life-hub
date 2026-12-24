// Turns what the iPhone shortcut sends into tasks and notes. No network or database in here, so it can be tested.
const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const two = n => String(n).padStart(2, '0');

/** A date as the phone wrote it, kept as wall-clock time. Midnight means "no time", which is how Reminders marks a whole day. */
export const readWhen = s => {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  let y, mo, d, h = 0, mi = 0, m = s.match(/^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d))?/);
  if (m) [y, mo, d, h, mi] = m.slice(1).map(x => +(x ?? 0));
  else if ((m = s.match(/^(?:[A-Za-z]+, )?([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})(?:,? (?:at )?(\d{1,2}):(\d\d) ?([AP])M)?/i))) { // what a US phone shows by default
    [y, mo, d] = [+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]];
    if (m[4]) [h, mi] = [+m[4] % 12 + (/p/i.test(m[6]) ? 12 : 0), +m[5]];
  } else return { date: '', time: '' };
  const real = new Date(Date.UTC(y, mo - 1, d));
  if (real.getUTCMonth() !== mo - 1 || real.getUTCDate() !== d || h > 23 || mi > 59) return { date: '', time: '' };
  return { date: `${y}-${two(mo)}-${two(d)}`, time: h || mi ? `${two(h)}:${two(mi)}` : '' };
};

/** A short, stable fingerprint of some words. */
export const print = s => {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const c of String(s)) { const n = c.codePointAt(0); a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
};

// Each thing arrives as labelled lines, short enough to type into a shortcut by hand:
//   Reminder: Buy milk          Note: Gate code
//   Due: Dec 28, 2026 at 5 PM   Made: Dec 1, 2026 at 9:00 AM
//   Made: Dec 1, 2026 at 9 AM   Text: Gate code ...
// A new one starts only where its first two labels follow each other, so the same words inside a note don't split it.
const START = /^[ \t]*(?:Reminder:.*\r?\n(?:(?![ \t]*(?:Reminder|Note|Due|Made):).*\r?\n)*?[ \t]*Due:|Note:.*\r?\n[ \t]*Made:|Event:.*\r?\n[ \t]*Starts:)/gim;
const pieces = text => { text = String(text ?? ''); const at = [...text.matchAll(START)].map(m => m.index); return at.map((x, i) => text.slice(x, at[i + 1])); };

/** The phone gives no lasting id, so when a thing was made, plus a reminder's name, stands in. */
const once = rows => [...new Map(rows.map(r => [r.id, r])).values()];

export const readReminders = text => once(pieces(text).map(p => p.match(/^\s*Reminder:([\s\S]*?)\r?\n[ \t]*Due:(.*)\r?\n[ \t]*Made:(.*)/i)).filter(m => m?.[1].trim()).map(m => {
  const title = m[1].trim();
  return { id: 'reminder-' + print(m[3].trim() + '|' + title), title: title.slice(0, 300), ...readWhen(m[2]) };
}));

/** The first line of a note is its name, so it is not repeated. Notes made in the same minute also go by name. */
export const readNotes = text => {
  const rows = pieces(text).map(p => p.match(/^\s*Note:(.*)\r?\n[ \t]*Made:(.*)\r?\n[ \t]*Text:([\s\S]*)/i)).filter(m => m && (m[1] + m[3]).trim()).map(m => m.slice(1).map(x => x.trim()));
  return once(rows.map(([title, made, body]) => ({
    id: 'note-' + print(!made || rows.filter(r => r[1] === made).length > 1 ? made + '|' + title : made),
    title: (title || 'Note').slice(0, 300),
    body: (title && body.startsWith(title) ? body.slice(title.length).trim() : body).slice(0, 20000),
  })));
};

/** Each reminder just as the phone wrote it, by id. One whose name and moment another shares is left out, since they can't be told apart. */
const asWritten = text => {
  const by = new Map();
  for (const p of pieces(text)) {
    const words = p.match(/^\s*(Reminder:[\s\S]*?\r?\n[ \t]*Due:.*\r?\n[ \t]*Made:.*)/i)?.[1], [r] = readReminders(p);
    if (words && r) by.set(r.id, by.has(r.id) ? '' : words);
  }
  return by;
};
/**
 * Reminders ticked in the app and still open on the phone, for the shortcut to mark complete: {ids, words}.
 * One that changed on the phone since it was ticked is left alone: that includes the next turn of a repeating one.
 * The shortcut looks for each reminder's own words inside these, so any that would also catch another reminder are left out.
 */
export const planFinish = (text, seen, ticked) => {
  const written = asWritten(text), low = s => s.toLowerCase(), done = new Set(ticked), ids = [];
  for (const r of readReminders(text)) {
    const words = written.get(r.id), old = seen[r.id];
    if (!words || !done.has(r.id) || !old || old.gone || old.mark !== markOf(r)) continue;
    const caught = pieces(text).filter(p => low(words).includes(low(p.trim())));
    if (caught.length === 1) ids.push(r.id);
  }
  return { ids, words: ids.map(id => written.get(id)).join('\n---\n') };
};

const markOf = ({ id, ...r }) => print(JSON.stringify(r));

/**
 * What to change, given what was seen last time ({id: {mark, gone, asked}}). Asked means the app had the phone finish it.
 * The phone only overrules the app when the thing changed on the phone since then, so ticks, edits and deletes made in the app stay.
 */
export const planReminders = (rows, seen, today, now = Date.now()) => {
  const add = [], patch = [], marks = [], here = new Set(rows.map(r => r.id));
  for (const r of rows) {
    const old = seen[r.id], mark = markOf(r), { id, ...f } = r;
    if (!old) add.push({ id, data: { ...f, note: '', kind: 'task', done: false, repeat: '', alert: 'off', source: 'iphone', link: '', created: now } });
    else if (old.gone || old.mark !== mark) patch.push({ id, data: { ...f, done: false } });
    if (!old || old.gone || old.mark !== mark) marks.push({ id, mark, gone: false });
  }
  // Open last time and not there now: finished or deleted on the phone. Nothing at all is never sent here, since it may mean the phone could not read them.
  const open = Object.keys(seen).filter(id => !seen[id].gone);
  if (here.size) for (const id of open) if (!here.has(id)) {
    if (!seen[id].asked) patch.push({ id, data: { done: true, doneOn: today } }); // finished from the app, so if it's open there again, that was on purpose
    marks.push({ id, mark: seen[id].mark, gone: true });
  }
  return { add, patch, marks };
};
/** Notes come and update. One that leaves the folder stays in the app, so nothing written is ever lost by moving it. */
export const planNotes = (rows, seen, now = Date.now()) => {
  const add = [], patch = [], marks = [];
  for (const { id, ...f } of rows) {
    const old = seen[id], mark = markOf(f);
    if (old?.mark === mark) continue;
    old ? patch.push({ id, data: { ...f, updated: now } }) : add.push({ id, data: { ...f, pin: false, source: 'iphone', link: '', created: now, updated: now } });
    marks.push({ id, mark, gone: false });
  }
  return { add, patch, marks };
};

/** Calendars found on the phone. Work and unknown ones start off: only names that are plainly personal start on, and the owner's own choice wins. */
export const pickCalendars = (text, choice = {}) => [...new Set(String(text ?? '').split(/\r?\n/).map(x => x.trim().slice(0, 100)).filter(Boolean))].sort().slice(0, 60)
  .map(name => ({ name, on: typeof choice[name] === 'boolean' ? choice[name] : /^(home|personal|family|birthdays|(us |united states )?holidays( in (the )?united states)?)$/i.test(name) }));
/** What the shortcut checks each event's calendar against. */
export const allowed = calendars => calendars.filter(c => c.on).map(c => `|${c.name}|`).join('\n');

const DAY = 864e5, dayMs = d => Date.parse(d + 'T00:00:00Z');
/** Events as the app shows them, one entry per day: {title, date, time, place, from}. */
export const readEvents = (text, today, calendars) => {
  const on = new Set(calendars.filter(c => c.on).map(c => c.name)), first = dayMs(today), last = first + 60 * DAY;
  return pieces(text).map(p => p.match(/^\s*Event:(.*)\r?\n[ \t]*Starts:(.*)\r?\n[ \t]*Ends:(.*)\r?\n[ \t]*All day:(.*)\r?\n[ \t]*Calendar:(.*)(?:\r?\n[ \t]*Where:([\s\S]*))?/i)).filter(Boolean).flatMap(m => {
    const [title, starts, ends, all, from, where] = m.slice(1).map(x => (x ?? '').trim()), a = readWhen(starts), b = readWhen(ends);
    if (!a.date || !on.has(from)) return [];
    const base = { title: (title || 'Busy').slice(0, 200), place: where.replace(/\s*\n\s*/g, ', ').slice(0, 200), from };
    if (!/^(yes|true|1)$/i.test(all)) return dayMs(a.date) >= first ? [{ ...base, date: a.date, time: a.time || '00:00' }] : [];
    const start = dayMs(a.date), end = b.date ? dayMs(b.date) + (b.time || b.date === a.date ? DAY : 0) : start + DAY, out = []; // an end at midnight means the day before was the last
    for (let d = Math.max(start, first); d < Math.min(Math.max(end, start + DAY), last); d += DAY) out.push({ ...base, date: new Date(d).toISOString().slice(0, 10), time: '' });
    return out;
  }).sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time)).slice(0, 500);
};
