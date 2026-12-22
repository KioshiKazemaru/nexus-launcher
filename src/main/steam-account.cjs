'use strict';
// Which Steam account the Steam client is in. Nexus starts Steam games through the
// client, and Steam Cloud gives the game that account's saves — not necessarily those of
// the person in Nexus. Nexus only shows the account next to «Играть»; it never switches it.

const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { parseVdf } = require('../core.cjs');

const STEAM_ID_BASE = 76561197960265728n;
const toSteamId = accountId => (BigInt(accountId) + STEAM_ID_BASE).toString();

// config/loginusers.vdf: the accounts the client remembers on this PC.
async function loginUsers(root) {
  if (!root) return [];
  try {
    const text = await fsp.readFile(path.join(root, 'config', 'loginusers.vdf'), 'utf8');
    return Object.entries(parseVdf(text)?.users || {})
      .filter(([id]) => /^\d{17}$/.test(id))
      .map(([steamId, u]) => ({
        steamId,
        accountName: String(u?.AccountName || ''),
        name: String(u?.PersonaName || ''),
      }));
  } catch {
    return [];
  }
}
async function regValue(key, name, run = promisify(execFile)) {
  try {
    const r = await run('reg.exe', ['query', key, '/v', name], { windowsHide: true, timeout: 5000 });
    const m = new RegExp(`${name}\\s+REG_(?:SZ|DWORD)\\s+(.*)`, 'i').exec(String(r.stdout || ''));
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

// The account the client is in now, or (closed) will sign in to when it starts:
// { steamId, name, running } or null when Nexus cannot tell (always outside Windows).
async function clientAccount({ running, root, run } = {}) {
  if (process.platform !== 'win32' && !run) return null;
  const users = await loginUsers(root);
  if (running) {
    const v = await regValue('HKCU\\Software\\Valve\\Steam\\ActiveProcess', 'ActiveUser', run);
    const n = v && /^0x[0-9a-f]+$/i.test(v) ? parseInt(v, 16) : 0;
    if (!n) return null; // still signing in
    const steamId = toSteamId(n);
    return { steamId, name: users.find(u => u.steamId === steamId)?.name || '', running: true };
  }
  const login = await regValue('HKCU\\Software\\Valve\\Steam', 'AutoLoginUser', run);
  const u = login && users.find(x => x.accountName.toLowerCase() === login.toLowerCase());
  return u ? { steamId: u.steamId, name: u.name, running: false } : null;
}

module.exports = { clientAccount, loginUsers };
