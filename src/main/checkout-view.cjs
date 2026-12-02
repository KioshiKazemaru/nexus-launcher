'use strict';
// The purchase dialog of the Nexus window: the official checkout of Steam or Epic
// Games in a <webview> on the page (ui/app-checkout.js), signed in with the buying
// account. The page cannot pick the session: it asks for the partition "nexus-checkout"
// and the main process gives the webview the partition of the account that «Купить»
// prepared a moment before, and only for a Steam or Epic Games https address.
//   - Inside, every https page may open: payment providers (PayPal, banks) take the
//     purchase to their own sites and back.
//   - Pop-ups (3-D Secure, PayPal sign-in) open as small windows above Nexus with the
//     same session; anything but https is refused.
//   - No Nexus preload, Node or main-window session in the guest.

const MARK = 'nexus-checkout';
const STORE_HOST = /(^|\.)(steampowered\.com|steamcommunity\.com|epicgames\.com)$/;
const PREPARED_MS = 60000;

function httpsUrl(value) {
  try {
    const u = new URL(String(value || ''));
    return u.protocol === 'https:' && !u.username && !u.password ? u : null;
  } catch {
    return null;
  }
}
const storeUrl = value => {
  const u = httpsUrl(value);
  return u && STORE_HOST.test(u.hostname) ? u : null;
};

class CheckoutViews {
  constructor({ getMain, log } = {}) {
    this.getMain = getMain;
    this.log = log;
    this.prepared = null; // { partition, at } — set by «Купить», taken by the next webview
    this.attaching = false;
  }
  prepare(partition) {
    this.prepared = { partition, at: Date.now() };
  }
  // will-attach-webview of the main window: true when it was a purchase webview
  // (allowed or refused here), false for others.
  attach(event, prefs, params) {
    if (params.partition !== MARK) return false;
    const ready = this.prepared && Date.now() - this.prepared.at < PREPARED_MS ? this.prepared : null;
    this.prepared = null;
    if (!ready || !storeUrl(params.src)) {
      event.preventDefault();
      this.log?.warn('checkout', 'webview refused');
      return true;
    }
    delete prefs.preload;
    delete prefs.preloadURL;
    prefs.nodeIntegration = false;
    prefs.nodeIntegrationInSubFrames = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    prefs.webSecurity = true;
    prefs.allowRunningInsecureContent = false;
    prefs.partition = ready.partition;
    this.attaching = true;
    return true;
  }
  // did-attach-webview: the guest that attach() let in a moment ago.
  takeGuest(guest) {
    if (!this.attaching) return false;
    this.attaching = false;
    this.guard(guest);
    return true;
  }
  guard(contents) {
    const httpsOnly = (event, url) => {
      if (!httpsUrl(url)) event.preventDefault();
    };
    contents.on('will-navigate', httpsOnly);
    contents.on('will-redirect', httpsOnly);
    contents.on('will-frame-navigate', details => {
      if (!httpsUrl(details.url) && !/^about:/.test(details.url)) details.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (url !== 'about:blank' && !httpsUrl(url)) return { action: 'deny' };
      const parent = this.getMain?.();
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: parent || undefined,
          modal: false,
          width: 520,
          height: 720,
          autoHideMenuBar: true,
          backgroundColor: '#171d25',
          webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
        },
      };
    });
    contents.on('did-create-window', w => {
      w.removeMenu?.();
      this.guard(w.webContents);
    });
  }
}

module.exports = { CheckoutViews, CHECKOUT_PARTITION: MARK, storeUrl };
