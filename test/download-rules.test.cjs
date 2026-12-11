'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { scheduleAllows, waitReason, SteamDownloadRules } = require('../src/main/download-rules.cjs');

const at = (h, m = 0) => new Date(2026, 0, 1, h, m);

test('download rules: allowed hours (also across midnight) and the pause while a game runs', () => {
  assert.equal(scheduleAllows({ enabled: true, from: '22:00', to: '06:00' }, at(23, 30)), true);
  assert.equal(scheduleAllows({ enabled: true, from: '22:00', to: '06:00' }, at(12)), false);
  assert.equal(scheduleAllows({ enabled: false, from: '22:00', to: '06:00' }, at(12)), true);
  const s = { downloadSchedule: { enabled: false }, downloadPauseWhilePlaying: true };
  assert.equal(waitReason(s, { playing: true, date: at(12) }), 'playing');
  assert.equal(waitReason(s, { playing: false, date: at(12) }), '');
  assert.equal(waitReason({ ...s, downloadPauseWhilePlaying: false }, { playing: true }), '');
  assert.equal(
    waitReason(
      { ...s, downloadSchedule: { enabled: true, from: '01:00', to: '07:00' } },
      { playing: true, date: at(12) }
    ),
    'hours'
  );
});

function rig(settings, { open = true, playing = false } = {}) {
  const calls = [];
  const ctx = {
    settings,
    gameEvents: new EventEmitter(),
    running: { snapshot: () => (rig.playing ? { 'steam:1': {} } : {}) },
    storage: { saveSettings() {} },
    steamOpen: async () => open,
    log: { info() {}, warn() {} },
  };
  rig.playing = playing;
  const cef = { setDownloads: async p => void calls.push(p) };
  return { ctx, calls, rules: new SteamDownloadRules(ctx, { cef, now: () => at(12) }) };
}

test('Steam follows the rules only with «Применять и к загрузкам Steam», and gets back what Nexus changed', async () => {
  const settings = { downloadLimit: 2048, downloadSchedule: { enabled: false } };
  const { calls, rules } = rig(settings);
  // Off: Steam is left alone.
  assert.deepEqual(await rules.apply(), { changed: false });
  assert.equal(calls.length, 0);
  // On: the limit goes to Steam once.
  settings.downloadSteam = true;
  await rules.apply();
  await rules.apply();
  assert.deepEqual(calls, [{ limit: 2048 }]);
  // Outside the hours every Steam download pauses (said again each time: Steam forgets it on restart)…
  settings.downloadSchedule = { enabled: true, from: '01:00', to: '07:00' };
  await rules.apply();
  await rules.apply();
  assert.deepEqual(calls.slice(1), [{ enabled: false }, { enabled: false }]);
  // …and goes on once inside them.
  settings.downloadSchedule.enabled = false;
  await rules.apply();
  await rules.apply();
  assert.deepEqual(calls.slice(3), [{ enabled: true }]);
  // A game runs: paused with «Не скачивать, пока идёт игра».
  settings.downloadPauseWhilePlaying = true;
  rig.playing = true;
  await rules.apply();
  assert.deepEqual(calls.at(-1), { enabled: false });
  // Off again: no limit and downloads go on.
  settings.downloadSteam = false;
  await rules.apply();
  assert.deepEqual(calls.at(-1), { limit: 0, enabled: true });
  assert.deepEqual(settings.steamDownloadRules, { limit: null, paused: false });
  const n = calls.length;
  await rules.apply();
  assert.equal(calls.length, n);
});

test('Steam closed: nothing is sent and nothing is marked as done', async () => {
  const settings = { downloadSteam: true, downloadLimit: 512 };
  const { calls, rules } = rig(settings, { open: false });
  assert.equal((await rules.apply()).closed, true);
  assert.equal(calls.length, 0);
  assert.equal(settings.steamDownloadRules.limit, null);
});
