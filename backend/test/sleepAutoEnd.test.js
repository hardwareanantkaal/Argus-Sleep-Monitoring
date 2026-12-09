// Auto-end of a sleep session after waking up (services/sleepAutoEnd.js),
// and the night trim in sleep.js summarize. Pure logic: no Docker stack needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { step, makeListener, fwSupports } = require('../src/services/sleepAutoEnd');
const { summarize } = require('../src/services/sleep')._internal;

const cfg = { awakeMin: 30, minSleepMin: 20, afterWakeMin: 180 };
const MIN = 60_000;
const tracker = () => ({ key: null, awakeSince: null, sentAt: 0, tries: 0, afterWakeUntil: 0 });
const sess = (st, slp, start = 1_765_000_000) => ({ st, slp, start });

test('ends a session 30 min after waking, only when it has slept', () => {
  const t = tracker();
  assert.equal(step(t, sess(1, 300), 0, cfg), null, 'asleep: nothing');
  assert.equal(step(t, sess(2, 300), 1 * MIN, cfg), null, 'just woke');
  assert.equal(step(t, sess(2, 300), 30 * MIN, cfg), null, '29 min awake');
  assert.equal(step(t, sess(2, 300), 31 * MIN, cfg), 'woke_up');
  assert.equal(step(t, sess(2, 300), 32 * MIN, cfg), null, 'sent once, no duplicate');
  assert.equal(step(t, sess(2, 300), 35 * MIN, cfg), 'woke_up', 're-tried if the session is still running 3 min later');
});

test('a short awakening in the night does not end the session', () => {
  const t = tracker();
  step(t, sess(2, 200), 0, cfg);
  assert.equal(step(t, sess(2, 200), 20 * MIN, cfg), null);
  step(t, sess(1, 200), 21 * MIN, cfg); // back asleep: the awake count restarts
  assert.equal(step(t, sess(2, 200), 40 * MIN, cfg), null);
  assert.equal(step(t, sess(2, 200), 69 * MIN, cfg), null);
  assert.equal(step(t, sess(2, 200), 71 * MIN, cfg), 'woke_up');
});

test('lying awake at bedtime (no sleep yet) is never ended', () => {
  const t = tracker();
  assert.equal(step(t, sess(2, 0), 0, cfg), null);
  assert.equal(step(t, sess(2, 5), 120 * MIN, cfg), null);
});

test('after a wake-up, awake-only sessions are ended too (phantom presence)', () => {
  const t = tracker();
  step(t, sess(2, 400), 0, cfg);
  assert.equal(step(t, sess(2, 400), 31 * MIN, cfg), 'woke_up');
  // the sensor starts a new session at once because it still "sees" someone
  const s2 = 1_765_000_000 + 9 * 3600;
  assert.equal(step(t, sess(2, 0, s2), 32 * MIN, cfg), null, 'new session, new count');
  assert.equal(step(t, sess(2, 0, s2), 63 * MIN, cfg), 'awake_after_wake');
  // falls asleep again later: a real session, ended normally after waking
  const s3 = s2 + 3600;
  step(t, sess(1, 0, s3), 64 * MIN, cfg);
  assert.equal(step(t, sess(2, 60, s3), 200 * MIN, cfg), null);
  assert.equal(step(t, sess(2, 60, s3), 231 * MIN, cfg), 'woke_up');
  // long after the last auto-end: back to normal, an awake-only session is left alone
  const s4 = s3 + 9 * 3600;
  step(t, sess(2, 0, s4), 1000 * MIN, cfg);
  assert.equal(step(t, sess(2, 0, s4), 1100 * MIN, cfg), null);
});

test('no session running resets the tracker; 0 turns the feature off', () => {
  const t = tracker();
  step(t, sess(2, 300), 0, cfg);
  step(t, undefined, 10 * MIN, cfg);
  assert.equal(t.key, null);
  assert.equal(step(tracker(), sess(2, 300), 999 * MIN, { ...cfg, awakeMin: 0 }), null);
});

test('stops after 3 tries (old firmware without end_session)', () => {
  const t = tracker();
  step(t, sess(2, 300), 0, cfg);
  const sent = [31, 35, 39, 43, 47].map((m) => step(t, sess(2, 300), m * MIN, cfg));
  assert.deepEqual(sent, ['woke_up', 'woke_up', 'woke_up', null, null]);
});

test('firmware version check', () => {
  assert.equal(fwSupports('2.5.1'), true);
  assert.equal(fwSupports('2.5.4'), true);
  assert.equal(fwSupports('3.0.0'), true);
  assert.equal(fwSupports('2.5.0'), false);
  assert.equal(fwSupports('1.9.9'), false);
  assert.equal(fwSupports(null), true, 'unknown: let the sensor answer');
});

test('listener sends end_session once per device and skips fall detectors', async () => {
  let now = 0;
  const sent = [];
  const fn = makeListener({ endSession: async (id, reason) => sent.push([id, reason]), cfg: () => cfg, nowFn: () => now });
  const d = { deviceId: 'dev-auto-1', fw: '2.5.4', product: 'sleep' };
  await fn(d, { sess: sess(2, 300) });
  now = 31 * MIN;
  await fn(d, { sess: sess(2, 300) });
  await fn(d, { sess: sess(2, 300) });
  await fn({ ...d, deviceId: 'fall-1', product: 'fall' }, { sess: sess(2, 300) });
  assert.deepEqual(sent, [['dev-auto-1', 'woke_up']]);
});

test('an auto-ended night ends at the final awakening', () => {
  const start = new Date('2026-12-08T17:00:00Z');
  const end = new Date(start.getTime() + 60 * MIN); // 60 one-minute epochs
  const hyp = `${'A'.repeat(5)}${'L'.repeat(40)}${'A'.repeat(15)}`;
  const row = { started_at: start, ended_at: end, epoch_s: 60, hyp, stages: null };
  const plain = summarize([{ ...row, raw: {} }]);
  assert.equal(new Date(plain.end).getTime(), end.getTime(), 'sensor-ended: unchanged');
  const auto = summarize([{ ...row, raw: { _auto_end: 1 } }]);
  assert.equal(new Date(auto.end).getTime(), end.getTime() - 15 * MIN, 'awake tail cut');
  assert.equal(auto.stageMin.awake, plain.stageMin.awake - 15);
  assert.equal(auto.totalSleepMin, plain.totalSleepMin);
  // mid-night (not the last session of the group): kept
  const next = { started_at: end, ended_at: new Date(end.getTime() + 60 * MIN), epoch_s: 60, hyp: 'L'.repeat(60), stages: null, raw: {} };
  const both = summarize([{ ...row, raw: { _auto_end: 1 } }, next]);
  assert.equal(new Date(both.end).getTime(), next.ended_at.getTime());
  assert.equal(both.stageMin.awake, plain.stageMin.awake);
});
