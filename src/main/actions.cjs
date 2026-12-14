'use strict';
const { t } = require('../../ui/i18n.js');
// User actions that touch the system: launching games (with playtime tracking
// for manually added .exe), install/uninstall/verify through the official
// clients, collections, backups and the diagnostics report.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');

const QUICK_EXIT = 90 * 1000;
const { app, dialog, shell } = require('electron');
const system = require('../os.cjs');
const processes = require('./processes.cjs');
const { parseVdf } = require('../core.cjs');
const platforms = require('../platforms/index.cjs');
const collections = require('../collections.cjs');
const { createBackup, restoreBackup, backupCustomGames, MAX_BYTES } = require('../backup.cjs');
const { redact, hideUserPaths } = require('./log.cjs');
const { EpicPlayService } = require('./epic-play.cjs');
const { ClientInstaller } = require('./clients.cjs');
const launchOptions = require('../launch-options.cjs');
const steamAccount = require('./steam-account.cjs');

class ActionsService {
  constructor(ctx) {
    this.ctx = ctx;
    this.running = new Map(); // custom game id → start time
    this.epic = new EpicPlayService(ctx);
    this.clients = new ClientInstaller(ctx);
    this.steamStartedByNexus = false;
  }
  game(id) {
    const g = this.ctx.library.games.find(x => x.id === id);
    if (!g) throw Error(t('Игра не найдена'));
    return g;
  }

  // ---- launching ---------------------------------------------------------

  async play({ id, provider }) {
    const g = this.game(id),
      o = g.offers.find(x => x.provider === provider);
    if (!o) throw Error(t('Версия игры не найдена'));
    // One copy at a time: a running game is closed with "Закрыть", not started again.
    if (this.ctx.running?.isRunning(id))
      throw Error(t('Игра уже запущена — её можно закрыть кнопкой «Закрыть»'));
    const extra = launchOptions.optionsFor(this.ctx.settings, id);
    if (this.nexusInstalls(o)) return this.installWithNexus(o, id, provider);
    const how = await this.startOffer(o, g, extra);
    if (how === 'canceled' || how === 'client-install') return { how };
    if (!o.installed && o.provider !== 'custom') this.ctx.library.expectChange();
    if (o.installed)
      this.ctx.settings.recent = [
        { id, time: Date.now() },
        ...this.ctx.settings.recent.filter(x => x.id !== id),
      ].slice(0, 20);
    this.ctx.settings.preferred[id] = provider;
    this.ctx.storage.saveSettings();
    this.ctx.log.info('play', `${provider}:${o.appId} (${how})`);
    this.ctx.running?.soon(8000);
    return { how };
  }
  // Linux has no Epic Games Launcher; games of Heroic / Legendary are theirs on any system.
  viaLegendary(o) {
    return o.provider === 'epic' && (o.via === 'legendary' || !system.features().epicLauncher);
  }
  // A game that is not installed yet is downloaded by Nexus itself (Epic: Windows builds,
  // so only on Windows), unless that is turned off.
  nexusInstalls(o) {
    if (o.installed || o.provider === 'custom' || this.viaLegendary(o)) return false;
    if (this.ctx.settings.nexusDownloads === false) return false;
    return (o.provider === 'epic' && system.features().epicDownloads) || o.provider === 'steam';
  }
  async installWithNexus(o, id, provider) {
    // Once it is installed, a desktop shortcut follows (setting «Ярлык после установки»).
    this.ctx.shortcuts?.expect(id);
    const r = await (o.provider === 'epic' ? this.ctx.epicInstall : this.ctx.steamInstall).install(id);
    const how =
      r.how === 'client'
        ? await this.openClient(
            o.provider,
            platforms.get(o.provider).launchUri(o),
            t('установить игру'),
            'launcher'
          )
        : r.how;
    if (how === 'canceled' || how === 'client-install') return { how };
    if (how === 'launcher') this.ctx.library.expectChange();
    this.ctx.log.info('install', `${provider}:${o.appId} (${how})`);
    return { how };
  }
  // Starts (or, through the official client, installs) one offer; returns how.
  async startOffer(o, g, extra) {
    if (o.provider === 'custom') {
      await this.runCustom(o, extra);
      return 'launcher';
    }
    if (this.viaLegendary(o)) return this.playLegendary(o, extra);
    if (o.installed && o.provider === 'epic' && this.epic.canStart(o)) return this.playEpic(o, g);
    if (o.installed && o.provider === 'steam' && this.ctx.settings.steamSilent !== false)
      return this.playSteam(o, extra, g);
    if (o.installed && o.provider === 'steam' && extra)
      return this.openClient(
        'steam',
        launchOptions.steamRunUri(o.appId, extra),
        t('запустить игру'),
        'launcher'
      );
    return this.openClient(
      o.provider,
      platforms.get(o.provider).launchUri(o),
      o.installed ? t('запустить игру') : t('установить игру'),
      'launcher'
    );
  }
  // Epic without the Epic launcher; any failure falls back to the launcher.
  async playEpic(o, g) {
    try {
      const result = await this.epic.play(o, g);
      return result.canceled ? 'canceled' : 'direct';
    } catch (e) {
      if (e.alreadyRunning) throw e;
      this.ctx.log.warn('epic-play', `${o.appId}: ${e.message} — Epic launcher`);
      const how = await this.openClient(
        'epic',
        platforms.get('epic').launchUri(o),
        t('запустить игру'),
        'launcher'
      );
      if (how === 'launcher')
        this.ctx.toast?.(`${t('{0}. Игра запущена через Epic Games Launcher.', [e.message])}`);
      return how;
    }
  }

  // Opens a link of the official client; a missing client is offered for
  // installation first (see clients.cjs). Returns `opened`, 'client-install' or 'canceled'.
  async openClient(provider, uri, action, opened) {
    const r = await this.clients.open(provider, uri, action);
    return r === 'opened' ? opened : r === 'install-started' ? 'client-install' : 'canceled';
  }

  // ---- Steam without its window --------------------------------------------------

  // Epic games of Heroic Games Launcher / Legendary (the only way on Linux).
  // The legendary command starts games of its own list; everything else goes
  // to Heroic, which also offers to install a game that is not installed yet.
  async playLegendary(o, extra = '') {
    const epic = platforms.get('epic');
    const args = launchOptions.splitArgs(extra);
    const uri = epic.heroicUri(o.appId, args);
    if (o.installed && o.via === 'legendary' && !/heroic/i.test(o.legendaryFile || '')) {
      const started = await new Promise(resolve => {
        const child = spawn('legendary', ['launch', String(o.appId), ...args], {
          detached: true,
          stdio: 'ignore',
          shell: false,
        });
        child.once('error', () => resolve(false));
        child.once('spawn', () => {
          child.unref();
          resolve(true);
        });
      });
      if (started) return 'legendary';
    }
    if (!(await this.clients.schemeRegistered('heroic'))) {
      const { response } = await dialog.showMessageBox(this.ctx.mainWindow?.() || null, {
        type: 'question',
        buttons: [t('Открыть сайт Heroic'), t('Отмена')],
        defaultId: 0,
        cancelId: 1,
        title: t('Нужен Heroic Games Launcher'),
        message: o.installed
          ? t('Чтобы запустить игру Epic, нужен Heroic Games Launcher')
          : t('Чтобы установить игру Epic, нужен Heroic Games Launcher'),
        detail: t(
          'Epic Games Launcher для Linux не существует. Heroic — бесплатный лаунчер для игр Epic: установите его (Flatpak, AppImage или пакет дистрибутива), войдите в аккаунт Epic и повторите. Игры, установленные в Heroic, Nexus найдёт сам.'
        ),
      });
      if (response === 0) this.ctx.openUrl('https://heroicgameslauncher.com/');
      return 'canceled';
    }
    try {
      await shell.openExternal(uri);
    } catch {
      throw Error(t('Не удалось открыть Heroic Games Launcher. Запустите игру из Heroic.'));
    }
    if (!o.installed) this.ctx.library.expectChange();
    return 'heroic';
  }

  steamExe() {
    for (const root of this.ctx.library.local.steamRoots || [])
      for (const exe of system.steamExecutables(root)) if (fs.existsSync(exe)) return exe;
    return null;
  }
  // Steam's own folder (its settings and switch files): the one with the program, else
  // the first found. On macOS the program is in Steam.app, the folder in Application
  // Support; Flatpak and Snap have no program Nexus starts, only the folder.
  steamRoot() {
    const roots = this.ctx.library.local.steamRoots || [];
    for (const root of roots)
      if (system.steamExecutables(root).some(exe => fs.existsSync(exe)) && fs.existsSync(root)) return root;
    return roots.find(r => fs.existsSync(r)) || null;
  }
  steamRunning() {
    return processes.anyRunning(system.steamProcessNames());
  }
  // Steam has to run for its games (DRM, Steam Cloud, achievements), but its
  // window does not: when Steam is closed, Nexus starts it hidden in the tray
  // ("-silent") together with the game, and closes it again after the game
  // if the user wants that.
  async playSteam(o, extra = '', g = null) {
    const exe = this.steamExe();
    const who = await this.steamPlayer(o, g, exe).catch(e => {
      this.ctx.log.warn('steam', `account check: ${e.message}`);
      return { go: true };
    });
    if (who.canceled) return 'canceled';
    if (!exe || (await this.steamRunning()))
      return this.openClient(
        'steam',
        extra ? launchOptions.steamRunUri(o.appId, extra) : platforms.get('steam').launchUri(o),
        t('запустить игру'),
        'steam'
      );
    // A Steam that has to show its sign-in window is not started hidden.
    const silent = who.signIn ? [] : ['-silent'];
    const child = spawn(exe, [...silent, '-applaunch', String(o.appId), ...launchOptions.splitArgs(extra)], {
      cwd: path.dirname(exe),
      detached: true,
      stdio: 'ignore',
      shell: false,
    });
    child.on('error', e => this.ctx.log.warn('steam', e.message));
    child.unref();
    // Steam that the user had open (restarted only to change the account) stays open.
    this.steamStartedByNexus = !who.wasOpen;
    if (this.ctx.settings.steamCloseAfter !== false && !who.wasOpen)
      this.closeSteamAfter(exe, String(o.appId)).catch(e => this.ctx.log.warn('steam', e.message));
    return 'steam-silent';
  }
  // ---- the Steam account the game is played in (see steam-account.cjs) ----
  // { go } — start as it is; { canceled }; after a switch { wasOpen, signIn }: Steam is
  // closed now and starts in the player's account (signIn: its sign-in window first).
  async steamPlayer(o, g, exe) {
    if ((this.platform || process.platform) !== 'win32' || !exe || this.ctx.settings.steamAccountCheck === false)
      return { go: true };
    const connected = this.ctx.accounts.connected('steam');
    if (!connected.length) return { go: true };
    const running = !!(await this.steamRunning());
    const root = this.steamRoot();
    const client = await steamAccount.clientAccount({ running, root });
    const s = this.ctx.settings;
    let { owners, player } = steamAccount.playerFor(o, connected, {
      lastChoice: s.steamPlayAs?.[o.appId],
      client: client?.steamId,
    });
    if (!owners.length) return { go: true }; // not in a connected library (Family Sharing…)
    const win = this.ctx.mainWindow?.() || null;
    const title = g?.name || o.name || '';
    const nameOf = id => connected.find(a => a.id === id)?.name || t('другой аккаунт');
    if (!player) {
      // Several people own it and nobody played it here yet: who plays?
      const { response } = await dialog.showMessageBox(win, {
        type: 'question',
        buttons: [...owners.map(a => a.name || a.id), t('Отмена')],
        defaultId: 0,
        cancelId: owners.length,
        title: t('Аккаунт Steam'),
        message: t('В каком аккаунте Steam играть в «{0}»?', [title]),
        detail: t(
          'Игра есть в нескольких подключённых аккаунтах. Сохранения Steam Cloud у каждого свои. Nexus запомнит выбор для этой игры.'
        ),
      });
      if (response >= owners.length) return { canceled: true };
      player = owners[response];
      (s.steamPlayAs ||= {})[o.appId] = player.id;
      this.ctx.storage.saveSettings();
    }
    if (!client || client.steamId === player.id) return { go: true };
    const clientOwns = owners.some(a => a.id === client.steamId);
    const remembered = (await steamAccount.loginUsers(root)).some(u => u.steamId === player.id && u.remember);
    const buttons = [t('Перезапустить Steam в аккаунте «{0}»', [player.name || player.id])];
    if (clientOwns) buttons.push(t('Играть в аккаунте «{0}»', [nameOf(client.steamId)]));
    buttons.push(t('Отмена'));
    const { response } = await dialog.showMessageBox(win, {
      type: 'warning',
      buttons,
      defaultId: 0,
      cancelId: buttons.length - 1,
      title: t('Аккаунт Steam'),
      message: running
        ? t('Steam открыт в аккаунте «{0}», а играть в «{1}» будет «{2}»', [
            nameOf(client.steamId),
            title,
            player.name || player.id,
          ])
        : t('Steam войдёт в аккаунт «{0}», а играть в «{1}» будет «{2}»', [
            nameOf(client.steamId),
            title,
            player.name || player.id,
          ]),
      detail: `${t('Игра берёт сохранения Steam Cloud того аккаунта, в котором открыт Steam: без смены аккаунта «{0}» получит чужие сохранения.', [player.name || player.id])}${remembered ? '' : '\n\n' + t('Steam попросит войти в аккаунт «{0}» — на этом ПК он ещё не запомнен в Steam.', [player.name || player.id])}`,
    });
    if (response === buttons.length - 1) return { canceled: true };
    if (clientOwns && response === 1) return { go: true };
    if (running) {
      spawn(exe, ['-shutdown'], { detached: true, stdio: 'ignore', shell: false }).unref();
      const until = Date.now() + 45000;
      while (Date.now() < until && (await this.steamRunning())) await this.sleep(1000);
      if (await this.steamRunning()) throw Error(t('Steam не закрылся'));
    }
    const how = await steamAccount.setNextAccount(player.id, { root });
    this.ctx.log.info('steam', `account switched for ${o.appId} (${how})`);
    return { wasOpen: running, signIn: how === 'login' };
  }
  // Steam keeps the running game in HKCU\Software\Valve\Steam\RunningAppID
  // (the registry on Windows, its own registry.vdf on macOS and Linux).
  async runningSteamApp() {
    if (process.platform !== 'win32') {
      const find = (obj, key) =>
        obj && typeof obj === 'object' ? obj[Object.keys(obj).find(k => k.toLowerCase() === key)] : undefined;
      for (const file of system.steamRegistryFiles()) {
        try {
          let node = parseVdf(await fsp.readFile(file, 'utf8'));
          for (const key of ['registry', 'hkcu', 'software', 'valve', 'steam']) node = find(node, key);
          const id = find(node, 'runningappid');
          if (/^\d+$/.test(String(id))) return String(id);
        } catch {}
      }
      return '0';
    }
    try {
      const { stdout } = await promisify(execFile)(
        'reg.exe',
        ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'RunningAppID'],
        { windowsHide: true, timeout: 5000 }
      );
      const m = /RunningAppID\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(stdout);
      return m ? String(parseInt(m[1], 16)) : '0';
    } catch {
      return '0';
    }
  }
  async closeSteamAfter(exe, appId) {
    // Wait for the game to start (Steam may update it first), then for it to end.
    const startBy = Date.now() + 30 * 60 * 1000;
    while (Date.now() < startBy && (await this.runningSteamApp()) !== appId) await this.sleep(10000);
    if ((await this.runningSteamApp()) !== appId) return;
    while ((await this.runningSteamApp()) === appId) await this.sleep(15000);
    // Steam Cloud uploads the saves right after the game: give it time.
    await this.sleep(60000);
    const now = await this.runningSteamApp();
    if (now !== '0' || !this.steamStartedByNexus) return;
    spawn(exe, ['-shutdown'], { detached: true, stdio: 'ignore', shell: false }).unref();
    this.steamStartedByNexus = false;
    this.ctx.log.info('steam', 'closed after the game (it was started hidden by Nexus)');
  }
  // Nexus starts the .exe itself, so it can measure how long the process runs.
  // Games that start another process and exit at once are counted only until
  // the first process exits.
  async runCustom(o, extra = '') {
    const custom = this.ctx.settings.custom.find(x => x.id === o.appId);
    if (!custom || !fs.existsSync(custom.exe)) throw Error(t('Файл игры не найден'));
    if (this.running.has(custom.id)) throw Error(t('Игра уже запущена'));
    const started = Date.now();
    const args = launchOptions.splitArgs(extra);
    // A macOS application (.app) is opened by the system; -W waits until it quits.
    const bundle = process.platform === 'darwin' && /\.app$/i.test(custom.exe);
    const [file, fileArgs] = bundle
      ? ['open', ['-W', '-n', custom.exe, ...(args.length ? ['--args', ...args] : [])]]
      : [custom.exe, args];
    await new Promise((resolve, reject) => {
      const child = spawn(file, fileArgs, {
        cwd: path.dirname(custom.exe),
        detached: true,
        stdio: 'ignore',
        shell: false,
      });
      child.once('error', e =>
        reject(
          e.code === 'EACCES'
            ? Error(t('Файл игры не является исполняемым. Разрешите запуск: chmod +x "{0}"', [custom.exe]))
            : e
        )
      );
      child.once('spawn', () => {
        this.running.set(custom.id, started);
        child.once('exit', () =>
          this.childExited(custom, started).catch(e => this.ctx.log.warn('playtime', e.message))
        );
        child.unref();
        resolve();
      });
    });
  }
  // Launchers start the game as another process and exit at once. With a
  // "game process" set for the entry, Nexus keeps counting while that process runs.
  async childExited(custom, started) {
    const quick = Date.now() - started < QUICK_EXIT;
    if (custom.trackProcess) {
      await this.sleep(5000);
      const deadline = started + 24 * 3600 * 1000;
      while (Date.now() < deadline && (await this.processRunning(custom.trackProcess)))
        await this.sleep(15000);
      return this.stopCustom(custom.id, started);
    }
    this.stopCustom(custom.id, started);
    if (quick)
      this.ctx.toast?.(
        t(
          '«{0}» закрылся сразу после запуска — похоже, это лаунчер. Укажите процесс игры на её странице, чтобы считать время.',
          [custom.name]
        )
      );
  }
  sleep(ms) {
    return new Promise(r => setTimeout(r, ms).unref?.());
  }
  // 'steam.exe' means the Steam client under its name on this system.
  processRunning(image) {
    if (/^steam\.exe$/i.test(image)) return this.steamRunning();
    return processes.processRunning(image);
  }
  // "Параметры запуска" of a game (any platform); empty removes them.
  setLaunchOptions({ id, options }) {
    this.game(id);
    const text = launchOptions.cleanOptions(options);
    if (text) this.ctx.settings.launchOptions[id] = text;
    else delete this.ctx.settings.launchOptions[id];
    this.ctx.storage.saveSettings();
    return text;
  }
  setTrackProcess({ id, process: image }) {
    const g = this.game(id);
    const o = g.offers.find(x => x.provider === 'custom');
    const custom = o && this.ctx.settings.custom.find(x => x.id === o.appId);
    if (!custom) throw Error(t('Процесс можно указать только для игры, добавленной вручную'));
    const value = typeof image === 'string' ? image.trim() : '';
    const rule = system.customGame();
    if (value && !rule.processName.test(value))
      throw Error(t('Укажите имя файла процесса, например') + ' ' + rule.processExample);
    if (value) custom.trackProcess = value;
    else delete custom.trackProcess;
    this.ctx.storage.saveSettings();
    this.ctx.library.scanLocal().catch(e => this.ctx.log.warn('scan', e.message));
  }
  stopCustom(id, started, now = Date.now()) {
    this.running.delete(id);
    const minutes = Math.max(0, Math.round((now - started) / 60000));
    const old = this.ctx.settings.customPlaytime[id] || { minutes: 0 };
    this.ctx.settings.customPlaytime[id] = {
      minutes: (old.minutes || 0) + minutes,
      lastPlayed: Math.floor(now / 1000),
    };
    this.ctx.storage.saveSettings();
    this.ctx.library.scanLocal().catch(e => this.ctx.log.warn('scan', e.message));
  }
  // install | uninstall | verify through the official client.
  async clientAction({ id, provider, action }) {
    if (!['install', 'uninstall', 'verify'].includes(action)) throw Error(t('Неизвестное действие'));
    const g = this.game(id),
      o = g.offers.find(x => x.provider === provider);
    if (!o || o.provider === 'custom') throw Error(t('Действие доступно только для игр Steam и Epic'));
    if (action === 'install' && o.installed) throw Error(t('Игра уже установлена'));
    if (action !== 'install' && !o.installed) throw Error(t('Игра не установлена'));
    const uri = platforms.get(provider).clientUri(action, o);
    const how = await this.openClient(
      provider,
      uri,
      { install: t('установить игру'), uninstall: t('удалить игру'), verify: t('проверить файлы игры') }[
        action
      ],
      'client'
    );
    if (how !== 'client') return { uri, how, viaLibrary: false };
    this.ctx.library.expectChange();
    this.ctx.log.info('client', `${action} ${provider}:${o.appId}`);
    return { uri, viaLibrary: uri.endsWith('://library') };
  }

  // ---- collections --------------------------------------------------------

  createCollection(name) {
    const c = collections.createCollection(
      this.ctx.settings,
      name,
      'c-' + crypto.randomBytes(6).toString('hex')
    );
    this.ctx.storage.saveSettings();
    this.ctx.library.rebuild();
    return c;
  }
  deleteCollection(id) {
    const before = this.ctx.settings.collections.length;
    this.ctx.settings.collections = this.ctx.settings.collections.filter(c => c.id !== id);
    if (before === this.ctx.settings.collections.length) throw Error(t('Коллекция не найдена'));
    this.ctx.storage.saveSettings();
    this.ctx.library.rebuild();
  }
  setInCollection({ collection, id, include }) {
    collections.setInCollection(this.ctx.settings, collection, id, include === true);
    this.ctx.storage.saveSettings();
    this.ctx.library.rebuild();
  }
  setHidden({ id, hidden }) {
    collections.setHidden(this.ctx.settings, id, hidden === true);
    this.ctx.storage.saveSettings();
    this.ctx.library.rebuild();
  }

  // ---- backup ---------------------------------------------------------------

  async exportBackup(main) {
    const { canceled, filePath } = await dialog.showSaveDialog(main, {
      title: t('Резервная копия настроек Nexus'),
      defaultPath: `nexus-backup-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: t('Резервная копия Nexus'), extensions: ['json'] }],
    });
    if (canceled || !filePath) return null;
    const data = createBackup(this.ctx.settings, this.ctx.library.ownedCache, app.getVersion());
    await fsp.writeFile(filePath, JSON.stringify(data, null, 1), { mode: 0o600 });
    this.ctx.log.info('backup', 'exported');
    return { file: path.basename(filePath) };
  }
  async importBackup(main) {
    const { canceled, filePaths } = await dialog.showOpenDialog(main, {
      title: t('Восстановить настройки Nexus'),
      properties: ['openFile'],
      filters: [{ name: t('Резервная копия Nexus'), extensions: ['json'] }],
    });
    if (canceled) return null;
    const stat = await fsp.stat(filePaths[0]);
    // Checked before reading: a huge file must not be loaded into memory.
    if (!stat.isFile() || stat.size > MAX_BYTES) throw Error(t('Файл резервной копии слишком большой'));
    let data;
    try {
      data = JSON.parse(await fsp.readFile(filePaths[0], 'utf8'));
    } catch {
      throw Error(t('Файл повреждён или не является JSON'));
    }
    const library = restoreBackup(this.ctx.settings, data, stat.size);
    await this.restoreCustomGames(main, backupCustomGames(this.ctx.settings, data));
    try {
      this.ctx.store.checkCountry(this.ctx.settings.storeCountry);
    } catch {
      this.ctx.settings.storeCountry = 'US';
    }
    for (const [k, v] of Object.entries(library))
      if (!this.ctx.library.ownedCache[k]) this.ctx.library.ownedCache[k] = v;
    this.ctx.library.saveOwned();
    this.ctx.storage.saveSettings();
    await this.ctx.library.scanLocal();
    this.ctx.log.info('backup', 'restored');
    return { restored: true };
  }
  // "Play" starts the program of a manually added game, so programs named by a
  // backup file are added only after the user has seen the paths.
  async restoreCustomGames(main, list) {
    if (!list.length) return 0;
    const shown = list.slice(0, 10).map(c => `• ${c.name}: ${c.exe}`);
    if (list.length > shown.length) shown.push(t('… и ещё {0}', [list.length - shown.length]));
    const { response } = await dialog.showMessageBox(main, {
      type: 'warning',
      buttons: [t('Добавить'), t('Пропустить')],
      defaultId: 1,
      cancelId: 1,
      title: t('Игры, добавленные вручную'),
      message: t('Добавить программы из резервной копии ({0})?', [list.length]),
      detail: `${t('Кнопка «Играть» запускает указанный файл. Добавляйте, только если копия ваша.\n\n{0}', [shown.join('\n')])}`,
    });
    if (response !== 0) return 0;
    this.ctx.settings.custom.push(...list);
    return list.length;
  }

  // ---- diagnostics ----------------------------------------------------------

  diagnosticsText() {
    const { accounts, library, integrations, settings } = this.ctx;
    const lines = [
      `Nexus ${app.getVersion()} · Electron ${process.versions.electron} · ${process.platform} ${os.release()} ${process.arch}`,
      t('Создано: {0}', [new Date().toISOString()]),
      '',
      '== ' + t('Аккаунты') + ' ==',
      ...accounts.list().map(a => `${a.key}: ${a.status}${a.message ? ' — ' + a.message : ''}`),
      '',
      '== ' + t('Библиотеки') + ' ==',
      ...library
        .statusList()
        .map(a =>
          t('{0}: {1} · {2} игр{3}', [
            a.key,
            a.library.status,
            a.library.count || 0,
            a.library.message ? ' — ' + a.library.message : '',
          ])
        ),
      t('Игр в объединённой библиотеке: {0}; на диске: {1}; папки Steam: {2}', [
        library.games.length,
        library.local.offers.length,
        library.local.steamRoots.length,
      ]),
      t('Ошибки сканирования: {0}', [library.local.errors.join('; ') || t('нет')]),
      '',
      '== ' + t('Сервисы') + ' ==',
      JSON.stringify(integrations.status()),
      t('Регион: {0}; отслеживаний цен: {1}; коллекций: {2}', [
        settings.storeCountry,
        settings.priceWatches.length,
        settings.collections.length,
      ]),
      '',
      '== ' + t('Журнал (последние 500 строк)') + ' ==',
      ...this.ctx.log.tail(500),
    ];
    // Account ids are shortened, user folders hidden; tokens are already masked by the log.
    return hideUserPaths(redact(lines.join('\n')), os.homedir())
      .replace(/\b(7656119\d{6})\d{4}\b/g, '$1····')
      .replace(/\b([a-f0-9]{6})[a-f0-9]{26}\b/gi, '$1····');
  }
  async saveDiagnostics(main) {
    const { canceled, filePath } = await dialog.showSaveDialog(main, {
      title: t('Сохранить диагностику Nexus'),
      defaultPath: `nexus-diagnostics-${new Date().toISOString().slice(0, 10)}.txt`,
      filters: [{ name: t('Текст'), extensions: ['txt'] }],
    });
    if (canceled || !filePath) return null;
    await fsp.writeFile(filePath, this.diagnosticsText(), 'utf8');
    return { file: path.basename(filePath), path: filePath };
  }
  // «Сообщить о проблеме»: the report is saved where the user chooses (nothing is sent),
  // then the GitHub form opens in the Nexus browser with the version and system filled
  // in. The user looks the file over and attaches it there («Прикрепить файлы»).
  async reportProblem(main) {
    const saved = await this.saveDiagnostics(main);
    if (!saved) return null;
    this.ctx.openUrl(issueFormUrl(app.getVersion(), process.platform, os.release()));
    return { file: saved.file, folder: path.basename(path.dirname(saved.path)) };
  }
}

const ISSUES = 'https://github.com/KioshiKazemaru/nexus-launcher/issues/new';
// The bug form (.github/ISSUE_TEMPLATE/bug.yml) with version and system prefilled.
function issueFormUrl(version, platform, release) {
  const system = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[platform] || platform;
  const q = new URLSearchParams({
    template: 'bug.yml',
    version: String(version),
    os: `${system} ${release}`,
  });
  return `${ISSUES}?${q}`;
}

module.exports = { ActionsService, issueFormUrl };
