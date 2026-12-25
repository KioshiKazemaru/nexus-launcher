'use strict';
const { t } = require('../../../ui/i18n.js');
// The store: catalogue, prices and their watches, region, wishlist, purchase windows.
const { bool, optionalAccount, wrappers } = require('./helpers.cjs');
const { activateKey } = require('../../steam-key.cjs');

function registerStoreIpc(register, ctx) {
  const { store, accounts, settings } = ctx;
  const { withState, save } = wrappers(ctx);

  register('searchCatalog', p => store.search(p));
  register('browseCatalog', p => store.browse(p));
  register('homeCatalog', p => store.home(p));
  register('browseDlc', p => store.dlc(p));
  register('gameDlc', p => store.gameDlc(p || {}), { quiet: true });
  register('recommendations', p => store.recommendations(p));
  register('gamePrices', p => store.gamePrices(p));
  register('gameDeals', p => store.deals(p));
  register('gameStorePage', p => store.storePage(p), { quiet: true });
  register('watchHistory', key => settings.priceWatches.find(w => w.key === key)?.history || []);
  register(
    'watchPrice',
    withState(p => store.watch(p))
  );
  register(
    'checkPrices',
    withState(() => store.watcher.check())
  );
  register(
    'removeWatch',
    withState(key => store.unwatch(key))
  );
  register(
    'priceTarget',
    withState(p => store.target(p))
  );
  register(
    'country',
    save(country => {
      store.checkCountry(country);
      settings.storeCountry = country;
      store.initialPrices().catch(e => ctx.log.warn('prices', e.message));
    })
  );
  register(
    'toggle',
    withState(p => store.toggle(p))
  );
  register(
    'preferred',
    save(({ id, provider }) => {
      if (!['steam', 'epic', 'custom'].includes(provider) || typeof id !== 'string' || id.length > 200)
        throw Error(t('Некорректная платформа'));
      settings.preferred[id] = provider;
    })
  );
  register('buy', ({ id, provider, account }) => {
    const acc = optionalAccount(account);
    const url = store.buyUrl({ id, provider, account: acc });
    const target = accounts.checkoutTarget(provider, acc, true);
    ctx.windows.open({ key: target.key, provider, session: target.session, url, purpose: 'checkout' });
    return { opened: true, account: target.account?.name || null };
  });
  registerCheckoutIpc(register, ctx);
  // «Активировать в Steam…»: the user's product key, on the account they chose.
  register('activateSteamKey', async ({ key, account } = {}) => {
    const target = accounts.checkoutTarget('steam', optionalAccount(account), true);
    if (!target.account || !target.session) throw Error(t('Сначала войдите в аккаунт Steam'));
    const result = await activateKey(target.session, key);
    ctx.library.syncOwned(target.key, true).catch(e => ctx.log.warn('activate', e.message));
    return result;
  });
  register('syncWishlists', async () => ({
    report: await store.syncWishlists(),
    state: ctx.hub.reply(),
  }));
  register('deals', p => store.deals(p || {}), { quiet: true });
  // «Войти в магазин Epic»: the official store window, signed in with a one-time code.
  register('epicStoreSignIn', async key => {
    const target = accounts.checkoutTarget('epic', optionalAccount(key));
    if (!target.account) throw Error(t('Сначала подключите аккаунт Epic Games'));
    const url = await store.epicStoreSignInUrl(target.account);
    ctx.windows.open({
      key: target.key,
      provider: 'epic',
      session: target.session,
      url,
      purpose: 'wishlist',
    });
    return { opened: true };
  });
  register(
    'notifyWishSales',
    save(enabled => (settings.notifyWishSales = bool(enabled)))
  );
  // The bell: opened (everything read), one notice removed, all cleared.
  register(
    'noticesRead',
    withState(() => ctx.notices.readAll()),
    { quiet: true }
  );
  register(
    'noticeRemove',
    withState(id => {
      if (typeof id !== 'string' || id.length > 40) throw Error(t('Некорректное уведомление'));
      ctx.notices.remove(id);
    })
  );
  register(
    'noticesClear',
    withState(() => ctx.notices.clear())
  );
  register(
    'notifyGiveaways',
    save(enabled => (settings.notifyGiveaways = bool(enabled)))
  );
}

// The Epic game of a purchase dialog, for «В библиотеке» on its page to find it in the
// Nexus library: its namespaces and name. An edition is sold from its own namespace;
// its pictures (cdn1.epicgames.com/offer/<namespace>/…) name the game's own one.
function epicRef(g) {
  const o = (g?.storeOffers || g?.offers || []).find(x => x.provider === 'epic');
  const pictures = [g?.image, g?.portrait, g?.hero, o?.image].filter(v => typeof v === 'string');
  const fromPictures = pictures.map(u => /\/offer\/([0-9a-f]{32})\//i.exec(u)?.[1]).filter(Boolean);
  const namespaces = [...new Set([o?.namespace, g?.namespace, ...fromPictures].filter(Boolean))];
  return { namespaces, name: g?.name || '' };
}

function registerCheckoutIpc(register, ctx) {
  const { accounts, store } = ctx;
  // «Купить» inside the Nexus window: the purchase dialog (ui/app-checkout.js) shows the
  // official checkout in a webview with the buying account's session (checkout-view.cjs).
  register('checkout', async ({ id, provider, account }) => {
    const acc = optionalAccount(account);
    const target = accounts.checkoutTarget(provider, acc, true);
    const { url, cart } = await store.checkoutUrl({ id, provider, account: acc });
    const key = target.key;
    const partition = key.startsWith('epic:')
      ? accounts.partitionName(accounts.webKey(key.slice(5)))
      : accounts.partitionName(key);
    ctx.checkoutViews.prepare(partition);
    ctx.checkoutViews.lastKey = target.account ? key : null;
    const game = store.index.get(id) || ctx.library.games?.find(g => g.id === id);
    return {
      url,
      cart,
      provider,
      account: target.account?.name || null,
      key: target.account ? key : null,
      ...epicRef(game),
    };
  });
  // «Забрать в Epic»: the giveaway's page in the same purchase dialog, signed in with
  // the chosen Epic account.
  register('checkoutClaim', ({ appId, account }) => {
    const acc = optionalAccount(account);
    const target = accounts.checkoutTarget('epic', acc, true);
    const url = store.claimUrl({ appId });
    ctx.checkoutViews.prepare(accounts.partitionName(accounts.webKey(target.key.slice(5))));
    ctx.checkoutViews.lastKey = target.account ? target.key : null;
    return {
      url,
      cart: false,
      claim: true,
      provider: 'epic',
      account: target.account?.name || null,
      key: target.account ? target.key : null,
      ...epicRef(store.free?.current.find(x => x.appId === appId)),
    };
  });
  // The balances of the accounts, read again now (the ↻ next to them).
  register('wallets', () => ctx.wallets.refresh(), { quiet: true });
  // The dialog closed: a purchase may have happened, so the account's games and licences
  // are read again (the new game shows up in the library, the DLC shelf drops it).
  register('checkoutClosed', () => {
    const key = ctx.checkoutViews.lastKey;
    ctx.checkoutViews.lastKey = null;
    if (!key) return false;
    ctx.library.licences?.delete(key);
    store.dlcCache?.clear?.();
    ctx.library.syncOwned(key, true).catch(e => ctx.log.warn('checkout', e.message));
    // The balance after paying (Steam shows the new one at once; a few seconds for Epic).
    setTimeout(() => ctx.wallets?.refresh().catch(() => {}), 4000);
    return true;
  });
}

module.exports = { registerStoreIpc };
