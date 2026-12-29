'use strict';
const { t } = require('../../../ui/i18n.js');
// The library: scanning and syncing, imports, merging, hiding, collections, games
// added by hand, per-game settings, achievements, news and the Steam Workshop.
const system = require('../../os.cjs');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { dialog, shell } = require('electron');
const { gameId, wrappers } = require('./helpers.cjs');

// «Другие игры»: games on this PC outside Steam and Epic, for the user to pick.
function registerOtherGamesIpc(register, ctx) {
  const { library, settings, storage } = ctx;
  const { withState } = wrappers(ctx);
  const otherGames = () => {
    const offers = library.local?.offers || [];
    return require('../../other-games.cjs').findOtherGames({
      folders: settings.gameFolders || [],
      ignored: settings.otherIgnored || [],
      known: {
        exes: settings.custom.map(x => x.exe),
        dirs: [
          ...offers.map(o => o.installDir || o.installLocation || ''),
          ...offers.filter(o => o.manifestFile).map(o => path.dirname(o.manifestFile)),
          ...settings.custom.map(x => x.dir || path.dirname(x.exe)),
        ],
      },
    });
  };
  register('findOtherGames', () => otherGames(), { quiet: true });
  register('addGamesFolder', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(ctx.mainWindow(), {
      title: t('Папка с играми'),
      properties: ['openDirectory'],
    });
    if (canceled || !filePaths[0]) return null;
    const dir = path.resolve(filePaths[0]);
    if (
      path.parse(dir).root === dir ||
      system.protectedDirs().some(p => path.resolve(p).toLowerCase() === dir.toLowerCase())
    )
      throw Error(t('Эту папку нельзя выбрать'));
    settings.gameFolders = [...new Set([...(settings.gameFolders || []), dir])].slice(-20);
    storage.saveSettings();
    return otherGames();
  });
  register(
    'addOtherGames',
    withState(async list => {
      if (!Array.isArray(list) || list.length > 500) throw Error(t('Некорректный список'));
      const rule = system.customGame();
      const known = new Set(settings.custom.map(x => x.exe.toLowerCase()));
      for (const item of list) {
        const exe = String(item?.exe || '');
        if (!rule.accepts(exe) || !rule.absolute(exe) || known.has(exe.toLowerCase())) continue;
        if (!fs.existsSync(exe)) continue;
        const name =
          String(item.name || '')
            .trim()
            .slice(0, 120) || rule.title(exe);
        settings.custom.push({ id: crypto.randomUUID(), name, exe, dir: path.dirname(exe), source: 'scan' });
        known.add(exe.toLowerCase());
      }
      storage.saveSettings();
      await library.scanLocal();
    })
  );
  register('ignoreOtherGames', dirs => {
    if (!Array.isArray(dirs)) throw Error(t('Некорректный список'));
    const next = new Set(settings.otherIgnored || []);
    for (const d of dirs) if (typeof d === 'string' && d.length < 1000) next.add(d);
    settings.otherIgnored = [...next].slice(-1000);
    storage.saveSettings();
    return true;
  });
}

function registerLibraryIpc(register, ctx) {
  const { library, settings, storage, actions } = ctx;
  const { withState, save } = wrappers(ctx);

  register(
    'scan',
    withState(() => library.scanLocal())
  );
  register(
    'syncLibraries',
    withState(() => library.syncAll(true))
  );
  register(
    'importLegendary',
    withState(() => library.importLegendary(ctx.mainWindow()))
  );
  register(
    'steamImport',
    withState(p => library.importSteamApi(p))
  );
  register(
    'libraryView',
    save(view => {
      if (!['installed', 'owned'].includes(view)) throw Error(t('Некорректный вид библиотеки'));
      settings.libraryView = view;
    })
  );
  register('achievements', id => library.achievements(id), { overlay: true });
  register(
    'setTrackProcess',
    withState(p => actions.setTrackProcess(p))
  );
  register(
    'linkGames',
    withState(({ a, b }) => library.link(a, b))
  );
  register(
    'splitGame',
    withState(id => library.split(id))
  );
  register(
    'setHidden',
    withState(p => actions.setHidden(p))
  );
  register(
    'setPrivate',
    withState(p => ctx.privateGames.set(p))
  );
  register(
    'createCollection',
    withState(name => actions.createCollection(name))
  );
  register(
    'deleteCollection',
    withState(id => actions.deleteCollection(id))
  );
  register(
    'setInCollection',
    withState(p => actions.setInCollection(p))
  );
  register('importSteamCollections', async () => ({
    report: await library.importSteamCollections(),
    state: ctx.hub.reply(),
  }));
  register(
    'add',
    withState(async () => {
      // .exe on Windows, an application (.app) on macOS, any program on Linux.
      const rule = system.customGame();
      const { canceled, filePaths } = await dialog.showOpenDialog(ctx.mainWindow(), {
        title: t('Выберите исполняемый файл игры'),
        properties: rule.properties,
        filters: rule.filters,
      });
      if (canceled) return;
      const exe = filePaths[0].replace(/(?!^)[\\/]+$/, '');
      if (!rule.accepts(exe)) throw Error(rule.hint);
      if (!settings.custom.some(x => x.exe.toLowerCase() === exe.toLowerCase()))
        settings.custom.push({ id: crypto.randomUUID(), name: rule.title(exe) || path.basename(exe), exe });
      storage.saveSettings();
      await library.scanLocal();
    })
  );
  registerOtherGamesIpc(register, ctx);
  register(
    'steamRoot',
    withState(async () => {
      const { canceled, filePaths } = await dialog.showOpenDialog(ctx.mainWindow(), {
        title: t('Папка Steam или библиотеки Steam (с steamapps внутри)'),
        properties: ['openDirectory'],
      });
      if (canceled) return;
      if (!fs.existsSync(path.join(filePaths[0], 'steamapps')))
        throw Error(t('В выбранной папке нет steamapps'));
      settings.steamRoot = filePaths[0];
      storage.saveSettings();
      await library.scanLocal();
    })
  );
  register(
    'setLaunchOptions',
    withState(p => actions.setLaunchOptions(p || {}))
  );
  register('gameNews', v => ctx.news.game(gameId(v)), { quiet: true });
  register('newsFeed', () => ctx.news.feed(), { quiet: true });
  register('workshop', v => ctx.workshop.items(gameId(v)), { quiet: true });
  register('openWorkshop', p => {
    const id = String(p?.id || ''),
      appId = String(p?.appId || '');
    if (p?.folder) {
      const folder = path.resolve(String(p.folder));
      if (!/[\\/]steamapps[\\/]workshop[\\/]content[\\/]\d+$/i.test(folder))
        throw Error(t('Папка недоступна'));
      return shell.openPath(folder);
    }
    // The wheel click asks for a window of its own.
    const open = p?.window === true ? ctx.openWindow : ctx.openUrl;
    if (/^\d{1,20}$/.test(id)) return open(`https://steamcommunity.com/sharedfiles/filedetails/?id=${id}`);
    if (/^\d{1,10}$/.test(appId)) return open(`https://steamcommunity.com/app/${appId}/workshop/`);
    throw Error(t('Некорректный предмет Мастерской'));
  });
}

module.exports = { registerLibraryIpc };
