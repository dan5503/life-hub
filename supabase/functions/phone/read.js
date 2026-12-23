// Turns what the iPhone shortcut sends into tasks and notes. No network or database in here, so it can be tested.
export const FIELD = '|~|', RECORD = '|~~|';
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

const records = (text, n) => String(text ?? '').split(RECORD).slice(0, -1) // whatever follows the last mark was cut short
  .map(r => r.replace(/^\s+/, '').split(FIELD).map(f => f.trim())).filter(f => f.length === n);
// The phone gives no lasting id, so the moment a thing was created stands in. Things made in the same second also go by name.
const withIds = (rows, kind) => {
  const made = new Map();
  for (const r of rows) made.set(r.made, (made.get(r.made) ?? 0) + 1);
  const seen = new Set(), out = [];
  for (const { made: at, ...r } of rows) {
    const id = `${kind}-${print(!at ? '|' + r.title : made.get(at) > 1 ? at + '|' + r.title : at)}`;
    if (!seen.has(id)) { seen.add(id); out.push({ id, ...r }); }
  }
  return out;
};

/** Reminders: title, due date, list, notes, created, completed. */
export const readReminders = text => withIds(records(text, 6).filter(f => f[0]).map(([title, due, list, note, made, done]) =>
  ({ made, title: title.slice(0, 300), ...readWhen(due), note: note.slice(0, 4000), list: list.slice(0, 80), done: /^(yes|true|1)$/i.test(done) })), 'reminder');

/** Notes: name, folder, body, created. The first line of a note is its name, so it is not repeated. */
export const readNotes = text => withIds(records(text, 4).filter(f => f[0] || f[2]).map(([title, , body, made]) =>
  ({ made, title: (title || 'Note').slice(0, 300), body: (title && body.startsWith(title) ? body.slice(title.length).trim() : body).slice(0, 20000) })), 'note');

const markOf = ({ id, done, ...r }) => print(JSON.stringify(r));

/**
 * What to change, given what was seen last time ({id: {mark, gone}}).
 * The phone only overrules the app when the thing changed on the phone since then, so ticks, edits and deletes made in the app stay.
 */
export const planReminders = (rows, seen, today, now = Date.now()) => {
  const add = [], patch = [], marks = [], here = new Set(rows.filter(r => !r.done).map(r => r.id));
  for (const r of rows) {
    const old = seen[r.id], mark = markOf(r), { id, done, list, ...f } = r;
    if (done) continue;
    if (!old) add.push({ id, data: { ...f, list, kind: 'task', done: false, repeat: '', alert: 'off', source: 'iphone', link: '', created: now } });
    else if (old.gone || old.mark !== mark) patch.push({ id, data: { ...f, list, done: false } });
    if (!old || old.gone || old.mark !== mark) marks.push({ id, mark, gone: false });
  }
  // Open last time and not there now: finished or deleted on the phone. An empty answer after a full one is more likely a phone that couldn't read them.
  const open = Object.keys(seen).filter(id => !seen[id].gone);
  if (here.size || open.length <= 3) for (const id of open) if (!here.has(id)) {
    patch.push({ id, data: { done: true, doneOn: today } });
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
