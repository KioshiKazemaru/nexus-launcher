// «Купить» inside Nexus: the official checkout of Steam or Epic Games in a dialog over
// the page. The webview asks for the partition "nexus-checkout"; the main process
// (src/main/checkout-view.cjs) gives it the buying account's session and keeps it on
// https. The address line shows the real site, so the buyer sees where they pay.
/* global api, call, esc, $, t, toast, run, activeGames, showDetail, page, render */
let checkoutOpen = null; // { provider, account, cart }

function checkoutHost(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
function checkoutClose() {
  const box = $('#checkout-dialog');
  if (!box) return;
  box.remove();
  checkoutOpen = null;
  document.removeEventListener('keydown', checkoutKeys, true);
  // A purchase may have happened: the account's library is read again.
  call('checkoutClosed').catch(() => {});
}
function checkoutKeys(event) {
  if (event.key === 'Escape' && $('#checkout-dialog')) {
    event.preventDefault();
    checkoutClose();
  }
}
// Runs in the store page: a press on «В библиотеке» / «In Library» is told to Nexus
// through the console (the button is disabled on the site, so pointerdown, not click).
const CHECKOUT_LIBRARY_SIGNAL = 'nexus:open-library';
// The button's text on Epic's site (Russian and English pages): not a text of Nexus.
const mark = text => text;
const EPIC_IN_LIBRARY = [mark('В библиотеке'), 'In Library'];
const CHECKOUT_LIBRARY_PROBE = `(() => {
  if (window.__nexusLibrary) return;
  window.__nexusLibrary = true;
  document.addEventListener('pointerdown', e => {
    const b = e.target && e.target.closest && e.target.closest('button, a, [role="button"]');
    if (b && ${JSON.stringify(EPIC_IN_LIBRARY)}.includes((b.textContent || '').trim())) console.log('${CHECKOUT_LIBRARY_SIGNAL}');
  }, true);
})()`;
// The game of the dialog in the Nexus library: by an Epic namespace, else by the name
// («Skull and Bones Deluxe Edition» is «SKULL AND BONES™» of the library).
function checkoutLibraryGame(open) {
  const games = activeGames();
  const ns = new Set(open.namespaces || []);
  const byNs = games.find(g => g.offers?.some(o => o.provider === 'epic' && ns.has(o.namespace)));
  if (byNs) return byNs;
  const norm = s =>
    String(s || '')
      .toLowerCase()
      .replace(
        /[\s:–-]+(deluxe|gold|ultimate|premium|standard|complete|definitive|digital|special|collector'?s?|game of the year|goty)(\s.*)?$/u,
        ''
      )
      .replace(/[^\p{L}\p{N}]+/gu, '');
  const name = norm(open.name);
  if (name.length < 3) return null;
  return games.find(g => g.offers?.some(o => o.provider === 'epic') && norm(g.name) === name) || null;
}
function checkoutToLibrary() {
  const open = checkoutOpen;
  if (!open) return;
  const g = checkoutLibraryGame(open);
  checkoutClose();
  if (g) showDetail(g.id, true);
  else {
    page = 'library';
    render();
    toast(t('Игра уже на аккаунте Epic. Она появится в библиотеке после обновления аккаунта.'));
  }
}
// r: the answer of 'checkout' — { url, cart, provider, account, namespace, name }.
function checkoutShow(r) {
  $('#checkout-dialog')?.remove();
  checkoutOpen = {
    provider: r.provider,
    account: r.account,
    cart: r.cart,
    namespaces: Array.isArray(r.namespaces) ? r.namespaces : [],
    name: r.name || '',
  };
  const store = r.provider === 'epic' ? 'Epic Games' : 'Steam';
  const box = document.createElement('div');
  box.id = 'checkout-dialog';
  box.className = 'checkout-dialog';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.innerHTML = `<div class="checkout-frame"><header class="checkout-head"><button class="checkout-btn" data-checkout="back" title="${t('Назад')}">←</button><button class="checkout-btn" data-checkout="reload" title="${t('Обновить страницу')}">↻</button><div class="checkout-where"><strong>${esc(t('Покупка в {0}', [store]))}${r.account ? ` · ${esc(r.account)}` : ''}${r.key && walletShort(r.key) ? `<span class="checkout-wallet" title="${esc(walletLines(r.key).join('\n'))}"> · ${esc(t('на счету {0}', [walletShort(r.key)]))}</span>` : ''}</strong><span class="checkout-host" title="${t('Адрес страницы: оплата проходит на официальном сайте магазина')}">🔒 <span id="checkout-host">${esc(checkoutHost(r.url))}</span></span></div><span class="checkout-status" id="checkout-status">${t('Загрузка…')}</span><button class="checkout-btn checkout-close" data-checkout="close" title="${t('Закрыть (Esc)')}">✕</button></header><div class="checkout-body"></div><p class="checkout-note">${esc(
    r.claim
      ? t('Нажмите «Получить» и подтвердите заказ — игра бесплатна и останется на аккаунте навсегда.')
      : r.cart
        ? t('Игра уже в корзине {0}. Оплата проходит на сайте магазина — Nexus не видит данные карты.', [
            store,
          ])
        : t('Выберите издание и оплатите на сайте {0} — Nexus не видит данные карты.', [store])
  )}</p></div>`;
  const v = document.createElement('webview');
  v.className = 'checkout-view';
  // The real session is chosen by the main process, never by this page.
  v.setAttribute('partition', 'nexus-checkout');
  v.setAttribute('allowpopups', '');
  v.setAttribute('src', r.url);
  const where = () => {
    const host = $('#checkout-host');
    if (host) host.textContent = checkoutHost(v.getURL());
  };
  v.addEventListener('did-start-loading', () => ($('#checkout-status').textContent = t('Загрузка…')));
  v.addEventListener('did-stop-loading', () => {
    $('#checkout-status').textContent = '';
    where();
  });
  v.addEventListener('did-navigate', where);
  // Epic's «В библиотеке» (a game the account already has) wants the Epic launcher:
  // in Nexus it opens the game in the Nexus library instead.
  if (r.provider === 'epic') {
    v.addEventListener('dom-ready', () => v.executeJavaScript(CHECKOUT_LIBRARY_PROBE).catch(() => {}));
    v.addEventListener('console-message', e => {
      if (e.message === CHECKOUT_LIBRARY_SIGNAL) checkoutToLibrary();
    });
  }
  v.addEventListener('did-navigate-in-page', where);
  v.addEventListener('did-fail-load', e => {
    if (e.isMainFrame && e.errorCode !== -3)
      $('#checkout-status').textContent = t('Страница не загрузилась — нажмите ↻');
  });
  box.querySelector('.checkout-body').append(v);
  box.addEventListener('click', event => {
    const b = event.target.closest('[data-checkout]');
    if (event.target === box) return checkoutClose();
    if (!b) return;
    if (b.dataset.checkout === 'close') checkoutClose();
    else if (b.dataset.checkout === 'reload') v.reload();
    else if (b.dataset.checkout === 'back' && v.canGoBack()) v.goBack();
  });
  document.body.append(box);
  document.addEventListener('keydown', checkoutKeys, true);
}
// p: 'steam' or 'epic'; account: the chosen account key or undefined.
async function checkoutStart(id, p, account) {
  if (!api?.checkout) return false;
  toast(p === 'steam' ? t('Кладём игру в корзину Steam…') : t('Открываем магазин…'));
  const r = await call('checkout', { id, provider: p, account });
  checkoutShow(r);
  return true;
}
