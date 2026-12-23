import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELD, RECORD, planNotes, planReminders, readNotes, readReminders, readWhen } from '../supabase/functions/phone/read.js';

const send = rows => rows.map(r => r.join(FIELD) + RECORD).join('\n');
const milk = ['Buy milk', '2026-12-28T17:30:00-05:00', 'Home', '', '2026-12-01T09:00:01-05:00', 'No'];
const dues = ['Pay dues', '2026-12-31T00:00:00-05:00', 'Home', 'Ask for\na receipt', '2026-12-02T09:00:01-05:00', 'No'];
const seenAfter = (p, seen = {}) => ({ ...seen, ...Object.fromEntries(p.marks.map(({ id, ...m }) => [id, m])) });

test('dates keep the time on the phone, whatever the style', () => {
  assert.deepEqual(readWhen('2026-12-28T17:30:00-05:00'), { date: '2026-12-28', time: '17:30' });
  assert.deepEqual(readWhen('Dec 28, 2026 at 5:30\u202fPM'), { date: '2026-12-28', time: '17:30' });
  assert.deepEqual(readWhen('December 28, 2026 at 12:05 AM'), { date: '2026-12-28', time: '00:05' });
  assert.deepEqual(readWhen('2026-12-31T00:00:00-05:00'), { date: '2026-12-31', time: '' });
  for (const no of ['', undefined, 'soon', '2026-02-31T10:00:00Z']) assert.deepEqual(readWhen(no), { date: '', time: '' });
});
test('reminders are read, with several lines of notes, and a cut-off one is dropped', () => {
  const r = readReminders(send([milk, dues]) + '\nCut off' + FIELD + '2026');
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].title, r[0].date, r[0].time, r[0].list], ['Buy milk', '2026-12-28', '17:30', 'Home']);
  assert.equal(r[1].note, 'Ask for\na receipt');
});
test('things made in the same second stay separate', () => {
  const same = [milk, ['Buy eggs', ...milk.slice(1)]];
  assert.equal(new Set(readReminders(send(same)).map(r => r.id)).size, 2);
});
test('new reminders become tasks that do not alert twice; sending again changes nothing', () => {
  const rows = readReminders(send([milk, dues])), p = planReminders(rows, {}, '2026-12-23');
  assert.equal(p.add.length, 2);
  assert.equal(p.add[0].data.alert, 'off');
  assert.deepEqual(planReminders(rows, seenAfter(p), '2026-12-23'), { add: [], patch: [], marks: [] });
});
test('a change on the phone updates the task, a new day reopens it', () => {
  const p = planReminders(readReminders(send([milk])), {}, '2026-12-23');
  const later = readReminders(send([[milk[0], '2027-01-04T17:30:00-05:00', ...milk.slice(2)]]));
  const q = planReminders(later, seenAfter(p), '2026-12-23');
  assert.equal(q.add.length, 0);
  assert.equal(q.patch[0].id, p.add[0].id);
  assert.deepEqual([q.patch[0].data.date, q.patch[0].data.done], ['2027-01-04', false]);
});
test('finished on the phone means done here, and undone there reopens it', () => {
  const p = planReminders(readReminders(send([milk, dues])), {}, '2026-12-23'), seen = seenAfter(p);
  for (const text of [send([milk]), send([milk, [...dues.slice(0, 5), 'Yes']])]) {
    const q = planReminders(readReminders(text), seen, '2026-12-24');
    assert.deepEqual(q.patch, [{ id: p.add[1].id, data: { done: true, doneOn: '2026-12-24' } }]);
    assert.equal(planReminders(readReminders(text), seenAfter(q, seen), '2026-12-25').patch.length, 0);
    assert.equal(planReminders(readReminders(send([milk, dues])), seenAfter(q, seen), '2026-12-25').patch[0].data.done, false);
  }
});
test('an empty answer after a long list does not finish everything', () => {
  const many = [...Array(5)].map((_, i) => ['Thing ' + i, '', 'Home', '', '2026-12-01T09:00:0' + i, 'No']);
  const seen = seenAfter(planReminders(readReminders(send(many)), {}, '2026-12-23'));
  assert.equal(planReminders([], seen, '2026-12-23').patch.length, 0);
});
test('notes arrive once, update when changed, and are never removed', () => {
  const row = ['Gate code', 'Life Hub', 'Gate code\nIt is on the card', '2026-12-01T09:00:01-05:00'];
  const p = planNotes(readNotes(send([row])), {});
  assert.deepEqual([p.add[0].data.title, p.add[0].data.body], ['Gate code', 'It is on the card']);
  const seen = seenAfter(p);
  assert.equal(planNotes(readNotes(send([row])), seen).marks.length, 0);
  assert.equal(planNotes(readNotes(send([[row[0], row[1], 'Gate code\nNew card', row[3]]])), seen).patch[0].data.body, 'New card');
  assert.equal(planNotes([], seen).patch.length, 0);
});
