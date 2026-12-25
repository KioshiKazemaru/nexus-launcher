'use strict';
// «Настройки» → «Внешний вид» and its effect on the window (ui/theme.js does the colours).
// Settings live in state.settings.appearance; a slider shows its value at once and
// saves when released.

const T = window.NexusTheme;
let appearanceApplied = ''; // the settings the window shows now (JSON)
let appearanceBar = ''; // the colours given to the window's own buttons
let appearanceDraft = null; // a slider being moved: the look before it is saved

// The look the window shows: with «Смена темы» on, the light or the dark theme of now.
const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)');
function appearanceNow() {
  const a = T.normalize(appearanceDraft || state.settings?.appearance);
  return {
    ...a,
    theme: T.activeTheme(a, { systemDark: !!systemDark?.matches, hour: new Date().getHours() }),
  };
}
// The system switching between light and dark, and the clock passing an hour.
systemDark?.addEventListener?.('change', () => state.settings && applyAppearance());
setInterval(() => state.settings && applyAppearance(), 60000);
// The background picture's address (none: '').
function backgroundUrl(a) {
  const b = a.background;
  if (b.kind === 'image' && b.image) return `nexus-art://background/${b.image}`;
  if (b.kind !== 'game' || !b.game) return '';
  const g = (state.games || []).find(x => x.id === b.game);
  if (!g) return '';
  return (
    safeImage(g.hero) ||
    (g.steam && !demo
      ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${g.steam}/library_hero.jpg`
      : artwork(g))
  );
}
// Everything of the look onto the window; cheap when nothing changed.
function applyAppearance() {
  const a = appearanceNow();
  const bg = backgroundUrl(a);
  const key = JSON.stringify([a, bg]);
  if (key === appearanceApplied) return;
  const before = appearanceApplied ? JSON.parse(appearanceApplied)[0] : null;
  appearanceApplied = key;
  const body = document.body;
  body.dataset.theme = a.theme;
  body.dataset.themeBase = T.themeOf(a).base;
  body.classList.toggle('reduce-motion', a.reduceMotion);
  body.classList.toggle('has-background', !!bg);
  document.documentElement.style.setProperty('--cover-min', a.cover + 'px');
  // The game pages' art under the theme's colour: in every theme but the original Steam
  // one, and in that one too once the strength is changed.
  document.documentElement.style.setProperty('--art-veil', a.pageArt + '%');
  document.documentElement.style.setProperty('--art-veil-light', Math.round(40 + a.pageArt * 0.6) + '%');
  body.classList.toggle('art-veil', a.theme !== 'steam' || a.pageArt !== T.DEFAULTS.pageArt);
  body.classList.toggle('art-raw', a.pageArt === 0);
  // The colours, sizes and font: one sheet after style.css, rebuilt only when they change.
  const custom = c => (a.theme === 'custom' ? JSON.stringify(c) : '');
  const look = [
    a.theme,
    a.accent,
    a.density,
    a.font,
    a.fontScale,
    !!bg && a.background.panels,
    custom(a.custom),
  ];
  const lookBefore =
    before &&
    [
      before.theme,
      before.accent,
      before.density,
      before.font,
      before.fontScale,
      body.dataset.hadBackground === '1' && before.background.panels,
      before.theme === 'custom' ? JSON.stringify(before.custom) : '',
    ].join('|');
  if (look.join('|') !== lookBefore) {
    let sheet = $('#nexus-theme');
    if (!sheet) {
      sheet = document.createElement('style');
      sheet.id = 'nexus-theme';
      document.head.append(sheet);
    }
    sheet.textContent = T.buildCss(document.styleSheets, T.options(a, { backgroundOn: !!bg }));
  }
  body.dataset.hadBackground = bg ? '1' : '';
  let layer = $('#app-background');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'app-background';
    layer.setAttribute('aria-hidden', 'true');
    body.prepend(layer);
  }
  layer.style.backgroundImage = bg ? `url("${bg.replace(/["\\]/g, '')}")` : '';
  layer.style.setProperty('--bg-blur', a.background.blur + 'px');
  layer.style.setProperty('--bg-shade', a.background.shade / 100);
  layer.hidden = !bg;
  if (bg && bgNatural.url !== bg) loadBackgroundSize(bg);
  placeBackground();
  api?.setZoom?.(a.scale / 100);
  document.documentElement.style.setProperty('--ui-zoom', a.scale / 100);
  // The window's own buttons (Windows, Linux) in the colours of the theme.
  const bar = T.preview(a.theme, '', a.custom);
  // The theme's own background colour, for the pictures of the pages (style.css).
  document.documentElement.style.setProperty('--theme-bg', bar.bg);
  const colors = JSON.stringify({ color: bar.bg, symbolColor: bar.text });
  if (api?.windowColors && colors !== appearanceBar) {
    appearanceBar = colors;
    api.windowColors(JSON.parse(colors)).catch(() => {});
  }
  // The friends and chat windows wear the same look (ui/social-look.js).
  sendLook(a, bg);
  // Menu items the user does not need.
  for (const nav of T.HIDEABLE_NAV) {
    const button = document.querySelector(`.topbar nav button.nav[data-page="${nav}"]`);
    const item = button?.closest('.nav-group') || button;
    if (item) item.hidden = a.hiddenNav.includes(nav);
  }
}
async function sendLook(a = appearanceNow(), bg = backgroundUrl(a)) {
  if (demo || !api?.socialLook) return;
  try {
    const size = await call('socialLook', { appearance: a, background: bg });
    if (!size?.width || (size.width === friendsSize.width && size.height === friendsSize.height)) return;
    friendsSize = size;
    placeBackground();
  } catch {}
}
// ---- where the background picture sits ------------------------------------------------
// The picture fills the window («cover») times zoom; x, y choose the part that shows.
// The settings show the whole picture with a frame of what the window shows; the frame
// is dragged.
// The friends window may show another part of it: bgPlace is the one being chosen.
let bgPlace = 'main'; // main | friends
let friendsSize = { width: 330, height: 780 };
let bgNatural = { url: '', w: 0, h: 0 };
const placeNow = b => {
  const { x, y, zoom } = (bgPlace === 'friends' && b.friends) || b;
  return { x, y, zoom };
};
const placePatch = patch => ({
  background:
    bgPlace === 'friends' ? { friends: { ...placeNow(appearanceNow().background), ...patch } } : patch,
});
// The friends window may have changed its size while it was in front.
addEventListener('focus', () => bgPlace === 'friends' && $('#bg-pad') && sendLook());
function loadBackgroundSize(url) {
  bgNatural = { url, w: 0, h: 0 };
  const img = new Image();
  img.onload = () => {
    if (bgNatural.url !== url) return;
    bgNatural = { url, w: img.naturalWidth, h: img.naturalHeight };
    placeBackground();
  };
  img.src = url;
}
function backgroundGeometry(b, friends = false) {
  const layer = $('#app-background');
  if (!layer || !bgNatural.w) return null;
  // The picture is larger than the window by the blur of its edges.
  const edge = 4 * appearanceNow().background.blur;
  const r = friends
    ? { width: friendsSize.width + edge, height: friendsSize.height + edge }
    : layer.getBoundingClientRect();
  const W = r.width || innerWidth,
    H = r.height || innerHeight;
  const s = Math.max(W / bgNatural.w, H / bgNatural.h) * (b.zoom / 100);
  return {
    w: bgNatural.w * s,
    h: bgNatural.h * s,
    fw: Math.min(1, W / (bgNatural.w * s)),
    fh: Math.min(1, H / (bgNatural.h * s)),
  };
}
function placeBackground() {
  const layer = $('#app-background');
  if (!layer) return;
  const b = appearanceNow().background;
  const g = backgroundGeometry(b);
  layer.style.backgroundSize = g ? `${g.w}px ${g.h}px` : '';
  layer.style.backgroundPosition = `${b.x}% ${b.y}%`;
  placeFrame(b);
}
function placeFrame(b) {
  const place = placeNow(b);
  const g = backgroundGeometry(place, bgPlace === 'friends');
  const same = $('#bg-same');
  if (same) same.disabled = !b.friends;
  const pad = $('#bg-pad'),
    frame = $('#bg-frame');
  if (!pad || !frame) return;
  if (bgNatural.w) pad.style.aspectRatio = `${bgNatural.w} / ${bgNatural.h}`;
  if (!g) return (frame.hidden = true);
  frame.hidden = false;
  frame.style.width = g.fw * 100 + '%';
  frame.style.height = g.fh * 100 + '%';
  frame.style.left = (1 - g.fw) * place.x + '%';
  frame.style.top = (1 - g.fh) * place.y + '%';
  pad.classList.toggle('fits', g.fw > 0.99 && g.fh > 0.99);
}
let placeQueued = false;
addEventListener('resize', () => {
  if (placeQueued) return;
  placeQueued = true;
  requestAnimationFrame(() => {
    placeQueued = false;
    placeBackground();
  });
});
// The frame's centre follows the pointer; the part of the picture under it shows.
function padPosition(e) {
  const pad = $('#bg-pad');
  const g = backgroundGeometry(placeNow(appearanceNow().background), bgPlace === 'friends');
  if (!pad || !g) return null;
  const r = pad.getBoundingClientRect();
  const axis = (p, size) =>
    size >= 0.99 ? 50 : Math.round(Math.min(1, Math.max(0, (p - size / 2) / (1 - size))) * 100);
  return { x: axis((e.clientX - r.left) / r.width, g.fw), y: axis((e.clientY - r.top) / r.height, g.fh) };
}
let padDrag = null;
document.addEventListener('pointerdown', e => {
  const pad = e.target.closest?.('#bg-pad');
  if (!pad || demo) return;
  pad.setPointerCapture(e.pointerId);
  padDrag = padPosition(e);
  if (padDrag) previewAppearance(placePatch(padDrag));
});
document.addEventListener('pointermove', e => {
  if (!padDrag) return;
  padDrag = padPosition(e) || padDrag;
  previewAppearance(placePatch(padDrag));
});
document.addEventListener('pointerup', () => {
  if (!padDrag) return;
  const p = padDrag;
  padDrag = null;
  run(() => saveAppearance(placePatch(p), { rerender: false }));
});
// A page whose menu item is hidden is not opened at start: the library instead.
const PAGE_MENU = {
  store: 'store',
  wishlist: 'store',
  tracking: 'tracking',
  activity: 'activity',
  news: 'activity',
  profile: 'profile',
};
function appearanceAllows(p) {
  return appearanceNow().hiddenNav.includes(PAGE_MENU[p]) ? 'library' : p;
}
// «Стартовая страница»: null keeps the last one.
function appearanceStartPage() {
  const a = appearanceNow();
  return a.startPage === 'last' ? null : appearanceAllows(a.startPage);
}

// ---- the settings section -----------------------------------------------------------
// A small window in the theme: the menu, the list of games and two cards of a page.
function themeSwatch(id, accent, custom = null) {
  const p = T.preview(id, accent, custom);
  const vars = `--ts-bg:${p.bg};--ts-panel:${p.panel};--ts-text:${p.text};--ts-accent:${p.accent};--ts-top:${p.top};--ts-side:${p.side};--ts-muted:${p.muted}`;
  const card =
    '<span class="ts-card"><span class="ts-art"></span><b></b><b class="ts-short"></b><i></i></span>';
  return `<span class="theme-swatch" style="${vars}" aria-hidden="true"><span class="ts-top"><i></i><b></b><b></b></span><span class="ts-body"><span class="ts-side"><b></b><b class="ts-short"></b><b></b><b class="ts-short"></b></span><span class="ts-main">${card}${card}</span></span></span>`;
}
function themeTile(id, a) {
  const th = T.THEMES[id];
  return `<button class="theme-tile ${a.theme === id ? 'active' : ''}" data-theme-pick="${id}" aria-pressed="${a.theme === id}" title="${esc(t(th.name))}">${themeSwatch(id, a.theme === id ? a.accent : id === 'custom' ? a.custom.accent : '', a.custom)}<span class="theme-name">${esc(t(th.name))}</span></button>`;
}
function rangeField(id, label, value, min, max, step, unit) {
  return `<label class="field appearance-range">${label} <output data-range-out="${id}">${value}${unit}</output><input type="range" data-appearance-range="${id}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${value}" ${demo ? 'disabled' : ''}></label>`;
}
function selectField(id, label, value, options) {
  return `<label class="field">${label}<select data-appearance-select="${id}" ${demo ? 'disabled' : ''}>${options
    .map(
      ([v, text]) =>
        `<option value="${esc(v)}" ${String(value) === String(v) ? 'selected' : ''}>${esc(text)}</option>`
    )
    .join('')}</select></label>`;
}
function checkField(id, label, on) {
  return `<label class="check"><input type="checkbox" data-appearance-check="${id}" ${on ? 'checked' : ''} ${demo ? 'disabled' : ''}> ${label}</label>`;
}
function appearanceThemeCard(a) {
  const tiles = Object.keys(T.THEMES)
    .map(id => themeTile(id, a))
    .join('');
  const swatch = c =>
    `<button class="accent-swatch ${a.accent === c ? 'active' : ''}" data-accent-pick="${c}" style="background:${c}" title="${c}" aria-label="${c}" aria-pressed="${a.accent === c}"></button>`;
  return `<section class="settings-card appearance-card"><h3>${t('Тема оформления')}</h3><p>${t('Цвета всего окна Nexus. Меняются сразу, без перезапуска.')}</p><div class="theme-grid">${tiles}</div>${appearanceCustomFields(a)}${appearanceAutoFields(a)}<h3>${t('Цвет акцента')}</h3><p>${t('Кнопки, ссылки и выделение. «Как в теме» — цвет, подобранный к теме.')}</p><div class="accent-row"><button class="accent-swatch theme-default ${a.accent ? '' : 'active'}" data-accent-pick="" title="${t('Как в теме')}" aria-pressed="${!a.accent}">${t('Как в теме')}</button>${T.ACCENTS.map(swatch).join('')}<label class="accent-custom" title="${t('Свой цвет')}"><input type="color" id="accent-custom" value="${a.accent || T.themeOf(a).accent}" ${demo ? 'disabled' : ''}> ${t('Свой…')}</label></div></section>`;
}
// «Своя»: the base, the tint and how strong it is, the lightness of the panels.
const HUE_TRACK = 'linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)';
function appearanceCustomFields(a) {
  if (a.theme !== 'custom') return '';
  const c = a.custom;
  return `<h3>${t('Своя тема')}</h3><p>${t('Цвет текста Nexus подбирает сам, чтобы он оставался читаемым.')}</p><div class="appearance-fields custom-theme">${selectField(
    'customBase',
    t('Основа'),
    c.base,
    [
      ['dark', t('Тёмная')],
      ['light', t('Светлая')],
    ]
  )}${rangeField('customHue', t('Оттенок'), c.hue, 0, 359, 1, '°').replace('<input ', `<input style="background:${HUE_TRACK}" `)}${rangeField('customSat', t('Насыщенность'), c.sat, 0, 160, 5, '%')}${c.base === 'dark' ? rangeField('customSurface', t('Яркость панелей'), c.surface, 30, 170, 5, '%') : ''}</div>`;
}
// «Смена темы»: a light theme by day and a dark one by night.
function appearanceAutoFields(a) {
  const themes = light =>
    Object.keys(T.THEMES)
      .filter(id => id !== 'custom' && T.isLight(id) === light)
      .map(id => [id, t(T.THEMES[id].name)]);
  const hours = Array.from({ length: 24 }, (_, h) => [h, String(h).padStart(2, '0') + ':00']);
  const pick =
    a.themeAuto === 'off'
      ? ''
      : selectField('lightTheme', t('Светлая тема'), a.lightTheme, themes(true)) +
        selectField('darkTheme', t('Тёмная тема'), a.darkTheme, themes(false));
  const clock =
    a.themeAuto === 'time'
      ? selectField('dayStart', t('Светлая с'), a.dayStart, hours) +
        selectField('nightStart', t('Тёмная с'), a.nightStart, hours)
      : '';
  const hint =
    a.themeAuto === 'off'
      ? ''
      : `<p class="hint">${t('Карточка темы выше тоже меняет светлую или тёмную тему — смотря какая она.')}</p>`;
  return `<h3>${t('Смена темы')}</h3><div class="appearance-fields">${selectField(
    'themeAuto',
    t('Светлая днём, тёмная ночью'),
    a.themeAuto,
    [
      ['off', t('Не менять')],
      ['system', t('Как в системе')],
      ['time', t('По времени суток')],
    ]
  )}${pick}${clock}</div>${hint}`;
}
function appearanceSizeCard(a) {
  const fonts = Object.entries(T.FONTS).map(([id, f]) => [id, t(f.name)]);
  return `<section class="settings-card appearance-card"><h3>${t('Размеры и шрифт')}</h3><div class="appearance-fields">${rangeField('scale', t('Масштаб интерфейса'), a.scale, 70, 150, 5, '%')}${rangeField('fontScale', t('Размер текста'), a.fontScale, 85, 130, 5, '%')}${rangeField('cover', t('Размер обложек в библиотеке'), a.cover, 100, 260, 10, ' px')}${selectField(
    'density',
    t('Плотность'),
    a.density,
    [
      ['normal', t('Обычная')],
      ['compact', t('Компактная — меньше отступов')],
    ]
  )}${selectField('font', t('Шрифт'), a.font, fonts)}</div>${checkField('reduceMotion', t('Меньше анимаций'), a.reduceMotion)}<p class="hint">${t('Без плавных переходов и движения — для слабых ПК и тех, кому движение мешает.')}</p></section>`;
}
// The whole picture with the frame of the window over it.
function backgroundPad(a) {
  const url = backgroundUrl(a);
  if (!url) return '';
  setTimeout(placeBackground, 0);
  const friends = bgPlace === 'friends';
  const which = [
    ['main', t('Окно Nexus')],
    ['friends', t('Список друзей')],
  ]
    .map(
      ([id, name]) =>
        `<button type="button" class="ghost" data-bg-place="${id}" aria-pressed="${bgPlace === id}">${name}</button>`
    )
    .join('');
  const hint = friends
    ? t(
        'Рамка показывает, какая часть картинки видна в списке друзей. Пока вы её не сдвинули, она такая же, как в окне Nexus.'
      )
    : t(
        'Перетащите рамку: то, что внутри, видно в окне. «Увеличение» делает рамку меньше — её можно двигать по всей картинке.'
      );
  const extra = friends
    ? ` <button class="ghost" id="bg-same" ${demo || !a.background.friends ? 'disabled' : ''}>${t('Как в окне Nexus')}</button> <button class="ghost" id="bg-friends" ${demo ? 'disabled' : ''}>${t('Открыть список друзей')}</button>`
    : '';
  return `<div class="bg-which" role="group" aria-label="${t('Где видна картинка')}">${which}</div><div class="bg-place"><div class="bg-pad" id="bg-pad" style="background-image:url(&quot;${esc(url.replace(/["\\]/g, ''))}&quot;)" title="${t('Перетащите рамку: то, что внутри, видно в окне')}"><span id="bg-frame" hidden></span></div><div><p class="hint">${hint}</p><p class="hint bg-fits">${t('Картинка целиком помещается в окно — увеличьте её, чтобы выбрать часть.')}</p><button class="ghost" id="bg-center" ${demo ? 'disabled' : ''}>${t('По центру')}</button>${extra}</div></div>`;
}
// The game of the background: a field that searches the library as you type.
function pickerGames() {
  return (state.games || [])
    .filter(g => g.steam || safeImage(g.hero) || artwork(g))
    .sort((x, y) => x.name.localeCompare(y.name));
}
function gamePicker(id) {
  const name = pickerGames().find(g => g.id === id)?.name || '';
  return `<div class="field game-picker"><label for="bg-game">${t('Игра')}</label><input id="bg-game" type="text" role="combobox" aria-expanded="false" aria-controls="bg-game-list" autocomplete="off" spellcheck="false" placeholder="${t('Найти игру…')}" value="${esc(name)}" data-name="${esc(name)}" ${demo ? 'disabled' : ''}><div id="bg-game-list" class="game-picker-list" role="listbox" hidden></div></div>`;
}
function fillGamePicker(text) {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = pickerGames().filter(g => words.every(w => g.name.toLowerCase().includes(w)));
  const chosen = appearanceNow().background.game;
  const list = $('#bg-game-list');
  list.innerHTML = found.length
    ? found
        .map(
          g =>
            `<button type="button" role="option" tabindex="-1" data-bg-game="${esc(g.id)}" aria-selected="${g.id === chosen}">${esc(g.name)}</button>`
        )
        .join('')
    : `<p>${t('Ничего не найдено')}</p>`;
  list.hidden = false;
  $('#bg-game').setAttribute('aria-expanded', 'true');
  // Typing: Enter takes the first game found. Just opened: the list starts at the chosen one.
  markPicked(words.length ? list.querySelector('button') : list.querySelector('[aria-selected=true]'));
}
function markPicked(el) {
  $('#bg-game-list .picked')?.classList.remove('picked');
  el?.classList.add('picked');
  el?.scrollIntoView({ block: 'nearest' });
}
function closeGamePicker() {
  const field = $('#bg-game');
  if (!field) return;
  $('#bg-game-list').hidden = true;
  field.setAttribute('aria-expanded', 'false');
  field.value = field.dataset.name;
}
function appearanceBackgroundCard(a) {
  const b = a.background;
  const game = b.kind === 'game' ? gamePicker(b.game) : '';
  const picture =
    b.kind === 'image'
      ? `<div class="account-actions"><button class="secondary" id="appearance-image">${b.image ? t('Другая картинка…') : t('Выбрать картинку…')}</button></div>`
      : '';
  const sliders =
    b.kind === 'none'
      ? ''
      : `${backgroundPad(a)}<div class="appearance-fields">${rangeField('zoom', t('Увеличение'), placeNow(b).zoom, 100, 300, 5, '%')}${rangeField('blur', t('Размытие'), b.blur, 0, 30, 1, ' px')}${rangeField('shade', t('Затемнение картинки'), b.shade, 0, 90, 5, '%')}${rangeField('panels', t('Прозрачность панелей'), b.panels, 0, 80, 5, '%')}</div>`;
  return `<section class="settings-card appearance-card"><h3>${t('Фон')}</h3><p>${t('Картинка за интерфейсом Nexus: своя или обложка игры из библиотеки.')}</p><div class="appearance-fields">${selectField(
    'bgKind',
    t('Фон'),
    b.kind,
    [
      ['none', t('Без картинки')],
      ['image', t('Своя картинка')],
      ['game', t('Обложка игры')],
    ]
  )}${game}</div>${picture}${b.kind === 'image' && !b.image ? `<p class="hint">${t('Картинка ещё не выбрана.')}</p>` : ''}${sliders}<h3>${t('Страницы игр')}</h3><p>${t('Насколько цвет темы перекрывает арт игры в магазине: 0% — арт в своих цветах, 100% — сплошной цвет темы.')}</p><div class="appearance-fields">${rangeField('pageArt', t('Цвет темы поверх арта'), a.pageArt, 0, 100, 5, '%')}</div></section>`;
}
function appearanceLayoutCard(a) {
  const pages = [
    ['last', t('Последняя открытая')],
    ['store', t('Магазин')],
    ['library', t('Библиотека')],
    ['wishlist', t('Список желаемого')],
    ['tracking', t('Скидки')],
    ['activity', t('Сообщество')],
    ['downloads', t('Загрузки')],
  ];
  const navNames = {
    store: t('Магазин'),
    activity: t('Сообщество'),
    profile: t('Профиль'),
    tracking: t('Скидки'),
  };
  const nav = T.HIDEABLE_NAV.map(
    k =>
      `<label class="check"><input type="checkbox" data-appearance-nav="${k}" ${a.hiddenNav.includes(k) ? '' : 'checked'} ${demo ? 'disabled' : ''}> ${esc(navNames[k])}</label>`
  ).join('');
  return `<section class="settings-card appearance-card"><h3>${t('Интерфейс')}</h3><div class="appearance-fields">${selectField('startPage', t('Стартовая страница'), a.startPage, pages)}</div><h3>${t('Пункты верхнего меню')}</h3><p>${t('Снимите галочку, чтобы спрятать пункт. «Библиотека» и «Аккаунты» есть всегда.')}</p><div class="appearance-checks">${nav}</div>${checkField('hideWallet', t('Скрыть баланс кошелька в плашках профилей'), a.hideWallet)}</section>`;
}
function appearanceFileCard() {
  return `<section class="settings-card appearance-card"><h3>${t('Поделиться оформлением')}</h3><p>${t('Файл .nexustheme с темой, цветом, шрифтом и фоном (вместе с картинкой). Стартовая страница и меню в него не входят.')}</p><div class="account-actions"><button class="secondary" id="appearance-export" ${demo ? 'disabled' : ''}>${t('Сохранить в файл…')}</button><button class="secondary" id="appearance-import" ${demo ? 'disabled' : ''}>${t('Загрузить из файла…')}</button><button class="ghost" id="appearance-reset" ${demo ? 'disabled' : ''}>${t('Сбросить оформление')}</button></div></section>`;
}
// «Темы сообщества» (themes/ of the repository): null — not asked yet, 'loading',
// a list, or { error }.
let themeGallery = null;
async function loadThemeGallery(force = false) {
  themeGallery = 'loading';
  render();
  try {
    themeGallery = await call('themeGallery', { force });
  } catch (e) {
    themeGallery = { error: e.message || t('Не удалось загрузить темы сообщества') };
  }
  if (page === 'settings') render();
}
function galleryTile(x) {
  const th = T.THEMES[x.look.theme];
  const extra = [x.look.themeAuto !== 'off' ? t('день и ночь') : '', x.hasImage ? t('с картинкой') : '']
    .filter(Boolean)
    .join(' · ');
  return `<div class="gallery-tile">${themeSwatch(x.look.theme, x.look.accent, x.look.custom)}<div class="gallery-info"><strong>${esc(x.name)}</strong><small>${esc(x.author ? t('Автор: {0}', [x.author]) : t(th.name))}${extra ? ' · ' + esc(extra) : ''}</small>${x.description ? `<p>${esc(x.description)}</p>` : ''}</div><div class="account-actions"><button class="secondary" data-gallery-try="${esc(x.id)}" ${demo ? 'disabled' : ''}>${t('Посмотреть')}</button><button class="ghost" data-gallery-apply="${esc(x.id)}" ${demo ? 'disabled' : ''}>${t('Применить')}</button></div></div>`;
}
// «Посмотреть»: the whole window in a theme of the gallery until «Оставить» or «Вернуть».
// The picture of a theme with one comes only with «Оставить».
let galleryTrying = null; // the theme looked at
function tryGalleryTheme(id) {
  const x = Array.isArray(themeGallery) ? themeGallery.find(e => e.id === id) : null;
  if (!x) return;
  const now = T.normalize(state.settings?.appearance);
  const background =
    x.look.background.kind === 'image'
      ? { ...now.background, kind: 'none' }
      : { ...x.look.background, image: now.background.image };
  appearanceDraft = { ...now, ...x.look, background };
  galleryTrying = x;
  applyAppearance();
  galleryBar();
}
function galleryBar() {
  let bar = $('#gallery-try-bar');
  if (!galleryTrying) return bar?.remove();
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'gallery-try-bar';
    bar.setAttribute('role', 'status');
    document.body.append(bar);
  }
  bar.innerHTML = `<span>${t('Предпросмотр темы «{0}»', [esc(galleryTrying.name)])}${galleryTrying.hasImage ? ' · ' + t('картинка фона появится, если оставить') : ''}</span><button class="primary" id="gallery-keep">${t('Оставить')}</button><button class="secondary" id="gallery-back">${t('Вернуть как было')}</button>`;
}
async function endGalleryTry(keep) {
  const x = galleryTrying;
  galleryTrying = null;
  appearanceDraft = null;
  galleryBar();
  if (keep && x) {
    state = await call('themeGalleryApply', x.id);
    toast(t('Тема применена'));
  }
  appearanceApplied = '';
  applyAppearance();
  render();
}
function appearanceGalleryCard() {
  if (themeGallery === null && !demo) setTimeout(() => themeGallery === null && loadThemeGallery(), 0);
  let body;
  if (themeGallery === null || themeGallery === 'loading')
    body = `<p class="hint">${t('Загружаем темы…')}</p>`;
  else if (themeGallery.error) body = `<p class="hint">${esc(themeGallery.error)}</p>`;
  else if (!themeGallery.length) body = `<p class="hint">${t('Тем пока нет.')}</p>`;
  else body = `<div class="gallery-grid">${themeGallery.map(galleryTile).join('')}</div>`;
  return `<section class="settings-card appearance-card"><h3>${t('Темы сообщества')}</h3><p>${t('Оформления, которые прислали пользователи Nexus. «Применить» — как загрузить файл темы: стартовая страница и меню не меняются.')}</p>${body}<div class="account-actions"><button class="ghost" id="gallery-refresh" ${themeGallery === 'loading' ? 'disabled' : ''}>${t('Обновить список')}</button><button class="ghost" id="gallery-share">${t('Предложить свою тему…')}</button></div></section>`;
}
function appearanceCards() {
  const a = appearanceNow();
  return (
    appearanceThemeCard(a) +
    appearanceSizeCard(a) +
    appearanceBackgroundCard(a) +
    appearanceLayoutCard(a) +
    appearanceFileCard() +
    appearanceGalleryCard()
  );
}

// ---- changes ----------------------------------------------------------------------
async function saveAppearance(patch, { rerender = true } = {}) {
  appearanceDraft = null;
  // A change of its own ends the look at a community theme (the saved look is changed).
  if (galleryTrying) {
    galleryTrying = null;
    galleryBar();
  }
  state = await call('appearance', patch);
  applyAppearance();
  if (rerender) render();
}
// While a slider moves: the window follows it, the settings file waits for release.
function previewAppearance(patch) {
  const a = appearanceNow();
  appearanceDraft = {
    ...a,
    ...patch,
    background: { ...a.background, ...(patch.background || {}) },
  };
  applyAppearance();
}
const BG_KEYS = ['blur', 'shade', 'panels'];
const RESIZING = ['scale', 'fontScale'];
const CUSTOM_KEYS = { customHue: 'hue', customSat: 'sat', customSurface: 'surface' };
const rangePatch = (key, value) =>
  key === 'zoom'
    ? placePatch({ zoom: value })
    : BG_KEYS.includes(key)
      ? { background: { [key]: value } }
      : CUSTOM_KEYS[key]
        ? { custom: { ...T.normalize(state.settings?.appearance).custom, [CUSTOM_KEYS[key]]: value } }
        : { [key]: value };

document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset?.appearanceRange) {
    const out = document.querySelector(`[data-range-out="${el.dataset.appearanceRange}"]`);
    if (out) out.textContent = el.value + el.dataset.unit;
    // Scale and text size move the page under the slider: they apply on release.
    if (!RESIZING.includes(el.dataset.appearanceRange))
      previewAppearance(rangePatch(el.dataset.appearanceRange, Number(el.value)));
  } else if (el.id === 'accent-custom') previewAppearance({ accent: el.value });
});
document.addEventListener('change', e =>
  run(async () => {
    const el = e.target;
    const d = el.dataset || {};
    if (d.appearanceRange)
      // «Своя»: its card shows the new colours.
      return saveAppearance(rangePatch(d.appearanceRange, Number(el.value)), {
        rerender: !!CUSTOM_KEYS[d.appearanceRange],
      });
    if (el.id === 'accent-custom') return saveAppearance({ accent: el.value });
    if (d.appearanceCheck) return saveAppearance({ [d.appearanceCheck]: el.checked });
    if (d.appearanceNav) {
      const hidden = new Set(appearanceNow().hiddenNav);
      if (el.checked) hidden.delete(d.appearanceNav);
      else hidden.add(d.appearanceNav);
      return saveAppearance({ hiddenNav: [...hidden] });
    }
    if (!d.appearanceSelect) return;
    const key = d.appearanceSelect;
    if (key === 'bgKind') {
      if (el.value === 'image' && !appearanceNow().background.image) {
        // No picture yet: the file is chosen first.
        state = await call('appearanceImage');
        applyAppearance();
        return render();
      }
      return saveAppearance({ background: { kind: el.value } });
    }
    if (key === 'customBase')
      return saveAppearance({ custom: { ...appearanceNow().custom, base: el.value } });
    if (['scale', 'cover', 'fontScale', 'dayStart', 'nightStart'].includes(key))
      return saveAppearance({ [key]: Number(el.value) });
    return saveAppearance({ [key]: el.value });
  })
);
document.addEventListener('focusin', e => {
  if (e.target.id !== 'bg-game') return;
  e.target.select();
  fillGamePicker('');
});
document.addEventListener('focusout', e => e.target.id === 'bg-game' && closeGamePicker());
document.addEventListener('input', e => e.target.id === 'bg-game' && fillGamePicker(e.target.value));
// The field keeps the focus while the list is clicked or scrolled.
document.addEventListener('mousedown', e => {
  if (e.target.closest?.('#bg-game-list')) e.preventDefault();
  // Chosen or closed with Esc, the focus still there: a click opens the list again.
  else if (e.target.id === 'bg-game' && $('#bg-game-list').hidden) fillGamePicker('');
});
document.addEventListener('keydown', e => {
  if (e.target.id !== 'bg-game') return;
  const list = $('#bg-game-list');
  const picked = list.querySelector('.picked');
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (list.hidden) return fillGamePicker('');
    const next = e.key === 'ArrowDown' ? picked?.nextElementSibling : picked?.previousElementSibling;
    markPicked(next || picked || list.querySelector('button'));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (!list.hidden) picked?.click();
  } else if (e.key === 'Escape' && !list.hidden) {
    e.preventDefault();
    e.stopPropagation();
    closeGamePicker();
  }
});
document.addEventListener('click', e =>
  run(async () => {
    const el = e.target.closest('button');
    if (!el || el.disabled) return;
    if (el.dataset.bgGame) return saveAppearance({ background: { game: el.dataset.bgGame } });
    if (el.dataset.themePick) {
      const id = el.dataset.themePick;
      // With «Смена темы» on, a card sets the light or the dark theme of it.
      const auto = T.normalize(state.settings?.appearance).themeAuto !== 'off';
      const slot = auto ? { [T.isLight(id) ? 'lightTheme' : 'darkTheme']: id } : {};
      return saveAppearance({ theme: id, accent: '', ...slot });
    }
    if (el.dataset.accentPick !== undefined) return saveAppearance({ accent: el.dataset.accentPick });
    if (el.dataset.galleryTry) return tryGalleryTheme(el.dataset.galleryTry);
    if (el.id === 'gallery-keep') return endGalleryTry(true);
    if (el.id === 'gallery-back') return endGalleryTry(false);
    if (el.dataset.galleryApply) {
      state = await call('themeGalleryApply', el.dataset.galleryApply);
      applyAppearance();
      render();
      toast(t('Тема применена'));
      return;
    }
    if (el.id === 'gallery-refresh') return loadThemeGallery(true);
    if (el.id === 'gallery-share')
      return call('openLink', 'https://github.com/KioshiKazemaru/nexus-launcher/blob/beta/themes/README.md');
    if (el.id === 'bg-center') return saveAppearance(placePatch({ x: 50, y: 50 }), { rerender: false });
    if (el.dataset.bgPlace) {
      bgPlace = el.dataset.bgPlace;
      sendLook();
      return render();
    }
    if (el.id === 'bg-same') return saveAppearance({ background: { friends: null } });
    if (el.id === 'bg-friends') {
      await call('openFriendsWindow');
      return sendLook();
    }
    if (el.id === 'appearance-image') {
      state = await call('appearanceImage');
      applyAppearance();
      return render();
    }
    if (el.id === 'appearance-export') {
      const r = await call('appearanceExport');
      if (r) toast(t('Оформление сохранено: {0}', [r.file]));
      return;
    }
    if (el.id === 'appearance-import') {
      const r = await call('appearanceImport');
      if (!r?.result) return;
      state = r.state;
      applyAppearance();
      render();
      toast(t('Оформление загружено'));
      return;
    }
    if (el.id === 'appearance-reset') {
      state = await call('appearanceReset');
      applyAppearance();
      render();
      toast(t('Оформление сброшено'));
    }
  })
);
