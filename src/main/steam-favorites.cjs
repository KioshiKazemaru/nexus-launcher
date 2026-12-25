'use strict';
// «Избранное» of the Steam client in Nexus. Steam writes its collections to a file of the
// account (../collections.cjs); Nexus reads it at start and again whenever it changes.
// Only what changed in Steam is applied: a game the user took out of the favourites in
// Nexus does not come back, and nothing is written to Steam.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { parseSteamCollections } = require('../collections.cjs');
const { toAccountId32 } = require('../steam-library.cjs');

const FILE = 'cloud-storage-namespace-1.json';

class SteamFavorites {
  constructor(ctx, library) {
    this.ctx = ctx;
    this.library = library;
    this.lists = new Map(); // Steam account id → app ids of its favourites now
    this.watchers = new Map(); // folder → watcher
    this.reading = new Set();
  }
  accounts() {
    return this.ctx.accounts?.connected?.('steam') || [];
  }
  // Called after every rebuild of the library: accounts not watched yet are read once.
  refresh() {
    for (const a of this.accounts())
      if (!this.lists.has(a.id) || !this.watched(a.id))
        this.read(a.id).catch(e => this.ctx.log?.warn('favorites', e.message));
  }
  folders(accountId) {
    const id32 = toAccountId32(accountId);
    return (this.library.local.steamRoots || []).map(root =>
      path.join(root, 'userdata', String(id32), 'config', 'cloudstorage')
    );
  }
  watched(accountId) {
    return this.folders(accountId).some(dir => this.watchers.has(dir));
  }
  async read(accountId) {
    if (this.reading.has(accountId)) return;
    this.reading.add(accountId);
    try {
      for (const dir of this.folders(accountId)) {
        let text;
        try {
          text = await fsp.readFile(path.join(dir, FILE), 'utf8');
        } catch {
          continue;
        }
        this.watch(dir, accountId);
        let list;
        try {
          list = parseSteamCollections(JSON.parse(text)).find(c => c.id === 'favorite')?.appIds;
        } catch {
          return; // half-written: the watcher reports the rest
        }
        // No favourites in the file at all is not «everything was removed».
        if (!list) return;
        const before = this.lists.get(accountId);
        this.lists.set(accountId, list);
        if (before?.join() !== list.join()) this.library.rebuild();
        return;
      }
    } finally {
      this.reading.delete(accountId);
    }
  }
  // The folder, not the file: Steam replaces the file.
  watch(dir, accountId) {
    if (this.watchers.has(dir)) return;
    try {
      let timer = null;
      const w = fs.watch(dir, { persistent: false }, (_e, name) => {
        if (name && name !== FILE) return;
        clearTimeout(timer);
        timer = setTimeout(
          () => this.read(accountId).catch(e => this.ctx.log?.warn('favorites', e.message)),
          700
        );
        timer.unref?.();
      });
      w.on('error', () => {
        w.close();
        this.watchers.delete(dir);
      });
      this.watchers.set(dir, w);
    } catch {}
  }
  // Brings what changed in Steam into settings.favorites; true when something did.
  // settings.steamFavorites remembers, per account, the Steam favourites already taken over.
  // gameOf(appId): the Nexus game, null while the library does not have it (tried again later).
  apply(settings, gameOf) {
    const seenAll = (settings.steamFavorites ||= {});
    const connected = this.accounts().filter(a => this.lists.has(a.id));
    let changed = false;
    for (const { id } of connected) {
      const now = this.lists.get(id);
      const seen = new Set(Array.isArray(seenAll[id]) ? seenAll[id] : []);
      let touched = false;
      for (const app of now) {
        const game = seen.has(app) ? null : gameOf(app);
        if (!game) continue;
        seen.add(app);
        touched = true;
        if (!settings.favorites.includes(game)) settings.favorites = [...settings.favorites, game];
      }
      for (const app of [...seen]) {
        if (now.includes(app)) continue;
        const game = gameOf(app);
        // Not in the library right now (still loading): decided once it is.
        if (!game) continue;
        seen.delete(app);
        touched = true;
        if (connected.some(a => a.id !== id && this.lists.get(a.id).includes(app))) continue;
        settings.favorites = settings.favorites.filter(x => x !== game);
      }
      if (!touched) continue;
      seenAll[id] = [...seen];
      changed = true;
    }
    return changed;
  }
  close() {
    for (const w of this.watchers.values()) w.close();
    this.watchers.clear();
  }
}

module.exports = { SteamFavorites };
