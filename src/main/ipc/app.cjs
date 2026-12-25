'use strict';
const { t } = require('../../../ui/i18n.js');
// The window state, Nexus itself (updates, start with Windows, backup, logs) and links.
const { setAutoStart } = require('../autostart.cjs');
const { yearReview } = require('../../year-review.cjs');
const path = require('node:path');
const { app, session, shell } = require('electron');
const { bool, wrappers } = require('./helpers.cjs');

function registerAppIpc(register, ctx, { onlineAgain }) {
  const { settings, actions } = ctx;
  const { withState, save } = wrappers(ctx);

  register('state', () => ctx.hub.now()); // complete state
  register('stateUpdate', () => ctx.hub.reply()); // unchanged large sections omitted
  // A missing cover is normal (not every game has every image size): not a warning.
  register('getArtwork', url => ctx.artwork.get(url), { quiet: true });
  register('exportBackup', () => actions.exportBackup(ctx.mainWindow()));
  register('importBackup', async () => ({
    result: await actions.importBackup(ctx.mainWindow()),
    state: ctx.hub.reply(),
  }));
  register('saveDiagnostics', async () => {
    const r = await actions.saveDiagnostics(ctx.mainWindow());
    return r && { file: r.file };
  });
  register('reportProblem', () => actions.reportProblem(ctx.mainWindow()));
  // «Показывать окно входа при запуске» (main/welcome.cjs).
  register('welcomeAgain', () => {
    settings.welcomeSkipped = false;
    ctx.storage.saveSettings();
  });
  register('openLogs', () => shell.openPath(path.join(app.getPath('userData'), 'logs')));
  // «Очистить кэш»: the pictures Chromium keeps on disk (sign-ins and settings stay).
  register('clearCache', async () => {
    const s = session.defaultSession;
    const before = await s.getCacheSize();
    await s.clearCache();
    return { freedMB: Math.round(before / 1048576) };
  });
  register('rendererError', message => {
    ctx.log.error('ui', String(message).slice(0, 2000));
  });
  register(
    'networkChanged',
    withState(online => (online ? onlineAgain() : undefined))
  );
  register(
    'autoStart',
    save(enabled => {
      setAutoStart(bool(enabled), settings.startHidden === true);
      settings.autoStart = enabled;
    })
  );
  // Gamepad mode: the window goes full screen.
  register('bigPicture', on => {
    ctx.mainWindow()?.setFullScreen(on === true);
    return true;
  });
  // Links of the window (menus, store and game pages): on a page of the window itself.
  register('openLink', url => ctx.openUrl(url));
  // The same link in a window of its own: the wheel click, «Открыть в отдельном окне».
  register('openLinkWindow', url => ctx.openWindow(url));
  register('askAnswer', p => ctx.answerAsk?.(Number(p?.id), Number(p?.response)) ?? false);
  // «Внешний вид» (main/appearance.cjs, ui/theme.js): changes, the background picture,
  // theme files. Each reply is the new window state.
  register(
    'appearance',
    withState(patch => ctx.appearance.update(patch))
  );
  // The window's own buttons (titleBarOverlay) in the colours of the theme.
  register(
    'windowColors',
    c => {
      const hex = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
      if (!hex(c?.color) || !hex(c?.symbolColor)) throw Error(t('Некорректный цвет'));
      // Windows can draw them on the page itself: the header and its background go on under them.
      const color = process.platform === 'win32' ? '#00000000' : c.color;
      ctx.mainWindow()?.setTitleBarOverlay?.({ color, symbolColor: c.symbolColor });
      return true;
    },
    { quiet: true }
  );
  register(
    'appearanceReset',
    withState(() => ctx.appearance.reset())
  );
  register(
    'appearanceImage',
    withState(() => ctx.appearance.pickImage(ctx.mainWindow()))
  );
  register('appearanceExport', () => ctx.appearance.exportTheme(ctx.mainWindow()));
  // «Темы сообщества»: the list (cards only) and applying one.
  register('themeGallery', p => ctx.themeGallery.list(p?.force === true));
  register(
    'themeGalleryApply',
    withState(id => ctx.themeGallery.apply(String(id || '')))
  );
  register('appearanceImport', async () => ({
    result: await ctx.appearance.importTheme(ctx.mainWindow()),
    state: ctx.hub.reply(),
  }));
  register(
    'language',
    save(value => ctx.setLanguage(value))
  );
  register(
    'autoUpdate',
    save(enabled => (settings.autoUpdate = bool(enabled)))
  );
  register(
    'betaUpdates',
    save(enabled => {
      settings.betaUpdates = bool(enabled);
      ctx.updater.setBeta(settings.betaUpdates);
    })
  );
  register(
    'checkUpdate',
    withState(() => ctx.updater.check())
  );
  register('installUpdate', () => ctx.updater.install());
  // Windows, macOS: the installer of the new version downloaded and started.
  register('downloadUpdate', () => ctx.updater.download());
  // «Nexus» → «Выход» in the top menu, like «Выйти из Nexus» in the tray.
  register('quitApp', () => app.quit());
  // «Итоги Nexus»: the year from the session log and the libraries.
  register(
    'yearReview',
    year => {
      if (year !== undefined && (!Number.isInteger(year) || year < 2000 || year > 2100))
        throw Error(t('Некорректный год'));
      return yearReview({
        year,
        log: settings.playLog,
        games: ctx.library.games || [],
        wishlist: (settings.wishlist || []).length,
      });
    },
    { quiet: true }
  );
}

module.exports = { registerAppIpc };
