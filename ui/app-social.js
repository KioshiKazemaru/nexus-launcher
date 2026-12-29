// Nexus window, part 4 of 6: like the Steam client — download graph, launch
// options, news, Workshop, friends' activity, profile, status and overlay settings.
// The parts are classic scripts loaded in order by index.html and share one
// global scope (see eslint.config.cjs); app-boot.js starts the window.

// ---- download graph (network and disk), like Steam's downloads page ----------------
const SPEED_WINDOW = 5 * 60 * 1000;
const speedHistory = []; // { t, net, disk }
function recordSpeed() {
  const list = Object.values(state.progress || {});
  const now = Date.now();
  const active = list.filter(p => p.speed > 0 || p.diskSpeed > 0);
  if (!active.length && !speedHistory.length) return;
  const net = active.reduce((n, p) => n + (p.speed || 0), 0);
  const disk = active.reduce((n, p) => n + (p.diskSpeed ?? p.speed ?? 0), 0);
  const last = speedHistory[speedHistory.length - 1];
  if (last && now - last.t < 900) {
    last.net = net;
    last.disk = disk;
  } else speedHistory.push({ t: now, net, disk });
  while (speedHistory.length && now - speedHistory[0].t > SPEED_WINDOW) speedHistory.shift();
}
function speedGraph() {
  if (speedHistory.length < 2 || !Object.keys(state.progress || {}).length) return '';
  const w = 800,
    h = 120,
    now = Date.now();
  const max = Math.max(1, ...speedHistory.map(s => Math.max(s.net, s.disk)));
  const x = t => (w * (1 - (now - t) / SPEED_WINDOW)).toFixed(1);
  const y = v => (h - 4 - (h - 12) * (v / max)).toFixed(1);
  const line = key => speedHistory.map(s => `${x(s.t)},${y(s[key])}`).join(' ');
  const area = `${x(speedHistory[0].t)},${h} ${line('net')} ${x(speedHistory[speedHistory.length - 1].t)},${h}`;
  const peak = Math.max(...speedHistory.map(s => s.net));
  const cur = speedHistory[speedHistory.length - 1];
  return `<section class="speed-graph" aria-label="${t('График скорости загрузки')}"><div class="speed-legend"><span><i class="net"></i>${t('Сеть')} <b>${t('{0}/с', [bytesText(cur.net)])}</b></span><span><i class="disk"></i>${t('Диск')} <b>${t('{0}/с', [bytesText(cur.disk)])}</b></span><span>${t('Пик')} <b>${t('{0}/с', [bytesText(peak)])}</b></span><span class="speed-span">${t('последние 5 мин.')}</span></div><div class="speed-plot" data-now="${now}"><svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${t('Скорость сети и записи на диск')}"><polygon class="net-area" points="${area}"/><polyline class="net" points="${line('net')}"/><polyline class="disk" points="${line('disk')}"/></svg><span class="speed-mark" hidden></span><div class="speed-tip" hidden></div></div></section>`;
}
// The speed at the moment under the mouse. The graph is drawn anew with every update of
// the progress: the place of the mouse is remembered and shown again (showSpeedAt).
let speedMouseX = null;
function showSpeedAt() {
  const plot = $('.speed-plot');
  if (!plot) return;
  const mark = plot.querySelector('.speed-mark');
  const tip = plot.querySelector('.speed-tip');
  const box = plot.getBoundingClientRect();
  const at = Number(plot.dataset.now) - SPEED_WINDOW * (1 - (speedMouseX - box.left) / box.width);
  const near =
    speedMouseX === null
      ? null
      : speedHistory.reduce((a, b) => (Math.abs(b.t - at) < Math.abs(a.t - at) ? b : a), speedHistory[0]);
  // Nothing was downloaded at that time.
  const found = !!near && Math.abs(near.t - at) < 15000;
  mark.hidden = tip.hidden = !found;
  if (!found) return;
  const x = Math.min(box.width, box.width * (1 - (Number(plot.dataset.now) - near.t) / SPEED_WINDOW));
  mark.style.left = x + 'px';
  const time = new Date(near.t).toLocaleTimeString(I18N.locale());
  tip.innerHTML = `<small>${esc(time)}</small><span>${t('Сеть')} <b>${t('{0}/с', [bytesText(near.net)])}</b></span><span>${t('Диск')} <b>${t('{0}/с', [bytesText(near.disk)])}</b></span>`;
  // On the side of the line where there is room.
  tip.style.left = (x > tip.offsetWidth + 10 ? x - tip.offsetWidth - 10 : x + 10) + 'px';
}
document.addEventListener('mousemove', e => {
  const over = !!e.target.closest?.('.speed-plot');
  if (!over && speedMouseX === null) return;
  speedMouseX = over ? e.clientX : null;
  showSpeedAt();
});
document.documentElement.addEventListener('mouseleave', () => {
  speedMouseX = null;
  showSpeedAt();
});

// ---- game page: launch options, news, Workshop ------------------------------------------
function launchOptionsBox(g) {
  if (demo || !g.offers?.length) return '';
  const value = state.settings.launchOptions?.[g.id] || '';
  const steam = g.offers.some(o => o.provider === 'steam');
  return `<h2>${t('ПАРАМЕТРЫ ЗАПУСКА')}</h2><form id="launch-options-form" class="inline-form" data-game="${esc(g.id)}"><input id="launch-options" maxlength="500" placeholder="${t('например: -novid -fullscreen')}" value="${esc(value)}" aria-label="${t('Параметры запуска')}"><button class="secondary" type="submit">${t('Сохранить')}</button></form><p class="hint">${t('Передаются игре при запуске из Nexus{0}. Пусто — без параметров.', [steam ? t('; Steam может спросить подтверждение при первом запуске с ними') : ''])}</p>`;
}
const newsState = new Map(); // game id → { loading } | { available, items } | { error }
async function requestNews(id) {
  if (!api?.gameNews || demo) return;
  const known = newsState.get(id);
  // A failed load (network, Steam's rate limit) is tried again after a minute, not never.
  if (known && !(known.error && Date.now() - known.at > 60000)) return;
  newsState.set(id, { loading: true });
  try {
    newsState.set(id, await call('gameNews', id));
  } catch (e) {
    newsState.set(id, { error: e.message, at: Date.now() });
  }
  if (librarySelection === id) render();
}
function newsDate(t) {
  return new Date(t).toLocaleDateString(I18N.locale(), { day: 'numeric', month: 'long', year: 'numeric' });
}
// A post without its own picture shows the game's Steam header.
function newsImage(x) {
  return (
    safeImage(x.image) || (/^\d+$/.test(String(x.appId || '')) ? `nexus-art://steam/${x.appId}/header` : '')
  );
}
function newsItem(x, withGame = false) {
  const img = newsImage(x);
  return `<article class="news-item ${x.patch ? 'patch' : ''}">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<div><small>${x.patch ? `<b class="news-tag">${t('ОБНОВЛЕНИЕ')}</b> ` : ''}${withGame && x.game ? `<button class="link" data-detail="${esc(x.gameId)}">${esc(x.game)}</button> · ` : ''}${esc(newsDate(x.date))}</small><h3>${esc(x.title)}</h3><p>${esc(x.text)}</p><button class="link" data-news-open="${esc(x.id)}" data-news-url="${esc(x.url)}">${t('Читать полностью')}</button></div></article>`;
}
function newsBox(g) {
  if (demo) return '';
  requestNews(g.id);
  const n = newsState.get(g.id);
  if (!n || n.loading)
    return `<h2>${t('НОВОСТИ')}</h2><div class="library-activity-box"><p class="hint">${t('Загружаем…')}</p></div>`;
  if (n.error)
    return `<h2>${t('НОВОСТИ')}</h2><div class="library-activity-box"><p class="watch-error">${esc(n.error)}</p></div>`;
  if (!n.available || !Array.isArray(n.items))
    return n.reason
      ? `<h2>${t('НОВОСТИ И ОБНОВЛЕНИЯ')}</h2><div class="library-activity-box"><p class="hint">${esc(n.reason)}</p></div>`
      : '';
  return `<h2>${t('НОВОСТИ И ОБНОВЛЕНИЯ')}</h2><div class="news-list">${
    n.items.length
      ? n.items
          .slice(0, 6)
          .map(x => newsItem(x))
          .join('')
      : `<p class="hint">${t('Новостей пока нет.')}</p>`
  }</div>`;
}
const workshopState = new Map();
async function requestWorkshop(id) {
  if (!api?.workshop || demo || workshopState.has(id)) return;
  workshopState.set(id, { loading: true });
  try {
    workshopState.set(id, await call('workshop', id));
  } catch (e) {
    workshopState.set(id, { error: e.message });
  }
  if (librarySelection === id) render();
}
function workshopBox(g) {
  if (demo || !g.offers?.some(o => o.provider === 'steam')) return '';
  requestWorkshop(g.id);
  const w = workshopState.get(g.id);
  if (!w || w.loading) return '';
  if (w.error)
    return `<h2>${t('МАСТЕРСКАЯ')}</h2><div class="library-activity-box"><p class="watch-error">${esc(w.error)}</p></div>`;
  if (!w.available || !Array.isArray(w.items))
    return `<h2>${t('МАСТЕРСКАЯ')}</h2><div class="library-activity-box"><p class="hint">${esc(w.reason)}</p></div>`;
  const head = `<div class="workshop-head"><span>${w.total ? `${w.total} ${plural(w.total, 'предмет', 'предмета', 'предметов')} · ${bytesText(w.size)}` : t('Подписок нет')}${w.needsUpdate ? ' · ' + t('Steam обновит при запуске') : ''}</span><span><button class="secondary" data-workshop-app="${esc(w.appId)}">${t('Мастерская')} ↗</button>${w.total ? `<button class="secondary" data-workshop-folder="${esc(w.folder)}" title="${t('Открыть папку')}">📁</button>` : ''}</span></div>`;
  return `<h2>${t('МАСТЕРСКАЯ')}</h2><div class="library-activity-box workshop">${head}${w.items
    .slice(0, 12)
    .map(
      x =>
        `<button class="workshop-item" data-workshop-item="${esc(x.id)}" title="${t('Открыть страницу предмета')}">${safeImage(x.preview) ? `<img src="${esc(safeImage(x.preview))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="workshop-noimg">◫</span>'}<span><strong>${esc(x.title || t('Предмет') + ' ' + x.id)}</strong><small>${bytesText(x.size)}${x.updated ? ' · ' + new Date(x.updated).toLocaleDateString(I18N.locale()) : ''}</small></span></button>`
    )
    .join(
      ''
    )}${w.items.length > 12 ? `<p class="hint">${t('Показаны 12 из {0}. Остальные — на странице Мастерской.', [w.total])}</p>` : ''}</div>`;
}

// ---- pages: friends' activity, news, profile -------------------------------------------
let activityState = { loading: false, list: null, error: '' };
async function loadActivity() {
  if (!api?.activity || demo || activityState.loading) return;
  activityState = { ...activityState, loading: true };
  try {
    const list = await call('activity');
    activityState = { loading: false, list: Array.isArray(list) ? list : [], error: '' };
  } catch (e) {
    activityState = { loading: false, list: activityState.list || [], error: e.message };
  }
  if (page === 'activity') render();
}
// «⚙ Настройки» of the page, like Steam's friends settings.
let activitySettingsOpen = false;
function activitySettings() {
  if (!activitySettingsOpen || demo) return '';
  const days = Number(state.settings.activityDays) || 7;
  const options = [
    [1, t('1 день')],
    [3, t('3 дня')],
    [7, t('неделю')],
    [30, t('30 дней')],
  ]
    .map(([v, n]) => `<option value="${v}" ${days === v ? 'selected' : ''}>${n}</option>`)
    .join('');
  const off = state.settings.activityRecord === false;
  return `<section class="settings-card activity-settings"><h3>${t('Настройки активности')}</h3>${presenceCheck('activityRecord', t('Записывать активность друзей'))}<div class="activity-types ${off ? 'disabled' : ''}"><p class="hint">${t('Что записывать:')}</p>${presenceCheck('activityOnline', t('Друг зашёл в сеть'))}${presenceCheck('activityGame', t('Друг начал играть'))}${presenceCheck('activityStop', t('Друг закончил играть'))}<label class="field">${t('Хранить')} <select id="activity-days">${options}</select></label></div><h3>${t('Уведомления')}</h3>${presenceCheck('notifyFriendGame', t('Когда друг начинает играть'))}${presenceCheck('notifyFriendOnline', t('Когда друг заходит в сеть'), false)}<div class="activity-settings-buttons"><button class="secondary" id="activity-clear">${t('Очистить записанную активность')}</button></div><p class="hint">${t('Записи хранятся только на этом компьютере. Статус «Не подключаться» выключает и запись, и уведомления.')}</p></section>`;
}
const ACTIVITY_VERBS = {
  online: t('теперь в сети'),
  game: t('начал(а) играть в'),
  stop: t('закончил(а) играть в'),
};
function activityDay(ts) {
  const d = new Date(ts),
    today = new Date();
  const days = Math.round((new Date(today.toDateString()) - new Date(d.toDateString())) / 86400000);
  return days === 0
    ? t('Сегодня')
    : days === 1
      ? t('Вчера')
      : d.toLocaleDateString(I18N.locale(), { day: 'numeric', month: 'long' });
}
function activityPage() {
  if (!activityState.list && !activityState.loading) loadActivity();
  const list = (activityState.list || []).filter(
    x => !query || (x.name + ' ' + (x.game || '')).toLowerCase().includes(query.toLowerCase())
  );
  let day = '';
  const rows = list
    .map(x => {
      const d = activityDay(x.at);
      const head = d !== day ? `<h2 class="activity-day">${esc((day = d))}</h2>` : '';
      const lib = x.appId
        ? activeGames().find(g =>
            g.offers?.some(o => o.provider === 'steam' && String(o.appId) === String(x.appId))
          )
        : null;
      const avatar = safeImage(x.avatar);
      return `${head}<div class="activity-item ${esc(x.type)}"><span class="profile-avatar">${avatar ? `<img src="${esc(avatar)}" alt="" referrerpolicy="no-referrer">` : esc((x.name || '?').slice(0, 1))}</span><div><p><strong>${esc(x.name)}</strong> ${esc(ACTIVITY_VERBS[x.type] || '')}${x.type !== 'online' ? ` <b>${lib ? `<button class="link" data-detail="${esc(lib.id)}">${esc(x.game || lib.name)}</button>` : esc(x.game || t('игру'))}</b>` : ''}</p><small>${new Date(x.at).toLocaleTimeString(I18N.locale(), { hour: '2-digit', minute: '2-digit' })} · ${x.provider === 'steam' ? 'Steam' : 'Epic Games'}</small></div>${x.provider === 'steam' ? `<button class="secondary" data-activity-chat="${esc(x.conv)}">${t('Написать')}</button>` : ''}</div>`;
    })
    .join('');
  const days =
    { 1: t('день'), 3: t('3 дня'), 7: t('неделю'), 30: t('30 дней') }[
      Number(state.settings.activityDays) || 7
    ] || t('неделю');
  return `${notice()}<div class="section-head"><h1>${t('Активность друзей')}</h1><span class="section-buttons"><button class="secondary" id="activity-settings-toggle" aria-expanded="${activitySettingsOpen}">⚙ ${t('Настройки')}</button><button class="secondary" id="activity-refresh">↻ ${t('Обновить')}</button></span></div><p class="subheading">${state.settings.activityRecord === false ? t('Запись активности выключена в настройках.') : t('Кто из друзей Steam и Epic Games заходил в сеть и во что играл. Nexus записывает это, пока он запущен (в том числе в трее); записи хранятся {0}.', [days])}</p>${activitySettings()}${activityState.error ? `<p class="watch-error">${esc(activityState.error)}</p>` : ''}${
    rows ||
    `<div class="empty"><h2>${activityState.loading ? t('Загружаем…') : t('Пока ничего не произошло')}</h2><p>${t('Статус «Не подключаться» в настройках отключает отслеживание.')}</p></div>`
  }`;
}
let newsFeedState = { loading: false, list: null, error: '', at: 0 };
async function loadNewsFeed(force = false) {
  if (!api?.newsFeed || demo || newsFeedState.loading) return;
  if (!force && newsFeedState.list && Date.now() - newsFeedState.at < 30 * 60 * 1000) return;
  newsFeedState = { ...newsFeedState, loading: true };
  try {
    const list = await call('newsFeed');
    newsFeedState = { loading: false, list: Array.isArray(list) ? list : [], error: '', at: Date.now() };
  } catch (e) {
    newsFeedState = { loading: false, list: newsFeedState.list || [], error: e.message, at: Date.now() };
  }
  if (page === 'news' || page === 'library') render();
}
function newsPage() {
  loadNewsFeed();
  const list = (newsFeedState.list || []).filter(
    x => !query || (x.title + ' ' + x.game).toLowerCase().includes(query.toLowerCase())
  );
  return `${notice()}<div class="section-head"><h1>${t('Новости ваших игр')}</h1><button class="secondary" id="news-refresh">↻ ${t('Обновить')}</button></div><p class="subheading">${t('Обновления и новости недавно запущенных и установленных игр за последние два месяца (из Steam).')}</p>${newsFeedState.error ? `<p class="watch-error">${esc(newsFeedState.error)}</p>` : ''}${
    list.length
      ? `<div class="news-list wide">${list.map(x => newsItem(x, true)).join('')}</div>`
      : `<div class="empty"><h2>${newsFeedState.loading || !newsFeedState.list ? t('Загружаем новости…') : t('Новостей нет')}</h2></div>`
  }`;
}
// "Что нового" on the library page: the newest posts as a shelf.
function newsShelf() {
  if (demo || !api?.newsFeed) return '';
  loadNewsFeed();
  // Four in view, more by ‹ › (the shelves of the store, app-store.js).
  const list = (newsFeedState.list || []).slice(0, 20);
  if (!list.length) return '';
  return `<div class="shelf-title"><h2>${t('Что нового')}</h2><button class="link" data-page="news">${t('Все новости')} →</button></div><div class="news-shelf news-rail" data-rail-key="news">${list
    .map(
      x =>
        `<button class="news-card" data-news-open="${esc(x.id)}" data-news-url="${esc(x.url)}">${newsImage(x) ? `<img src="${esc(newsImage(x))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="news-card-game">${esc(x.game)}</span>`}<small>${x.patch ? `<b class="news-tag">${t('ОБНОВЛЕНИЕ')}</b> ` : ''}${esc(x.game)} · ${esc(new Date(x.date).toLocaleDateString(I18N.locale(), { day: 'numeric', month: 'short' }))}</small><strong>${esc(x.title)}</strong></button>`
    )
    .join('')}</div>`;
}
// ---- the news window over the page, like the one of Steam's library ----------------------
const NEWS_KINDS = {
  news: t('НОВОСТЬ'),
  patch: t('НЕБОЛЬШОЕ ОБНОВЛЕНИЕ'),
  update: t('ОБНОВЛЕНИЕ'),
  major: t('КРУПНОЕ ОБНОВЛЕНИЕ'),
  dlc: t('ДОПОЛНЕНИЕ'),
  sale: t('СКИДКИ'),
};
let newsOpen = { list: [], index: 0 };
// The posts the opened one stands among: the shelf and the news page, or the game's page.
function newsAround(id) {
  const lists = [newsState.get(librarySelection)?.items, newsFeedState.list].filter(Array.isArray);
  if (page !== 'library' || !librarySelection) lists.reverse();
  return lists.find(l => l.some(x => x.id === id)) || [];
}
const closeNews = () => $('#news-view')?.open && $('#news-view').close();
// It covers the page only, as in Steam: the menu, the list of games and the footer stay in use.
function placeNews() {
  const dlg = $('#news-view');
  if (!dlg?.open) return;
  const r = $('#main').getBoundingClientRect();
  for (const [name, v] of Object.entries({ left: r.left, top: r.top, width: r.width, height: r.height }))
    dlg.style[name] = v + 'px';
}
function newsKey(e) {
  if (!$('#news-view')?.open || document.querySelector('dialog:modal')) return;
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    closeNews();
  } else if (step && !e.target.closest?.('input, textarea, select, video')) newsStep(step);
}
function newsDialog() {
  let dlg = $('#news-view');
  if (dlg) return dlg;
  dlg = document.createElement('dialog');
  dlg.id = 'news-view';
  dlg.className = 'news-view';
  dlg.addEventListener('click', newsClick);
  // A closed post must not go on playing its video unseen.
  dlg.addEventListener('close', () => (dlg.innerHTML = ''));
  // A game without the art of its page: the post begins with its title.
  dlg.addEventListener('error', e => e.target.matches?.('.news-post-header') && e.target.remove(), true);
  document.addEventListener('keydown', newsKey, true);
  document.addEventListener('pointerdown', e => dlg.contains(e.target) || closeNews(), true);
  new ResizeObserver(placeNews).observe($('#main'));
  document.body.append(dlg);
  return dlg;
}
function openNews(id) {
  const list = newsAround(id);
  if (!list.length) return;
  hideHover();
  hideLibraryHover();
  newsOpen = { list, index: list.findIndex(x => x.id === id) };
  const dlg = newsDialog();
  drawNews();
  if (!dlg.open) dlg.show();
  placeNews();
  dlg.querySelector('.news-view-scroll').focus();
}
function newsPost(x) {
  // Without a banner of its own, the wide art of the game: a card's picture would be cut.
  const header = safeImage(x.header) || `nexus-art://steam/${Number(x.appId)}/hero`;
  const year = new Date(x.date).getFullYear() !== new Date().getFullYear();
  const date = new Date(x.date).toLocaleDateString(I18N.locale(), {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    ...(year ? { year: 'numeric' } : {}),
  });
  return `<article class="news-post"><img class="news-post-back" src="${esc(header)}" alt="" referrerpolicy="no-referrer"><img class="news-post-header" src="${esc(header)}" alt="" referrerpolicy="no-referrer"><div class="news-post-head"><small><b>${NEWS_KINDS[x.kind] || NEWS_KINDS.news}</b> ${t('ОПУБЛИКОВАНО')} <span>${esc(date)}</span></small><h1>${esc(x.title)}</h1>${x.subtitle ? `<p>${esc(x.subtitle)}</p>` : ''}</div><div class="news-post-body">${SteamNews.toHtml(x.body, { video: t('Смотреть видео на YouTube') })}</div><div class="news-post-foot"><button type="button" class="link" data-news-link="${esc(x.url)}">${t('Открыть на сайте Steam')}</button></div></article>`;
}
function drawNews() {
  const { list, index } = newsOpen;
  const x = list[index];
  const gameId = x.gameId || librarySelection || '';
  const name = x.game || activeGames().find(g => g.id === gameId)?.name || '';
  const side = (step, label, sign, off) =>
    `<button type="button" data-news-step="${step}" ${off ? 'disabled' : ''} aria-label="${label}" title="${label}">${sign}</button>`;
  $('#news-view').innerHTML =
    `<div class="news-view-scroll" tabindex="-1"><div class="news-view-row">${newsPost(x)}<div class="news-view-side"><button type="button" class="news-view-close" data-news-close aria-label="${t('Закрыть')}" title="${t('Закрыть')}">✕</button>${side(-1, t('Предыдущая новость'), '▲', index === 0)}${side(1, t('Следующая новость'), '▼', index === list.length - 1)}${gameId ? `<button type="button" class="news-view-game" data-news-game="${esc(gameId)}" aria-label="${esc(name)}" title="${esc(name)}"><img src="nexus-art://steam/${Number(x.appId)}/header" alt=""></button>` : ''}</div></div></div>`;
}
function newsStep(step) {
  const next = newsOpen.index + step;
  if (!newsOpen.list[next]) return;
  newsOpen.index = next;
  drawNews();
  $('#news-view .news-view-scroll').focus();
}
function newsClick(e) {
  const dlg = $('#news-view');
  const el = e.target.closest('button');
  // Beside the post: closes, as in Steam.
  if (!el) return e.target.closest('.news-post') ? undefined : dlg.close();
  const { newsStep: step, newsLink, newsGame, newsClose } = el.dataset;
  if (step) return newsStep(Number(step));
  if (newsClose === undefined && !newsLink && !newsGame) return;
  closeNews();
  if (newsLink) run(() => call('openLink', newsLink));
  else if (newsGame) showDetail(newsGame, true);
}
document.addEventListener('click', e => {
  const el = e.target.closest?.('[data-news-open]');
  if (el) openNews(el.dataset.newsOpen);
});
// The profile is loaded for a set of connected accounts (accounts): when the set changes
// (a sign-in that finished after the profile was opened, a new account) it loads again.
let profileState = { loading: false, data: null, error: '', accounts: '' };
function connectedAccountKeys() {
  return (state?.accountList || [])
    .filter(a => a.status === 'connected')
    .map(a => a.key)
    .sort()
    .join(',');
}
async function loadProfile(force = false) {
  if (!api?.profile || demo || profileState.loading) return;
  const accounts = connectedAccountKeys();
  profileState = { ...profileState, loading: true, accounts };
  if (page === 'profile') render();
  try {
    const data = await call('profile', { force });
    profileState = data?.stats
      ? { loading: false, data, error: '', accounts }
      : { loading: false, data: null, error: t('Профиль недоступен'), accounts };
  } catch (e) {
    profileState = { loading: false, data: profileState.data, error: e.message, accounts };
  }
  if (page === 'profile') render();
}
// After a state update: the profile of other accounts than the shown one is reloaded.
function refreshProfileIfAccountsChanged() {
  if (page !== 'profile' || profileState.loading || (!profileState.data && !profileState.error)) return;
  if (profileState.accounts !== connectedAccountKeys()) loadProfile(true);
}
// ---- building blocks of the Steam-style profile pages (mine, Epic, a friend's) ------
// Hours from minutes: one decimal under ten hours.
function spHours(m) {
  return (m / 60).toLocaleString(I18N.locale(), { maximumFractionDigits: m < 600 ? 1 : 0 });
}
// The page with its Steam background; the header and the body go inside.
function spShell(cls, bg, inner) {
  const classes = ['sp', cls, bg ? 'has-bg' : ''].filter(Boolean).join(' ');
  const style = bg ? ` style="--sp-bg:url('${esc(bg)}')"` : '';
  return `<div class="${classes}"${style}><div class="sp-inner">${inner}</div></div>`;
}
function spHeader(avatarClass, avatar, identity, side) {
  return `<header class="sp-header"><div class="sp-avatar ${avatarClass}">${avatar}</div><div class="sp-id">${identity}</div><div class="sp-side">${side}</div></header>`;
}
// The two columns; `after` (the comments) follows them under the whole width.
function spBody(main, right, after = '') {
  return `<div class="sp-body"><div class="sp-main">${main}</div><aside class="sp-right">${right}</aside></div>${after}`;
}
function spPanel(title, body, extra = '') {
  return `<section class="sp-panel"><div class="sp-panel-head"><span>${title}</span>${extra}</div>${body}</section>`;
}
// A line of the right column; a button when it opens a list.
function spStat(label, value, attrs = '') {
  if (value === null || value === undefined || value === '') return '';
  const name = attrs ? `<button class="sp-stat-link" ${attrs}>${label}</button>` : `<span>${label}</span>`;
  return `<div class="sp-stat">${name}<b>${value}</b></div>`;
}
function spAvatar(src, name) {
  return src
    ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer">`
    : `<b>${esc((name || '?').slice(0, 1).toUpperCase())}</b>`;
}
function spFrame(src) {
  return safeImage(src)
    ? `<img class="sp-frame" src="${esc(safeImage(src))}" alt="" referrerpolicy="no-referrer">`
    : '';
}
function spRealLine(realName, location) {
  const line = [realName, location].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ');
  return line ? `<p class="sp-real">${line}</p>` : '';
}
// A Steam game: its page in Nexus when the game is in the library, the Steam store otherwise.
function spOpen(g) {
  return g.gameId
    ? `data-detail="${esc(g.gameId)}"`
    : `data-open-link="https://store.steampowered.com/app/${esc(g.appId)}/"`;
}
// The library art first; the store image (hashed paths of new games) when that is missing.
function spCover(appId, image, caption = '') {
  const fallback = safeImage(image) ? `data-fallback="${esc(safeImage(image))}"` : '';
  const time = caption ? `<span class="sp-game-time">${caption}</span>` : '';
  return `<span class="friend-game-art"><img src="nexus-art://steam/${encodeURIComponent(appId)}/header" ${fallback} alt="" loading="lazy">${time}</span>`;
}
// A Steam game tile of «Недавняя активность».
function spGameTile(x, caption) {
  return `<button class="sp-game" ${spOpen(x)} title="${esc(x.name)}">${spCover(x.appId, x.image, caption)}<span class="sp-game-name">${esc(x.name)}</span></button>`;
}
// «Больше всего времени»: bars against the first game.
function spTopRows(list, attrs, name, hours = spHours) {
  return list
    .map((x, i) => {
      const w = Math.max(2, Math.round((x.minutes / list[0].minutes) * 100));
      return `<button class="top-game" ${attrs(x)}><span class="top-rank">${i + 1}</span><span class="top-name">${esc(name(x))}</span><span class="top-bar"><i style="width:${w}%"></i></span><b>${t('{0} ч', [hours(x.minutes)])}</b></button>`;
    })
    .join('');
}
function spAchievements(list, empty) {
  if (!list.length) return `<p class="hint">${empty}</p>`;
  const row = x => {
    const icon = safeImage(x.icon)
      ? `<img src="${esc(safeImage(x.icon))}" alt="" loading="lazy" referrerpolicy="no-referrer">`
      : '<span class="achievement-icon"></span>';
    return `<li class="done">${icon}<span><strong>${esc(x.name)}</strong><small>${esc(x.game)} · ${new Date(x.at).toLocaleDateString(I18N.locale())}</small></span></li>`;
  };
  return `<div class="achievements"><ul>${list.map(row).join('')}</ul></div>`;
}
// My status: in game when Nexus runs one, otherwise the status set for friends.
function spPresence(status, runningId, ingameText) {
  if (runningId) return { status: 'ingame', text: ingameText };
  const text = {
    online: t('В сети'),
    away: t('Нет на месте'),
    invisible: t('Невидимка'),
    offline: t('Не в сети'),
  };
  return {
    status: status === 'away' ? 'away' : status === 'online' ? 'online' : 'offline',
    text: text[status] || t('В сети'),
  };
}
function spStatusBox(presence) {
  return `<div class="sp-status ${esc(presence.status)}"><strong>${esc(presence.text)}</strong></div>`;
}
function spRefreshButton() {
  return `<button class="secondary" id="profile-refresh" title="${t('Обновить')}" ${profileState.loading ? 'disabled' : ''}>↻</button>`;
}
// "Профиль" laid out like my Steam profile page: the Steam background, frame and
// «О себе» on top, Nexus statistics of every store below.
// acc: one of d.steamProfiles (a tab per Steam account); its stats, when there are
// several Steam accounts, are that account's own.
function myProfilePage(d, acc) {
  const sp = acc?.page || d.steamProfile;
  const steam =
    d.accounts.find(a => a.provider === 'steam' && acc && a.id === acc.id) ||
    d.accounts.find(a => a.provider === 'steam') ||
    {};
  const id = sp.id || steam.id;
  if (acc?.stats) d = { ...d, stats: acc.stats, achievements: acc.achievements || [], steamId: acc.id };
  const runningId = Object.keys(state.running || {})[0];
  const runningName = runningId ? game(runningId)?.name || '' : '';
  const presence = spPresence(d.status, runningId, t('В игре') + (runningName ? ': ' + runningName : ''));
  return spShell(
    'my-profile',
    safeImage(sp.background),
    myProfileHeader(sp, steam, id, presence) +
      spBody(myProfileMain(d, sp), myProfileSide(d, sp, steam, id, presence), commentsBox(id))
  );
}
function myProfileHeader(sp, steam, id, presence) {
  const avatar = spAvatar(safeImage(sp.avatar) || safeImage(steam.avatar), sp.name || steam.name);
  const summary = sp.summary
    ? `<p class="sp-summary">${esc(sp.summary)}</p>`
    : `<p class="sp-summary hint">${t('«О себе» пусто — заполните его в Steam.')}</p>`;
  const level = sp.level ?? steam.level;
  const xpLine =
    steam.xp !== undefined
      ? `<p class="sp-xp">${steam.xp.toLocaleString(I18N.locale())} XP${steam.xpNeeded ? ` · ${t('до следующего уровня {0} XP', [steam.xpNeeded.toLocaleString(I18N.locale())])}` : ''}</p>`
      : '';
  const levelBox =
    level !== null && level !== undefined
      ? `<div class="sp-level">${t('Уровень')} <span class="steam-level">${level}</span></div>${xpLine}`
      : '';
  const links = id
    ? `<button class="primary" data-open-link="https://steamcommunity.com/profiles/${esc(id)}/edit/info">${t('Редактировать профиль')} ↗</button><button class="secondary" data-open-link="https://steamcommunity.com/profiles/${esc(id)}/">${t('Открыть в Steam')} ↗</button>`
    : '';
  return spHeader(
    esc(presence.status),
    avatar + spFrame(sp.frame),
    `<h1>${esc(sp.name || steam.name || t('Мой профиль'))}</h1>${spRealLine(sp.realName, sp.location)}${summary}`,
    `${levelBox}<div class="sp-actions">${links}${spRefreshButton()}</div>`
  );
}
function myProfileMain(d, sp) {
  const s = d.stats;
  // Steam's "Недавняя активность" (two weeks), as on the Steam page.
  const recentList = sp.recent || [];
  const recentMinutes = recentList.reduce((n, x) => n + (x.minutes2w || 0), 0);
  const recent = recentList.length
    ? `<div class="sp-games">${recentList
        .map(x =>
          spGameTile(
            x,
            `<b>${t('{0} ч', [spHours(x.minutes2w || 0)])}</b> ${t('за 2 недели')}<br>${t('{0} ч всего', [spHours(x.minutes)])}`
          )
        )
        .join('')}</div>`
    : `<p class="hint">${t('За последние две недели игр в Steam не было.')}</p>`;
  // Most played across every store (Nexus counts Steam, Epic and its own launches).
  const top = s.top.length
    ? `<div class="top-games">${spTopRows(
        s.top,
        g => `data-detail="${esc(g.id)}"`,
        g => game(g.id)?.name || g.name
      )}</div>`
    : `<p class="hint">${t('Время в играх появится после синхронизации аккаунтов.')}</p>`;
  return (
    spPanel(
      t('Недавняя активность'),
      recent,
      recentMinutes ? `<small>${t('{0} ч за последние 2 недели', [spHours(recentMinutes)])}</small>` : ''
    ) +
    spPanel(
      t('Больше всего времени'),
      top,
      `<small>${d.steamId ? 'Steam' : t('Steam, Epic Games и Nexus')}</small>`
    ) +
    spPanel(
      t('Последние достижения'),
      spAchievements(
        d.achievements,
        t('Достижения появятся здесь после того, как вы откроете страницы игр Steam.')
      )
    )
  );
}
// «12 игр · из семьи: 30» (Steam Families games are counted apart from the account's own).
function platformCount(x) {
  const own = `${x.games} ${plural(x.games, 'игра', 'игры', 'игр')}`;
  return x.family ? t('{0} · из семьи: {1}', [own, x.family]) : own;
}
function myProfileSide(d, sp, steam, id, presence) {
  const s = d.stats;
  const by = s.byProvider;
  // The lists behind the numbers are that account's too.
  const whose = d.steamId ? ` data-sp-account="${esc(d.steamId)}"` : '';
  const platforms = [
    ['steam', 'Steam'],
    ['epic', 'Epic Games'],
    ['custom', t('Добавленные вручную')],
  ]
    .filter(([p]) => by[p]?.games || by[p]?.family)
    .map(
      ([p, n]) =>
        `<div class="sp-stat">${p === 'custom' ? `<span>${n}</span>` : `<button class="sp-stat-link" data-sp-go="owned" data-sp-source="${p}"${whose}>${n}</button>`}<b>${t('{0} · {1} ч', [platformCount(by[p]), spHours(by[p].minutes)])}</b></div>`
    )
    .join('');
  const epicCards = d.accounts
    .filter(a => a.provider === 'epic')
    .map(
      a =>
        `<div class="sp-account"><span class="sp-account-avatar">${safeImage(a.avatar) ? `<img src="${esc(safeImage(a.avatar))}" alt="" referrerpolicy="no-referrer">` : 'E'}</span><span><small>Epic Games</small><strong>${esc(a.name)}</strong></span></div>`
    )
    .join('');
  const stats = [
    spStat(t('Игр в библиотеке'), s.games.toLocaleString(I18N.locale()), 'data-sp-go="owned"' + whose),
    s.family
      ? spStat(
          t('Из семейной библиотеки'),
          s.family.toLocaleString(I18N.locale()),
          'data-sp-go="family"' + whose
        )
      : '',
    spStat(t('Установлено'), s.installed, 'data-sp-go="installed"' + whose),
    spStat(t('Часов в играх'), spHours(s.minutes)),
    spStat(t('Запускались'), s.played, 'data-sp-go="played"' + whose),
    spStat(t('За последние 30 дней'), s.playedThisMonth, 'data-page="recent"'),
    spStat(t('Значки'), sp.badges ?? steam.badges, id ? `data-sp-badges="${esc(id)}"` : ''),
    spStat(t('В Steam с'), memberSince(sp.memberSince)),
  ].join('');
  return (
    spStatusBox(presence) +
    `<div class="sp-stats">${stats}</div>` +
    (platforms ? `<div class="sp-stats"><h3>${t('По платформам')}</h3>${platforms}</div>` : '') +
    (epicCards ? `<div class="sp-stats">${epicCards}</div>` : '')
  );
}
// ---- "Профиль" tabs: Steam and every Epic Games account ----------------------------
let profileTab = (() => {
  try {
    return localStorage.getItem('nexus.profileTab') || 'steam';
  } catch {
    return 'steam';
  }
})();
function setProfileTab(tab) {
  profileTab = tab;
  profileView = null;
  try {
    localStorage.setItem('nexus.profileTab', tab);
  } catch {}
  render();
}
function profileTabsPage(d) {
  const tabs = [
    ...(d.steamProfiles?.length
      ? d.steamProfiles.map((acc, i, all) => ({
          // The first keeps the old id: a tab chosen before stays chosen.
          id: i === 0 ? 'steam' : 'steam:' + acc.id,
          label: all.length > 1 ? 'Steam · ' + (acc.page?.name || acc.name) : 'Steam',
          cls: 'steam',
          acc,
        }))
      : d.steamProfile
        ? [{ id: 'steam', label: 'Steam', cls: 'steam' }]
        : []),
    ...(d.epic || []).map((e, i, all) => ({
      id: 'epic:' + e.id,
      label: all.length > 1 ? 'Epic Games · ' + e.name : 'Epic Games',
      cls: 'epic',
      e,
    })),
  ];
  const current = tabs.find(t => t.id === profileTab) || tabs[0];
  const bar =
    tabs.length > 1
      ? `<div class="profile-tabs" role="tablist">${tabs
          .map(
            t =>
              `<button class="${t.cls} ${t === current ? 'active' : ''}" role="tab" aria-selected="${t === current}" data-profile-tab="${esc(t.id)}">${esc(t.label)}</button>`
          )
          .join('')}</div>`
      : '';
  // The tabs sit at the top of the profile card, over its background.
  const page = current.e ? epicProfilePage(d, current.e) : myProfilePage(d, current.acc);
  const body = profileView ? withView(page, myProfileView(d)) : page;
  return notice() + body.replace('<div class="sp-inner">', '<div class="sp-inner">' + bar);
}
// An Epic Games account, in the look of the Epic Games Store.
function epicProfilePage(d, e) {
  const runningId = Object.keys(state.running || {}).find(id =>
    game(id)?.offers?.some(o => o.provider === 'epic')
  );
  const presence = spPresence(
    d.status,
    runningId,
    runningId ? t('В игре:') + ' ' + (game(runningId)?.name || '') : ''
  );
  const letter = esc((e.name || 'E').trim().slice(0, 1).toUpperCase());
  const country = epicCountry(e.country);
  const header = spHeader(
    'epic-avatar ' + esc(presence.status),
    `<b>${letter}</b>`,
    `<small class="epic-mark">EPIC GAMES</small><h1>${esc(e.name || t('Аккаунт Epic Games'))}</h1>${
      country ? `<p class="sp-real">${esc(country)}</p>` : ''
    }`,
    `<div class="sp-actions"><button class="primary" data-open-link="https://store.epicgames.com/u/${esc(e.id)}">${t('Профиль в Epic')} ↗</button><button class="secondary" data-open-link="https://www.epicgames.com/account/personal">${t('Аккаунт')} ↗</button>${spRefreshButton()}</div>`
  );
  const stats = [
    spStat(
      t('Игр в Epic'),
      e.games.toLocaleString(I18N.locale()),
      'data-sp-go="owned" data-sp-source="epic"'
    ),
    spStat(t('Установлено'), e.installed, 'data-sp-go="installed" data-sp-source="epic"'),
    spStat(t('Часов в играх'), spHours(e.minutes)),
    spStat(t('Запускались'), e.played, 'data-sp-go="played" data-sp-source="epic"'),
    spStat(t('Друзей в Epic'), e.friends, 'data-sp-friends'),
  ].join('');
  return spShell(
    'epic-profile',
    '',
    header + spBody(epicProfileMain(e), spStatusBox(presence) + `<div class="sp-stats">${stats}</div>`)
  );
}
function epicCountry(code) {
  try {
    return code ? new Intl.DisplayNames(['ru'], { type: 'region' }).of(code) : '';
  } catch {
    return code;
  }
}
function epicProfileMain(e) {
  const cover = (id, caption = '') => {
    const g = game(id);
    return `<span class="friend-game-art">${g ? artTag(g) : ''}${caption ? `<span class="sp-game-time">${caption}</span>` : ''}</span>`;
  };
  const tile = x => {
    const name = esc(game(x.id)?.name || x.name);
    const started = new Date(x.lastPlayed).toLocaleDateString(I18N.locale(), {
      day: 'numeric',
      month: 'long',
    });
    const caption = `${x.minutes ? `<b>${t('{0} ч', [spHours(x.minutes)])}</b> ${t('всего')}<br>` : ''}${t('запуск {0}', [started])}`;
    return `<button class="sp-game" data-detail="${esc(x.id)}" title="${name}">${cover(x.id, caption)}<span class="sp-game-name">${name}</span></button>`;
  };
  const recent = e.recent.length
    ? `<div class="sp-games">${e.recent.map(tile).join('')}</div><p class="hint">${t('Epic не сообщает даты запусков другим программам — здесь игры, запущенные через Nexus.')}</p>`
    : `<p class="hint">${t('Epic не сообщает даты запусков другим программам. Игры, запущенные через Nexus, появятся здесь.')}</p>`;
  const top = e.top.length
    ? `<div class="top-games">${spTopRows(
        e.top,
        g => `data-detail="${esc(g.id)}"`,
        g => game(g.id)?.name || g.name
      )}</div>`
    : `<p class="hint">${t('Время в играх Epic появится после синхронизации аккаунта.')}</p>`;
  return (
    spPanel(t('Недавно запущенные'), recent) +
    spPanel(
      t('Больше всего времени'),
      top,
      e.minutes ? `<small>${t('{0} ч всего', [spHours(e.minutes)])}</small>` : ''
    )
  );
}
function profilePage() {
  if (
    !profileState.loading &&
    ((!profileState.data && !profileState.error) || profileState.accounts !== connectedAccountKeys())
  )
    setTimeout(() => loadProfile(!!(profileState.data || profileState.error)));
  const d = profileState.data;
  if (!d)
    return `${notice()}<div class="empty"><h2>${esc(profileState.error || t('Загружаем профиль…'))}</h2></div>`;
  if (d.steamProfile || d.epic?.length) return profileTabsPage(d);
  if (!d.accounts.length) return profileEmptyPage(d);
  const s = d.stats;
  const h = m => (m / 60).toLocaleString(I18N.locale(), { maximumFractionDigits: 0 });
  const accounts = d.accounts.length
    ? d.accounts.map(profileAccountCard).join('')
    : `<p class="hint">${t('Подключите Steam или Epic Games в «Аккаунтах».')}</p>`;
  const top = s.top.length
    ? spTopRows(
        s.top,
        g => `data-detail="${esc(g.id)}"`,
        g => game(g.id)?.name || g.name,
        h
      )
    : `<p class="hint">${t('Время в играх появится после синхронизации аккаунтов.')}</p>`;
  const tile = (value, label) =>
    `<div class="stat-tile"><strong>${value}</strong><small>${label}</small></div>`;
  const tiles = [
    tile(s.games.toLocaleString(I18N.locale()), t('игр в библиотеке')),
    ...(s.family ? [tile(s.family.toLocaleString(I18N.locale()), t('из семейной библиотеки'))] : []),
    tile(s.installed, t('установлено')),
    tile(h(s.minutes), t('часов в играх')),
    tile(s.played, t('запускались')),
    tile(s.neverPlayed, t('ни разу не запускались')),
    tile(s.playedThisMonth, t('за последние 30 дней')),
  ].join('');
  const by = s.byProvider;
  const platforms = [
    ['steam', 'Steam'],
    ['epic', 'Epic Games'],
    ['custom', t('Добавленные вручную')],
  ]
    .filter(([p]) => by[p].games || by[p].family)
    .map(
      ([p, n]) =>
        `<div><b>${n}</b><span>${t('{0} · {1} ч', [platformCount(by[p]), h(by[p].minutes)])}</span></div>`
    )
    .join('');
  const achievements = spAchievements(
    d.achievements,
    t(
      'Достижения появятся здесь после того, как вы откроете страницы игр Steam (Nexus загружает их по запросу).'
    )
  );
  return `${notice()}<div class="section-head"><h1>${t('Профиль')}</h1><button class="secondary" id="profile-refresh">↻ ${t('Обновить')}</button></div><div class="profile-accounts">${accounts}</div><div class="stat-tiles">${tiles}</div><div class="profile-columns"><section><h2>${t('БОЛЬШЕ ВСЕГО ВРЕМЕНИ')}</h2><div class="top-games">${top}</div></section><section><h2>${t('ПО ПЛАТФОРМАМ')}</h2><div class="platform-split">${platforms}</div><h2>${t('ПОСЛЕДНИЕ ДОСТИЖЕНИЯ')}</h2>${achievements}</section></div>`;
}
// No account connected: no numbers. Games found on the PC are not the user's
// library until an account confirms them (they may come from Steam Families).
function profileEmptyPage(d) {
  const found = d.stats?.foundOnPc || 0;
  const pc = found
    ? `<p>${t('На компьютере найдено {0} {1}. Они показаны в «Скачанных» с пометкой «Найдено на ПК» и не входят в статистику: без аккаунта Nexus не знает, ваши ли это игры или игры из Семейной библиотеки Steam.', [found, plural(found, 'игра', 'игры', 'игр')])}</p>`
    : '';
  return `${notice()}<div class="section-head"><h1>${t('Профиль')}</h1><button class="secondary" id="profile-refresh" ${profileState.loading ? 'disabled' : ''}>↻ ${t('Обновить')}</button></div><div class="empty profile-empty"><h2>${t('Подключите аккаунт Steam или Epic Games')}</h2><p>${t('Профиль покажет ваши игры, часы и достижения после входа в аккаунт.')}</p>${pc}<button class="primary" data-page="accounts">${t('Подключить аккаунт')}</button></div>`;
}
function profileAccountCard(a) {
  const steam = a.provider === 'steam';
  const avatar = safeImage(a.avatar)
    ? `<img src="${esc(safeImage(a.avatar))}" alt="" referrerpolicy="no-referrer">`
    : steam
      ? 'S'
      : 'E';
  const level =
    steam && a.level !== undefined
      ? `<p><span class="steam-level">${a.level}</span> ${t('уровень · {0} {1} · {2} XP', [a.badges, plural(a.badges, 'значок', 'значка', 'значков'), a.xp.toLocaleString(I18N.locale())])}${a.xpNeeded ? ` · ${t('до следующего уровня {0} XP', [a.xpNeeded.toLocaleString(I18N.locale())])}` : ''}</p>`
      : '<p class="hint">' + (steam ? t('Уровень Steam недоступен') : t('Уровней у Epic Games нет')) + '</p>';
  const link =
    steam && a.id
      ? `<button class="link" data-open-link="https://steamcommunity.com/profiles/${esc(a.id)}/">${t('Профиль в Steam')} ↗</button>`
      : '';
  return `<div class="profile-card ${a.provider}"><span class="profile-big-avatar">${avatar}</span><div><small>${steam ? 'Steam' : 'Epic Games'}</small><h2>${esc(a.name)}</h2>${level}${link}</div></div>`;
}

// A friend's full game list inside the profile («Игры», «Запускались», «Общие игры»).
function friendGamesView(d) {
  const v = friendState.view;
  const list =
    v === 'common' ? d.commonAll || [] : (d.allGames || []).filter(x => v !== 'played' || x.minutes > 0);
  const title = { games: t('Все игры'), played: t('Запускались'), common: t('Общие игры') }[v] || t('Игры');
  const caption = x =>
    v === 'common'
      ? `<b>${t('{0} ч', [spHours(x.minutes)])}</b> ${t('у друга')}<br>${t('{0} ч у вас', [spHours(x.mine)])}`
      : x.minutes
        ? `<b>${t('{0} ч', [spHours(x.minutes)])}</b> ${t('всего')}`
        : t('не запускалась');
  const shown = list.slice(0, 1000);
  const tile = x =>
    `<button class="sp-game" ${spOpen(x)} data-name="${esc((x.name || '').toLowerCase())}" title="${esc(x.name)}">${spCover(x.appId, '', caption(x))}<span class="sp-game-name">${esc(x.name || t('Игра') + ' ' + x.appId)}</span></button>`;
  return `<section class="sp-panel sp-list"><div class="sp-panel-head"><button class="sp-back" data-sp-view="">← ${t('Профиль')}</button><span>${title} · ${list.length.toLocaleString(I18N.locale())}</span><input class="sp-filter" type="search" placeholder="${t('Поиск')}" aria-label="${t('Поиск по играм')}" autocomplete="off"></div><div class="sp-games">${shown.map(tile).join('') || `<p class="hint">${t('Список пуст.')}</p>`}</div>${list.length > shown.length ? `<p class="hint">${t('Показаны первые {0} — используйте поиск', [shown.length])}</p>` : ''}</section>`;
}
// A profile sub-page (a game list, badges) takes the whole width under the
// profile header; the columns and comments are hidden while it is open.
function withView(html, view) {
  const at = html.indexOf('<div class="sp-body">');
  if (at < 0) return html;
  return (
    html.slice(0, at) +
    `<div class="sp-body sp-body-full"><div class="sp-main">${view}</div></div></div></div>`
  );
}
// A label in my profile («Игр в библиотеке», «Установлено», «Запускались», «Значки»).
let profileView = null; // { kind: owned|installed|played|badges, source, id }
const profileGamesState = new Map(); // kind:source → { loading, list, error }
const profileGamesKey = v => [v.kind, v.source, v.account || ''].join(':');
async function loadProfileGames(v) {
  const { kind, source, account = '' } = v;
  const key = profileGamesKey(v);
  if (profileGamesState.get(key)?.loading) return;
  profileGamesState.set(key, { loading: true, list: null, error: '' });
  try {
    const list = api?.profileGames ? await call('profileGames', { kind, source, account }) : [];
    profileGamesState.set(key, { loading: false, list: Array.isArray(list) ? list : [], error: '' });
  } catch (e) {
    profileGamesState.set(key, { loading: false, list: null, error: e.message });
  }
  if (page === 'profile') render();
}
function myProfileView(d) {
  const v = profileView;
  const back = 'data-sp-go=""';
  if (v.kind === 'badges') return badgesView(v.id, back);
  const key = profileGamesKey(v);
  const st = profileGamesState.get(key);
  if (!st) loadProfileGames(v);
  const where = { steam: ' · Steam', epic: ' · Epic Games' }[v.source] || '';
  const title =
    ({
      owned: t('Игры в библиотеке'),
      family: t('Семейная библиотека'),
      installed: t('Установлено'),
      played: t('Запускались'),
    }[v.kind] || t('Игры')) + where;
  const head = n =>
    `<div class="sp-panel-head"><button class="sp-back" ${back}>← ${t('Профиль')}</button><span>${title}${n === undefined ? '' : ' · ' + n.toLocaleString(I18N.locale())}</span><input class="sp-filter" type="search" placeholder="${t('Поиск')}" aria-label="${t('Поиск по играм')}" autocomplete="off"></div>`;
  if (!st?.list)
    return `<section class="sp-panel sp-list">${head()}<p class="hint">${esc(st?.error || t('Загружаем список…'))}</p></section>`;
  const list = st.list;
  const shown = list.slice(0, 1500);
  const card = x => {
    const g = game(x.id);
    const art = g
      ? artTag(g)
      : x.steam
        ? `<img src="nexus-art://steam/${encodeURIComponent(x.steam)}/header" ${safeImage(x.image) ? `data-fallback="${esc(safeImage(x.image))}"` : ''} alt="" loading="lazy">`
        : '';
    const caption = [
      x.minutes ? `<b>${t('{0} ч', [spHours(x.minutes)])}</b> ${t('всего')}` : t('не запускалась'),
      x.lastPlayed
        ? t('запуск') +
          ' ' +
          new Date(x.lastPlayed).toLocaleDateString(I18N.locale(), {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })
        : '',
    ]
      .filter(Boolean)
      .join('<br>');
    return `<button class="sp-game" data-detail="${esc(x.id)}" data-name="${esc((x.name || '').toLowerCase())}" title="${esc(x.name)}"><span class="friend-game-art">${art}<span class="sp-game-time">${caption}</span></span><span class="sp-game-name">${esc(x.name)}</span></button>`;
  };
  return `<section class="sp-panel sp-list">${head(list.length)}<div class="sp-games">${shown.map(card).join('') || `<p class="hint">${t('Список пуст.')}</p>`}</div>${list.length > shown.length ? `<p class="hint">${t('Показаны первые {0} — используйте поиск', [shown.length])}</p>` : ''}</section>`;
}
// Badges of a Steam profile, shown inside Nexus.
const badgesState = new Map(); // steam id → { loading, list, error }
async function loadBadges(id) {
  if (badgesState.get(id)?.loading) return;
  badgesState.set(id, { loading: true, list: null, error: '' });
  try {
    const r = api?.profileBadges ? await call('profileBadges', id) : { badges: [] };
    badgesState.set(id, { loading: false, list: r?.badges || [], error: '' });
  } catch (e) {
    badgesState.set(id, { loading: false, list: null, error: e.message });
  }
  if (page === 'profile' || page === 'friend') render();
}
function badgesView(id, back) {
  const st = badgesState.get(id);
  if (!st) loadBadges(id);
  const head = n =>
    `<div class="sp-panel-head"><button class="sp-back" ${back}>← ${t('Профиль')}</button><span>${t('Значки{0}', [n === undefined ? '' : ' · ' + n.toLocaleString(I18N.locale())])}</span><input class="sp-filter" type="search" placeholder="${t('Поиск')}" aria-label="${t('Поиск по значкам')}" autocomplete="off"></div>`;
  if (!st?.list)
    return `<section class="sp-panel sp-list">${head()}<p class="hint">${esc(st?.error || t('Загружаем значки…'))}</p></section>`;
  const card = b => {
    const img = safeImage(b.image);
    const game = b.game && b.game !== b.title ? `<small class="sp-badge-game">${esc(b.game)}</small>` : '';
    return `<div class="sp-badge" data-name="${esc((b.title + ' ' + (b.game || '')).toLowerCase())}">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="sp-badge-empty"></span>'}<span><strong>${esc(b.title)}</strong>${game}${b.level ? `<small>${esc(b.level)}</small>` : ''}${b.unlocked ? `<small>${esc(b.unlocked)}</small>` : ''}</span></div>`;
  };
  return `<section class="sp-panel sp-list">${head(st.list.length)}<div class="sp-badges">${st.list.map(card).join('') || `<p class="hint">${t('Значков нет.')}</p>`}</div></section>`;
}
document.addEventListener('input', event => {
  if (!event.target.classList?.contains('sp-filter')) return;
  const q = event.target.value.trim().toLowerCase();
  for (const el of document.querySelectorAll('.sp-list [data-name]'))
    el.hidden = !!q && !el.dataset.name.includes(q);
});

// ---- comments under a Steam profile, as on Steam Community --------------------------
const commentsState = new Map(); // steam id → { loading, list, total, error, mine, me, sending, armed }
// Unsent text per profile: the page may be rebuilt while the user writes.
const commentDrafts = new Map();
document.addEventListener('input', event => {
  const form = event.target.closest?.('[data-comment-form]');
  if (form) commentDrafts.set(form.dataset.commentForm, event.target.value);
});
async function loadComments(id, more = false) {
  const st = commentsState.get(id) || { list: [] };
  if (!api?.profileComments || demo || st.loading) return;
  commentsState.set(id, { ...st, loading: true, error: '' });
  try {
    const r = await call('profileComments', { id, start: more ? st.list.length : 0 });
    const list = more
      ? [...st.list, ...r.comments.filter(c => !st.list.some(x => x.id === c.id))]
      : r.comments;
    commentsState.set(id, { ...st, loading: false, list, total: r.total, mine: r.mine, me: r.me, error: '' });
  } catch (e) {
    commentsState.set(id, { ...st, loading: false, error: e.message });
  }
  render();
}
function commentsBox(id) {
  if (!id || !api?.profileComments || demo) return '';
  const st = commentsState.get(id);
  if (!st) setTimeout(() => loadComments(id));
  const list = st?.list || [];
  const date = t =>
    t
      ? new Date(t).toLocaleString(I18N.locale(), {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';
  const who = c =>
    c.authorId && c.authorId === st?.me
      ? 'data-page="profile"'
      : c.authorId
        ? `data-friend="${esc(c.authorId)}"`
        : '';
  const rows = list
    .map(
      c =>
        `<div class="sp-comment"><button class="sp-comment-avatar" ${who(c)} title="${esc(c.author)}">${
          safeImage(c.avatar)
            ? `<img src="${esc(safeImage(c.avatar))}" alt="" loading="lazy" referrerpolicy="no-referrer">`
            : '<span>?</span>'
        }${
          safeImage(c.frame)
            ? `<img class="sp-comment-frame" src="${esc(safeImage(c.frame))}" alt="" loading="lazy" referrerpolicy="no-referrer">`
            : ''
        }</button><div class="sp-comment-body"><div class="sp-comment-head"><button class="sp-comment-author" ${who(c)}>${esc(c.author)}</button><small>${esc(date(c.at))}</small>${
          c.canDelete
            ? `<button class="sp-comment-del ${st.armed === c.id ? 'armed' : ''}" data-comment-del="${esc(c.id)}" data-comment-profile="${esc(id)}" title="${t('Удалить комментарий')}">${st.armed === c.id ? t('Удалить?') : '✕'}</button>`
            : ''
        }</div><p>${esc(c.text)}</p></div></div>`
    )
    .join('');
  const body =
    st?.error && !list.length
      ? `<p class="hint">${esc(st.error)}</p>`
      : !st || (st.loading && !list.length)
        ? `<p class="hint">${t('Загружаем комментарии…')}</p>`
        : rows || `<p class="hint">${t('Комментариев пока нет.')}</p>`;
  return `<section class="sp-panel sp-comments"><div class="sp-panel-head"><span>${t('Комментарии')}</span>${st?.total ? `<small>${st.total.toLocaleString(I18N.locale())}</small>` : ''}</div><form class="sp-comment-form" data-comment-form="${esc(id)}"><textarea maxlength="1000" rows="2" placeholder="${t('Добавить комментарий')}" aria-label="${t('Текст комментария')}" ${st?.sending ? 'disabled' : ''}>${esc(commentDrafts.get(id) || '')}</textarea><button class="primary" type="submit" ${st?.sending ? 'disabled' : ''}>${st?.sending ? t('Отправляем…') : t('Отправить')}</button></form><div class="sp-comment-list">${body}</div>${
    st && list.length < (st.total || 0)
      ? `<button class="sp-more sp-comments-more" data-comments-more="${esc(id)}" ${st.loading ? 'disabled' : ''}>${t('Показать ещё ({0})', [st.total - list.length])}</button>`
      : ''
  }</section>`;
}
document.addEventListener('submit', event => {
  const form = event.target.closest?.('[data-comment-form]');
  if (!form) return;
  event.preventDefault();
  const id = form.dataset.commentForm;
  const text = form.querySelector('textarea').value.trim();
  if (!text) return;
  run(async () => {
    const st = commentsState.get(id) || { list: [] };
    commentsState.set(id, { ...st, sending: true });
    render();
    try {
      const r = await call('postProfileComment', { id, text });
      commentsState.set(id, {
        ...st,
        sending: false,
        list: r.comments,
        total: r.total,
        mine: r.mine,
        me: r.me,
        error: '',
      });
      commentDrafts.delete(id);
      toast(t('Комментарий опубликован.'));
    } catch (e) {
      commentsState.set(id, { ...st, sending: false });
      render();
      throw e;
    }
    render();
  });
});

// ---- a friend's Steam profile, inside Nexus ------------------------------------------
let friendState = { id: '', loading: false, data: null, error: '' };
async function loadFriend(force = false) {
  const id = friendState.id;
  if (!api?.friendProfile || demo || !id || (friendState.loading && !force)) return;
  friendState = { ...friendState, loading: true, error: '' };
  try {
    const data = await call('friendProfile', id);
    if (friendState.id === id) friendState = { ...friendState, loading: false, data, error: '' };
  } catch (e) {
    if (friendState.id === id) friendState = { ...friendState, loading: false, data: null, error: e.message };
  }
  if (page === 'friend') render();
}
function showFriend(id) {
  if (friendState.id !== id) friendState = { id, loading: false, data: null, error: '' };
  setPage('friend');
  loadFriend();
}
function friendStatusText(d) {
  if (d.status === 'ingame') return d.game ? t('В игре:') + ' ' + d.game : t('В игре');
  if (d.status === 'online') return t('В сети');
  if (d.status === 'away') return t('Нет на месте');
  if (d.lastOnline) {
    const days = Math.floor((Date.now() - d.lastOnline) / 86400000);
    return (
      t('Не в сети · был(а)') +
      ' ' +
      (days < 1
        ? t('сегодня')
        : days === 1
          ? t('вчера')
          : new Date(d.lastOnline).toLocaleDateString(I18N.locale()))
    );
  }
  return t('Не в сети');
}
// Steam writes the date in English ("May 14, 2012"): in Russian when it parses.
function memberSince(text) {
  if (!text) return '';
  const t = Date.parse(text);
  return esc(
    Number.isFinite(t)
      ? new Date(t).toLocaleDateString(I18N.locale(), { day: 'numeric', month: 'long', year: 'numeric' })
      : text
  );
}
function friendPage() {
  const d = friendState.data;
  if (!d)
    return `${notice()}<div class="empty"><h2>${esc(friendState.error || t('Загружаем профиль…'))}</h2>${
      friendState.error ? `<button class="secondary" id="friend-refresh">↻ ${t('Повторить')}</button>` : ''
    }</div>`;
  const status = d.status || 'offline';
  const html =
    notice() +
    spShell(
      '',
      safeImage(d.background),
      friendHeader(d, status) + spBody(friendMain(d), friendSide(d, status), commentsBox(d.id))
    );
  if (friendState.view === 'badges') return withView(html, badgesView(d.id, 'data-sp-view=""'));
  return friendState.view ? withView(html, friendGamesView(d)) : html;
}
function friendHeader(d, status) {
  const level =
    d.level !== null && d.level !== undefined
      ? `<div class="sp-level">${t('Уровень')} <span class="steam-level">${d.level}</span></div>`
      : '';
  const write = d.conv
    ? `<button class="primary" data-activity-chat="${esc(d.conv)}">${t('Написать')}</button>`
    : '';
  return spHeader(
    esc(status),
    spAvatar(safeImage(d.avatar), d.name) + spFrame(d.frame),
    `<h1>${esc(d.name)}</h1>${spRealLine(d.realName, d.location)}${
      d.summary ? `<p class="sp-summary">${esc(d.summary)}</p>` : ''
    }`,
    `${level}<div class="sp-actions">${write}<button class="secondary" data-open-link="https://steamcommunity.com/profiles/${esc(d.id)}/">${t('Открыть в Steam')} ↗</button><button class="secondary" id="friend-refresh" title="${t('Обновить')}">↻</button></div>`
  );
}
function friendMain(d) {
  const hiddenGames = !d.games || d.games.hidden;
  const hiddenNote = `<p class="hint">${t('Игры этого профиля скрыты настройками приватности Steam.')}</p>`;
  const date = t =>
    new Date(t).toLocaleDateString(I18N.locale(), { day: 'numeric', month: 'long', year: 'numeric' });
  // "Недавняя активность" like Steam: hours in two weeks, then the games.
  const recentMinutes = d.recent.reduce((n, x) => n + x.minutes2w, 0);
  const recent = d.recent.length
    ? d.recent
        .map(x =>
          spGameTile(
            x,
            `<b>${t('{0} ч', [spHours(x.minutes)])}</b> ${t('всего')}${x.lastPlayed ? `<br>${esc(date(x.lastPlayed))}` : ''}`
          )
        )
        .join('')
    : hiddenGames
      ? hiddenNote
      : `<p class="hint">${t('За последние две недели игр не было.')}</p>`;
  const top = d.top.length
    ? spTopRows(d.top, spOpen, x => x.name)
    : hiddenGames
      ? hiddenNote
      : `<p class="hint">${t('Время в играх не указано.')}</p>`;
  const common = d.common.length
    ? `<div class="sp-common">${d.common
        .map(
          x =>
            `<button class="friend-game" ${spOpen(x)}>${spCover(x.appId, x.image)}<span><strong>${esc(x.name)}</strong><small>${t('у друга {0} ч · у вас {1} ч', [spHours(x.minutes), spHours(x.mine)])}</small></span></button>`
        )
        .join(
          ''
        )}</div>${d.commonCount > d.common.length ? `<p class="hint">${t('и ещё {0}', [d.commonCount - d.common.length])}</p>` : ''}`
    : hiddenGames
      ? hiddenNote
      : `<p class="hint">${t('Общих игр в Steam нет.')}</p>`;
  const commonHead =
    d.commonCount > d.common.length
      ? `<button class="sp-more" data-sp-view="common">${t('Все {0}', [d.commonCount])} →</button>`
      : d.commonCount
        ? `<small>${d.commonCount}</small>`
        : '';
  return (
    spPanel(
      t('Недавняя активность'),
      `<div class="sp-games">${recent}</div>`,
      recentMinutes ? `<small>${t('{0} ч за последние 2 недели', [spHours(recentMinutes)])}</small>` : ''
    ) +
    spPanel(t('Больше всего времени'), `<div class="top-games">${top}</div>`) +
    spPanel(t('Общие игры'), common, commonHead)
  );
}
function friendSide(d, status) {
  const g = d.games;
  const hiddenGames = !g || g.hidden;
  const playing = d.recent.find(x => d.gameId && x.appId === String(d.gameId));
  const statusBox =
    status === 'ingame'
      ? `<div class="sp-status ingame"><small>${t('Сейчас в игре')}</small><strong>${esc(d.game || t('В игре'))}</strong>${
          d.gameId
            ? `<button class="sp-now" ${spOpen({ appId: String(d.gameId), gameId: playing?.gameId || '' })}>${spCover(String(d.gameId), d.gameImage)}</button>`
            : ''
        }</div>`
      : `<div class="sp-status ${esc(status)}"><strong>${esc(friendStatusText(d))}</strong></div>`;
  const stats = [
    spStat(t('Значки'), d.badges, `data-sp-badges="${esc(d.id)}"`),
    hiddenGames ? '' : spStat(t('Игры'), g.count.toLocaleString(I18N.locale()), 'data-sp-view="games"'),
    hiddenGames ? '' : spStat(t('Часов в играх'), spHours(g.minutes)),
    hiddenGames
      ? ''
      : spStat(t('Запускались'), g.played.toLocaleString(I18N.locale()), 'data-sp-view="played"'),
    spStat(t('Общие игры'), hiddenGames ? '' : d.commonCount, 'data-sp-view="common"'),
    spStat(t('В Steam с'), memberSince(d.memberSince)),
  ].join('');
  return `${statusBox}<div class="sp-stats">${stats}</div>`;
}

// ---- settings: status, notifications, tray, overlay ---------------------------------------
const OVERLAY_KEYS = ['Shift+Tab', 'Shift+F1', 'Ctrl+Shift+O', 'Alt+F12'];
function socialCard() {
  return statusCard() + trayCard() + overlayCard();
}
// A check box of the settings that writes a presence setting.
function presenceCheck(name, label, def = true) {
  const s = state.settings;
  const on = def ? s[name] !== false : s[name] === true;
  return `<label class="check"><input type="checkbox" data-presence-setting="${name}" ${on ? 'checked' : ''} ${demo ? 'disabled' : ''}> ${label}</label>`;
}
// «О ком уведомлять»: every friend, or only the ones ticked in the list below.
let notifyFriendFilter = '';
function notifyFriendRows() {
  const chosen = new Set(state.settings.notifyFriends || []);
  const all = new Map();
  for (const provider of ['steam', 'epic'])
    for (const g of friendsState.data?.[provider] || [])
      for (const f of g.friends || [])
        if (f?.id) all.set(`${provider}:${f.id}`, { ...f, provider, key: `${provider}:${f.id}` });
  return [...all.values()].sort(
    (a, b) =>
      chosen.has(b.key) - chosen.has(a.key) ||
      String(a.name || '').localeCompare(String(b.name || ''), I18N.locale())
  );
}
function notifyFriendList() {
  if (!(state.accountList || []).some(a => a.status === 'connected'))
    return `<p class="hint">${t('Войдите в Steam или Epic Games в «Аккаунтах», чтобы выбрать друзей')}</p>`;
  if (!friendsState.data) {
    loadFriends();
    return `<p class="hint">${t('Загружаем друзей…')}</p>`;
  }
  const chosen = new Set(state.settings.notifyFriends || []);
  const q = notifyFriendFilter.trim().toLowerCase();
  const rows = notifyFriendRows().filter(
    f =>
      !q ||
      String(f.name || '')
        .toLowerCase()
        .includes(q)
  );
  const html = rows
    .map(f => {
      const src = safeImage(f.avatar);
      return `<label class="check notify-friend"><input type="checkbox" data-notify-friend="${esc(f.key)}" ${chosen.has(f.key) ? 'checked' : ''} ${demo ? 'disabled' : ''}>${src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="notify-friend-noavatar">?</span>'}<span class="notify-friend-name">${esc(f.name || t('Друг'))}</span><small>${f.provider === 'epic' ? 'Epic Games' : 'Steam'}</small></label>`;
    })
    .join('');
  return html || `<p class="hint">${q ? t('Никого не нашлось') : t('Друзей пока нет')}</p>`;
}
function notifyWhoBlock() {
  const selected = state.settings.notifyWho === 'selected';
  const count = (state.settings.notifyFriends || []).length;
  return `<div class="notify-who"><label class="field">${t('О ком уведомлять')} <select id="notify-who" ${demo ? 'disabled' : ''}><option value="all" ${selected ? '' : 'selected'}>${t('Обо всех друзьях')}</option><option value="selected" ${selected ? 'selected' : ''}>${t('Только о выбранных')}</option></select></label>${
    selected
      ? `<p class="hint">${t('Уведомления о входе в сеть и начале игры приходят только о друзьях, отмеченных ниже. Выбрано: {0}', [count])}</p><input type="search" id="notify-friend-search" class="notify-friend-search" placeholder="${t('Найти друга…')}" value="${esc(notifyFriendFilter)}"><div class="notify-friends" id="notify-friends">${notifyFriendList()}</div>`
      : ''
  }</div>`;
}
function statusCard() {
  const status = state.settings.myStatus || 'online';
  const options = [
    ['online', t('В сети')],
    ['away', t('Нет на месте')],
    ['invisible', t('Невидимка')],
    ['off', t('Не подключаться (без статусов друзей и уведомлений)')],
  ]
    .map(([v, n]) => `<option value="${v}" ${status === v ? 'selected' : ''}>${n}</option>`)
    .join('');
  return `<section class="settings-card social-card"><h3>${t('Статус и уведомления')}</h3><p>${t('Как в клиенте Steam: статус для друзей, их статусы в реальном времени и уведомления. Статус передаётся через чат Steam и Epic Games.')}</p><label class="field">${t('Мой статус')} <select id="my-status-select" ${demo ? 'disabled' : ''}>${options}</select></label>${[
    presenceCheck(
      'showPlaying',
      t('Показывать друзьям, во что я играю (игры Epic и добавленные вручную — как «… · Nexus»)')
    ),
    state.features?.discord
      ? presenceCheck(
          'showDiscord',
          t(
            'Показывать игру в Discord (кроме скрытых игр и статуса «Невидимка»; Discord должен быть запущен)'
          )
        )
      : '',
    presenceCheck('notifyFriendGame', t('Уведомлять, когда друг начинает играть')),
    presenceCheck('notifyFriendOnline', t('Уведомлять, когда друг заходит в сеть'), false),
    presenceCheck('notifyAchievements', t('Уведомлять о новых достижениях во время игры')),
    presenceCheck(
      'nativeNotifications',
      t('Системные уведомления Windows вместо маленьких окошек Nexus в углу экрана'),
      false
    ),
  ].join('')}${notifyWhoBlock()}</section>`;
}
function trayCard() {
  return `<section class="settings-card"><h3>${t('Трей и запуск')}</h3>${presenceCheck(
    'closeToTray',
    t('Закрывать в трей: кнопка × оставляет Nexus работать в фоне (загрузки, чат, статус)')
  )}${presenceCheck('startHidden', t('При запуске вместе с системой сразу сворачивать в трей'), false)}<p class="hint">${t('Выйти из Nexus — в меню значка в трее.')}</p></section>`;
}
function overlayCard() {
  const hotkey = state.settings.overlayHotkey || 'Shift+Tab';
  const keys = OVERLAY_KEYS.map(k => `<option ${hotkey === k ? 'selected' : ''}>${k}</option>`).join('');
  return `<section class="settings-card overlay-card"><h3>${t('Оверлей в игре')}</h3><p>${t('Поверх игры: друзья и чат, достижения, время сессии, счётчик FPS. Работает в играх в окне и в «полноэкранном окне»; поверх эксклюзивного полноэкранного режима другие окна не показываются.')}</p>${presenceCheck('overlay', t('Включить оверлей'))}${presenceCheck('overlaySteam', t('Оверлей Nexus и в играх Steam'), false)}<p class="hint">${t('В играх Steam по умолчанию работает оверлей самого Steam (то же Shift+Tab, свои уведомления), а оверлей Nexus не открывается. Включите, если оверлей Steam у вас выключен.')}</p><label class="field">${t('Сочетание клавиш')} <select id="overlay-hotkey" ${demo ? 'disabled' : ''}>${keys}</select><small>${t('Работает, только пока запущена игра.')}</small></label><p class="hint">${state.features?.fps === false ? t('Счётчик FPS работает только в Windows.') : t('Счётчик FPS включается в самом оверлее. Для него нужен PresentMon: он уже есть в AMD Software и в Intel PresentMon.')}</p></section>`;
}

// ---- events of this part -------------------------------------------------------------
document.addEventListener('click', event =>
  run(async () => {
    const el = event.target.closest('button');
    if (!el || el.disabled) return;
    if (el.dataset.openLink) await call('openLink', el.dataset.openLink);
    else if (el.dataset.workshopItem) await call('openWorkshop', { id: el.dataset.workshopItem });
    else if (el.dataset.workshopApp) await call('openWorkshop', { appId: el.dataset.workshopApp });
    else if (el.dataset.workshopFolder) await call('openWorkshop', { folder: el.dataset.workshopFolder });
    else if (el.dataset.activityChat) await call('openChat', el.dataset.activityChat);
    else if (el.id === 'activity-settings-toggle') {
      activitySettingsOpen = !activitySettingsOpen;
      render();
    } else if (el.id === 'activity-clear') {
      const sure = await confirmDialog({
        title: t('Удалить активность друзей?'),
        text: t('Вся записанная активность будет удалена. Это нельзя отменить.'),
        ok: t('Удалить'),
        danger: true,
      });
      if (!sure) return;
      await call('clearActivity');
      activityState = { loading: false, list: null, error: '' };
      render();
      toast(t('Активность очищена'));
    } else if (el.id === 'activity-refresh') {
      activityState = { loading: false, list: null, error: '' };
      render();
    } else if (el.id === 'news-refresh') loadNewsFeed(true);
    else if (el.id === 'friend-refresh') {
      friendState = { ...friendState, data: null, error: '' };
      render();
      loadFriend(true);
    } else if (el.dataset.profileTab) setProfileTab(el.dataset.profileTab);
    else if (el.dataset.spView !== undefined) {
      friendState = { ...friendState, view: el.dataset.spView };
      render();
      $('#main').scrollTop = 0;
    } else if (el.dataset.spGo !== undefined) {
      const kind = el.dataset.spGo;
      const source = ['steam', 'epic'].includes(el.dataset.spSource) ? el.dataset.spSource : 'all';
      profileView = kind ? { kind, source, account: el.dataset.spAccount || '' } : null;
      if (kind) profileGamesState.delete(profileGamesKey(profileView));
      render();
      $('#main').scrollTop = 0;
    } else if (el.dataset.spBadges) {
      const id = el.dataset.spBadges;
      if (page === 'friend') friendState = { ...friendState, view: 'badges' };
      else profileView = { kind: 'badges', id };
      render();
      $('#main').scrollTop = 0;
    } else if (el.dataset.spFriends !== undefined) await call('openFriendsWindow');
    else if (el.dataset.commentsMore) await loadComments(el.dataset.commentsMore, true);
    else if (el.dataset.commentDel) {
      const id = el.dataset.commentProfile;
      const st = commentsState.get(id);
      if (!st) return;
      // The first press asks "Удалить?" on the button itself; the second deletes.
      if (st.armed !== el.dataset.commentDel) {
        commentsState.set(id, { ...st, armed: el.dataset.commentDel });
        render();
        return;
      }
      const r = await call('deleteProfileComment', { id, commentId: el.dataset.commentDel });
      commentsState.set(id, { ...st, armed: null, list: r.comments, total: r.total, error: '' });
      render();
      toast(t('Комментарий удалён.'));
    } else if (el.id === 'profile-refresh') {
      profileState = { ...profileState, loading: false, error: '' };
      loadProfile(true);
    }
  })
);
document.addEventListener(
  'submit',
  event => {
    if (event.target.id !== 'launch-options-form') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    run(async () => {
      const id = event.target.dataset.game;
      // The field of this form: the same box is also in «Свойства» (app-gamemenu.js).
      state = await call('setLaunchOptions', { id, options: event.target.querySelector('input').value });
      render();
      toast(
        state.settings.launchOptions?.[id] ? t('Параметры запуска сохранены') : t('Параметры запуска убраны')
      );
    });
  },
  true
);
document.addEventListener('change', event =>
  run(async () => {
    const el = event.target;
    if (el.dataset?.presenceSetting) {
      state = await call('presenceSetting', { name: el.dataset.presenceSetting, value: el.checked });
      // What the feed shows follows the settings at once.
      if (el.dataset.presenceSetting.startsWith('activity'))
        activityState = { loading: false, list: null, error: '' };
      render();
    } else if (el.id === 'activity-days') {
      state = await call('presenceSetting', { name: 'activityDays', value: Number(el.value) });
      activityState = { loading: false, list: null, error: '' };
      render();
    } else if (el.id === 'notify-who') {
      state = await call('presenceSetting', { name: 'notifyWho', value: el.value });
      render();
    } else if (el.dataset?.notifyFriend) {
      state = await call('presenceSetting', {
        name: 'notifyFriend',
        value: { key: el.dataset.notifyFriend, on: el.checked },
      });
      // Only the counter: the list keeps its order and scroll while ticking.
      const hint = el.closest('.notify-who')?.querySelector('.hint');
      if (hint)
        hint.textContent = t(
          'Уведомления о входе в сеть и начале игры приходят только о друзьях, отмеченных ниже. Выбрано: {0}',
          [(state.settings.notifyFriends || []).length]
        );
    } else if (el.id === 'overlay-hotkey') {
      state = await call('presenceSetting', { name: 'overlayHotkey', value: el.value });
      render();
    } else if (el.id === 'my-status-select') {
      await call('setStatus', el.value);
      state = await call('stateUpdate');
      render();
    }
  })
);
// Search in «Только о выбранных»: the list is redrawn, the field keeps its focus.
document.addEventListener('input', event => {
  if (event.target.id !== 'notify-friend-search') return;
  notifyFriendFilter = event.target.value;
  const box = $('#notify-friends');
  if (box) box.innerHTML = notifyFriendList();
});
// The friends' activity and my status change without the main window asking.
api?.onSocialEvent?.(ev => {
  if (ev.type === 'activity' && activityState.list) {
    activityState.list = [ev.entry, ...activityState.list];
    if (page === 'activity') render();
  }
  if (ev.type === 'my-status' && state.settings.myStatus !== ev.status) {
    state.settings.myStatus = ev.status;
    if (page === 'settings') render();
  }
});
