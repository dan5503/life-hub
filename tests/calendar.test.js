// Run with: npm install && node --test tests/calendar.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import ICAL from 'ical.js';
import { calendarUrl, expand } from '../supabase/functions/hub/calendar.js';
const cal = (...ev) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...ev.map(e => 'BEGIN:VEVENT\r\n' + e.join('\r\n') + '\r\nEND:VEVENT'), 'END:VCALENDAR'].join('\r\n');
const run = (text, from = '2026-12-23', days = 14) => expand(ICAL, text, from, days, 'America/New_York').map(x => [x.date, x.time, x.title].join(' ').replace('  ', ' '));

test('times land in the right zone, with or without a zone description', () => {
  assert.deepEqual(run(cal(['UID:1', 'SUMMARY:UTC', 'DTSTART:20261224T010000Z', 'DTEND:20261224T020000Z'])), ['2026-12-23 20:00 UTC']);
  assert.deepEqual(run(cal(['UID:2', 'SUMMARY:LA', 'DTSTART;TZID=America/Los_Angeles:20261224T090000', 'DTEND;TZID=America/Los_Angeles:20261224T100000'])), ['2026-12-24 12:00 LA']);
  assert.deepEqual(run(cal(['UID:3', 'SUMMARY:Floating', 'DTSTART:20261224T090000', 'DTEND:20261224T100000'])), ['2026-12-24 09:00 Floating']);
});
test('all-day events cover each day', () => {
  assert.deepEqual(run(cal(['UID:1', 'SUMMARY:Trip', 'DTSTART;VALUE=DATE:20261222', 'DTEND;VALUE=DATE:20261225'])), ['2026-12-23 Trip', '2026-12-24 Trip']);
});
test('repeats honour skipped, moved and cancelled days', () => {
  const z = ';TZID=America/New_York:';
  assert.deepEqual(run(cal(
    ['UID:r', 'SUMMARY:Class', 'DTSTART' + z + '20250107T180000', 'DTEND' + z + '20250107T190000', 'RRULE:FREQ=WEEKLY', 'EXDATE' + z + '20261229T180000'],
    ['UID:r', 'SUMMARY:Class moved', 'RECURRENCE-ID' + z + '20270105T180000', 'DTSTART' + z + '20270104T170000', 'DTEND' + z + '20270104T180000'],
    ['UID:c', 'SUMMARY:Off', 'STATUS:CANCELLED', 'DTSTART' + z + '20261226T180000', 'DTEND' + z + '20261226T190000'])),
  ['2027-01-04 17:00 Class moved']);
  assert.deepEqual(run(cal(['UID:s', 'SUMMARY:Run', 'DTSTART' + z + '20260701T070000', 'DTEND' + z + '20260701T080000', 'RRULE:FREQ=WEEKLY']), '2026-12-23', 8), ['2026-12-23 07:00 Run', '2026-12-30 07:00 Run']);
});
test('only known calendar services are fetched', () => {
  assert.ok(calendarUrl('webcal://p12-caldav.icloud.com/published/2/abc'));
  assert.ok(calendarUrl('https://calendar.google.com/calendar/ical/x/private-y/basic.ics'));
  for (const bad of ['http://calendar.google.com/x', 'https://evil.com/x', 'https://icloud.com.evil.com/', 'https://calendar.google.com:8080/', 'https://a@calendar.google.com/', 'nope']) assert.equal(calendarUrl(bad), null);
});
