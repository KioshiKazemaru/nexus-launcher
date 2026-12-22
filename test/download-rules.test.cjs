'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  scheduleAllows,
  waitReason,
  playingNow,
  SteamDownloadRules,
} = require('../src/main/download-rules.cjs');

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
    library: { games: [], steamTypes: new Map() },
  };
  rig.playing = playing;
  const cef = { setDownloads: async p => (calls.push(p), rig.reply || {}) };
  rig.reply = null;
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
  assert.deepEqual(calls.slice(1), [
    { pause: true, again: false },
    { pause: true, again: true },
  ]);
  // …and goes on once inside them.
  settings.downloadSchedule.enabled = false;
  await rules.apply();
  await rules.apply();
  assert.deepEqual(calls.slice(3), [{ pause: false }]);
  // A game runs: paused with «Не скачивать, пока идёт игра».
  settings.downloadPauseWhilePlaying = true;
  rig.playing = true;
  await rules.apply();
  assert.deepEqual(calls.at(-1), { pause: true, again: false });
  // Off again: no limit and downloads go on.
  settings.downloadSteam = false;
  await rules.apply();
  assert.deepEqual(calls.at(-1), { limit: 0, ifLimit: 2048, pause: false });
  assert.equal(settings.steamDownloadRules.limit, null);
  assert.equal(settings.steamDownloadRules.paused, false);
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

test("Steam's own limit comes back; without a limit in Nexus it is not touched", async () => {
  const settings = { downloadSteam: true, downloadLimit: 2048 };
  const { calls, rules } = rig(settings);
  rig.reply = { before: 500 };
  await rules.apply();
  settings.downloadLimit = 0;
  await rules.apply();
  assert.deepEqual(calls, [{ limit: 2048 }, { limit: 500, ifLimit: 2048 }]);
  await rules.apply();
  assert.equal(calls.length, 2);
});

test('a download the user resumed in Steam goes on until the next pause; their own pause stays', async () => {
  const settings = { downloadSteam: true, downloadPauseWhilePlaying: true };
  const { calls, rules } = rig(settings, { playing: true });
  await rules.apply();
  rig.reply = { resumedByUser: true };
  await rules.apply();
  const n = calls.length;
  await rules.apply();
  assert.equal(calls.length, n, 'not paused again');
  rig.playing = false;
  await rules.apply();
  assert.equal(calls.length, n);
  // The next game pauses again. It was paused in Steam before: it stays so afterwards.
  rig.playing = true;
  rig.reply = { wasPaused: true };
  await rules.apply();
  assert.deepEqual(calls.at(-1), { pause: true, again: false });
  rig.playing = false;
  await rules.apply();
  assert.equal(calls.length, n + 1);
});

test('programs from Steam (OBS, Wallpaper Engine…) are not a running game', () => {
  const ctx = {
    running: { snapshot: () => ({ obs: {}, tool: {} }) },
    library: {
      games: [
        { id: 'obs', offers: [{ provider: 'steam', appId: '1905180' }] },
        { id: 'tool', offers: [{ provider: 'steam', appId: '5' }] },
      ],
      steamTypes: new Map([['5', 6]]),
    },
  };
  assert.equal(playingNow(ctx), false);
  ctx.library.steamTypes.set('5', 0);
  assert.equal(playingNow(ctx), true);
});
