'use strict';
// Which Steam account the Steam client plays in, and switching it.
//
// Nexus starts Steam games through the Steam client, and the client plays in the
// account it is signed in to — not necessarily the one of the person in Nexus. Steam
// Cloud then gives that account's saves to the game. So before a game starts, Nexus
// checks the client's account and, when it is another one, restarts Steam in the
// player's account (Windows: the same switch as Steam's own «Сменить аккаунт» —
// AutoLoginUser in HKCU\Software\Valve\Steam; the account must have «Запомнить меня»
// on this PC, else Steam asks to sign in).

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { parseVdf } = require('../core.cjs');

const STEAM_ID_BASE = 76561197960265728n;
const toSteamId = accountId => (BigInt(accountId) + STEAM_ID_BASE).toString();

// config/loginusers.vdf: the accounts the client remembers on this PC.
function parseLoginUsers(text) {
  let users = {};
  try {
    users = parseVdf(text)?.users || {};
  } catch {}
  return Object.entries(users)
    .filter(([id]) => /^\d{17}$/.test(id))
    .map(([steamId, u]) => ({
      steamId,
      accountName: String(u?.AccountName || u?.accountname || ''),
      remember: String(u?.RememberPassword ?? u?.rememberpassword ?? '0') === '1',
      mostRecent: String(u?.MostRecent ?? u?.mostrecent ?? '0') === '1',
    }));
}
async function loginUsers(root) {
  if (!root) return [];
  try {
    return parseLoginUsers(await fsp.readFile(path.join(root, 'config', 'loginusers.vdf'), 'utf8'));
  } catch {
    return [];
  }
}

const reg = (args, run = promisify(execFile)) =>
  run('reg.exe', args, { windowsHide: true, timeout: 5000 }).then(r => String(r.stdout || ''));
async function regValue(key, name, run) {
  try {
    const out = await reg(['query', key, '/v', name], run);
    const m = new RegExp(`${name}\\s+REG_(?:SZ|DWORD)\\s+(.*)`, 'i').exec(out);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

// The account the client is in now (running) or will sign in to when it starts.
// { steamId, how: 'running' | 'autologin' } or null when Nexus cannot tell.
async function clientAccount({ running, root, run } = {}) {
  if (process.platform !== 'win32' && !run) return null;
  if (running) {
    const v = await regValue('HKCU\\Software\\Valve\\Steam\\ActiveProcess', 'ActiveUser', run);
    const n = v && /^0x[0-9a-f]+$/i.test(v) ? parseInt(v, 16) : 0;
    if (n > 0) return { steamId: toSteamId(n), how: 'running' };
  }
  const name = await regValue('HKCU\\Software\\Valve\\Steam', 'AutoLoginUser', run);
  if (!name) return null;
  const u = (await loginUsers(root)).find(x => x.accountName.toLowerCase() === name.toLowerCase());
  return u
    ? { steamId: u.steamId, how: running ? 'running' : 'autologin', accountName: u.accountName }
    : null;
}

// Makes the client sign in to steamId when it starts next (remembered account), or
// show its sign-in window (an account it does not remember). Returns 'auto' | 'login'.
async function setNextAccount(steamId, { root, run } = {}) {
  const u = (await loginUsers(root)).find(x => x.steamId === String(steamId));
  const name = u?.remember ? u.accountName : '';
  await reg(
    ['add', 'HKCU\\Software\\Valve\\Steam', '/v', 'AutoLoginUser', '/t', 'REG_SZ', '/d', name, '/f'],
    run
  );
  if (name)
    await reg(
      ['add', 'HKCU\\Software\\Valve\\Steam', '/v', 'RememberPassword', '/t', 'REG_DWORD', '/d', '1', '/f'],
      run
    );
  return name ? 'auto' : 'login';
}

// Who should play: the connected accounts that own the game (offer.accountIds);
// with several, the one chosen for this game last time, else the client's own.
function playerFor(offer, connected, { lastChoice, client } = {}) {
  const owners = connected.filter(a => (offer.accountIds || []).includes(a.id));
  if (!owners.length) return { owners, player: null };
  const pick =
    owners.find(a => a.id === lastChoice) ||
    owners.find(a => a.id === client) ||
    (owners.length === 1 ? owners[0] : null);
  return { owners, player: pick };
}

module.exports = {
  parseLoginUsers,
  loginUsers,
  clientAccount,
  setNextAccount,
  playerFor,
  toSteamId,
  existsSync: fs.existsSync,
};
