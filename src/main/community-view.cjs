'use strict';
// Web pages inside the Nexus window, in a <webview> on the page (ui/app-community.js):
// СООБЩЕСТВО, the links of the menus, store and game pages, chat, notifications. A guest
// cannot change its session, so there is one webview per kind of site:
//   'steam' — https pages of Steam (steamcommunity.com, store.steampowered.com, …),
//             signed in with the connected Steam account;
//   'web'   — every other http(s) site, in the Nexus browser's own profile.
// The window allows a webview only on these terms:
//   - the main process tells the kind from the address and sets the session, not the page;
//   - the guest never gets the Nexus preload, Node or the main window's session;
//   - a guest never leaves its kind: the other one opens in the other webview;
//   - links of programs (steam://, mailto:) go to the program (browser-url.cjs).

const { t } = require('../../ui/i18n.js');
const { webUrl, steamProfileSlash } = require('../browser-url.cjs');

const WEB_PARTITION = 'persist:nexus-browser'; // the profile of main/browser.cjs
const STEAM_HOST = /(^|\.)(steamcommunity\.com|steampowered\.com|steamstatic\.com|steamusercontent\.com)$/;

function steamUrl(value) {
  try {
    const u = new URL(String(value || ''));
    return u.protocol === 'https:' && !u.username && !u.password && STEAM_HOST.test(u.hostname) ? u : null;
  } catch {
    return null;
  }
}
// 'steam', 'web' or null (not a page: a program link, file:, javascript:, a password in it).
function viewKind(value) {
  if (steamUrl(value)) return 'steam';
  const href = webUrl(value);
  return href && href !== 'about:blank' ? 'web' : null;
}

// mainContents: the Nexus window's webContents. partition(): the Steam account's partition.
// prepareWeb(): the rules (permissions, downloads) of the 'web' profile are set.
// openWindow(url): the Nexus browser, for a wheel click in a page. openApp(url): programs.
// checkout: the purchase dialog's webviews (./checkout-view.cjs) are its own business.
function guardCommunityViews(
  mainContents,
  { partition, prepareWeb = () => {}, openWindow = () => {}, openApp = () => {}, log, checkout = null } = {}
) {
  let attaching = null; // the kind will-attach-webview let in, for did-attach-webview
  let steamPartition = null; // the account the Steam webview was opened with

  // What the window needs to show an address. renew: another Steam account is chosen now,
  // so the Steam webview must be made again.
  const describe = value => {
    const url = steamProfileSlash(value) || webUrl(value);
    const kind = viewKind(url);
    if (!kind) return null;
    return { url, kind, renew: kind === 'steam' && !!steamPartition && steamPartition !== partition() };
  };

  mainContents.on('will-attach-webview', (event, prefs, params) => {
    if (checkout?.attach(event, prefs, params)) return;
    const kind = viewKind(params.src);
    if (!kind) {
      event.preventDefault();
      log?.warn('community', 'webview refused');
      return;
    }
    delete prefs.preload;
    delete prefs.preloadURL;
    prefs.nodeIntegration = false;
    prefs.nodeIntegrationInSubFrames = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    prefs.webSecurity = true;
    prefs.allowRunningInsecureContent = false;
    prefs.webviewTag = false;
    prefs.safeDialogs = true;
    prefs.spellcheck = false;
    if (kind === 'steam') prefs.partition = steamPartition = partition();
    else {
      prepareWeb();
      prefs.partition = WEB_PARTITION;
    }
    attaching = kind;
  });
  mainContents.on('did-attach-webview', (_event, guest) => {
    if (checkout?.takeGuest(guest)) return;
    // Unknown (it cannot be): the stricter rules of the Steam session.
    const kind = attaching || 'steam';
    attaching = null;
    guardGuest(guest, { kind, mainContents, describe, openWindow, openApp });
  });
  return { describe };
}

function guardGuest(guest, { kind, mainContents, describe, openWindow, openApp }) {
  // Another kind of site in the other webview, a program link to its program.
  const leave = url => {
    const next = describe(url);
    if (next) mainContents.send('web-page', { ...next, from: kind });
    else openApp(url);
  };
  guest.setWindowOpenHandler(({ url, disposition }) => {
    if (!viewKind(url)) openApp(url);
    // The wheel click (or Ctrl+click): a window of its own, like the buttons of Nexus.
    else if (disposition === 'background-tab') openWindow(url);
    // Any other new window opens on the page.
    else if (viewKind(url) === kind) guest.loadURL(url).catch(() => {});
    else leave(url);
    return { action: 'deny' };
  });
  const keep = (event, url) => {
    if (viewKind(url) !== kind) {
      event.preventDefault();
      leave(url);
      return;
    }
    // Steam's /my/… redirect drops the last «/» of a profile page (see steamProfileSlash).
    const fixed = steamProfileSlash(url);
    if (!fixed) return;
    event.preventDefault();
    guest.loadURL(fixed).catch(() => {});
  };
  // Frames inside a page (videos, payment widgets): https on Steam, any web page elsewhere.
  const frameAllowed = url =>
    kind === 'steam' ? /^(https|about):/.test(url) : !!webUrl(url) || /^(about|data|blob):/.test(url);
  guest.on('will-navigate', keep);
  guest.on('will-redirect', (event, url, _inPlace, isMainFrame) => {
    if (isMainFrame !== false) keep(event, url);
    else if (!frameAllowed(url)) event.preventDefault();
  });
  guest.on('will-frame-navigate', details => {
    // The page itself is will-navigate's business.
    if (!details.isMainFrame && !frameAllowed(details.url)) details.preventDefault();
  });
  // With the page in focus the window does not see its own keys.
  guest.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = String(input.key || '').toLowerCase();
    const mod = process.platform === 'darwin' ? input.meta : input.control;
    if (input.alt && (key === 'arrowleft' || key === 'arrowright'))
      mainContents.send('web-page', { step: key === 'arrowleft' ? -1 : 1 });
    else if (key === 'f5' || (mod && key === 'r')) guest.reload();
    else return;
    event.preventDefault();
  });
}

// ctx.openUrl: a web page in the main window, which comes to the front. getMain() is null
// while the window cannot show it; then, and while it loads, fallback(url) opens it.
function pageOpener({ getMain, describe, focus, fallback }) {
  return url => {
    const href = webUrl(url);
    if (!href || href === 'about:blank') throw Error(t('Ссылка недоступна'));
    const contents = getMain()?.webContents;
    if (!contents || contents.isLoadingMainFrame() || contents.isCrashed()) return fallback(href);
    focus();
    contents.send('web-page', describe(href));
    return true;
  };
}

module.exports = { guardCommunityViews, pageOpener, steamUrl, viewKind, WEB_PARTITION };
