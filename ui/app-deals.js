// ---- «Желаемое» and «Скидки» ----------------------------------------------------
// Желаемое: the wishlists of the connected Steam and Epic accounts (synced by the main
// process, main/store.cjs) and the games added in Nexus, with where each one came from.
// Скидки: the wishlist games on sale, the games on sale in the Steam and Epic stores
// (page by page, with the date each discount ends) and the price watches.

let wishFilter = 'all'; // all | steam | epic | nexus | sale
let wishSort = 'added'; // added | discount | price | ends | name
let dealsProvider = 'all'; // all | steam | epic
let dealsSort = 'discount'; // discount | popular | price (the whole store) | ends (loaded games)
// Store pages of discounts; the loaded games live in browseState under 'deals', so the
// store page of a game opens from them like from any store list.
let saleList = { key: '', items: [], next: null, totals: {}, errors: [], pages: 0, at: 0, loading: false };

const SALE_MONTH = { day: 'numeric', month: 'long' };
// «до 18 ноября», with the year when it is not this year; the last day in hours.
function saleEndText(ts, now = Date.now()) {
  if (!Number.isFinite(ts) || ts <= now) return '';
  const left = ts - now;
  if (left < 86400000) {
    const hours = Math.max(1, Math.round(left / 3600000));
    return t('осталось {0} ч', [hours]);
  }
  const d = new Date(ts);
  const opts =
    d.getFullYear() === new Date(now).getFullYear() ? SALE_MONTH : { ...SALE_MONTH, year: 'numeric' };
  return t('до') + ' ' + d.toLocaleDateString(I18N.locale(), opts);
}
function saleEndTag(offer) {
  const text = offer?.discount > 0 ? saleEndText(offer.saleEnd) : '';
  return text
    ? `<small class="sale-end" title="${t('Скидка действует до {0}', [esc(new Date(offer.saleEnd).toLocaleString(I18N.locale()))])}">${esc(text)}</small>`
    : '';
}
// Offers priced in the current region.
function regionOffers(g) {
  const country = state.settings.storeCountry || 'US';
  return priceOffers(g).filter(o => !o.country || o.country === country);
}
// The deepest discount of a game now (null when it is not on sale).
function bestSale(g) {
  return (
    regionOffers(g)
      .filter(o => o.discount > 0)
      .sort((a, b) => b.discount - a.discount)[0] || null
  );
}
function lowestPrice(g) {
  const priced = regionOffers(g).filter(o => Number.isFinite(o.amount));
  return priced.length ? Math.min(...priced.map(o => o.amount)) : Infinity;
}
function soonestEnd(g) {
  const ends = regionOffers(g)
    .filter(o => o.discount > 0 && o.saleEnd > Date.now())
    .map(o => o.saleEnd);
  return ends.length ? Math.min(...ends) : Infinity;
}

// ---- Желаемое -----------------------------------------------------------------

// Where an entry came from: 'steam', 'epic', 'nexus' (an old entry not yet synced
// counts as added in Nexus).
function wishSources(id) {
  const from = state.settings.wishlistFrom?.[id] || ['nexus'];
  return [...new Set(from.map(o => (o === 'legacy' ? 'nexus' : o.split(':')[0])))].filter(s =>
    ['steam', 'epic', 'nexus'].includes(s)
  );
}
const WISH_SOURCE = { steam: 'Steam', epic: 'Epic Games', nexus: 'Nexus' };
function wishFromTag(id) {
  return `<div class="wish-from">${wishSources(id)
    .map(
      s =>
        `<span class="wish-src ${s}">${s === 'nexus' ? t('Добавлено в Nexus') : t('Желаемое') + ' ' + WISH_SOURCE[s]}</span>`
    )
    .join('')}</div>`;
}
// The heart of a card. A game removed here stays on its store wishlist: say so.
async function toggleWish(id) {
  const stores = has('wishlist', id) ? wishSources(id).filter(s => s !== 'nexus') : [];
  await toggle('wishlist', id);
  if (stores.length)
    toast(
      `${t('Убрано из желаемого Nexus. В списке желаемого {0} игра остаётся.', [stores.map(s => WISH_SOURCE[s]).join(' ' + t('и') + ' ')])}`
    );
}
// The wishlist in its own order (newest store entries last, like the stores).
function wishedGames() {
  const order = new Map(state.settings.wishlist.map((id, i) => [id, i]));
  return state.catalog
    .filter(g => order.has(g.id))
    .map(g => game(g.id) || g)
    .sort((a, b) => order.get(a.id) - order.get(b.id));
}
const WISH_SORTS = {
  added: null,
  discount: (a, b) => (bestSale(b)?.discount || 0) - (bestSale(a)?.discount || 0),
  price: (a, b) => lowestPrice(a) - lowestPrice(b),
  ends: (a, b) => soonestEnd(a) - soonestEnd(b),
  name: (a, b) => a.name.localeCompare(b.name, 'ru'),
};
function wishMatches(g, f) {
  if (f === 'all') return true;
  if (f === 'sale') return !!bestSale(g);
  return wishSources(g.id).includes(f);
}
function wishSyncLine() {
  const sync = state.wishlistSync;
  const accounts = (state.accountList || []).filter(a => a.status === 'connected');
  if (sync?.running) return t('Синхронизация со Steam и Epic…');
  if (!accounts.length)
    return t('Подключите Steam или Epic Games в «Аккаунтах»: их списки желаемого появятся здесь сами.');
  if (!sync?.at) return t('Списки желаемого Steam и Epic загружаются после входа в аккаунт и каждые 3 часа.');
  return t('Синхронизировано со Steam и Epic: {0}. Обновляется после входа и каждые 3 часа.', [
    new Date(sync.at).toLocaleString(I18N.locale(), {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }),
  ]);
}
function wishlistPage() {
  const all = wishedGames();
  const q = query.toLowerCase();
  const counts = Object.fromEntries(
    ['all', 'steam', 'epic', 'nexus', 'sale'].map(f => [f, all.filter(g => wishMatches(g, f)).length])
  );
  let list = all.filter(g => wishMatches(g, wishFilter) && (!q || g.name.toLowerCase().includes(q)));
  if (WISH_SORTS[wishSort]) list = [...list].sort(WISH_SORTS[wishSort]);
  const errors = state.wishlistSync?.errors || [];
  const signIn = (state.wishlistSync?.storeSignIn || [])
    .map(
      a =>
        `<button class="secondary" data-epic-store-signin="${esc(a.key)}">${t('Войти в магазин Epic{0}', [a.name ? ' · ' + esc(a.name) : ''])}</button>`
    )
    .join('');
  const chips = [
    ['all', t('Все')],
    ['steam', 'Steam'],
    ['epic', 'Epic Games'],
    ['nexus', t('Добавлены в Nexus')],
    ['sale', t('Со скидкой')],
  ]
    .map(
      ([f, n]) =>
        `<button class="${wishFilter === f ? 'active' : ''}" data-wish-filter="${f}">${n} <span>${counts[f]}</span></button>`
    )
    .join('');
  const sorts = [
    ['added', t('По порядку добавления')],
    ['discount', t('Больше скидка')],
    ['price', t('Дешевле')],
    ['ends', t('Скоро закончится скидка')],
    ['name', t('По названию')],
  ]
    .map(([v, n]) => `<option value="${v}" ${wishSort === v ? 'selected' : ''}>${n}</option>`)
    .join('');
  const empty = !all.length
    ? `<div class="empty"><h2>${t('Список желаемого пуст')}</h2><p>${t('Здесь собираются списки желаемого подключённых аккаунтов Steam и Epic Games и игры, отмеченные сердечком в Nexus.')}</p></div>`
    : !list.length
      ? `<div class="empty"><h2>${t('Ничего не найдено')}</h2><p>${t('Выберите другой фильтр.')}</p></div>`
      : '';
  return `${notice()}<div class="section-head"><h1>${t('Желаемое')}</h1><span>${t('{0} игр', [all.length])}</span><button class="secondary" id="sync-wishlists" ${state.wishlistSync?.running || !(state.accountList || []).some(a => a.status === 'connected') ? 'disabled' : ''}>↻ ${t('Синхронизировать')}</button></div><p class="subheading">${esc(wishSyncLine())}</p>${errors.length ? `<div class="notice warning">${errors.map(esc).join('<br>')}${signIn ? `<p>${t('Аккаунт Epic подключён к Nexus, но сайт магазина Epic просит войти отдельно. Откроется окно магазина со входом вашего аккаунта: пароль не нужен, Epic может попросить пройти проверку. После закрытия окна Nexus синхронизирует желаемое.')}</p><div class="account-actions">${signIn}</div>` : ''}</div>` : ''}<div class="wish-tools"><div class="library-platforms">${chips}</div><label class="library-sort">${t('Порядок')} <select id="wish-sort">${sorts}</select></label></div><div class="grid">${list.map(g => card(g, wishFromTag(g.id))).join('')}</div>${empty}<p class="footnote">${t('Убранная в Nexus игра остаётся в списке желаемого Steam или Epic и не возвращается при синхронизации. Игра, убранная из списка в магазине, исчезает и отсюда, если её не добавляли в Nexus.')}</p>`;
}

// ---- Скидки -------------------------------------------------------------------

// «Скоро закончится» sorts the loaded popular games; the other orders are made for the
// whole store (main/store.cjs, deals).
const dealsOrder = () => (dealsSort === 'ends' ? 'popular' : dealsSort);
function dealsKey() {
  return [state.settings.storeCountry || 'US', dealsProvider, dealsOrder()].join(':');
}
// The first page, the next one («Показать ещё»), or — once the list is ten minutes old —
// every loaded page again: new sales come in and ended ones go, without a click.
const DEALS_FRESH_MS = 600000;
const emptySaleList = () => ({ key: '', items: [], next: null, totals: {}, errors: [], pages: 0, at: 0 });
const SALES_START = { steamStart: 0, epicStart: 0 };
const noMoreSales = next => !next || (next.steamStart === null && next.epicStart === null);
// Adds this many pages to the list.
async function loadSales(list, cursor, pages, key) {
  while (pages-- > 0 && !noMoreSales(cursor)) {
    const r = await call('deals', { provider: dealsProvider, sort: dealsOrder(), ...cursor });
    if (dealsKey() !== key) break;
    // A game of both stores is one card: its other offer does not come as a second one.
    const keys = g => [g.id, ...(g.storeOffers || []).map(o => o.provider + ':' + o.appId)];
    const seen = new Set(list.items.flatMap(keys));
    // A store did not answer: «Показать ещё» asks for the same place again.
    if (!r.errors.length) cursor = r.next;
    list = {
      items: [...list.items, ...r.items.filter(g => !seen.has(g.id))],
      next: cursor,
      totals: r.totals,
      errors: r.errors,
      pages: list.pages + 1,
    };
    if (r.errors.length) break;
  }
  return list;
}
async function requestSaleList(more = false) {
  if (!api?.deals || demo || saleList.loading) return;
  const key = dealsKey();
  const same = saleList.key === key;
  const shown = same && (saleList.items.length > 0 || saleList.errors.length > 0);
  if (!more && shown && Date.now() - saleList.at < DEALS_FRESH_MS) return;
  const next = more && same;
  if (next && noMoreSales(saleList.next)) return;
  const refresh = !more && shown;
  const before = same ? saleList : emptySaleList();
  saleList = { ...before, key, loading: true, refresh };
  if (page === 'tracking' && !refresh) render();
  let list = next ? { ...before } : emptySaleList();
  try {
    const pages = refresh ? Math.max(1, before.pages) : 1;
    list = await loadSales(list, next ? before.next : SALES_START, pages, key);
  } catch (e) {
    list = { ...list, errors: [e.message] };
  }
  if (dealsKey() !== key) {
    // Another store, order or size was chosen meanwhile: that list is asked for.
    saleList = emptySaleList();
    return requestSaleList();
  }
  // A failed refresh leaves the list as it was.
  if (refresh && list.errors.length && before.items.length) list = before;
  saleList = { ...list, key, at: next ? before.at : Date.now(), loading: false };
  browseState.set('deals', { items: saleList.items });
  if (page === 'tracking') render();
}
setInterval(() => {
  // Not under an open drop-down: a redraw would close it.
  if (page === 'tracking' && !document.hidden && document.activeElement?.tagName !== 'SELECT')
    requestSaleList();
}, 60000);
const DEAL_SORTS = {
  popular: null,
  price: null,
  discount: null,
  ends: (a, b) => soonestEnd(a) - soonestEnd(b),
};
function wishDealsBlock() {
  const sale = wishedGames()
    .filter(g => bestSale(g))
    .sort((a, b) => soonestEnd(a) - soonestEnd(b));
  const body = sale.length
    ? `<div class="grid">${sale.map(g => card(g, wishFromTag(g.id))).join('')}</div>`
    : `<p class="hint">${state.settings.wishlist.length ? t('Сейчас на игры из желаемого скидок нет. Цены проверяются при запуске Nexus.') : t('Добавьте игры в желаемое: скидки на них появятся здесь первыми.')}</p>`;
  return `<section class="deals-block"><div class="shelf-title"><h2>${t('Со скидкой в желаемом')} <span>(${sale.length})</span></h2><span>${t('Сначала те, у которых скидка закончится раньше')}</span></div>${body}</section>`;
}
function storeDealsBlock() {
  const tabs = [
    ['all', t('Все магазины')],
    ['steam', 'Steam'],
    ['epic', 'Epic Games'],
  ]
    .map(
      ([p, n]) =>
        `<button class="${dealsProvider === p ? 'active' : ''}" data-deals-provider="${p}">${n}</button>`
    )
    .join('');
  const sorts = [
    ['discount', t('Больше скидка')],
    ['popular', t('Популярные')],
    ['price', t('Дешевле')],
    ['ends', t('Скоро закончится')],
  ]
    .map(([v, n]) => `<option value="${v}" ${dealsSort === v ? 'selected' : ''}>${n}</option>`)
    .join('');
  const q = query.toLowerCase();
  let list = saleList.items.filter(g => !q || g.name.toLowerCase().includes(q));
  if (DEAL_SORTS[dealsSort]) list = [...list].sort(DEAL_SORTS[dealsSort]);
  const ts = saleList.totals || {};
  const total = [
    dealsProvider !== 'epic' && ts.steam ? `Steam: ${ts.steam.toLocaleString(I18N.locale())}` : '',
    dealsProvider !== 'steam' && ts.epic ? `Epic Games: ${ts.epic.toLocaleString(I18N.locale())}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const next = saleList.next;
  const more = next && (next.steamStart !== null || next.epicStart !== null);
  const sortNote =
    dealsSort === 'ends'
      ? `<p class="hint">${t('Порядок применяется к загруженным играм. «Показать ещё» добавляет следующие.')}</p>`
      : '';
  return `<section class="deals-block"><div class="shelf-title"><h2>${t('Все скидки магазинов')}</h2><span>${total ? esc(total) + (' ' + t('игр со скидкой')) : ''}${saleList.at ? `${total ? ' · ' : ''}${t('обновлено в {0}', [new Date(saleList.at).toLocaleTimeString(I18N.locale(), { hour: '2-digit', minute: '2-digit' })])}` : ''}</span></div><div class="wish-tools"><div class="library-platforms">${tabs}</div><label class="library-sort">${t('Порядок')} <select id="deals-sort">${sorts}</select></label></div>${sortNote}${saleList.errors.length ? `<div class="notice warning">${saleList.errors.map(esc).join('<br>')}</div>` : ''}${list.length ? `<div class="grid">${list.map(g => card(g)).join('')}</div>` : saleList.loading ? '' : `<p class="hint">${t('Скидок не найдено.')}</p>`}${saleList.loading && !saleList.refresh ? `<p class="hint">${t('Загружаем скидки…')}</p>` : more ? `<div class="load-more"><button class="secondary" id="deals-more">${t('Показать ещё')}</button></div>` : ''}</section>`;
}
function watchesBlock() {
  const watches = (state.settings.priceWatches || []).filter(w =>
    w.name.toLowerCase().includes(query.toLowerCase())
  );
  if (!watches.length) return '';
  return `<details class="deals-block watches" open><summary><h2>${t('Мои отслеживания цен')} <span>(${watches.length})</span></h2></summary><button class="secondary" id="check-prices">↻ ${t('Проверить цены')}</button>${watches.map(watchCard).join('')}</details>`;
}
function dealsPage() {
  // After this render (the request renders again when the page arrives).
  setTimeout(() => requestSaleList());
  return `<div class="section-head"><h1>${t('Скидки')}</h1><span>${t('Steam и Epic Games · {0}', [esc(countries[state.settings.storeCountry] || state.settings.storeCountry || '')])}</span></div><p class="subheading">${t('Игры со скидкой и дата, до которой она действует. Цены — в регионе магазина.')}</p>${wishDealsBlock()}${watchesBlock()}${storeDealsBlock()}`;
}
