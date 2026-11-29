'use strict';
// The sign-in window at start and errors in plain words.
const test = require('node:test'),
  assert = require('node:assert/strict');

const Module = require('node:module');
// welcome.cjs needs only BrowserWindow and ipcMain at load time.
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return { BrowserWindow: class {}, ipcMain: { handle() {} }, app: {} };
  return load.call(this, request, ...rest);
};
const { shouldShowWelcome } = require('../src/main/welcome.cjs');
Module._load = load;
const { friendlyError } = require('../src/errors.cjs');

test('welcome window: first run and no remembered sign-in show it; skip, tray start and shortcuts do not', () => {
  const s = (extra = {}) => ({ remember: { steam: true, epic: true }, knownAccounts: {}, ...extra });
  assert.equal(shouldShowWelcome(s()), true, 'first run');
  assert.equal(
    shouldShowWelcome(s({ knownAccounts: { 'steam:0': { id: '1' } } })),
    false,
    'remembered Steam'
  );
  assert.equal(
    shouldShowWelcome(
      s({ knownAccounts: { 'steam:0': { id: '1' } }, remember: { steam: false, epic: true } })
    ),
    true,
    'Steam known but not remembered'
  );
  assert.equal(
    shouldShowWelcome(s({ knownAccounts: { 'epic:ab': { id: 'ab' } } })),
    false,
    'remembered Epic'
  );
  assert.equal(shouldShowWelcome(s({ welcomeSkipped: true })), false, '«Продолжить без аккаунта»');
  assert.equal(shouldShowWelcome(s(), { hidden: true }), false, 'started into the tray');
  assert.equal(shouldShowWelcome(s(), { shortcut: true }), false, 'started by a game shortcut');
});

test('errors: system and network codes become plain words; Nexus messages pass unchanged', () => {
  const err = (code, message, extra = {}) => Object.assign(new Error(message), { code }, extra);
  assert.match(
    friendlyError(err('ENOSPC', 'ENOSPC: no space left', { path: 'D:/Games/x' })),
    /не хватает места.*D:\/Games\/x/
  );
  assert.match(friendlyError(err('EBUSY', 'EBUSY: resource busy')), /занят другой программой/);
  assert.match(friendlyError(err('EPERM', 'EPERM: operation not permitted')), /Нет доступа/);
  assert.match(friendlyError(new Error("ENOENT: no such file or directory, open 'a.json'")), /не найдены/);
  assert.match(friendlyError(new TypeError('fetch failed')), /соединения/);
  assert.match(
    friendlyError(Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } })),
    /интернет/
  );
  assert.match(friendlyError(Object.assign(new Error('bad'), { status: 429 })), /ограничил число запросов/);
  assert.match(friendlyError(new Error('HTTP 503')), /временно недоступен/);
  assert.equal(friendlyError(new Error('Неизвестный магазин')), 'Неизвестный магазин');
  assert.match(friendlyError(new Error('Cannot read properties of undefined')), /журнал.*Cannot read/);
  assert.equal(friendlyError(new Error('')), 'Не удалось выполнить действие.');
});
