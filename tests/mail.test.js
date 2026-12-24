import test from 'node:test';
import assert from 'node:assert/strict';
import PostalMime from 'postal-mime';
import { cleanPassword, forwardedFrom, htmlText, mismatch, serviceFor, tidy, toRow } from '../supabase/functions/mail/message.js';

test('only personal addresses are accepted', () => {
  assert.equal(serviceFor(' Me@Gmail.com '), 'gmail');
  assert.equal(serviceFor('a@me.com'), 'icloud');
  assert.equal(serviceFor('a@yahoo.co.uk'), 'yahoo');
  for (const no of ['a@work-company.com', 'a@outlook.com', 'a@gmail.com.evil.com', 'a@notyahoo.com', 'gmail.com', '']) assert.equal(serviceFor(no), null);
});
test('app passwords lose their spaces but keep dashes', () => {
  assert.equal(cleanPassword(' abcd efgh ijkl mnop '), 'abcdefghijklmnop');
  assert.equal(cleanPassword('abcd-efgh-ijkl-mnop'), 'abcd-efgh-ijkl-mnop');
});
test('web-page mail becomes plain lines', () => {
  assert.equal(tidy(htmlText('<head><style>p{}</style></head><p>Due&nbsp;Jan&#32;5 &amp; paid</p><script>x</script><div>$40</div>')), 'Due Jan 5 & paid\n$40');
  assert.equal(tidy(htmlText('<p>Hi</p><style>cut off he')), 'Hi');
});
test('a message becomes one row, even when cut short', async () => {
  const raw = ['From: "Dr. Lee" <lee@example.com>', 'To: me@example.com', 'Subject: =?utf-8?Q?Visit_=E2=9C=93?=', 'Message-ID: <1@x>', 'List-Unsubscribe: <https://x>', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary=b', '', '--b', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', '<p>See you Monday at 3=20PM</p><p>Bring your car'].join('\r\n');
  const row = toRow(7, await PostalMime.parse(raw), new Date('2026-12-23T12:00:00Z'));
  assert.deepEqual([row.uid, row.sender, row.subject, row.bulk, row.sent_at], [7, 'Dr. Lee <lee@example.com>', 'Visit ✓', true, '2026-12-23T12:00:00.000Z']);
  assert.match(row.body, /See you Monday at 3 PM\nBring your car/);
});
test('forwarded mail names the account it first came to', () => {
  const h = [{ key: 'delivered-to', value: 'hub@gmail.com' }, { key: 'x-forwarded-to', value: 'hub@gmail.com' }, { key: 'x-forwarded-for', value: 'old@gmail.com hub@gmail.com' }, { key: 'subject', value: 'x@y.com' }];
  assert.deepEqual(forwardedFrom(h, 'hub@gmail.com'), ['old@gmail.com']);
  assert.deepEqual(forwardedFrom(undefined, 'hub@gmail.com'), []);
});
test('a password from the wrong service is spotted', () => {
  assert.match(mismatch('gmail', 'abcd-efgh-ijkl-mnop'), /Apple/);
  assert.match(mismatch('icloud', 'abcdefghijklmnop'), /dashes/);
  assert.equal(mismatch('icloud', 'abcd-efgh-ijkl-mnop'), null);
  assert.equal(mismatch('gmail', 'abcdefghijklmnop'), null);
});
