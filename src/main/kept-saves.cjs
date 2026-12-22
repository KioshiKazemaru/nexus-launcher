'use strict';
const { t } = require('../../ui/i18n.js');
// Saves that a game keeps inside its own folder are gone with the game, and not every
// game is in Steam Cloud or the Epic cloud. Before Nexus removes a game it copies what
// looks like saves to %APPDATA%\Nexus Launcher\kept-saves\<game>, and puts the missing
// files back when the game is installed and started again.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const SAVE_DIR =
  /^(saves?|saved|saved?[ _-]?(games?|data|files?)|savegames?|profiles?|user[ _-]?data|remote)$/i;
const SAVE_FILE = /\.(sav|save|savegame|sl2|ess|profile)$/i;
// Unreal's «Saved» also holds logs, crash dumps and caches.
const NOT_SAVES = /^(logs?|crashes|crashreportclient|.*cache.*|webcache.*|screenshots?|telemetry)$/i;
const MAX_FILES = 20000;
const MAX_BYTES = 2 * 1024 ** 3;

// Files of the folder that look like saves: [{ rel, full, size }].
async function findSaves(root) {
  const out = [];
  let bytes = 0;
  const walk = async (dir, inSaves) => {
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (e.code === 'ENOENT') return;
      throw e;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (!NOT_SAVES.test(e.name)) await walk(full, inSaves || SAVE_DIR.test(e.name));
      } else if (e.isFile() && (inSaves || SAVE_FILE.test(e.name))) {
        const { size } = await fsp.stat(full);
        bytes += size;
        out.push({ rel: path.relative(root, full), full, size });
        if (out.length > MAX_FILES || bytes > MAX_BYTES)
          throw Error(
            t('в папке игры слишком много сохранений, Nexus не может сохранить их копию: {0}', [
              path.relative(root, dir) || root,
            ])
          );
      }
    }
  };
  await walk(root, false);
  return out;
}

class KeptSaves {
  constructor(ctx, { root } = {}) {
    this.ctx = ctx;
    this.root = root || path.join(require('electron').app.getPath('userData'), 'kept-saves');
  }
  dirOf(gameId) {
    return path.join(this.root, String(gameId).replace(/[^\w.-]/g, '_'));
  }
  // Copies the saves in the game's folder. Throws when that fails: then the game stays.
  // The previous copy of this game goes only when the new one is complete.
  async keep(gameId, installDir) {
    const files = await findSaves(installDir);
    if (!files.length) return 0;
    const dir = this.dirOf(gameId);
    const fresh = `${dir}.new`;
    await fsp.rm(fresh, { recursive: true, force: true });
    for (const f of files) {
      const dest = path.join(fresh, f.rel);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.copyFile(f.full, dest);
      const { atime, mtime } = await fsp.stat(f.full);
      await fsp.utimes(dest, atime, mtime);
      if ((await fsp.stat(dest)).size !== f.size) throw Error(t('копия сохранений не совпала с оригиналом'));
    }
    const older = `${dir}.old`;
    await fsp.rm(older, { recursive: true, force: true });
    if (fs.existsSync(dir)) await fsp.rename(dir, older);
    await fsp.rename(fresh, dir);
    (this.ctx.settings.keptSaves ||= {})[gameId] = Date.now();
    this.ctx.storage?.saveSettings?.();
    this.ctx.log.info('saves', `${gameId}: ${files.length} save files in the game folder copied`);
    return files.length;
  }
  // The game is installed again: files that are missing come back, once. Nothing that is
  // there is replaced, and the copy itself stays.
  async giveBack(gameId, installDir) {
    if (!this.ctx.settings.keptSaves?.[gameId] || !installDir || !fs.existsSync(installDir)) return 0;
    const dir = this.dirOf(gameId);
    let n = 0;
    const walk = async d => {
      for (const e of await fsp.readdir(d, { withFileTypes: true })) {
        const from = path.join(d, e.name);
        if (e.isDirectory()) {
          await walk(from);
          continue;
        }
        const dest = path.join(installDir, path.relative(dir, from));
        if (fs.existsSync(dest)) continue;
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await fsp.copyFile(from, dest);
        const { atime, mtime } = await fsp.stat(from);
        await fsp.utimes(dest, atime, mtime);
        n++;
      }
    };
    if (fs.existsSync(dir)) await walk(dir);
    delete this.ctx.settings.keptSaves[gameId];
    this.ctx.storage?.saveSettings?.();
    if (n) this.ctx.log.info('saves', `${gameId}: ${n} save files put back into the game folder`);
    return n;
  }
}

module.exports = { KeptSaves, findSaves };
