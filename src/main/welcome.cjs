'use strict';
const { t } = require('../../ui/i18n.js');
// The small sign-in window shown before the main window, like Steam's: sign in
// to Steam or Epic Games, or continue without an account. It appears when no
// account would be restored at start (first run, or no remembered sign-in) and
// the user has not chosen «Продолжить без аккаунта» before.

const path = require('node:path');
const { BrowserWindow, ipcMain } = require('electron');

// Whether the welcome window is due at this start.
// hidden: started with the system, into the tray; shortcut: started by a game's shortcut.
function shouldShowWelcome(settings, { hidden = false, shortcut = false } = {}) {
  if (settings.welcomeSkipped === true || hidden || shortcut) return false;
  const remember = settings.remember || {};
  const restorable = Object.keys(settings.knownAccounts || {}).some(key =>
    key.startsWith('epic') ? remember.epic : remember.steam
  );
  return !restorable;
}

class WelcomeWindow {
  constructor(ctx, { icon, onDone }) {
    this.ctx = ctx;
    this.icon = icon;
    this.onDone = onDone;
    this.win = null;
    this.done = false;
    this.registered = false;
  }
  isOpen() {
    return !!this.win && !this.win.isDestroyed();
  }
  // IPC of this window only: the sender must be the welcome page itself.
  register() {
    if (this.registered) return;
    this.registered = true;
    const handle = (name, fn) =>
      ipcMain.handle(name, async (event, payload) => {
        if (!this.isOpen() || event.sender !== this.win.webContents) throw Error('Untrusted IPC');
        try {
          return { ok: true, data: await fn(payload) };
        } catch (e) {
          this.ctx.log?.warn('welcome', `${name}: ${e.message}`);
          return { ok: false, error: this.ctx.friendlyError?.(e) || e.message };
        }
      });
    handle('welcome:info', () => ({
      version: require('electron').app.getVersion(),
      platform: process.platform,
      canRemember: this.ctx.storage.encryptionAvailable(),
      remember: this.ctx.settings.remember,
    }));
    handle('welcome:login', async ({ provider, remember } = {}) => {
      if (provider !== 'steam' && provider !== 'epic') throw Error(t('Неизвестный магазин'));
      if (typeof remember === 'boolean' && this.ctx.storage.encryptionAvailable())
        await this.ctx.accounts.setRemember(provider, remember).catch(() => {});
      return this.ctx.accounts.login({ provider });
    });
    handle('welcome:skip', () => {
      this.ctx.settings.welcomeSkipped = true;
      this.ctx.storage.saveSettings();
      this.finish();
    });
    handle('welcome:quit', () => {
      this.done = true;
      this.ctx.prepareQuit?.();
      require('electron').app.quit();
    });
  }
  open() {
    this.register();
    const mac = process.platform === 'darwin';
    this.win = new BrowserWindow({
      width: 760,
      height: 480,
      center: true,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      backgroundColor: '#171d25',
      title: t('Вход · Nexus'),
      icon: this.icon,
      show: false,
      autoHideMenuBar: true,
      titleBarStyle: 'hidden',
      ...(mac ? {} : { titleBarOverlay: { color: '#171d25', symbolColor: '#aeb6c0', height: 34 } }),
      webPreferences: {
        preload: path.join(__dirname, '../welcome-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    this.win.removeMenu();
    this.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.win.webContents.on('will-navigate', e => e.preventDefault());
    this.win.once('ready-to-show', () => this.win?.show());
    // Closing the window without choosing quits Nexus, like Steam's sign-in window.
    this.win.on('closed', () => {
      this.win = null;
      if (!this.done) {
        this.ctx.prepareQuit?.();
        require('electron').app.quit();
      }
    });
    this.win.loadFile(path.join(__dirname, '../../ui/welcome.html')).catch(e => {
      this.ctx.log?.error('welcome', e);
      this.finish();
    });
  }
  // Signed in (the main window is shown) or skipped: the main window takes over.
  finish() {
    if (this.done) return;
    this.done = true;
    const w = this.win;
    this.onDone?.();
    if (w && !w.isDestroyed()) w.close();
  }
  // A state change during a sign-in started here (the login window's status).
  send(event) {
    if (this.isOpen()) this.win.webContents.send('welcome-event', event);
  }
}

module.exports = { WelcomeWindow, shouldShowWelcome };
