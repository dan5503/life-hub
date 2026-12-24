import test from 'node:test';
import assert from 'node:assert/strict';
import { allowed, pickCalendars, readEvents, planFinish, planNotes, planReminders, readNotes, readReminders, readWhen } from '../supabase/functions/phone/read.js';

const send = rows => rows.map(([title, due, made]) => `Reminder: ${title}\nDue: ${due}\nMade: ${made}`).join('\n');
const milk = ['Buy milk', 'Dec 28, 2026 at 5:30\u202fPM', 'Dec 1, 2026 at 9:00 AM'];
const dues = ['Pay dues', 'Dec 31, 2026 at 12:00 AM', 'Dec 1, 2026 at 9:00 AM'];
const seenAfter = (p, seen = {}) => ({ ...seen, ...Object.fromEntries(p.marks.map(({ id, ...m }) => [id, m])) });

test('dates keep the time on the phone, whatever the style', () => {
  assert.deepEqual(readWhen('2026-12-28T17:30:00-05:00'), { date: '2026-12-28', time: '17:30' });
  assert.deepEqual(readWhen('Dec 28, 2026 at 5:30\u202fPM'), { date: '2026-12-28', time: '17:30' });
  assert.deepEqual(readWhen('December 28, 2026 at 12:05 AM'), { date: '2026-12-28', time: '00:05' });
  assert.deepEqual(readWhen('2026-12-31T00:00:00-05:00'), { date: '2026-12-31', time: '' });
  for (const no of ['', undefined, 'soon', '2026-02-31T10:00:00Z']) assert.deepEqual(readWhen(no), { date: '', time: '' });
});
test('reminders are read, with or without a date, even made in the same minute', () => {
  const r = readReminders(send([milk, dues, ['No date', '', milk[2]]]));
  assert.deepEqual(r.map(x => [x.title, x.date, x.time]), [['Buy milk', '2026-12-28', '17:30'], ['Pay dues', '2026-12-31', ''], ['No date', '', '']]);
  assert.equal(new Set(r.map(x => x.id)).size, 3);
  assert.equal(readReminders('reminder:Buy milk\r\n due: \r\nmade:today')[0].title, 'Buy milk');
  assert.equal(readReminders('Reminder: Two\nlines\nDue: \nMade: x')[0].title, 'Two\nlines');
  for (const no of ['', undefined, 'hello', 'Reminder: \nDue: \nMade: ']) assert.equal(readReminders(no).length, 0);
});
test('new reminders become tasks that do not alert twice; sending again changes nothing', () => {
  const rows = readReminders(send([milk, dues])), p = planReminders(rows, {}, '2026-12-23');
  assert.equal(p.add.length, 2);
  assert.equal(p.add[0].data.alert, 'off');
  assert.deepEqual(planReminders(rows, seenAfter(p), '2026-12-23'), { add: [], patch: [], marks: [] });
});
test('a change on the phone updates the task, a new day reopens it', () => {
  const p = planReminders(readReminders(send([milk])), {}, '2026-12-23');
  const later = readReminders(send([[milk[0], 'Jan 4, 2027 at 5:30 PM', milk[2]]]));
  const q = planReminders(later, seenAfter(p), '2026-12-23');
  assert.equal(q.add.length, 0);
  assert.equal(q.patch[0].id, p.add[0].id);
  assert.deepEqual([q.patch[0].data.date, q.patch[0].data.done], ['2027-01-04', false]);
});
test('finished on the phone means done here, and undone there reopens it', () => {
  const p = planReminders(readReminders(send([milk, dues])), {}, '2026-12-23'), seen = seenAfter(p);
  { const text = send([milk]);
    const q = planReminders(readReminders(text), seen, '2026-12-24');
    assert.deepEqual(q.patch, [{ id: p.add[1].id, data: { done: true, doneOn: '2026-12-24' } }]);
    assert.equal(planReminders(readReminders(text), seenAfter(q, seen), '2026-12-25').patch.length, 0);
    assert.equal(planReminders(readReminders(send([milk, dues])), seenAfter(q, seen), '2026-12-25').patch[0].data.done, false);
  }
});
test('an empty answer does not finish everything', () => {
  const seen = seenAfter(planReminders(readReminders(send([milk])), {}, '2026-12-23'));
  assert.equal(planReminders([], seen, '2026-12-23').patch.length, 0);
});
test('notes arrive once, update when changed, and are never removed', () => {
  const note = (body, made = 'Dec 1, 2026 at 9:00 AM') => `Note: Gate code\nMade: ${made}\nText: Gate code\n${body}`;
  const p = planNotes(readNotes(note('Reminder: call\nNote: it is on the card') + '\n' + note('Other', 'Dec 2, 2026 at 9:00 AM')), {});
  assert.deepEqual(p.add.map(x => [x.data.title, x.data.body]), [['Gate code', 'Reminder: call\nNote: it is on the card'], ['Gate code', 'Other']]);
  const seen = seenAfter(planNotes(readNotes(note('Old')), {}));
  assert.equal(planNotes(readNotes(note('Old')), seen).marks.length, 0);
  assert.equal(planNotes(readNotes(note('New card')), seen).patch[0].data.body, 'New card');
  assert.equal(planNotes([], seen).patch.length, 0);
});

test('every calendar starts on, the owner can turn one off, and the feed from the hub itself is left out', () => {
  const c = pickCalendars('Home\nLife Hub\nHome\nme@example.com\nFamily', { Family: false });
  assert.deepEqual(c.filter(x => x.on).map(x => x.name), ['Home', 'me@example.com']);
  assert.equal(allowed(c), '|Home|\n|me@example.com|');
});
test('events keep their time, all-day ones cover each day, and other calendars are dropped', () => {
  const ev = (t, a, b, all, c, w = '') => `Event: ${t}\nStarts: ${a}\nEnds: ${b}\nAll day: ${all}\nCalendar: ${c}\nWhere: ${w}`;
  const out = readEvents([ev('Dentist', '2026-12-28T17:30:00-05:00', '2026-12-28T18:00:00-05:00', 'No', 'Home', '1 Main St\nTown'), ev('Trip', 'Dec 22, 2026 at 12:00 AM', 'Dec 25, 2026 at 11:59 PM', 'Yes', 'Home'),
    ev('One day', '2026-12-30T00:00:00-05:00', '2026-12-30T00:00:00-05:00', 'Yes', 'Home'), ev('Work', '2026-12-28T17:30:00-05:00', '2026-12-28T18:00:00-05:00', 'No', 'Tickets'), ev('Earlier', '2026-12-23T09:00:00-05:00', '', 'No', 'Home')].join('\n'),
    '2026-12-24', [{ name: 'Home', on: true }, { name: 'Tickets', on: false }]);
  assert.deepEqual(out.map(e => [e.title, e.date, e.time, e.place]), [['Trip', '2026-12-24', '', ''], ['Trip', '2026-12-25', '', ''], ['Dentist', '2026-12-28', '17:30', '1 Main St, Town'], ['One day', '2026-12-30', '', '']]);
});

test('a reminder ticked in the app is finished on the phone, and only that one', () => {
  const start = p => [p.add.map(a => a.id), seenAfter(p)];
  const text = send([milk, dues]), [ids, seen] = start(planReminders(readReminders(text), {}, '2026-12-23'));
  assert.deepEqual(planFinish(text, seen, []), { ids: [], words: '' });
  assert.deepEqual(planFinish(text, seen, [ids[1]]), { ids: [ids[1]], words: send([dues]) });
  assert.deepEqual(planFinish(text, seen, ids).words, send([milk]) + '\n---\n' + send([dues]));
  assert.deepEqual(planFinish(text, {}, ids).ids, []); // never seen before
  assert.deepEqual(planFinish(text, { ...seen, [ids[0]]: { ...seen[ids[0]], gone: true } }, [ids[0]]).ids, []); // opened again on the phone
  assert.deepEqual(planFinish(send([[milk[0], 'Dec 29, 2026 at 5:30 PM', milk[2]]]), seen, [ids[0]]).ids, []); // moved, or the next turn of a repeating one
});
test('reminders that cannot be told apart are never finished', () => {
  const tick = rows => { const text = send(rows), p = planReminders(readReminders(text), {}, '2026-12-23'); return [planFinish(text, seenAfter(p), [p.add[0].id]).ids.length, planFinish(text, seenAfter(p), p.add.map(a => a.id)).ids.length]; };
  assert.deepEqual(tick([milk, milk]), [0, 0]);
  assert.deepEqual(tick([milk, [milk[0], 'Dec 30, 2026 at 1:00 PM', milk[2]]]), [0, 0]); // same name, made the same minute
  assert.deepEqual(tick([milk, [milk[0], milk[1], 'Dec 2, 2026 at 9:00 AM']]), [1, 2]); // same name, made at another time
  assert.deepEqual(tick([milk, ['BUY MILK', milk[1], milk[2]]]), [0, 0]);
});
test('one finished from the app and opened again there stays open', () => {
  const p = planReminders(readReminders(send([milk, dues])), {}, '2026-12-23'), seen = seenAfter(p), id = p.add[1].id;
  const q = planReminders(readReminders(send([milk])), { ...seen, [id]: { ...seen[id], asked: true } }, '2026-12-24');
  assert.deepEqual([q.patch, q.marks.map(m => [m.id, m.gone])], [[], [[id, true]]]);
});
