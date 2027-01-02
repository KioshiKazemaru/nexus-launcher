'use strict';
// libuv's thread pool (file writes, chunk unpacking, SHA-1 of Epic downloads) has
// 4 threads by default; they queued behind each other on fast lines. It is sized
// when first used, so this must come before any other work.
if (!process.env.UV_THREADPOOL_SIZE)
  process.env.UV_THREADPOOL_SIZE = String(
    Math.min(8, Math.max(4, require('node:os').availableParallelism()))
  );
const i18n = require('../ui/i18n.js');
const { t } = i18n;
// Nexus main process: wires services together and exposes them over IPC.
//   main/storage.cjs       files, encrypted vault
//   main/log.cjs           rotating log with masked secrets
//   main/accounts.cjs      Steam/Epic accounts, sessions, login windows
//   main/library.cjs       installed + account games, merge, sync, achievements
//   main/store.cjs         store front, prices, giveaways, wishlists
//   main/integrations.cjs  IsThereAnyDeal / IGDB / SteamGridDB
//   main/actions.cjs       launch, client actions, collections, backup, diagnostics
//   main/windows.cjs       official store windows, hidden page fetch
//   main/updater.cjs       automatic updates
//   main/presence.cjs      my status, friends' status, activity feed, achievement notices
//   main/private-games.cjs games friends do not see
//   main/discord.cjs      «Играет в …» in the Discord app on this PC
//   main/tray.cjs          tray icon (closing the window keeps Nexus running)
//   main/overlay.cjs       in-game overlay (Shift+Tab) and the FPS corner
//   main/news.cjs, workshop.cjs, profile.cjs   game news, Steam Workshop, profile page

const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  session,
  safeStorage,
  Menu,
  protocol,
  net,
  shell,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
// Windows and Linux: no menu bar. macOS always has one, and its «Правка» items
// are what make ⌘C / ⌘V / ⌘Q work in the window.
function setAppMenu() {
  Menu.setApplicationMenu(
    process.platform === 'darwin'
      ? Menu.buildFromTemplate([
          {
            label: 'Nexus',
            submenu: [
              { role: 'about', label: t('О программе Nexus') },
              { type: 'separator' },
              { role: 'hide', label: t('Скрыть Nexus') },
              { role: 'hideOthers', label: t('Скрыть остальные') },
              { role: 'unhide', label: t('Показать все') },
              { type: 'separator' },
              { role: 'quit', label: t('Выйти из Nexus') },
            ],
          },
          {
            label: t('Правка'),
            submenu: [
              { role: 'undo', label: t('Отменить') },
              { role: 'redo', label: t('Повторить') },
              { type: 'separator' },
              { role: 'cut', label: t('Вырезать') },
              { role: 'copy', label: t('Копировать') },
              { role: 'paste', label: t('Вставить') },
              { role: 'selectAll', label: t('Выбрать всё') },
            ],
          },
          {
            label: t('Окно'),
            submenu: [
              { role: 'minimize', label: t('Свернуть') },
              { role: 'togglefullscreen', label: t('Полноэкранный режим') },
            ],
          },
        ])
      : null
  );
}
setAppMenu();
const { pathToFileURL } = require('node:url');

const { Storage } = require('./main/storage.cjs');
const { Log } = require('./main/log.cjs');
const { createCrashHandler } = require('./main/crash.cjs');
const { StateHub, Sections } = require('./main/hub.cjs');
const { StoreWindows, PageFetcher, withPageFallback } = require('./main/windows.cjs');
const { AccountsService } = require('./main/accounts.cjs');
const { LibraryService } = require('./main/library.cjs');
const { StoreService } = require('./main/store.cjs');
const { IntegrationsService } = require('./main/integrations.cjs');
const { ActionsService } = require('./main/actions.cjs');
const { Updater } = require('./main/updater.cjs');
const { Notices } = require('./main/notices.cjs');
const { guardCommunityViews, pageOpener } = require('./main/community-view.cjs');
const { CheckoutViews } = require('./main/checkout-view.cjs');
const { RunningGames } = require('./main/running.cjs');
const { SteamDownloadRules } = require('./main/download-rules.cjs');
const { Uninstaller } = require('./main/uninstall.cjs');
const { KeptSaves } = require('./main/kept-saves.cjs');
const { Popups } = require('./main/popups.cjs');
const { GameScreen } = require('./main/game-screen.cjs');
const { SocialWindows } = require('./main/social.cjs');
const { NexusBrowser } = require('./main/browser.cjs');
const { ChatService } = require('./main/chat.cjs');
const { EpicInstaller } = require('./main/epic-install.cjs');
const { SteamInstaller } = require('./main/steam-install.cjs');
const { DiskInfo } = require('./main/disk.cjs');
const { FriendsService } = require('./main/friends.cjs');
const { PresenceService } = require('./main/presence.cjs');
const { PrivateGames } = require('./main/private-games.cjs');
const { DiscordPresence, appId: discordAppId } = require('./main/discord.cjs');
const { NexusTray } = require('./main/tray.cjs');
const { Overlay } = require('./main/overlay.cjs');
const { NewsService } = require('./main/news.cjs');
const { Shortcuts, playArg } = require('./main/shortcuts.cjs');
const { WorkshopService } = require('./main/workshop.cjs');
const { ProfileService } = require('./main/profile.cjs');
const { Wallets } = require('./main/wallets.cjs');
const { AppearanceService } = require('./main/appearance.cjs');
const { ThemeGallery } = require('./main/theme-gallery.cjs');
const { registerAllIpc } = require('./main/ipc/index.cjs');
const { WelcomeWindow, shouldShowWelcome } = require('./main/welcome.cjs');
const { friendlyError } = require('./errors.cjs');
const EventEmitter = require('node:events');
const { ArtworkCache } = require('./artwork.cjs');
const { ownedOffers } = require('./ownership.cjs');
const { findLibraryCover } = require('./steam-library.cjs');
const system = require('./os.cjs');

// A second copy only hands focus to the first one; it never starts services.
const primary = app.requestSingleInstanceLock();
if (!primary) app.exit(0);
// Store pictures and covers fill Chromium's disk cache: kept to 150 MB (no limit by default).
app.commandLine?.appendSwitch('disk-cache-size', String(150 * 1024 * 1024));
protocol.registerSchemesAsPrivileged([
  { scheme: 'nexus-art', privileges: { standard: true, secure: true, supportFetchAPI: false } },
]);
// Started from source, Nexus gets its own app id: Windows would otherwise remember
// electron.exe's icon for the installed app's taskbar button (same id) too.
const APP_USER_MODEL_ID = app.isPackaged ? 'nexus.launcher' : 'nexus.launcher.dev';
if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID);

const uiUrl = pathToFileURL(path.join(__dirname, '../ui/index.html')).href;
const icon = path.join(
  __dirname,
  '../ui/assets/' + (process.platform === 'win32' ? 'nexus.ico' : 'nexus.png')
);
// Started from source (npm start), Windows groups the windows by the app id above and
// takes the taskbar icon from the executable: electron.exe. Every window names the
// Nexus icon instead. The installed app has the icon in its own .exe.
if (process.platform === 'win32' && !app.isPackaged)
  app.on('browser-window-created', (_e, w) =>
    w.setAppDetails?.({
      appId: APP_USER_MODEL_ID,
      appIconPath: icon,
      appIconIndex: 0,
      relaunchDisplayName: 'Nexus',
    })
  );
const ctx = { vault: {}, gameEvents: new EventEmitter() };
// Tests wait for background work through this handle (never set in normal runs).
if (process.env.NEXUS_TEST === '1') {
  globalThis.__nexusTest = ctx;
  ctx.require = require; // test tools only
}
let main = null;
let quitting = false;

ctx.log = new Log(path.join(app.getPath('userData'), 'logs'), {
  console: !app.isPackaged && process.env.NEXUS_LOG_CONSOLE === '1',
});
process.on(
  'uncaughtException',
  createCrashHandler({
    app,
    dialog,
    log: ctx.log,
    flush: () => ctx.storage?.flushSync(),
    onQuit: () => (quitting = true),
  })
);
process.on('unhandledRejection', e =>
  ctx.log.error('process', 'unhandled rejection', e instanceof Error ? e : String(e))
);

// A desktop shortcut of a game (main/shortcuts.cjs) starts the game; anything else shows the window.
app.on('second-instance', (_e, argv) => {
  const id = playArg(argv);
  if (id && ctx.shortcuts) ctx.shortcuts.launch(id);
  else ctx.focusMain?.();
});
// macOS: a click on the Dock icon shows the window hidden by its close button.
app.on('activate', () => ctx.focusMain?.());
app.on('window-all-closed', () => {}); // The main window decides when to quit.

ctx.focusMain = () => {
  if (!main || main.isDestroyed()) return;
  if (main.isMinimized()) main.restore();
  main.show();
  main.focus();
};
ctx.showPage = page => {
  ctx.focusMain();
  main?.webContents.send('show-page', page);
};
// A click on a notification: the game's page in the library.
ctx.showGame = id => {
  ctx.focusMain();
  main?.webContents.send('show-game', String(id));
};
// A friend's profile page in the main window.
ctx.showFriend = id => {
  ctx.focusMain();
  main?.webContents.send('show-friend', String(id));
};
ctx.mainWindow = () => (main && !main.isDestroyed() ? main : null);
// The «Язык» setting: system / ru / en (ui/i18n.js). Every window of Nexus asks for the
// language as its preload starts (nexus:lang), so a reload shows the new one; menus of
// the main process are built again.
const applyLanguage = () => {
  i18n.setLang(i18n.resolve(ctx.settings?.language, app.getLocale()));
  setAppMenu();
  ctx.tray?.update();
};
ipcMain.on('nexus:lang', event => {
  event.returnValue = i18n.lang();
});
ctx.setLanguage = value => {
  const before = i18n.lang();
  ctx.settings.language = ['system', ...i18n.LANGS].includes(value) ? value : 'system';
  applyLanguage();
  if (i18n.lang() === before) return;
  ctx.store?.languageChanged();
  // After the IPC reply has left: the pages of Nexus itself, not the sites of the browser.
  setTimeout(() => {
    for (const w of BrowserWindow.getAllWindows()) {
      const url = w.isDestroyed() ? '' : w.webContents.getURL();
      if (url.startsWith('file:') && /\/ui\/[\w-]+\.html/.test(url)) w.webContents.reload();
    }
  }, 50);
};
// A question from the main process in the Nexus window's own dialog (styled like the
// app), not a white system box: { title, message, detail, buttons, defaultId, cancelId }
// → { response }. Without a visible window, the system dialog asks.
const asks = new Map();
let askSeq = 0;
ctx.ask = spec => {
  const w = main;
  if (!w || w.isDestroyed() || !w.isVisible() || w.webContents.isLoading())
    return dialog.showMessageBox(w && !w.isDestroyed() ? w : null, spec);
  return new Promise(resolve => {
    const id = ++askSeq;
    asks.set(id, resolve);
    w.webContents.send('nexus-ask', { id, ...spec });
    if (w.isMinimized()) w.restore();
    w.focus();
  });
};
ctx.answerAsk = (id, response) => {
  const resolve = asks.get(id);
  if (!resolve) return false;
  asks.delete(id);
  resolve({ response });
  return true;
};
ctx.toast = message => {
  const text = (message instanceof Error ? friendlyError(message) : String(message)).slice(0, 300);
  // While the sign-in window is up, the hidden main window would swallow the message.
  if (ctx.welcome?.isOpen()) ctx.welcome.send({ type: 'error', message: text });
  main?.webContents.send('toast', text);
};
ctx.friendlyError = friendlyError;
ctx.prepareQuit = () => {
  quitting = true;
  ctx.storage?.flushSync();
  ctx.store?.recFile.flushSync();
  ctx.chat?.file.flushSync();
  ctx.log.flush();
};
ctx.online = () => {
  try {
    return net.isOnline();
  } catch {
    return true;
  }
};

// ---- state sent to the window ------------------------------------------------

const sections = new Sections();
// The window state is split so that frequent small changes stay small:
//   games     library list (sent when the library is rebuilt)
//   catalog   wishlist / saved store items (sent when those lists change)
//   prices    store offers, names and covers per game id (sent when prices arrive)
//   progress  download progress per game id (always sent, tiny)
function snapshot(full) {
  const { settings, library, store, accounts, integrations } = ctx;
  const features = { ...system.features(), discord: !!discordAppId() };
  const country = settings.storeCountry;
  let visible = null;
  const vis = () => (visible ||= library.visible());
  const games = sections.pick('games', `${library.version}:${country}`, () => vis(), full);
  const catalogKey = [
    country,
    store.catalogVersion,
    settings.wishlist.join(','),
    settings.favorites.join(','),
  ].join('|');
  // Prices: everything on a full reply or when the game list / region / saved
  // items changed; otherwise only the games whose store data changed.
  const pricesKey = `${library.version}:${store.catalogVersion}:${country}`;
  let prices, pricesDelta;
  if (full || sections.sent.get('prices') !== pricesKey) {
    sections.sent.set('prices', pricesKey);
    prices = store.snapshotPrices(vis().map(g => g.id));
    store.priceDirty.clear();
  } else if (store.priceDirty.size) {
    pricesDelta = store.snapshotPrices(
      vis().map(g => g.id),
      store.priceDirty
    );
    store.priceDirty.clear();
  }
  return {
    games,
    ownedOffers: games === undefined ? undefined : ownedOffers(vis()),
    catalog: sections.pick('catalog', catalogKey, () => store.snapshotCatalog(), full),
    prices,
    pricesDelta,
    progress: {
      ...library.progressByGame(),
      ...(ctx.epicInstall?.progress() || {}),
      ...(ctx.uninstall?.progress() || {}),
    },
    // Installed Epic games with a newer build on Epic's servers.
    updates: ctx.epicInstall?.updatesMap() || {},
    running: ctx.running?.snapshot() || {},
    libraryState: library.summary(),
    libraryAccounts: library.statusList(),
    settings: {
      ...settings,
      // Windows-only abilities read as switched off elsewhere.
      ...(features.epicDownloads ? {} : { nexusDownloads: false }),
      ...(features.epicDirect ? {} : { epicDirectLaunch: false, epicCloudSaves: false }),
      custom: undefined,
      savedGames: undefined,
      seenGiveaways: undefined,
      wishlistDismissed: undefined,
      noticeKeys: undefined,
      playLog: undefined, // «Итоги Nexus» are computed on request (yearReview)
      knownAccounts: undefined,
      steamFavorites: undefined,
      steamPrivate: undefined, // game.private says it
      // History is long; the window shows the latest 30 entries.
      priceWatches: settings.priceWatches.map(w => ({
        ...w,
        history: (w.history || []).slice(-30),
        historyCount: w.history?.length || 0,
      })),
    },
    suggestions: library.suggestions(),
    warnings: library.local.errors,
    storageWarning: ctx.storage.warning,
    platform: process.platform,
    // What Nexus does itself on this system (src/os.cjs); the window hides the rest.
    features,
    accounts: accounts.summary(),
    accountList: accounts.list(),
    // Money on the accounts (Steam Wallet, Epic Wallet, Epic Rewards) by account key.
    wallets: ctx.wallets?.snapshot() || {},
    integrations: integrations.status(),
    free: store.free,
    wishlistSync: store.wishStatus || null,
    updater: ctx.updater.state,
    online: ctx.online(),
    version: app.getVersion(),
    native: true,
  };
}

// ---- IPC ---------------------------------------------------------------------

function register(name, fn, { quiet = false, social = false, mainWindow = true, overlay = false } = {}) {
  ipcMain.handle(name, async (event, ...args) => {
    const fromMain =
      mainWindow && main && event.sender === main.webContents && event.senderFrame?.url === uiUrl;
    const fromSocial = social && !!ctx.social?.senderKind(event);
    const fromOverlay = overlay && !!ctx.overlay?.isSender(event);
    if (!fromMain && !fromSocial && !fromOverlay) {
      ctx.log.warn('ipc', `untrusted sender for ${name}`);
      throw Error('Untrusted IPC');
    }
    try {
      return { ok: true, data: await fn(...args) };
    } catch (error) {
      if (quiet)
        ctx.log.debug('ipc', `${name}: ${error.message}${error.status ? ' HTTP ' + error.status : ''}`);
      else ctx.log.warn('ipc', `${name}: ${error.message}`);
      return { ok: false, error: friendlyError(error) };
    }
  });
}
// The channels themselves live in main/ipc, one file per service.
function registerIpc() {
  registerAllIpc(register, ctx, { onlineAgain });
}

// Back online: verify accounts again and reload libraries and the store front.
let lastOnline = true;
async function onlineAgain() {
  ctx.log.info('network', 'online again');
  await ctx.accounts.refreshAll();
  ctx.store.freeGames(true).catch(e => ctx.log.warn('free', e.message));
}
function watchNetwork() {
  setInterval(() => {
    const now = ctx.online();
    if (now !== lastOnline) {
      lastOnline = now;
      ctx.log.info('network', now ? 'online' : 'offline');
      ctx.hub.publish();
      if (now) onlineAgain().catch(e => ctx.log.warn('network', e.message));
    }
  }, 5000).unref();
}
// Periodic network jobs are skipped while offline instead of failing noisily.
const whenOnline = (name, job) => () => {
  if (!ctx.online()) return;
  Promise.resolve()
    .then(job)
    .catch(e => ctx.log.warn(name, e.message));
};

// Local Steam covers: nexus-art://steam/<appid>/<portrait|header|hero>
function registerArtProtocol() {
  protocol.handle('nexus-art', async request => {
    try {
      const u = new URL(request.url);
      // The background picture of «Внешний вид» (main/appearance.cjs).
      if (u.hostname === 'background') return await ctx.appearance.serve();
      const [, appId, kind] = u.pathname.split('/');
      if (u.hostname !== 'steam' || !/^\d+$/.test(appId || '')) return new Response('', { status: 404 });
      for (const dir of ctx.library.steamCacheDirs()) {
        const file = await findLibraryCover(fs.promises, path, dir, appId, kind);
        if (file) return net.fetch(pathToFileURL(file).href);
      }
      // Not in the local Steam cache (a friend's game, a new one): the store's address.
      const { ArtResolver } = require('./main/art-resolver.cjs');
      ctx.artResolver ||= new ArtResolver({
        fetch: (url, o) => ctx.publicFetch(url, o),
        country: () => ctx.settings?.storeCountry || 'US',
      });
      const remote = await ctx.artResolver.url(appId, kind);
      if (remote && /^https:\/\/[\w.-]+\.steamstatic\.com\//.test(remote)) return ctx.publicFetch(remote);
    } catch (e) {
      ctx.log.warn('nexus-art', e.message);
    }
    return new Response('', { status: 404 });
  });
}

// Sign-in sessions are saved on quit, but a stuck cookie store must not keep
// Nexus running in the background forever.
const QUIT_TIMEOUT = 5000;
function withQuitTimeout(promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('saving sessions timed out')), QUIT_TIMEOUT);
    }),
  ]).finally(() => clearTimeout(timer));
}

// Network: the public catalog session and the Epic store fetchers.
function setupFetchers() {
  const publicSession = session.fromPartition('nexus-public-catalog');
  ctx.publicFetch = (url, options = {}) => publicSession.fetch(url, { ...options, credentials: 'omit' });
  const catalogPage = new PageFetcher({
    session: publicSession,
    origin: 'https://store.epicgames.com',
    startUrl: 'https://store.epicgames.com/',
  });
  ctx.epicFetch = withPageFallback(ctx.publicFetch, catalogPage);
  ctx.routedFetch = (url, options) =>
    String(url).startsWith('https://store.epicgames.com/')
      ? ctx.epicFetch(url, options)
      : ctx.publicFetch(url, options);
  // One hidden store page per Epic web session (wishlist import of each account).
  const accountPages = new Map();
  ctx.epicStorePage = accountKey => {
    const target = ctx.accounts.checkoutTarget('epic', accountKey);
    if (!accountPages.has(target.key))
      accountPages.set(
        target.key,
        new PageFetcher({
          session: target.session,
          origin: 'https://store.epicgames.com',
          startUrl: 'https://store.epicgames.com/',
          idleMs: 120000,
        })
      );
    return accountPages.get(target.key);
  };
}

function createServices() {
  ctx.hub = new StateHub(
    snapshot,
    state => {
      if (main && !main.isDestroyed()) main.webContents.send('state-changed', state);
    },
    120,
    e => ctx.log.error('state', 'snapshot failed', e)
  );
  ctx.windows = new StoreWindows({
    getMain: () => main,
    onAuthActivity: key => key.startsWith('steam:') && ctx.accounts.scheduleAuth(key),
    onClosed: (key, _provider, purpose) => {
      ctx.accounts.windowClosed(key, purpose).catch(e => ctx.log.warn('window', e.message));
      // Signed in to the Epic store for the wishlist: read it now.
      if (purpose === 'wishlist') ctx.store.syncWishlists().catch(e => ctx.log.warn('wishlist', e.message));
    },
  });
  ctx.integrations = new IntegrationsService(ctx);
  ctx.accounts = new AccountsService(ctx);
  ctx.library = new LibraryService(ctx);
  ctx.store = new StoreService(ctx);
  // The bell; its system notification opens the page the notice is about.
  ctx.notices = new Notices(ctx, (title, body, n) =>
    ctx.store.notify(title, body, () =>
      ctx.showPage({ sale: 'wishlist', giveaway: 'store', update: 'settings' }[n?.kind] || 'store')
    )
  );
  ctx.actions = new ActionsService(ctx);
  ctx.updater = new Updater(ctx);
  ctx.running = new RunningGames(ctx);
  ctx.keptSaves = new KeptSaves(ctx);
  ctx.uninstall = new Uninstaller(ctx);
  ctx.epicInstall = new EpicInstaller(ctx);
  ctx.steamInstall = new SteamInstaller(ctx);
  ctx.steamDownloads = new SteamDownloadRules(ctx);
  ctx.disk = new DiskInfo(ctx);
  ctx.friends = new FriendsService(ctx);
  ctx.social = new SocialWindows(ctx, { icon });
  // Web links open on a page of the main window (ui/app-community.js); the Nexus browser,
  // a window with tabs, is for the wheel click, «Открыть в отдельном окне», and for the
  // time the main window cannot show a page (loading, or the sign-in window is up).
  ctx.browser = new NexusBrowser(ctx, { icon });
  ctx.openWindow = url => ctx.browser.open(url);
  ctx.openUrl = pageOpener({
    getMain: () => (ctx.welcome?.isOpen() ? null : ctx.mainWindow()),
    describe: url => ctx.webViews.describe(url),
    focus: () => ctx.focusMain(),
    fallback: ctx.openWindow,
  });
  ctx.chat = new ChatService(ctx);
  ctx.presence = new PresenceService(ctx);
  ctx.privateGames = new PrivateGames(ctx);
  ctx.discord = new DiscordPresence(ctx);
  ctx.news = new NewsService(ctx);
  ctx.shortcuts = new Shortcuts(ctx, { shell, app });
  ctx.workshop = new WorkshopService(ctx);
  ctx.profile = new ProfileService(ctx);
  ctx.wallets = new Wallets(ctx);
  ctx.appearance = new AppearanceService(ctx, {
    dir: path.join(app.getPath('userData'), 'appearance'),
    dialog,
  });
  ctx.themeGallery = new ThemeGallery(ctx);
  ctx.overlay = new Overlay(ctx);
  ctx.gameScreen = new GameScreen(ctx);
  ctx.popups = new Popups(ctx);
  ctx.popups.start();
  // A friend / chat notification: the small Nexus popup in the corner, or the
  // Windows notification when «Системные уведомления» is on. True when shown.
  ctx.popup = opts => (ctx.settings.nativeNotifications === true ? false : ctx.popups.show(opts));
  ctx.tray = new NexusTray(ctx, { icon });
  ctx.artwork = new ArtworkCache(ctx.storage.file('covers'), ctx.publicFetch);
  ctx.artwork.prune().catch(e => ctx.log.warn('art', e.message));
  registerArtProtocol();
}

function createMainWindow() {
  main = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1050,
    minHeight: 700,
    backgroundColor: '#10151d',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#171d25', symbolColor: '#aeb6c0', height: 34 },
    title: 'Nexus · Steam + Epic',
    icon,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Web pages on the page itself, on the terms of community-view.cjs.
      webviewTag: true,
    },
  });
  main.removeMenu();
  ctx.checkoutViews = new CheckoutViews({ getMain: () => ctx.mainWindow(), log: ctx.log });
  ctx.webViews = guardCommunityViews(main.webContents, {
    prepareWeb: () => ctx.browser.webSession(),
    openWindow: url => ctx.openWindow(url),
    openApp: url => ctx.browser.openApp(url),
    partition: () => ctx.accounts.partitionName(ctx.accounts.checkoutTarget('steam').key),
    log: ctx.log,
    checkout: ctx.checkoutViews,
  });
  main.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  main.webContents.on('will-navigate', e => e.preventDefault());
  main.webContents.on('render-process-gone', (_e, d) => ctx.log.error('ui', `renderer gone: ${d.reason}`));
  // Like Steam: the close button keeps Nexus running in the tray.
  main.on('close', e => {
    if (quitting || ctx.settings.closeToTray === false || !ctx.tray?.tray) return;
    e.preventDefault();
    main.hide();
    ctx.tray.hidden();
  });
  main.on('closed', () => {
    main = null;
    app.quit();
  });
  // Started with Windows and "запускать свёрнутым": only the tray icon.
  const startHidden = process.argv.includes('--hidden') && ctx.settings.startHidden === true;
  // No account to restore: the small sign-in window comes first, like Steam's.
  const welcome =
    process.env.NEXUS_TEST !== '1' &&
    shouldShowWelcome(ctx.settings, { hidden: startHidden, shortcut: !!playArg(process.argv) });
  if (welcome) {
    ctx.welcome = new WelcomeWindow(ctx, { icon, onDone: () => ctx.focusMain() });
    ctx.welcome.open();
    // The main window shown for any reason (sign-in done, tray, a second start) ends the welcome.
    main.on('show', () => ctx.welcome?.finish());
  }
  main.once('ready-to-show', () => {
    if (!startHidden && !welcome) main.show();
  });
}

// Repeating work: prices, wishlists, accounts, updates — each only when online.
function scheduleBackground() {
  ctx.accounts.refreshAll().catch(e => ctx.log.warn('accounts', e.message));
  whenOnline('prices', () => ctx.store.initialPrices())();
  whenOnline('watch', () => ctx.store.watcher.check())();
  whenOnline('free', () => ctx.store.freeGames())();
  // Pages that wait on the network (friends, recommendations, profile) are
  // prepared in the background shortly after start: their first opening is instant.
  if (process.env.NEXUS_TEST !== '1')
    setTimeout(
      whenOnline('prefetch', async () => {
        await Promise.allSettled([
          ctx.friends.list(),
          ctx.store.recommendations({ country: ctx.settings.storeCountry || 'US' }),
        ]);
        await ctx.profile.info();
      }),
      8000
    ).unref();
  // New versions of Nexus: the updater knows when the next check is due.
  const checkUpdate = whenOnline(
    'update',
    () => ctx.settings.autoUpdate && ctx.updater.due() && ctx.updater.check()
  );
  setTimeout(checkUpdate, 15000).unref();
  setInterval(checkUpdate, 5 * 60000).unref();
  setInterval(
    whenOnline('watch', () => ctx.store.watcher.check()),
    3600000
  ).unref();
  // Store wishlists: after sign-in (library.cjs asks for it) and every 3 hours.
  setInterval(
    whenOnline('wishlist', () => ctx.store.syncWishlists()),
    3 * 3600000
  ).unref();
  setInterval(
    whenOnline('accounts', () => ctx.accounts.refreshAll()),
    300000
  ).unref();
  // Balances: once the accounts are verified after start, then every 15 minutes.
  if (process.env.NEXUS_TEST !== '1') {
    setTimeout(
      whenOnline('wallets', () => ctx.wallets.refresh()),
      12000
    ).unref();
    ctx.wallets.start();
  }
  // New builds of installed Epic games (the "Обновить" button).
  setTimeout(
    whenOnline('updates', () => ctx.epicInstall.checkUpdates()),
    90000
  ).unref();
  setInterval(
    whenOnline('updates', () => ctx.epicInstall.checkUpdates()),
    6 * 3600000
  ).unref();
  setInterval(
    whenOnline('free', () => ctx.store.freeGames(true)),
    6 * 3600000
  ).unref();
}

async function start() {
  ctx.log.info('app', `start ${app.getVersion()} electron ${process.versions.electron}`);
  ctx.storage = new Storage(app.getPath('userData'), safeStorage);
  ctx.settings = ctx.storage.loadSettings();
  applyLanguage();
  ctx.vault = ctx.storage.loadVault();
  if (ctx.storage.warning) ctx.log.warn('storage', ctx.storage.warning);
  setupFetchers();
  createServices();

  // How long each step of the start takes: in the log, for «Nexus долго запускается».
  const phase = { at: Date.now(), took: [] };
  const done = name => {
    phase.took.push(`${name} ${Date.now() - phase.at} ms`);
    phase.at = Date.now();
  };
  done('settings');
  await ctx.accounts.init();
  done('accounts');
  await ctx.library.scanLocal();
  done('local games');

  createMainWindow();
  registerIpc();
  await main.loadURL(uiUrl);
  done('window');
  ctx.log.info('start', `${phase.took.join(', ')}; ${Math.round(process.uptime() * 1000)} ms since launch`);

  lastOnline = ctx.online();
  watchNetwork();
  ctx.discord.start(); // before the first look for running games
  ctx.running.start();
  ctx.chat.start();
  ctx.tray.create();
  ctx.presence.start();
  ctx.overlay.start();
  ctx.epicInstall.init();
  ctx.steamDownloads.start();
  // Started from a game's desktop shortcut: the game starts once the library is read.
  const playFromShortcut = playArg(process.argv);
  if (playFromShortcut) setTimeout(() => ctx.shortcuts.launch(playFromShortcut), 3000).unref?.();
  // Shortcuts of games no longer installed are removed (only the ones Nexus made).
  if (process.env.NEXUS_TEST !== '1') {
    setTimeout(() => ctx.shortcuts.cleanup(), 120000).unref?.();
    setInterval(() => ctx.shortcuts.cleanup(), 600000).unref?.();
  }
  scheduleBackground();
}

// A failure during start would otherwise leave an invisible process behind.
app.whenReady().then(() => {
  if (!primary) return;
  return start().catch(e => {
    ctx.log.error('app', 'start failed', e);
    ctx.storage?.flushSync();
    ctx.log.flush();
    try {
      dialog.showErrorBox(
        t('Nexus не запустился'),
        `${t('{0}\n\nПодробности — в журнале: {1}', [String(e?.message || e).slice(0, 300), path.join(app.getPath('userData'), 'logs')])}`
      );
    } catch {}
    quitting = true;
    app.exit(1);
  });
});

app.on('before-quit', event => {
  if (quitting || !ctx.storage || !ctx.accounts) return;
  event.preventDefault();
  quitting = true;
  for (const key of ctx.accounts.monitor.keys()) ctx.accounts.stopLogin(key);
  withQuitTimeout(ctx.accounts.captureSessions())
    .catch(e => ctx.log.warn('vault', e.message))
    .finally(() => {
      ctx.log.info('app', 'quit');
      ctx.storage.flushSync();
      try {
        ctx.store?.recFile.flushSync();
        ctx.chat?.stop();
        ctx.presence?.stop();
        ctx.discord?.stop();
        ctx.overlay?.stop();
        ctx.tray?.destroy();
        ctx.steamInstall?.stop();
        ctx.social?.closeAll();
      } catch {}
      ctx.log.flush();
      app.quit();
    });
});
