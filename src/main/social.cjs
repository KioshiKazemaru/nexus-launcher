'use strict';
const { t } = require('../../ui/i18n.js');
// The friends list and the chat as their own windows, like Steam's
// "Друзья и чат": a narrow friends window and one chat window with a tab per
// conversation. Both load local pages with their own small preload
// (social-preload.cjs); main.cjs accepts their calls only for social channels.

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { BrowserWindow, screen } = require('electron');
const { parseConvKey } = require('../chat.cjs');
const theme = require('../../ui/theme.js');

const UI = path.join(__dirname, '../../ui');
const FRIENDS_SIZE = { width: 330, height: 780 };
const PAGES = { friends: 'friends.html', chat: 'chat.html' };
const pageUrl = kind => pathToFileURL(path.join(UI, PAGES[kind])).href;

class SocialWindows {
  constructor(ctx, { icon } = {}) {
    this.ctx = ctx;
    this.icon = icon;
    this.windows = { friends: null, chat: null };
    this.look = null; // the look of the main window: { appearance, background }
    this.pending = []; // conversations to open as tabs when the chat window asks
  }
  win(kind) {
    const w = this.windows[kind];
    return w && !w.isDestroyed() ? w : null;
  }
  // The colours of these windows' own buttons and of the window before its page is drawn.
  colors() {
    const a = theme.normalize(this.look?.appearance);
    const { bg, text } = theme.preview(a.theme, '', a.custom);
    // On Windows the header shows through the buttons, as in the main window.
    const color = process.platform === 'win32' ? '#00000000' : bg;
    return { bg, bar: { color, symbolColor: text, height: 30 } };
  }
  // The main window's look: its settings and the address of its background picture.
  setLook(look) {
    const url = String(look?.background || '');
    const picture = url.length < 4096 && /^(?:https:\/\/|nexus-art:\/\/|assets\/)/.test(url);
    this.look = { appearance: theme.normalize(look?.appearance), background: picture ? url : '' };
    const { bg, bar } = this.colors();
    for (const w of Object.keys(PAGES).map(kind => this.win(kind))) {
      if (!w) continue;
      w.setBackgroundColor?.(bg);
      w.setTitleBarOverlay?.(bar);
      w.webContents.send('social-look', this.look);
    }
    // The size of the friends window, for the frame of its part of the picture in the settings.
    const size = this.win('friends')?.getContentBounds?.() || FRIENDS_SIZE;
    return { width: size.width, height: size.height };
  }
  // Which social window sent an IPC call ('' when none).
  senderKind(event) {
    for (const kind of Object.keys(PAGES)) {
      const w = this.win(kind);
      if (w && event.sender === w.webContents && event.senderFrame?.url === pageUrl(kind)) return kind;
    }
    return '';
  }
  anyOpen() {
    return !!(this.win('friends') || this.win('chat'));
  }
  chatFocused() {
    return !!this.win('chat')?.isFocused();
  }
  create(kind, options) {
    const existing = this.win(kind);
    if (existing) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return existing;
    }
    const { bg, bar } = this.colors();
    const w = new BrowserWindow({
      backgroundColor: bg,
      autoHideMenuBar: true,
      titleBarStyle: 'hidden',
      titleBarOverlay: bar,
      icon: this.icon,
      show: false,
      ...options,
      webPreferences: {
        preload: path.join(__dirname, '../social-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    w.removeMenu?.();
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', e => e.preventDefault());
    w.once('ready-to-show', () => w.show());
    w.on('closed', () => {
      this.windows[kind] = null;
      if (kind === 'chat') this.ctx.chat?.setViewing([]);
    });
    this.windows[kind] = w;
    w.loadURL(pageUrl(kind)).catch(e => this.ctx.log.warn('social', `${kind}: ${e.message}`));
    return w;
  }
  openFriends() {
    // Next to the main window on the right, like Steam's friends list.
    const main = this.ctx.mainWindow?.();
    const b = main?.getBounds?.();
    const area = screen?.getDisplayMatching?.(b || { x: 0, y: 0, width: 1, height: 1 })?.workArea;
    const { width } = FRIENDS_SIZE;
    const height = Math.min(FRIENDS_SIZE.height, area?.height || FRIENDS_SIZE.height);
    const x = b && area ? Math.min(b.x + b.width + 8, area.x + area.width - width) : undefined;
    const y = b && area ? Math.max(area.y, Math.min(b.y, area.y + area.height - height)) : undefined;
    this.create('friends', {
      width,
      height,
      minWidth: 270,
      minHeight: 420,
      ...(x !== undefined ? { x, y } : {}),
      title: t('Друзья · Nexus'),
    });
    this.ctx.chat?.connectChats();
    return true;
  }
  openChat(conv) {
    if (!parseConvKey(conv)) throw Error(t('Некорректный собеседник'));
    const loaded = this.win('chat');
    if (loaded && !loaded.webContents.isLoading())
      loaded.webContents.send('social-event', { type: 'open', conv });
    else if (!this.pending.includes(conv)) this.pending.push(conv);
    this.create('chat', { width: 760, height: 580, minWidth: 480, minHeight: 360, title: t('Чат · Nexus') });
    this.ctx.chat?.connectChats();
    return true;
  }
  takePending() {
    const list = this.pending;
    this.pending = [];
    return list;
  }
  // Name, avatar and status of the friend of a conversation (from the friends list).
  friendInfo(conv) {
    const k = parseConvKey(conv);
    if (!k) return null;
    const data = this.ctx.friends?.cache;
    for (const group of data?.[k.provider] || []) {
      const f = group.friends.find(x => x.id === k.friendId);
      if (f) {
        const live = k.provider === 'epic' ? this.ctx.chat?.epicStatus(f.id) : null;
        return { conv, provider: k.provider, ...f, ...(live || {}), account: group.account?.name || '' };
      }
    }
    return {
      conv,
      provider: k.provider,
      id: k.friendId,
      name: k.provider === 'steam' ? t('Друг в Steam') : t('Друг в Epic Games'),
      avatar: '',
      status: 'unknown',
      game: '',
    };
  }
  broadcast(event) {
    for (const w of [this.win('friends'), this.win('chat'), this.ctx.mainWindow?.()])
      if (w && !w.isDestroyed()) w.webContents.send('social-event', event);
  }
  closeAll() {
    for (const kind of Object.keys(PAGES)) this.win(kind)?.destroy();
  }
}

module.exports = { SocialWindows, pageUrl };
