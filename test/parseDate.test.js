import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDateInput as p } from '../src/ui/parseDate.js';

const now = new Date(2026, 10, 29);

test('numeric UK formats', () => {
  for (const s of ['1/5/25', '01/05/2025', '1.5.25', '1-5-25', '1 5 25', '010525', '01052025', '2025-05-01']) {
    assert.equal(p(s, now), '2025-05-01', s);
  }
});

test('month names', () => {
  for (const s of ['1 May 25', '1st May 2025', '1 may 2025', '1-May-25', '01may25', '1 May, 2025']) {
    assert.equal(p(s, now), '2025-05-01', s);
  }
  assert.equal(p('31 March 2026', now), '2026-03-31');
});

test('no year means current year; today shortcut', () => {
  assert.equal(p('1/5', now), '2026-05-01');
  assert.equal(p('1 may', now), '2026-05-01');
  assert.equal(p('today', now), '2026-11-29');
});

test('rejects impossible or ambiguous input', () => {
  for (const s of ['', '31/2/25', '13/13/25', 'hello', '1 foo 25', '2025']) assert.equal(p(s, now), null, s);
});
