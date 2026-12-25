// Nexus window: web pages on the page itself — СООБЩЕСТВО (Обсуждения, Мастерская,
// Торговая площадка), the profile menu, links of store and game pages, chat links.
// The main process (src/main/community-view.cjs) tells the kind of a site and guards the
// <webview>s: 'steam' has the Steam account's session, 'web' (any other site) the Nexus
// browser's profile. A guest cannot change its session, so each kind has its own webview.
// They live outside #content, so redrawing a page never reloads them.
/* global page, demo, api, state, call, esc, $, setPage, render, run, setClientMenu,
   viewHistory, viewIndex, historyStep, highlightNav */
const COMMUNITY_PAGES = {
  discussions: { name: t('Обсуждения'), url: 'https://steamcommunity.com/discussions/' },
  workshop: { name: t('Мастерская'), url: 'https://steamcommunity.com/workshop/' },
  market: { name: t('Торговая площадка'), url: 'https://steamcommunity.com/market/' },
};
// Pages of my own Steam profile, by the path after /my/ (or /id/<me>/).
const MY_PAGES = [
  [/^friends\/add/, t('Добавить друга')],
  [/^groups/, t('Группы')],
  [/^(screenshots|images|videos|myworkshopfiles)/, t('Контент')],
  [/^inventory/, t('Инвентарь')],
  [/^badges/, t('Значки')],
  [/^edit/, t('Редактирование профиля')],
];
const COMMUNITY_HIDE_CSS =
  '#global_header, .responsive_header, #responsive_page_menu, .responsive_page_menu_ctn { display: none !important; }' +
  ' .responsive_page_content { padding-top: 0 !important; }';
// The page shown. section: a page of СООБЩЕСТВО; bar: the address line above it (those
// three have none, like the rest of Nexus).
let webPage = {
  kind: 'steam',
  url: COMMUNITY_PAGES.workshop.url,
  section: 'workshop',
  bar: false,
  title: '',
};
let webPagePending = null; // a link that came before the window was ready
let mySteamPath = ''; // /id/<me>/, where Steam sends /my/…
const webViews = { steam: null, web: null };

const webParse = url => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};
function communitySectionOf(u) {
  if (u?.hostname !== 'steamcommunity.com') return '';
  return (
    Object.keys(COMMUNITY_PAGES).find(k => u.pathname.startsWith(new URL(COMMUNITY_PAGES[k].url).pathname)) ||
    ''
  );
}
// The path inside my own Steam profile, or null for anyone else's page.
function myProfilePath(u) {
  const own = ['/my/', mySteamPath].filter(Boolean);
  for (const a of state?.accountList || [])
    if (a.provider === 'steam' && a.id) own.push(`/profiles/${a.id}/`);
  const base = own.find(p => u.pathname.startsWith(p));
  return base ? u.pathname.slice(base.length) : null;
}

// ---- where the page belongs: the lit menu tab and the breadcrumb ----------------------
function webPlace() {
  const u = webParse(webPage.url);
  if (!u) return { nav: '', root: '', name: '' };
  if (webPage.kind === 'steam' && u.hostname === 'store.steampowered.com')
    return { nav: 'store', root: t('МАГАЗИН'), name: '' };
  if (webPage.kind !== 'steam' || u.hostname !== 'steamcommunity.com')
    return { nav: '', root: u.hostname.toUpperCase(), name: '' };
  const mine = myProfilePath(u);
  if (mine !== null)
    return {
      nav: 'profile',
      root: t('ПРОФИЛЬ'),
      name: MY_PAGES.find(([re]) => re.test(mine))?.[1] || '',
    };
  return { nav: 'community', root: t('СООБЩЕСТВО'), name: COMMUNITY_PAGES[webPage.section]?.name || '' };
}
const communityNav = () => webPlace().nav;
function communityCrumb() {
  const { root, name } = webPlace();
  // «Steam Community :: Guide :: …» → «Guide :: …»
  const title = webPage.title.replace(/^[^:]{0,30}Steam[^:]{0,30}\s::\s/, '').slice(0, 80);
  const last = name ? name.toUpperCase() : title;
  return esc(root) + (last ? ` <span>/ ${esc(last)}</span>` : '');
}
function drawWebPage() {
  if (page !== 'community') return;
  $('#breadcrumb').innerHTML = communityCrumb();
  highlightNav();
  const u = webParse(webPage.url);
  $('#web-bar').hidden = !webPage.bar || !api;
  $('#web-host').textContent = u ? (u.protocol === 'https:' ? '' : u.protocol + '//') + u.host : '';
  $('#web-path').textContent = u ? u.pathname + u.search : '';
  $('#web-address').title = webPage.url;
  communityButtons();
}

// ---- history ----------------------------------------------------------------------------
// Each address opened from Nexus is a step of the window's history (app-library.js) and
// keeps the place reached in it; steps inside the page are the webview's own.
const webPageSub = () => JSON.stringify([webPage.kind, webPage.url, webPage.section, webPage.bar]);
function restoreWebPage(sub) {
  const [kind, url, section, bar] = JSON.parse(sub);
  webPage = { kind, url, section, bar, title: '' };
}
function keepWebPlace() {
  const step = viewHistory[viewIndex];
  if (step?.page === 'community') step.sub = webPageSub();
}
function webCanStep(step) {
  const v = webViews[webPage.kind];
  // An address still opening has no history yet: the webview has the one before it.
  if (page !== 'community' || !v?.__ready || v.__opening) return false;
  return step < 0 ? v.canGoBack() : v.canGoForward();
}
// Nexus's «←» «→» step through the page's own history first.
function communityStep(step) {
  if (!webCanStep(step)) return false;
  const v = webViews[webPage.kind];
  if (step < 0) v.goBack();
  else v.goForward();
  return true;
}
function communityButtons() {
  if (page !== 'community') return;
  $('#nav-back').disabled = viewIndex <= 0 && !webCanStep(-1);
  $('#nav-forward').disabled = viewIndex >= viewHistory.length - 1 && !webCanStep(1);
}

// ---- the webviews -------------------------------------------------------------------------
// The view reached an address: by a link, «←», «→» or a redirect.
function webMoved(v) {
  const url = v.getURL();
  if (!url || url === 'about:blank') return;
  const asked = v.__at;
  v.__at = url;
  if (v.__opening) {
    // A page opened from Nexus starts its history anew: «←» from it leads back to Nexus.
    v.__opening = false;
    v.clearHistory();
  }
  const u = webParse(url);
  if (/^https:\/\/steamcommunity\.com\/my\//.test(asked))
    mySteamPath = /^\/(id|profiles)\/[^/]+\//.exec(u.pathname)?.[0] || mySteamPath;
  if (webViews[webPage.kind] !== v || page !== 'community') return;
  // An item of the Workshop still belongs to «Мастерская», though its address does not say so.
  webPage = { ...webPage, url, section: communitySectionOf(u) || webPage.section };
  keepWebPlace();
  drawWebPage();
}
function createWebView(kind, url) {
  const v = document.createElement('webview');
  v.className = 'community-view ' + kind;
  // Without it target=_blank does nothing; the main process decides where such links open.
  v.setAttribute('allowpopups', '');
  v.setAttribute('src', url);
  const status = text => {
    if (webViews[webPage.kind] === v) $('#community-status').textContent = text;
  };
  const moved = () => {
    status('');
    webMoved(v);
  };
  v.addEventListener('dom-ready', () => {
    v.__ready = true;
    // Nexus has its own navigation: hide Steam's site header (logo, МАГАЗИН/СООБЩЕСТВО…, «Установить Steam»).
    if (kind === 'steam') v.insertCSS(COMMUNITY_HIDE_CSS).catch(() => {});
    communityButtons();
  });
  v.addEventListener('did-navigate', () => {
    if (webViews[webPage.kind] === v) webPage.title = '';
    moved();
  });
  v.addEventListener('did-navigate-in-page', moved);
  v.addEventListener('page-title-updated', e => {
    if (webViews[webPage.kind] !== v) return;
    webPage.title = String(e.title || '');
    if (page === 'community') $('#breadcrumb').innerHTML = communityCrumb();
  });
  v.addEventListener('did-start-loading', () => status(t('Загрузка…')));
  v.addEventListener('did-stop-loading', () => {
    status('');
    communityButtons();
  });
  v.addEventListener('did-fail-load', e => {
    // -3: interrupted by the next page or a download; -2: a redirect the main process took over.
    if (e.isMainFrame && e.errorCode !== -3 && e.errorCode !== -2)
      // After did-stop-loading, which clears the line.
      setTimeout(() => status(t('Страница не загрузилась — нажмите ↻')), 0);
  });
  v.addEventListener('render-process-gone', () => status(t('Страница перестала работать — нажмите ↻')));
  $('#community').append(v);
  return v;
}
function loadWebPage() {
  const { kind, url } = webPage;
  const v = webViews[kind];
  if (!v) webViews[kind] = createWebView(kind, url);
  // A new page interrupts the one still loading (ERR_ABORTED): not an error.
  else if (v.__ready) v.loadURL(url).catch(() => {});
  else v.setAttribute('src', url);
  webViews[kind].__at = url;
  webViews[kind].__opening = true;
}
function reloadWebPage() {
  const v = webViews[webPage.kind];
  if (!v) return;
  // A page that never opened is asked for again.
  if (!v.__ready || v.__opening) loadWebPage();
  else v.reload();
}
// The webview on the page is seen and heard; the other one, and both on other pages, are
// hidden (they keep their place) and silent.
function showWebViews(kind) {
  for (const [k, v] of Object.entries(webViews)) {
    if (!v) continue;
    v.hidden = k !== kind;
    if (v.__ready && !!v.__muted !== v.hidden) v.setAudioMuted((v.__muted = v.hidden));
  }
}
// Called by render(): the page shows the webview, other pages hide it.
function renderCommunity() {
  const host = $('#community');
  if (!host) return;
  const on = page === 'community';
  host.hidden = !on;
  if (!on) return showWebViews('');
  if (!api || (demo && webPage.section)) {
    $('#community-status').textContent = t('В демонстрационном режиме сообщество Steam не открывается.');
    showWebViews('');
  } else {
    const v = webViews[webPage.kind];
    if (v?.__at !== webPage.url) loadWebPage();
    // Back to a page that stayed open: its title comes with no event.
    else if (!webPage.title && v.__ready && !v.__opening) webPage.title = v.getTitle();
    showWebViews(webPage.kind);
  }
  drawWebPage();
}

// ---- opening ------------------------------------------------------------------------------
// The main process asks to show a page: { url, kind, renew } for a link of Nexus, with
// `from` when a page itself leads to the other kind of site; { step } for Alt+← / Alt+→.
function openWebPage(p) {
  if (!state) return (webPagePending = p);
  if (p?.step) return run(() => historyStep(p.step));
  if (!p?.url || !Object.hasOwn(webViews, p.kind)) return;
  // A page out of sight must not bring itself to the front.
  if (p.from && (page !== 'community' || p.from !== webPage.kind)) return;
  const left = webViews[webPage.kind];
  // An address that only leads elsewhere is not a step: «←» would come back here again.
  const passing = !!p.from && !!left?.__opening;
  if (passing) left.__at = '';
  if (p.renew) {
    webViews.steam?.remove();
    webViews.steam = null;
  }
  // The same address asked again is read again.
  if (webViews[p.kind]) webViews[p.kind].__at = '';
  const section = Object.keys(COMMUNITY_PAGES).find(k => COMMUNITY_PAGES[k].url === p.url) || '';
  webPage = { kind: p.kind, url: p.url, section, bar: !section, title: '' };
  if (passing) keepWebPlace();
  // A link of the game's «Свойства» or of Big Picture: the page must not open under them.
  document.querySelector('dialog[open] [data-props-close]')?.closest('dialog').close();
  globalThis.bigPicture?.exit();
  return run(() => setPage('community'));
}
// The window has its state: a link clicked meanwhile opens now.
function webPagesReady() {
  if (webPagePending) openWebPage(webPagePending);
  webPagePending = null;
}
// From the menu СООБЩЕСТВО (app-events.js).
async function openCommunity(section) {
  if (!Object.hasOwn(COMMUNITY_PAGES, section)) return;
  const { url } = COMMUNITY_PAGES[section];
  if (api && !demo) return call('openLink', url);
  webPage = { kind: 'steam', url, section, bar: false, title: '' };
  await setPage('community');
}
$('#web-reload').addEventListener('click', () => reloadWebPage());
$('#web-separate').addEventListener('click', () => run(() => call('openLinkWindow', webPage.url)));

// ---- the wheel click: a page in a window of its own -----------------------------------------
// The call that opens the button's web page in the Nexus browser; null for a button that
// leads to no web page.
function windowCallOf(el) {
  const d = el?.dataset;
  if (!d || el.disabled) return null;
  if (d.openLink) return ['openLinkWindow', d.openLink];
  if (d.newsUrl) return ['openLinkWindow', d.newsUrl];
  if (d.newsLink) return ['openLinkWindow', d.newsLink];
  if (d.workshopItem) return ['openWorkshop', { id: d.workshopItem, window: true }];
  if (d.workshopApp) return ['openWorkshop', { appId: d.workshopApp, window: true }];
  if (d.menuAction === 'community') return ['openLinkWindow', COMMUNITY_PAGES[d.section].url];
  if (d.menuAction === 'activate-steam')
    return ['openLinkWindow', 'https://store.steampowered.com/account/registerkey'];
  if (d.menuAction === 'my-badges') return ['openLinkWindow', 'https://steamcommunity.com/my/badges/'];
  return null;
}
function openInOwnWindow(event) {
  const el = event.target.closest?.('button');
  const target = windowCallOf(el);
  if (!target) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  // The menu closes as after a normal pick.
  el.closest('.nav-group')?.classList.add('closed');
  setClientMenu(null);
  document.activeElement?.blur?.();
  run(() => call(...target));
}
document.addEventListener('auxclick', event => event.button === 1 && openInOwnWindow(event));
// Ctrl+click does the same, before the buttons' own click.
document.addEventListener(
  'click',
  event => event.button === 0 && (event.ctrlKey || event.metaKey) && openInOwnWindow(event),
  true
);
// No autoscroll cursor on such a button.
document.addEventListener('mousedown', event => {
  if (event.button === 1 && windowCallOf(event.target.closest?.('button'))) event.preventDefault();
});
