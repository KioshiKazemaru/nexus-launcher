'use strict';
const { t } = require('../../ui/i18n.js');
// Desktop shortcuts of library games, like Steam's «Добавить ярлык на рабочий стол».
// A shortcut starts Nexus with --play=<game id>: Nexus starts the game the way its
// «Играть» does (Epic without its launcher, Steam in the background, saves synced),
// or, if Nexus already runs, the running copy gets the argument (second-instance).
// Windows: a .lnk; Linux: a .desktop file. A shortcut Nexus made is removed when
// the game is no longer installed. settings.shortcuts: { game id: file name }.
const fs = require('node:fs');
const path = require('node:path');

const PLAY = '--play=';
const GAME_ID = /^[\w:.#@-]{1,200}$/;

function playArg(argv) {
  const a = (Array.isArray(argv) ? argv : []).find(x => typeof x === 'string' && x.startsWith(PLAY));
  const id = a ? a.slice(PLAY.length).replace(/^"|"$/g, '') : '';
  return GAME_ID.test(id) ? id : '';
}
// A file name Windows and Linux accept, from the game's title.
function safeName(name) {
  return (
    String(name || '')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/, '')
      .slice(0, 80) || t('Игра')
  );
}
function desktopEntry({ name, exec, icon }) {
  const quote = s => `"${String(s).replace(/(["`$\\])/g, '\\$1')}"`;
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${String(name).replace(/[\r\n]/g, ' ')}`,
    `Exec=${exec.map(quote).join(' ')}`,
    icon ? `Icon=${icon}` : '',
    'Terminal=false',
    'Categories=Game;',
    '',
  ]
    .filter(l => l !== '')
    .join('\n');
}

class Shortcuts {
  constructor(ctx, { shell, app, platform = process.platform, fsImpl = fs } = {}) {
    this.ctx = ctx;
    this.shell = shell;
    this.app = app;
    this.platform = platform;
    this.fs = fsImpl;
  }
  supported() {
    return this.platform === 'win32' || this.platform === 'linux';
  }
  list() {
    const s = this.ctx.settings;
    if (!s.shortcuts || typeof s.shortcuts !== 'object' || Array.isArray(s.shortcuts)) s.shortcuts = {};
    return s.shortcuts;
  }
  game(id) {
    return (this.ctx.library.games || []).find(g => g.id === id) || null;
  }
  file(base) {
    return path.join(this.app.getPath('desktop'), base + (this.platform === 'win32' ? '.lnk' : '.desktop'));
  }
  exists(id) {
    const base = this.list()[id];
    return !!base && this.fs.existsSync(this.file(base));
  }
  // The copy a shortcut starts: the chosen store, else Steam, else any installed one.
  offer(g) {
    const installed = (g?.offers || []).filter(o => o.installed);
    return (
      installed.find(o => o.provider === this.ctx.settings.preferred?.[g.id]) ||
      installed.find(o => o.provider === 'steam') ||
      installed[0] ||
      null
    );
  }
  // How the shortcut starts Nexus: the packaged app, or electron with the app folder.
  command(id) {
    const exe = (this.platform === 'linux' && process.env.APPIMAGE) || process.execPath;
    const args = [...(this.app.isPackaged ? [] : [this.app.getAppPath()]), PLAY + id];
    return { exe, args };
  }
  async createWithIcon(id) {
    const o = this.offer(this.game(id));
    let icon = '';
    if (this.platform === 'win32' && o) {
      const dir = o.installDir || o.installLocation || '';
      if (o.exe && /\.exe$/i.test(o.exe)) icon = o.exe;
      else if (dir)
        icon = await require('../other-games.cjs')
          .mainExe(dir)
          .catch(() => '');
    }
    return this.create(id, { icon });
  }
  create(id, options = {}) {
    if (!this.supported()) throw Error(t('На этой системе Nexus пока не создаёт ярлыки'));
    const g = this.game(id);
    if (!g || !GAME_ID.test(id)) throw Error(t('Игра не найдена'));
    if (!this.offer(g)) throw Error(t('Сначала установите игру'));
    const base = safeName(g.name);
    const file = this.file(base);
    const { exe, args } = this.command(id);
    if (this.platform === 'win32') {
      const quoted = args.map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ');
      const ok = this.shell.writeShortcutLink(file, this.fs.existsSync(file) ? 'replace' : 'create', {
        target: exe,
        args: quoted,
        description: `${g.name} · Nexus Launcher`,
        // The game's own icon: its main .exe; Nexus's when it is not found.
        icon: options.icon || exe,
        iconIndex: 0,
      });
      if (!ok) throw Error(t('Windows не создал ярлык'));
    } else {
      this.fs.writeFileSync(file, desktopEntry({ name: g.name, exec: [exe, ...args] }), { mode: 0o755 });
    }
    this.list()[id] = base;
    this.ctx.storage.saveSettings();
    this.ctx.log.info('shortcuts', `created for ${id}`);
    return true;
  }
  remove(id) {
    const base = this.list()[id];
    if (base) {
      try {
        this.fs.rmSync(this.file(base), { force: true });
      } catch (e) {
        this.ctx.log.warn('shortcuts', e.message);
      }
      delete this.list()[id];
      this.ctx.storage.saveSettings();
      this.ctx.log.info('shortcuts', `removed for ${id}`);
    }
    return false;
  }
  // Shortcuts of games removed from the PC go too (only the ones Nexus made).
  cleanup() {
    for (const id of Object.keys(this.list())) {
      const g = this.game(id);
      if (!g) continue; // the library is not loaded yet, or the account is signed out
      if (!this.offer(g)) this.remove(id);
      else if (!this.exists(id)) {
        delete this.list()[id];
        this.ctx.storage.saveSettings();
      }
    }
  }
  // A game Nexus was asked to install: its shortcut is made once it is installed.
  expect(id) {
    if (GAME_ID.test(String(id || ''))) (this.expected ||= new Set()).add(id);
  }
  // After every library rebuild: new installs get their shortcut, removed games lose
  // Nexus's shortcut and the store's own one (Steam / Epic .url on the desktop).
  libraryChanged(games) {
    if (!this.supported()) return;
    const installed = new Set(games.filter(g => g.offers.some(o => o.installed)).map(g => g.id));
    const before = this.installed;
    this.installed = installed;
    if (!before) return; // the first scan after start: nothing changed yet
    for (const id of installed) {
      if (before.has(id) || !this.expected?.has(id)) continue;
      this.expected.delete(id);
      if (this.ctx.settings.shortcutOnInstall === false || this.exists(id)) continue;
      this.createWithIcon(id).catch(e => this.ctx.log.warn('shortcuts', `${id}: ${e.message}`));
    }
    for (const id of before) {
      if (installed.has(id)) continue;
      const g = games.find(x => x.id === id);
      if (!g) continue;
      if (this.list()[id]) this.remove(id);
      this.removeStoreShortcuts(g);
    }
  }
  // The .url shortcuts Steam and Epic put on the desktop for a game, found by their link.
  removeStoreShortcuts(g) {
    if (this.platform !== 'win32') return;
    if (!(g.offers || []).some(o => (o.provider === 'steam' || o.provider === 'epic') && o.appId)) return;
    let dir, names;
    try {
      dir = this.app.getPath('desktop');
      names = this.fs.readdirSync(dir).filter(n => /\.url$/i.test(n));
    } catch {
      return;
    }
    for (const name of names) {
      const file = path.join(dir, name);
      let text = '';
      try {
        if (this.fs.statSync(file).size > 8192) continue;
        text = this.fs.readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      const url = (/^URL=(.+)$/im.exec(text)?.[1] || '').trim();
      const steam = g.offers.some(
        o => o.provider === 'steam' && url.toLowerCase() === `steam://rungameid/${o.appId}`
      );
      const epic = g.offers.some(
        o =>
          o.provider === 'epic' &&
          /^com\.epicgames\.launcher:\/\/apps\//i.test(url) &&
          decodeURIComponent(url.split('?')[0].split('/').pop() || '')
            .split(':')
            .includes(String(o.appId))
      );
      if (!steam && !epic) continue;
      try {
        this.fs.rmSync(file, { force: true });
        this.ctx.log.info('shortcuts', `removed the store shortcut of ${g.id}`);
      } catch (e) {
        this.ctx.log.warn('shortcuts', e.message);
      }
    }
  }
  // Started from a shortcut.
  launch(id) {
    const g = this.game(id);
    const o = this.offer(g);
    if (!o) {
      this.ctx.focusMain?.();
      this.ctx.toast?.(g ? t('«{0}» не установлена', [g.name]) : t('Игра из ярлыка не найдена в библиотеке'));
      return Promise.resolve(null);
    }
    this.ctx.log.info('shortcuts', `play ${id} (${o.provider})`);
    return this.ctx.actions
      .play({ id, provider: o.provider })
      .then(r => (this.ctx.hub?.publish(), r))
      .catch(e => {
        this.ctx.focusMain?.();
        this.ctx.toast?.(e);
        return null;
      });
  }
}

module.exports = { Shortcuts, playArg, safeName, desktopEntry, PLAY };
