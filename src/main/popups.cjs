'use strict';
// Small notifications in the corner of the screen, like the Steam client's:
// a friend's avatar, name and «Играет в …», gone after a few seconds. Up to three
// stack up; they never take the focus. The Windows notifications stay as a setting
// («Системные уведомления»), and are used when a popup window cannot be made.
//
// In a game (game-screen.cjs) a popup lets the clicks through: a shot at the corner of the
// screen must not open a chat. Over an exclusive full screen none is shown at all, it would
// throw the player out of the game; messages and achievements come when the game ends.

const path = require('node:path');
const { BrowserWindow, ipcMain, screen } = require('electron');

const WIDTH = 140;
const HEIGHT = 38;
const GAP = 4;
const MARGIN = 10;
const MAX = 3;
const SHOW_MS = 5500;
const PAGE = path.join(__dirname, '../../ui/popup.html');

class Popups {
  constructor(ctx) {
    this.ctx = ctx;
    this.items = []; // { win, onClick, timer }
    this.ready = false;
    this.held = []; // what came while a game owned the screen
  }
  start() {
    this.ctx.gameEvents?.on('stop', () => {
      const timer = setTimeout(() => this.release(), 3000);
      timer.unref?.();
    });
  }
  // Another game, or a program such as OBS, may still be running: only the screen matters.
  async release() {
    const s = this.held.length ? await this.ctx.gameScreen.state(0) : null;
    if (!s || s.exclusive) return;
    for (const opts of this.held.splice(0)) this.open(opts, s.inGame);
  }
  listen() {
    if (this.ready) return;
    this.ready = true;
    ipcMain.handle('popup:click', event => {
      const item = this.items.find(x => !x.win.isDestroyed() && x.win.webContents === event.sender);
      if (!item) return false;
      this.close(item);
      try {
        item.onClick?.();
      } catch (e) {
        this.ctx.log?.warn('popup', e.message);
      }
      return true;
    });
    ipcMain.handle('popup:close', event => {
      const item = this.items.find(x => !x.win.isDestroyed() && x.win.webContents === event.sender);
      if (item) this.close(item);
      return true;
    });
  }
  // { title, body, avatar, kind: 'game' | 'online' | 'message' | 'info', onClick }
  show(opts = {}) {
    if (process.env.NEXUS_TEST === '1') return false;
    const screen = this.ctx.gameScreen;
    if (!screen?.playing()) return this.open(opts);
    screen.state().then(s => {
      if (!s.exclusive) this.open(opts, s.inGame);
      // «В сети» and «Играет в …» are old news by then.
      else if (!['online', 'game'].includes(opts.kind)) this.held = [...this.held, opts].slice(-MAX);
    });
    return true;
  }
  open({ title, body, avatar = '', kind = 'info', onClick } = {}, clickThrough = false) {
    this.listen();
    while (this.items.length >= MAX) this.close(this.items[0]);
    let win;
    try {
      win = new BrowserWindow({
        width: WIDTH,
        height: HEIGHT,
        frame: false,
        transparent: true,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        focusable: false,
        alwaysOnTop: true,
        show: false,
        hasShadow: false,
        backgroundColor: '#00000000',
        webPreferences: {
          preload: path.join(__dirname, '../popup-preload.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          focusOnNavigation: false,
        },
      });
    } catch (e) {
      this.ctx.log?.warn('popup', e.message);
      return false;
    }
    win.setAlwaysOnTop(true, 'screen-saver');
    if (clickThrough) win.setIgnoreMouseEvents(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', e => e.preventDefault());
    const item = { win, onClick, timer: null };
    this.items.push(item);
    const safeAvatar = /^https:\/\//.test(String(avatar)) ? String(avatar) : '';
    win
      .loadFile(PAGE, {
        query: {
          title: String(title || '').slice(0, 100),
          body: String(body || '').slice(0, 160),
          avatar: safeAvatar,
          kind: String(kind),
        },
      })
      .catch(e => this.ctx.log?.warn('popup', e.message));
    win.once('ready-to-show', () => {
      if (win.isDestroyed()) return;
      this.layout();
      win.showInactive();
    });
    win.on('closed', () => {
      clearTimeout(item.timer);
      this.items = this.items.filter(x => x !== item);
      this.layout();
    });
    item.timer = setTimeout(() => this.close(item), SHOW_MS);
    item.timer.unref?.();
    return true;
  }
  close(item) {
    clearTimeout(item.timer);
    this.items = this.items.filter(x => x !== item);
    if (!item.win.isDestroyed()) item.win.close();
    this.layout();
  }
  // Newest at the bottom right, older ones above it.
  layout() {
    let area;
    try {
      area = screen.getPrimaryDisplay().workArea;
    } catch {
      return;
    }
    const live = this.items.filter(x => !x.win.isDestroyed());
    live.forEach((item, i) => {
      const fromBottom = live.length - 1 - i;
      item.win.setBounds({
        x: area.x + area.width - WIDTH - MARGIN,
        y: area.y + area.height - MARGIN - HEIGHT - fromBottom * (HEIGHT + GAP),
        width: WIDTH,
        height: HEIGHT,
      });
    });
  }
  closeAll() {
    for (const item of [...this.items]) this.close(item);
  }
}

module.exports = { Popups };
