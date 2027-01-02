// Nexus window, part 1 of 6: State, helpers, prices, the account bar and running games.
// The parts are classic scripts loaded in order by index.html and share one
// global scope (see eslint.config.cjs); app-boot.js starts the window.
let state,
  page = 'store',
  filter = 'all',
  query = '',
  demo = false,
  detailId = null,
  selectedProvider = 'steam',
  storeProvider = 'all',
  featuredIndex = 0,
  storeTag = null,
  storeList = 'featured',
  listStore = 'all', // store of the lists: all | steam | epic
  librarySelection = null,
  libraryProvider = null,
  librarySort = (() => {
    try {
      return localStorage.getItem('nexus.librarySort') || 'name';
    } catch {
      return 'name';
    }
  })(),
  libraryLimit = 120,
  collectionFilter = null,
  showHidden = false,
  suggestionsOpen = false;
const LIBRARY_PAGE = 120;
const $ = s => document.querySelector(s);
const esc = s =>
  String(s ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
// A tag of a game: the ones Nexus itself gives (Дополнение, genres of Epic) are translated.
const tagText = tag => esc(t(tag));
I18N.mark('Моя библиотека');
I18N.mark('Дополнение');
const names = { steam: 'Steam', epic: 'Epic Games', custom: t('Сторонняя игра') };
const api = window.nexus;
let searchState = { items: [], providers: {}, loading: false, query: '', start: 0 },
  searchSequence = 0,
  searchTimer;
const browseState = new Map(),
  dlcState = new Map(),
  homeState = new Map();
// Recommendations per region: { loading, items, profile, basedOn, error, checkedAt }.
const recState = new Map();
let hoverTimer,
  hoverGame = null,
  listPreviewId = null;
const countries = {
  US: t('США · USD'),
  RU: t('Россия · RUB'),
  KZ: t('Казахстан · KZT'),
  TR: t('Турция'),
  DE: t('Германия · EUR'),
  FI: t('Финляндия · EUR'),
  UA: t('Украина · UAH'),
  PL: t('Польша · PLN'),
  GB: t('Великобритания · GBP'),
  FR: t('Франция · EUR'),
};
let priceFilter = { min: '', max: '', sale: false, sort: 'relevance' };
const currencyCountries = { USD: 'US', RUB: 'RU', KZT: 'KZ', EUR: 'DE', UAH: 'UA', PLN: 'PL', GBP: 'GB' };
const countryCurrencies = {
  US: 'USD',
  RU: 'RUB',
  KZ: 'KZT',
  TR: 'USD',
  DE: 'EUR',
  FI: 'EUR',
  UA: 'UAH',
  PL: 'PLN',
  GB: 'GBP',
  FR: 'EUR',
};
const currentCurrency = () => countryCurrencies[state.settings.storeCountry || 'US'] || 'USD';
function priceControls() {
  const currencies = Object.keys(currencyCountries)
    .map(c => `<option ${c === currentCurrency() ? 'selected' : ''}>${c}</option>`)
    .join('');
  const sort = (value, label) =>
    `<option value="${value}" ${priceFilter.sort === value ? 'selected' : ''}>${label}</option>`;
  const wrong =
    priceFilter.min !== '' && priceFilter.max !== '' && Number(priceFilter.min) > Number(priceFilter.max)
      ? t('Цена «от» больше цены «до».')
      : '';
  return `<div class="price-controls"><label>${t('Валюта / регион')}<select id="store-currency">${currencies}</select></label><label>${t('Цена от')}<input id="price-min" type="number" min="0" step="0.01" placeholder="0" value="${esc(priceFilter.min)}"></label><label>${t('До')}<input id="price-max" type="number" min="0" step="0.01" placeholder="${t('Любая')}" value="${esc(priceFilter.max)}"></label><label class="check"><input id="sale-only" type="checkbox" ${priceFilter.sale ? 'checked' : ''}>${t('Со скидкой')}</label><label>${t('Порядок')}<select id="price-sort"><option value="relevance">${t('По релевантности')}</option>${sort('asc', t('Сначала дешевле'))}${sort('desc', t('Сначала дороже'))}${sort('discount', t('Больше скидка'))}</select></label></div><p class="hint">${t('Валюта выбирает регион каталога, без конвертации. Фильтры применяются к загруженным результатам; при нескольких предложениях достаточно одного подходящего. {0}', [wrong])}</p>`;
}
function filteredOffers(g) {
  return (g.storeOffers || []).filter(
    o =>
      (!o.country || o.country === (state.settings.storeCountry || 'US')) &&
      Number.isFinite(o.amount) &&
      o.currency === currentCurrency() &&
      (priceFilter.min === '' || o.amount >= Number(priceFilter.min)) &&
      (priceFilter.max === '' || o.amount <= Number(priceFilter.max)) &&
      (!priceFilter.sale || o.discount > 0)
  );
}
function filterPrices(items) {
  const active =
    priceFilter.min !== '' || priceFilter.max !== '' || priceFilter.sale || priceFilter.sort !== 'relevance';
  if (!active) return items;
  const result = items.filter(g => filteredOffers(g).length);
  const value = g =>
    priceFilter.sort === 'discount'
      ? Math.max(...filteredOffers(g).map(o => o.discount || 0))
      : Math.min(...filteredOffers(g).map(o => o.amount));
  if (priceFilter.sort !== 'relevance')
    result.sort((a, b) => (value(a) - value(b)) * (priceFilter.sort === 'asc' ? 1 : -1));
  return result;
}
// An unexpected currency code from a store must not break the whole page.
function money(p) {
  if (!p) return t('Цена пока не получена');
  try {
    return new Intl.NumberFormat(I18N.locale(), { style: 'currency', currency: p.currency }).format(p.amount);
  } catch {
    return Number.isFinite(p.amount)
      ? `${p.amount.toLocaleString(I18N.locale())} ${String(p.currency || '').slice(0, 8)}`
      : t('Цена недоступна');
  }
}
// One watched price: the current price, the last check, the alert, the history and the target.
function watchCard(w) {
  const checked = w.checkedAt
    ? t('Проверено:') + ' ' + new Date(w.checkedAt).toLocaleString(I18N.locale())
    : t('Ожидает проверки');
  const error = w.error
    ? `<p class="watch-error">${t('{0}. Показана последняя известная цена.', [esc(w.error)])}</p>`
    : '';
  const alert = w.alert
    ? `<p class="watch-alert">${esc(w.alert.reason)} · ${esc(money(w.alert))} · ${new Date(w.alert.at).toLocaleString(I18N.locale())}</p>`
    : '';
  const history = (w.history || [])
    .slice()
    .reverse()
    .map(h => `<li>${new Date(h.at).toLocaleString(I18N.locale())} · ${esc(money(h))}</li>`)
    .join('');
  const more =
    (w.historyCount || 0) > (w.history?.length || 0)
      ? `<button class="ghost" data-full-history="${esc(w.key)}">${t('Показать всю историю')}</button>`
      : '';
  const info = `<div><h2>${esc(w.name)}</h2><p>${names[w.provider]} · ${esc(countries[w.country] || w.country)}</p><strong class="watch-price">${esc(money(w.current))}</strong> ${w.current?.discount ? `<span class="pill blue">−${w.current.discount}%</span>` : ''}<p class="hint">${checked}</p>${error}${alert}<details><summary>${t('История цен ({0})', [w.historyCount ?? w.history?.length ?? 0])}</summary>${more}<ul>${history}</ul></details></div>`;
  const actions = `<div class="watch-actions"><label>${t('Уведомить при цене не выше ({0})', [esc(w.current?.currency || '—')])}<input type="number" min="0" max="100000000" step="0.01" data-target="${esc(w.key)}" value="${w.target ?? ''}" placeholder="${t('Любое снижение')}" ${!w.current ? 'disabled' : ''}></label><span class="hint">${t('Пусто — любое снижение. Изменение сохраняется после выхода из поля.')}</span><button class="ghost" data-unwatch="${esc(w.key)}">${t('Прекратить отслеживание')}</button></div>`;
  return `<section class="settings-card watch-card">${info}${actions}</section>`;
}
let toastTimer;
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 6000);
}
// A question in the style of the window instead of the system confirm():
// resolves true for the main button, false for «Отмена», Esc or a click outside.
function confirmDialog({ title, text = '', ok = 'OK', cancel = t('Отмена'), danger = false }) {
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'nx-dialog';
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}<div class="nx-dialog-actions"><button value="cancel" class="secondary">${esc(cancel)}</button><button value="ok" class="${danger ? 'danger' : 'primary'}">${esc(ok)}</button></div></form>`;
    document.body.append(d);
    d.addEventListener('click', e => {
      if (e.target === d) d.close('cancel');
    });
    d.addEventListener('close', () => {
      resolve(d.returnValue === 'ok');
      d.remove();
    });
    d.showModal();
    d.querySelector(danger ? 'button[value=cancel]' : 'button[value=ok]').focus();
  });
}
// Keyboard shortcuts of the main window: the list in «Настройки» and the «?» window.
const HOTKEYS = [
  [t('Ctrl+K или Ctrl+F'), t('Поиск')],
  ['Ctrl+1', t('Магазин')],
  ['Ctrl+2', t('Библиотека')],
  ['Ctrl+3', t('Сообщество')],
  ['Ctrl+4', t('Скидки')],
  ['Ctrl+,', t('Настройки')],
  ['F5', t('Обновить страницу: витрину магазина или список игр')],
  ['Alt+← / Alt+→', t('Назад / вперёд (и боковые кнопки мыши)')],
  [t('Колёсико или Ctrl+щелчок'), t('Открыть ссылку в отдельном окне')],
  ['Esc', t('Закрыть меню, окно или предпросмотр')],
  [t('? или F1'), t('Эта шпаргалка')],
];
function hotkeysTable() {
  return `<table class="hotkeys">${HOTKEYS.map(
    ([k, what]) =>
      `<tr><td>${k
        .split(' ')
        .map(p => (/^(или|\/)$/.test(p) ? ` ${esc(p)} ` : `<kbd>${esc(p)}</kbd>`))
        .join('')}</td><td>${esc(what)}</td></tr>`
  ).join('')}</table>`;
}
function hotkeysCard() {
  return `<section class="settings-card"><h3>${t('Горячие клавиши')}</h3><p>${t('Работают в главном окне, когда курсор не в поле ввода (кроме Ctrl-сочетаний).')}</p>${hotkeysTable()}</section>`;
}
function showHotkeys() {
  if (document.querySelector('.nx-dialog.hotkeys-dialog')) return;
  const d = document.createElement('dialog');
  d.className = 'nx-dialog hotkeys-dialog';
  d.innerHTML = `<form method="dialog"><h2>${t('Горячие клавиши')}</h2>${hotkeysTable()}<div class="nx-dialog-actions"><button value="ok" class="primary">${t('Понятно')}</button></div></form>`;
  document.body.append(d);
  d.addEventListener('click', e => {
    if (e.target === d) d.close();
  });
  d.addEventListener('close', () => d.remove());
  d.showModal();
}
async function run(fn) {
  try {
    return await fn();
  } catch (e) {
    toast(e.message);
    return null;
  }
}
// Replies to actions carry only what changed (like pushed updates); they are
// merged into the current state here, so callers always get a complete state.
const isState = x =>
  !!x && typeof x === 'object' && 'accounts' in x && 'settings' in x && 'libraryState' in x;
async function call(name, payload) {
  if (!api)
    throw Error(t('Это браузерный просмотр. Вход, сканирование и запуск доступны в приложении Nexus.'));
  const result = await api[name](payload);
  if (isState(result)) return absorbState(result);
  if (result && isState(result.state)) return { ...result, state: absorbState(result.state) };
  return result;
}
function activeGames() {
  return demo ? window.NexusDemo.games : state.games;
}
const detailPrices = new Map();
// A Steam app opened by its id alone (a DLC row of a game): enough for its store page,
// which loads the rest (name, pictures, prices) from Steam.
const openedStub = new Map();
function stubSteamApp(appId, name = '') {
  const id = 'steam:' + appId;
  if (!openedStub.has(id))
    openedStub.set(id, {
      id,
      steam: String(appId),
      name: name || `Steam ${appId}`,
      image: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
      storeOffers: [{ provider: 'steam', appId: String(appId), name: name || '', priceStatus: 'pending' }],
    });
  return id;
}
function game(id) {
  const owned = activeGames().find(x => x.id === id),
    found = searchState.items.find(x => x.id === id),
    browse = [
      ...browseState.values(),
      ...dlcState.values(),
      homeState.get(state.settings.storeCountry || 'US') || {},
      recState.get(state.settings.storeCountry || 'US') || {},
      { items: [...(state.free?.current || []), ...(state.free?.upcoming || [])] },
    ]
      .flatMap(x => [...(x.items || []), ...(x.promotions || [])])
      .find(x => x.id === id),
    saved = state.catalog.find(x => x.id === id) || openedStub.get(id),
    store = [saved, browse, found]
      .filter(Boolean)
      .sort((a, b) => (b.pricesUpdatedAt || 0) - (a.pricesUpdatedAt || 0))[0];
  const g = owned ? { ...store, ...owned, storeOffers: store?.storeOffers || owned.storeOffers } : store;
  if (!g) return g;
  const live = detailPrices.get(id);
  return live?.country === (state.settings.storeCountry || 'US')
    ? { ...g, storeOffers: live.storeOffers }
    : g;
}
// "$69.99", "9,99 $" or "34 999,00₸" from a store page → number (NaN if none).
function parseMoney(text) {
  const digits = String(text ?? '').replace(/[^\d.,]/g, '');
  const m = /^(.*?)[.,](\d{2})$/.exec(digits);
  const n = Number((m ? m[1] : digits).replace(/[.,]/g, '') + (m ? '.' + m[2] : ''));
  return digits && Number.isFinite(n) ? n : NaN;
}
// Both stores in one format: Steam pages write "$69.99", Epic "9,99 $" and "0" for free games.
function displayPrice(offer) {
  if (Number.isFinite(offer?.amount) && offer.currency)
    return offer.amount === 0 ? t('Бесплатно') : money(offer);
  if (offer?.price && parseMoney(offer.price) === 0) return t('Бесплатно');
  return offer?.price || '';
}
function displayOriginal(offer, price) {
  if (!offer?.originalPrice || !(offer.discount > 0)) return '';
  const n = parseMoney(offer.originalPrice);
  const text =
    Number.isFinite(n) && n > 0 && offer.currency
      ? money({ amount: n, currency: offer.currency })
      : offer.originalPrice;
  return text !== price ? text : '';
}
function salePrice(offer) {
  if (offer?.country && offer.country !== (state.settings.storeCountry || 'US'))
    return `<span class="price-pending">${t('Загрузка цены…')}</span>`;
  const price = displayPrice(offer);
  if (price) {
    const original = displayOriginal(offer, price);
    return `<span class="price-value">${esc(price)}</span>${original ? `<del>${esc(original)}</del>` : ''}${offer.discount > 0 ? `<b class="sale-percent">−${offer.discount}%</b>` : ''}${saleEndTag(offer)}`;
  }
  return `<span class="price-pending" title="${esc(offer?.priceError || '')}">${offer?.priceStatus === 'error' ? t('Цена недоступна') : offer?.priceStatus === 'unavailable' ? esc(offer.priceError || t('Нет цены в регионе')) : t('Загрузка цены…')}</span>`;
}
function priceOffers(g) {
  if (g.storeOffers?.length) return g.storeOffers;
  return [
    ...new Set([
      ...(g.steam ? ['steam'] : []),
      ...(g.epic ? ['epic'] : []),
      ...(g.offers || []).map(o => o.provider).filter(p => p !== 'custom'),
    ]),
  ].map(provider => ({ provider }));
}
// The lower price first; offers without a price, or in another currency, keep their place after it.
function cheapestFirst(offers) {
  const country = state.settings.storeCountry || 'US';
  const priced = o => Number.isFinite(o.amount) && (!o.country || o.country === country);
  if (new Set(offers.filter(priced).map(o => o.currency)).size > 1) return offers;
  const value = o => (priced(o) ? o.amount : Number.MAX_VALUE);
  return [...offers].sort((a, b) => value(a) - value(b));
}
// "Где дешевле": cheapest of comparable offers (same currency, both priced).
function bestOffer(offers) {
  const priced = (offers || []).filter(
    o =>
      Number.isFinite(o?.amount) &&
      o.currency &&
      o.priceStatus !== 'error' &&
      (!o.country || o.country === (state.settings.storeCountry || 'US'))
  );
  if (priced.length < 2 || new Set(priced.map(o => o.currency)).size !== 1) return null;
  const sorted = [...priced].sort((a, b) => a.amount - b.amount);
  if (sorted[0].amount === sorted[1].amount) return { equal: true };
  return {
    provider: sorted[0].provider,
    saving: sorted[1].amount - sorted[0].amount,
    currency: sorted[0].currency,
  };
}
function bestBadge(g) {
  const b = bestOffer(priceOffers(g));
  if (!b) return '';
  if (b.equal) return `<div class="best-price equal">${t('Цена одинаковая в обоих магазинах')}</div>`;
  return `<div class="best-price">${t('Дешевле в {0} на {1}', [names[b.provider], esc(money({ amount: b.saving, currency: b.currency }))])}</div>`;
}
function ownsOffer(offer) {
  return (
    !!offer &&
    (
      state.ownedOffers ||
      activeGames()
        .flatMap(g => g.offers || [])
        .filter(o => o.owned === true)
    ).some(o => {
      if (o.provider !== offer.provider) return false;
      if (o.provider === 'steam')
        return /^\d+$/.test(String(o.appId)) && String(o.appId) === String(offer.appId || '');
      if (o.namespace && offer.namespace && o.namespace !== offer.namespace) return false;
      return !!(
        (o.appId && offer.appId && o.appId === offer.appId) ||
        (o.namespace &&
          o.itemId &&
          o.namespace === offer.namespace &&
          offer.items?.some(i => i.namespace === o.namespace && i.id === o.itemId))
      );
    })
  );
}
function ownedProviders(g) {
  // A library game (account offers) is owned even when the store has no offer for it.
  const library = (g.offers || [])
    .filter(o => o.owned === true && ['steam', 'epic'].includes(o.provider))
    .map(o => o.provider);
  return [...library, ...storeOwnedProviders(g)];
}
function storeOwnedProviders(g) {
  return priceOffers(g)
    .filter(
      o =>
        ownsOffer(o) ||
        (o.provider === 'steam' && g.steam && ownsOffer({ provider: 'steam', appId: g.steam }))
    )
    .map(o => o.provider);
}
async function refreshDetailPrice(force = false) {
  const id = detailId,
    country = state.settings.storeCountry || 'US';
  if (!id || !api?.gamePrices || demo) return;
  try {
    const result = await call('gamePrices', { id, force });
    if (country === (state.settings.storeCountry || 'US')) {
      detailPrices.set(id, result);
      refreshCards(new Set([id]));
    }
  } catch (e) {
    toast(e.message);
  }
}

function has(list, id) {
  return state.settings[list].includes(id);
}
async function toggle(list, id) {
  if (demo || !api) {
    state.settings[list] = has(list, id)
      ? state.settings[list].filter(x => x !== id)
      : [...state.settings[list], id];
  } else state = await call('toggle', { list, id });
  render();
}
function safeImage(value) {
  if (typeof value !== 'string') return '';
  if (
    /^assets\/covers\/\d+(?:-hero|-portrait)?\.jpg$/.test(value) ||
    /^data:image\/(?:png|jpeg|webp);base64,/.test(value) ||
    /^nexus-art:\/\/steam\/\d+\/(?:portrait|header|hero)$/.test(value)
  )
    return value;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' &&
      (/(^|\.)steamstatic\.com$/.test(u.hostname) ||
        [
          'steamcdn-a.akamaihd.net',
          'cdn1.epicgames.com',
          'cdn2.epicgames.com',
          'cdn2.unrealengine.com',
          'images.igdb.com',
          'cdn2.steamgriddb.com',
          'images.steamusercontent.com',
        ].includes(u.hostname))
      ? value
      : '';
  } catch {
    return '';
  }
}
// Saved store lists may still hold the search's 231×87 capsule: its double-size file is sharper.
const sharpCapsule = url => url.replace(/\/capsule_231x87\.jpg(?=\?|$)/, '/capsule_231x87_2x.jpg');
function artwork(g) {
  return (
    sharpCapsule(safeImage(g.image) || '') ||
    (g.steam
      ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${g.steam}/header.jpg`
      : '') ||
    // A tall cover is better than none (e.g. Epic games without a wide image).
    (String(g.portrait || '').startsWith('https:') ? safeImage(g.portrait) : '')
  );
}
function artTag(g, cls = '') {
  const src = artwork(g);
  return src
    ? `<img class="${cls}" data-fallback="${esc(g.steam ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${g.steam}/header.jpg` : src)}" src="${esc(src)}" alt="${t('Обложка {0}', [esc(g.name)])}" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="cover-missing">${t('Обложка недоступна')}</span>`;
}
function ownershipBadge(g) {
  const ps = [...new Set(ownedProviders(g))];
  return ps.length
    ? `<div class="owned-badge">✓ ${t('Уже в библиотеке: {0}', [ps.map(p => names[p]).join(' · ')])}</div>`
    : '';
}
// extra: a line under the prices (where a wishlist entry came from).
function card(g, extra = '') {
  g = game(g.id) || g;
  return `<article class="game-card" data-price-game="${esc(g.id)}" data-preview="${esc(g.id)}"><button class="heart ${has('wishlist', g.id) ? 'saved' : ''}" data-wish="${esc(g.id)}" aria-label="${t('{0} желаемое: {1}', [has('wishlist', g.id) ? t('Убрать из') : t('Добавить в'), esc(g.name)])}">${has('wishlist', g.id) ? '♥' : '♡'}</button><button class="card-open" data-detail="${esc(g.id)}"><div class="card-art real-cover">${artTag(g)}</div><div class="card-info"><strong title="${esc(g.name)}">${esc(g.name)}</strong><div class="card-tags">${(g.tags || []).slice(0, 3).map(tagText).join(' · ') || reviewLine(g, true)}</div><div class="card-prices">${
    cheapestFirst(priceOffers(g))
      .map(
        o => `<div class="card-price-row"><span>${names[o.provider]}</span><div>${salePrice(o)}</div></div>`
      )
      .join('') || `<span class="price-pending">${t('Добавлена вручную')}</span>`
  }</div>${ownershipBadge(g) || bestBadge(g)}${extra}</div></button></article>`;
}
// ---- running games and friends --------------------------------------------
// The running game of a store (for "В игре: …"); a manually added game counts for Steam.
function runningOf(provider) {
  const list = Object.entries(state.running || {}).map(([id, r]) => ({ id, ...r }));
  return (
    list.find(r => r.provider === provider) ||
    (provider === 'steam' ? list.find(r => r.provider === 'custom') : null) ||
    null
  );
}
const isRunning = id => !!state.running?.[id];
// "Друзья и чат" is its own window (ui/friends.html); here only the counter
// in the bottom bar: friends online and unread messages.
let friendsState = { loading: false, data: null },
  unreadChats = {};
async function loadFriends(force = false) {
  if (!api?.friends || demo || friendsState.loading) return;
  if (!(state.accountList || []).some(a => a.status === 'connected')) {
    friendsState = { loading: false, data: null };
    renderFriends();
    return;
  }
  friendsState = { ...friendsState, loading: true };
  try {
    const data = await call('friends', { force });
    friendsState = { loading: false, data };
    unreadChats = data.unread || {};
  } catch {
    friendsState = { ...friendsState, loading: false };
  }
  renderFriends();
  // The green "friends play it" marks in the left panel.
  if (typeof renderLibraryTree === 'function') renderLibraryTree();
}
function renderFriends() {
  const count = $('#friends-count');
  if (!count) return;
  const steamAll = [
    ...new Map((friendsState.data?.steam || []).flatMap(x => x.friends).map(f => [f.id, f])).values(),
  ];
  const online = steamAll.filter(f => f.status !== 'offline').length;
  const unread = Object.values(unreadChats).reduce((n, x) => n + (Number(x) || 0), 0);
  count.textContent = friendsState.data ? `· ${t('{0} в сети', [online])}` : '';
  // The friend list of «О ком уведомлять» in the settings, once the friends have come.
  const notifyBox = $('#notify-friends');
  if (notifyBox && friendsState.data && typeof notifyFriendList === 'function')
    notifyBox.innerHTML = notifyFriendList();
  if (typeof renderClientMenu === 'function') renderClientMenu();
  const badge = $('#friends-unread');
  if (badge) {
    badge.hidden = !unread;
    badge.textContent = unread;
  }
  $('#friends-toggle')?.classList.toggle('has-unread', unread > 0);
}
// Money on an account (state.wallets, see src/main/wallets.cjs): the amount for the
// top-bar chip and the full lines for tooltips, the Accounts page and the purchase dialog.
function walletShort(key) {
  const w = state.wallets?.[key];
  return w?.wallet || w?.rewards || '';
}
function walletLines(key) {
  const w = state.wallets?.[key];
  if (!w) return [];
  const pending = v => (v ? ' ' + t('(+{0} в ожидании)', [v]) : '');
  const out = [];
  if (w.wallet) out.push(t('Кошелёк: {0}', [w.wallet]) + pending(w.pending));
  if (w.rewards) out.push(t('Epic Rewards: {0}', [w.rewards]) + pending(w.rewardsPending));
  if (w.rewardsExpiring && w.rewardsExpiresAt)
    out.push(
      t('{0} сгорит {1}', [
        w.rewardsExpiring,
        new Date(w.rewardsExpiresAt).toLocaleDateString(I18N.locale(), { day: 'numeric', month: 'long' }),
      ])
    );
  return out;
}
function renderProfiles() {
  $('#account-status').innerHTML = ['steam', 'epic']
    .map(p => {
      const a = state.accounts[p] || {},
        connected = a.status === 'connected',
        status =
          {
            checking: t('Проверяем вход…'),
            signedOut: t('Не выполнен вход'),
            unavailable: t('Проверка недоступна'),
          }[a.status] || t('Не выполнен вход');
      const playing = connected ? runningOf(p) : null;
      const money = connected && !state.settings.appearance?.hideWallet ? walletShort(a.key) : '';
      const tip = [
        names[p] +
          ': ' +
          (connected ? a.name : status) +
          (playing ? ' · ' + t('в игре:') + ' ' + playing.name : ''),
        ...(connected ? walletLines(a.key) : []),
      ].join('\n');
      return `<button class="profile-chip ${connected ? 'connected' : ''} ${playing ? 'in-game' : ''}" data-page="accounts" title="${esc(tip)}"><span class="profile-avatar">${safeImage(a.avatar) ? `<img src="${esc(safeImage(a.avatar))}" alt="" referrerpolicy="no-referrer">` : p === 'steam' ? 'S' : 'E'}</span><span class="profile-text"><small>${playing ? t('В игре:') + ' ' + esc(playing.name) : names[p]} <i class="status-dot"></i>${money && !playing ? `<b class="profile-wallet">${esc(money)}</b>` : ''}</small><strong>${esc(connected ? a.name : status)}</strong></span></button>`;
    })
    .join('');
}
function renderStoreTools() {
  const isStore = page === 'store';
  $('#store-tools').hidden = !isStore;
  $('#breadcrumb').hidden = isStore;
  if (!isStore) return;
  const region = $('#store-country');
  if (!region.options.length)
    for (const [code, label] of Object.entries(countries)) region.add(new Option(label, code));
  region.value = state.settings.storeCountry || 'US';
  document.querySelectorAll('[data-store-platform]').forEach(button => {
    const selected = storeProvider === button.dataset.storePlatform;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', selected);
  });
}
async function searchCatalog(append = false) {
  const current = query.trim(),
    country = state.settings.storeCountry || 'US',
    sequence = ++searchSequence;
  clearTimeout(searchTimer);
  if (page !== 'store' || !current) {
    searchState = { items: [], providers: {}, loading: false, query: '', start: 0 };
    render();
    return;
  }
  const start = append ? searchState.start + 24 : 0;
  const previous = append ? searchState.items : [];
  searchState = {
    items: previous,
    providers: append ? searchState.providers : {},
    loading: true,
    query: current,
    start,
  };
  render();
  try {
    if (!api) throw Error(t('Живой поиск доступен в приложении Nexus.'));
    const result = await call('searchCatalog', { query: current, country, start });
    if (sequence !== searchSequence || query.trim() !== current || page !== 'store') return;
    const merged = new Map(previous.map(g => [g.id, g]));
    for (const g of result.items) {
      const old = merged.get(g.id);
      merged.set(
        g.id,
        old
          ? {
              ...old,
              ...g,
              storeOffers: [
                ...new Map(
                  [...(old.storeOffers || []), ...(g.storeOffers || [])].map(o => [o.provider + o.appId, o])
                ).values(),
              ],
            }
          : g
      );
    }
    searchState = { ...result, items: [...merged.values()], loading: false };
  } catch (e) {
    if (sequence !== searchSequence) return;
    searchState = { ...searchState, loading: false, error: e.message };
  }
  render();
}
function notice() {
  return demo
    ? `<div class="notice warning">${t('Демонстрационный режим: игры, лицензии и история условные. Запуск и покупка отключены.')} <button class="ghost" id="exit-demo">${t('Вернуться к моей библиотеке')}</button></div>`
    : '';
}
function storePool() {
  const home = homeState.get(state.settings.storeCountry || 'US');
  return api?.homeCatalog && !demo
    ? (home?.items || []).map(g => game(g.id) || g)
    : state.catalog.slice(0, 8).map(g => game(g.id) || g);
}
async function requestHome(force = false) {
  if (!api?.homeCatalog || demo) return;
  const country = state.settings.storeCountry || 'US',
    old = homeState.get(country);
  if (!force && old && (old.loading || Date.now() - old.checkedAt < 300000)) return;
  homeState.set(country, { ...old, loading: true });
  if (page === 'store' && !query.trim()) render();
  try {
    const result = await call('homeCatalog', { country, force });
    homeState.set(country, { ...result, checkedAt: result?.checkedAt || Date.now(), loading: false });
    if (result.free) state.free = result.free;
  } catch (e) {
    homeState.set(country, {
      items: old?.items || [],
      promotions: old?.promotions || [],
      error: e.message,
      checkedAt: Date.now(),
      loading: false,
    });
  }
  if (page === 'store' && country === (state.settings.storeCountry || 'US') && !query.trim()) render();
}
function storePlatform(items) {
  return storeProvider === 'all'
    ? items
    : items.filter(g => priceOffers(g).some(o => o.provider === storeProvider));
}
// A question from the main process (ctx.ask in main.cjs): the app's own dialog
// instead of a white system box. The chosen button's index goes back.
function askDialog({
  id,
  title,
  message,
  detail,
  buttons = [],
  defaultId = 0,
  cancelId = buttons.length - 1,
}) {
  const d = document.createElement('dialog');
  d.className = 'nx-dialog ask-dialog';
  const many = buttons.length > 3;
  const list = buttons
    .map(
      (b, i) =>
        `<button type="button" data-ask="${i}" class="${i === defaultId ? 'primary' : 'secondary'}">${esc(b)}</button>`
    )
    .join('');
  d.innerHTML = `<form method="dialog">${title ? `<small class="ask-title">${esc(title)}</small>` : ''}<h2>${esc(message || '')}</h2>${
    detail
      ? String(detail)
          .split(/\n{2,}/)
          .map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
          .join('')
      : ''
  }<div class="${many ? 'ask-choices' : 'nx-dialog-actions'}">${list}</div></form>`;
  document.body.append(d);
  let answered = false;
  const answer = i => {
    if (answered) return;
    answered = true;
    call('askAnswer', { id, response: i }).catch(() => {});
    d.close();
  };
  d.addEventListener('click', e => {
    const b = e.target.closest('[data-ask]');
    if (b) answer(Number(b.dataset.ask));
    else if (e.target === d) answer(cancelId);
  });
  d.addEventListener('cancel', e => {
    e.preventDefault();
    answer(cancelId);
  });
  d.addEventListener('close', () => d.remove());
  d.showModal();
  d.querySelector(`[data-ask="${defaultId}"]`)?.focus();
}
