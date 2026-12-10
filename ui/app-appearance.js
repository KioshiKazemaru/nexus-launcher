'use strict';
// «Настройки» → «Внешний вид» and its effect on the window (ui/theme.js does the colours).
// Settings live in state.settings.appearance; a slider shows its value at once and
// saves when released.

const T = window.NexusTheme;
let appearanceApplied = ''; // the settings the window shows now (JSON)
let appearanceBar = ''; // the colours given to the window's own buttons
let appearanceDraft = null; // a slider being moved: the look before it is saved

function appearanceNow() {
  return T.normalize(appearanceDraft || state.settings?.appearance);
}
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
  body.dataset.themeBase = T.THEMES[a.theme].base;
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
  const look = [a.theme, a.accent, a.density, a.font, a.fontScale, !!bg && a.background.panels];
  const lookBefore =
    before &&
    [
      before.theme,
      before.accent,
      before.density,
      before.font,
      before.fontScale,
      body.dataset.hadBackground === '1' && before.background.panels,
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
  api?.setZoom?.(a.scale / 100);
  document.documentElement.style.setProperty('--ui-zoom', a.scale / 100);
  // The window's own buttons (Windows, Linux) in the colours of the theme.
  const bar = T.preview(a.theme);
  // The theme's own background colour, for the pictures of the pages (style.css).
  document.documentElement.style.setProperty('--theme-bg', bar.bg);
  const colors = JSON.stringify({ color: bar.bg, symbolColor: bar.text });
  if (api?.windowColors && colors !== appearanceBar) {
    appearanceBar = colors;
    api.windowColors(JSON.parse(colors)).catch(() => {});
  }
  // Menu items the user does not need.
  for (const nav of T.HIDEABLE_NAV) {
    const button = document.querySelector(`.topbar nav button.nav[data-page="${nav}"]`);
    const item = button?.closest('.nav-group') || button;
    if (item) item.hidden = a.hiddenNav.includes(nav);
  }
}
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
function themeTile(id, a) {
  const th = T.THEMES[id];
  const p = T.preview(id, a.theme === id ? a.accent : '');
  return `<button class="theme-tile ${a.theme === id ? 'active' : ''}" data-theme-pick="${id}" aria-pressed="${a.theme === id}" title="${esc(t(th.name))}"><span class="theme-swatch" style="background:${p.bg}"><span style="background:${p.panel}"><i style="background:${p.accent}"></i><b style="background:${p.text}"></b><b style="background:${p.text};width:40%"></b></span></span><span class="theme-name">${esc(t(th.name))}</span></button>`;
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
  return `<section class="settings-card appearance-card"><h3>${t('Тема оформления')}</h3><p>${t('Цвета всего окна Nexus. Меняются сразу, без перезапуска.')}</p><div class="theme-grid">${tiles}</div><h3>${t('Цвет акцента')}</h3><p>${t('Кнопки, ссылки и выделение. «Как в теме» — цвет, подобранный к теме.')}</p><div class="accent-row"><button class="accent-swatch theme-default ${a.accent ? '' : 'active'}" data-accent-pick="" title="${t('Как в теме')}" aria-pressed="${!a.accent}">${t('Как в теме')}</button>${T.ACCENTS.map(swatch).join('')}<label class="accent-custom" title="${t('Свой цвет')}"><input type="color" id="accent-custom" value="${a.accent || T.THEMES[a.theme].accent}" ${demo ? 'disabled' : ''}> ${t('Свой…')}</label></div></section>`;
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
function appearanceBackgroundCard(a) {
  const b = a.background;
  const games = (state.games || [])
    .filter(g => g.steam || safeImage(g.hero) || artwork(g))
    .sort((x, y) => x.name.localeCompare(y.name))
    .map(g => [g.id, g.name]);
  const game =
    b.kind === 'game' ? selectField('game', t('Игра'), b.game, [['', t('— выберите игру —')], ...games]) : '';
  const picture =
    b.kind === 'image'
      ? `<div class="account-actions"><button class="secondary" id="appearance-image">${b.image ? t('Другая картинка…') : t('Выбрать картинку…')}</button></div>`
      : '';
  const sliders =
    b.kind === 'none'
      ? ''
      : `<div class="appearance-fields">${rangeField('blur', t('Размытие'), b.blur, 0, 30, 1, ' px')}${rangeField('shade', t('Затемнение картинки'), b.shade, 0, 90, 5, '%')}${rangeField('panels', t('Прозрачность панелей'), b.panels, 0, 80, 5, '%')}</div>`;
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
function appearanceCards() {
  const a = appearanceNow();
  return (
    appearanceThemeCard(a) +
    appearanceSizeCard(a) +
    appearanceBackgroundCard(a) +
    appearanceLayoutCard(a) +
    appearanceFileCard()
  );
}

// ---- changes ----------------------------------------------------------------------
async function saveAppearance(patch, { rerender = true } = {}) {
  appearanceDraft = null;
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
const rangePatch = (key, value) =>
  BG_KEYS.includes(key) ? { background: { [key]: value } } : { [key]: value };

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
      return saveAppearance(rangePatch(d.appearanceRange, Number(el.value)), { rerender: false });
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
    if (key === 'game') return saveAppearance({ background: { game: el.value } });
    if (key === 'scale' || key === 'cover' || key === 'fontScale')
      return saveAppearance({ [key]: Number(el.value) });
    return saveAppearance({ [key]: el.value });
  })
);
document.addEventListener('click', e =>
  run(async () => {
    const el = e.target.closest('button');
    if (!el || el.disabled) return;
    if (el.dataset.themePick) return saveAppearance({ theme: el.dataset.themePick, accent: '' });
    if (el.dataset.accentPick !== undefined) return saveAppearance({ accent: el.dataset.accentPick });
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
