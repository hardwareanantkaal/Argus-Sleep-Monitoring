// Auto-end a sleep session when the person has woken up (9 Dec 2026).
//
// WHY: the sensor ends a session only after it sees "out of bed" for exit_s.
// In many rooms the radar keeps seeing "present" after the person got up, so
// the session never ended in the morning. It reached Sleep history only the
// next night (or at the 16 h safety close), or was rejected as > 24 h.
// The sensor's wake-up detection is reliable, so the server decides instead,
// from the live `state.sess` block (firmware 2.0.0+), and sends the existing
// `end_session` command (firmware 2.5.1+). No firmware change is needed.
//
// Rules (per device, from live messages only; nothing here is stored):
//  A. "Woke up": the session has at least minSleepMin minutes asleep and the
//     stage has been awake (or none) for awakeMin minutes in a row -> end it.
//  B. "Still awake after waking": within afterWakeMin of an auto-end, a new
//     session that has not slept, awake for awakeMin -> end it too. This stops
//     a phantom "present" from opening one long all-day session; sleep.js drops
//     those awake-only pieces when they arrive (see onSession).
// A command is sent at most once per session, re-tried only if the session
// is still running RETRY_MS later (lost command), up to MAX_TRIES times.
const config = require('../config');
const log = require('../logger');

const RETRY_MS = 3 * 60_000;
const MAX_TRIES = 3;
const MIN_FW = [2, 5, 1]; // end_session exists from firmware 2.5.1

// "2.5.4" -> true; unknown version -> true (let the sensor answer)
function fwSupports(fw) {
  const m = typeof fw === 'string' && fw.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) return true;
  const v = m.slice(1, 4).map(Number);
  for (let i = 0; i < 3; i++) if (v[i] !== MIN_FW[i]) return v[i] > MIN_FW[i];
  return true;
}

// Pure decision step. `t` is the device's tracker (mutated), `sess` the live
// sess block (or undefined when no session runs). Returns null or a reason.
function step(t, sess, now, cfg) {
  if (!cfg.awakeMin) return null; // feature off
  if (!sess || typeof sess !== 'object') {
    t.key = null; t.awakeSince = null; t.sentAt = 0; t.tries = 0;
    return null;
  }
  const key = Number.isInteger(sess.start) && sess.start > 0 ? sess.start : 'unsynced';
  if (key !== t.key) { t.key = key; t.awakeSince = null; t.sentAt = 0; t.tries = 0; }
  const asleep = sess.st === 0 || sess.st === 1;
  if (asleep) { t.awakeSince = null; return null; }
  if (t.awakeSince == null) t.awakeSince = now;
  if ((now - t.awakeSince) / 60_000 < cfg.awakeMin) return null;
  if (t.tries >= MAX_TRIES || (t.sentAt && now - t.sentAt < RETRY_MS)) return null;
  const slept = Number(sess.slp) >= cfg.minSleepMin;
  let reason = null;
  if (slept) reason = 'woke_up';
  else if (t.afterWakeUntil && now < t.afterWakeUntil) reason = 'awake_after_wake';
  if (!reason) return null;
  t.sentAt = now;
  t.tries += 1;
  t.afterWakeUntil = now + cfg.afterWakeMin * 60_000; // sliding: each auto-end extends it
  return reason;
}

const trackers = new Map(); // deviceId -> tracker

function settings() {
  return { awakeMin: config.autoEnd.awakeMin, minSleepMin: config.autoEnd.minSleepMin, afterWakeMin: config.autoEnd.afterWakeMin };
}

// Wired in start(): live listener fn(d, liveValues).
function makeListener({ endSession, cfg = settings, nowFn = Date.now } = {}) {
  return async (d, liveValues) => {
    if (d.product === 'fall' || !fwSupports(d.fw)) return;
    let t = trackers.get(d.deviceId);
    if (!t) { t = { key: null, awakeSince: null, sentAt: 0, tries: 0, afterWakeUntil: 0 }; trackers.set(d.deviceId, t); }
    const reason = step(t, liveValues?.sess, nowFn(), cfg());
    if (!reason) return;
    log.info({ deviceId: d.deviceId, reason, start: t.key, try: t.tries }, 'auto-ending sleep session');
    try {
      await endSession(d.deviceId, reason);
    } catch (err) {
      log.warn({ err: err.message, deviceId: d.deviceId }, 'auto end_session not sent');
    }
  };
}

function start() {
  const live = require('./live');
  const commands = require('./commands');
  // requested_by NULL = the server asked (sleep.js uses this to recognise the session)
  live.onLive(makeListener({ endSession: (deviceId) => commands.createNow(deviceId, 'end_session', null) }));
}

module.exports = { start, step, makeListener, fwSupports, _trackers: trackers };
