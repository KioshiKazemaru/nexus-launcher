'use strict';
// «Настройки» → «Внешний вид»: themes, accent colour, scale, density, cover size, start
// page, hidden menu items, motion, background and font of the Nexus window.
// A theme is not a style sheet of its own: every colour of style.css is mapped by the
// theme's rule (surfaces and text by lightness and tint, the blue accent to the chosen
// colour), and the mapped declarations go into one sheet after style.css. So a rule
// added to style.css later is themed too. The main process uses normalize() and the
// export format; the tests use all of it.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NexusTheme = api;
  // The module's scope for the window and Node alike (not one long function of logic).
  // eslint-disable-next-line max-lines-per-function
})(typeof self !== 'undefined' ? self : this, function () {
  // Names shown in the window through t() (ui/locales).
  const mark = text => text;
  // base: dark | light | contrast. hue: tint of the surfaces (null keeps the Steam blue).
  // sat: their saturation, ×. surface: lightness of the dark surfaces, ×.
  const THEMES = {
    steam: { name: 'Steam', base: 'dark', hue: null, sat: 1, surface: 1, accent: '#1a9fff' },
    midnight: {
      name: mark('Полночь (OLED)'),
      base: 'dark',
      hue: null,
      sat: 0.5,
      surface: 0.3,
      accent: '#3d8bff',
    },
    graphite: { name: mark('Графит'), base: 'dark', hue: 220, sat: 0, surface: 1.05, accent: '#4da3ff' },
    nord: { name: mark('Северная'), base: 'dark', hue: 218, sat: 0.7, surface: 1.65, accent: '#88c0d0' },
    ocean: { name: mark('Океан'), base: 'dark', hue: 188, sat: 1.35, surface: 1, accent: '#14d1c1' },
    forest: { name: mark('Лес'), base: 'dark', hue: 140, sat: 1.05, surface: 0.95, accent: '#4cc35a' },
    violet: { name: mark('Аметист'), base: 'dark', hue: 265, sat: 1.35, surface: 1.05, accent: '#a173ff' },
    sakura: { name: mark('Сакура'), base: 'dark', hue: 330, sat: 1.05, surface: 1.05, accent: '#ff6fae' },
    crimson: { name: mark('Багровая'), base: 'dark', hue: 354, sat: 1.25, surface: 0.9, accent: '#ff4d5e' },
    sunset: { name: mark('Закат'), base: 'dark', hue: 18, sat: 1.25, surface: 0.95, accent: '#ff8a1f' },
    coffee: { name: mark('Кофе'), base: 'dark', hue: 30, sat: 0.75, surface: 1.1, accent: '#d4a373' },
    synthwave: { name: mark('Синтвейв'), base: 'dark', hue: 285, sat: 1.6, surface: 0.85, accent: '#ff2bd6' },
    light: { name: mark('Светлая'), base: 'light', hue: null, sat: 1, surface: 1, accent: '#1a7fd6' },
    sand: { name: mark('Песок'), base: 'light', hue: 38, sat: 1.4, surface: 1, accent: '#c2410c' },
    mint: { name: mark('Мята'), base: 'light', hue: 155, sat: 1.1, surface: 1, accent: '#0f9d6b' },
    lavender: { name: mark('Лаванда'), base: 'light', hue: 262, sat: 1.2, surface: 1, accent: '#7c3aed' },
    contrast: {
      name: mark('Контрастная'),
      base: 'contrast',
      hue: null,
      sat: 0.4,
      surface: 0.45,
      accent: '#ffd400',
    },
    // «Своя»: base, tint, saturation and surfaces from appearance.custom (themeOf).
    custom: { name: mark('Своя'), base: 'dark', hue: 210, sat: 1, surface: 1, accent: '#1a9fff' },
  };
  const ACCENTS = [
    '#1a9fff',
    '#00c2d1',
    '#14b8a6',
    '#4cc35a',
    '#9bd60c',
    '#f5c518',
    '#ff8a1f',
    '#ff4d4f',
    '#ff5fa2',
    '#d946ef',
    '#8b5cf6',
    '#6366f1',
    '#c7d5e0',
  ];
  // The stacks keep the fallbacks of each system (Windows, macOS, Linux).
  const FONTS = {
    default: { name: mark('Как в Steam'), stack: '' },
    system: { name: mark('Системный'), stack: "system-ui, 'Segoe UI', Roboto, sans-serif" },
    modern: {
      name: mark('Современный'),
      stack: "Inter, 'Segoe UI Variable', 'Segoe UI', Roboto, sans-serif",
    },
    wide: { name: mark('Крупный (Verdana)'), stack: 'Verdana, Geneva, sans-serif' },
    narrow: {
      name: mark('Узкий (Bahnschrift)'),
      stack: "Bahnschrift, 'DIN Alternate', 'Arial Narrow', sans-serif",
    },
    humanist: { name: mark('Гуманистический'), stack: "'Trebuchet MS', 'Lucida Grande', sans-serif" },
    serif: { name: mark('С засечками'), stack: "Georgia, 'Times New Roman', serif" },
    mono: { name: mark('Моноширинный'), stack: "'Cascadia Mono', Consolas, Menlo, monospace" },
  };
  const START_PAGES = ['last', 'store', 'library', 'wishlist', 'tracking', 'activity', 'downloads'];
  const HIDEABLE_NAV = ['store', 'activity', 'profile', 'tracking'];
  const DEFAULTS = {
    theme: 'steam',
    accent: '',
    scale: 100,
    density: 'normal',
    cover: 180,
    startPage: 'last',
    hiddenNav: [],
    hideWallet: false,
    reduceMotion: false,
    // x, y: which part of the picture shows (%, 50 — the middle); zoom: % of «fill the window».
    // friends: another part of it for the friends window, { x, y, zoom }; null: the same one.
    background: {
      kind: 'none',
      game: '',
      image: 0,
      blur: 6,
      shade: 35,
      panels: 20,
      x: 50,
      y: 50,
      zoom: 100,
      friends: null,
    },
    font: 'default',
    fontScale: 100,
    // How much the theme's colour covers a game's art on its store page, %.
    pageArt: 45,
    // A light theme by day and a dark one by night: off, as the system has it, or by
    // the hours of the clock (day from dayStart to nightStart).
    themeAuto: 'off',
    lightTheme: 'light',
    darkTheme: 'steam',
    dayStart: 7,
    nightStart: 20,
    // The colours of «Своя»: sat and surface in %.
    // accent: the accent «Своя» had when another theme was chosen; it comes back with it.
    custom: { base: 'dark', hue: 210, sat: 100, surface: 100, accent: '' },
  };
  // What a theme file carries: the look, not the personal choices (start page, menu).
  const EXPORTED = [
    'theme',
    'accent',
    'density',
    'cover',
    'reduceMotion',
    'background',
    'font',
    'fontScale',
    'pageArt',
    'themeAuto',
    'lightTheme',
    'darkTheme',
    'dayStart',
    'nightStart',
    'custom',
  ];
  const FORMAT = 'nexus-theme';

  const int = (v, min, max, d) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : d);
  const hex = v => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : '');
  // The part of the background picture that shows.
  const placeOf = b => ({
    x: int(b.x, 0, 100, DEFAULTS.background.x),
    y: int(b.y, 0, 100, DEFAULTS.background.y),
    zoom: int(b.zoom, 100, 300, DEFAULTS.background.zoom),
  });
  // Any value (settings file, theme file, window) → a complete, valid appearance.
  function normalize(a) {
    const x = a && typeof a === 'object' ? a : {};
    const b = x.background && typeof x.background === 'object' ? x.background : {};
    const d = DEFAULTS.background;
    return {
      theme: Object.hasOwn(THEMES, x.theme) ? x.theme : DEFAULTS.theme,
      accent: hex(x.accent),
      scale: int(x.scale, 70, 150, DEFAULTS.scale),
      density: x.density === 'compact' ? 'compact' : 'normal',
      cover: int(x.cover, 100, 260, DEFAULTS.cover),
      startPage: START_PAGES.includes(x.startPage) ? x.startPage : DEFAULTS.startPage,
      hiddenNav: Array.isArray(x.hiddenNav) ? HIDEABLE_NAV.filter(k => x.hiddenNav.includes(k)) : [],
      hideWallet: x.hideWallet === true,
      reduceMotion: x.reduceMotion === true,
      background: {
        kind: ['none', 'image', 'game'].includes(b.kind) ? b.kind : 'none',
        game: typeof b.game === 'string' && b.game.length <= 300 ? b.game : '',
        image: int(b.image, 0, 1e13, 0),
        blur: int(b.blur, 0, 30, d.blur),
        shade: int(b.shade, 0, 90, d.shade),
        panels: int(b.panels, 0, 80, d.panels),
        ...placeOf(b),
        friends: b.friends && typeof b.friends === 'object' ? placeOf(b.friends) : null,
      },
      font: Object.hasOwn(FONTS, x.font) ? x.font : DEFAULTS.font,
      fontScale: int(x.fontScale, 85, 130, DEFAULTS.fontScale),
      pageArt: int(x.pageArt, 0, 100, DEFAULTS.pageArt),
      themeAuto: ['system', 'time'].includes(x.themeAuto) ? x.themeAuto : 'off',
      lightTheme: isLight(x.lightTheme) ? x.lightTheme : DEFAULTS.lightTheme,
      darkTheme:
        Object.hasOwn(THEMES, x.darkTheme) && x.darkTheme !== 'custom' && !isLight(x.darkTheme)
          ? x.darkTheme
          : DEFAULTS.darkTheme,
      dayStart: int(x.dayStart, 0, 23, DEFAULTS.dayStart),
      nightStart: int(x.nightStart, 0, 23, DEFAULTS.nightStart),
      custom: customOf(x.custom),
    };
  }
  // The colours of «Своя» within the limits of the built-in themes: text stays readable.
  function customOf(v) {
    const c = v && typeof v === 'object' ? v : {};
    const d = DEFAULTS.custom;
    return {
      base: c.base === 'light' ? 'light' : 'dark',
      hue: int(c.hue, 0, 359, d.hue),
      sat: int(c.sat, 0, 160, d.sat),
      surface: int(c.surface, 30, 170, d.surface),
      accent: hex(c.accent),
    };
  }
  // «Своя» is kept while another theme is on: old → next, both appearances. Leaving it
  // remembers its accent, coming back to it brings the accent back.
  function keepCustom(old, next) {
    if (old.theme === 'custom' && next.theme !== 'custom')
      return { ...next, custom: { ...next.custom, accent: old.accent } };
    if (old.theme !== 'custom' && next.theme === 'custom')
      return { ...next, accent: next.accent || next.custom?.accent };
    return next;
  }
  // A theme's rule: the built-in one, or «Своя» made from appearance.custom.
  function themeOf(a) {
    if (a.theme !== 'custom') return THEMES[a.theme];
    const c = customOf(a.custom);
    return { ...THEMES.custom, base: c.base, hue: c.hue, sat: c.sat / 100, surface: c.surface / 100 };
  }
  function isLight(id) {
    return Object.hasOwn(THEMES, id) && id !== 'custom' && THEMES[id].base === 'light';
  }
  // The theme the window shows now: the chosen one, or by «Смена темы» the light or the
  // dark one (systemDark: the system's choice; hour: 0–23 of the clock).
  function activeTheme(a, { systemDark = false, hour = 12 } = {}) {
    if (a.themeAuto === 'off') return a.theme;
    let day;
    if (a.themeAuto === 'system') day = !systemDark;
    else if (a.dayStart <= a.nightStart) day = hour >= a.dayStart && hour < a.nightStart;
    else day = hour >= a.dayStart || hour < a.nightStart;
    return day ? a.lightTheme : a.darkTheme;
  }

  // ---- colours ------------------------------------------------------------------
  const NAMED = { white: [255, 255, 255, 1], black: [0, 0, 0, 1] };
  function parse(text) {
    const s = text.trim().toLowerCase();
    if (NAMED[s]) return NAMED[s].slice();
    let m = /^#([0-9a-f]{3,8})$/.exec(s);
    if (m) {
      let h = m[1];
      if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join('');
      if (h.length !== 6 && h.length !== 8) return null;
      const n = i => parseInt(h.slice(i, i + 2), 16);
      return [n(0), n(2), n(4), h.length === 8 ? n(6) / 255 : 1];
    }
    m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
    if (!m) return null;
    let alpha = m[4] === undefined ? 1 : parseFloat(m[4]);
    if (m[4]?.endsWith('%')) alpha /= 100;
    return [+m[1], +m[2], +m[3], alpha];
  }
  function format([r, g, b, a]) {
    const c = v => Math.round(Math.min(255, Math.max(0, v)));
    if (a >= 0.999) return '#' + [r, g, b].map(v => c(v).toString(16).padStart(2, '0')).join('');
    return `rgba(${c(r)}, ${c(g)}, ${c(b)}, ${Math.round(a * 1000) / 1000})`;
  }
  function toHsl([r, g, b]) {
    ((r /= 255), (g /= 255), (b /= 255));
    const max = Math.max(r, g, b),
      min = Math.min(r, g, b),
      l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min,
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, s, l];
  }
  function fromHsl(h, s, l) {
    const k = n => (n + h / 30) % 12,
      a = s * Math.min(l, 1 - l),
      f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0) * 255, f(8) * 255, f(4) * 255];
  }
  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const isBlue = h => h >= 180 && h <= 250;

  // The settings → what the mapping needs (null: nothing to change).
  function options(appearance, { backgroundOn = false } = {}) {
    const a = normalize(appearance);
    const theme = themeOf(a);
    const accent = a.accent || theme.accent;
    const [ah, as] = toHsl(parse(accent));
    const fontStack = FONTS[a.font].stack;
    const o = {
      theme,
      accent: accent === '#1a9fff' ? null : { h: ah, s: as },
      panels: backgroundOn ? 1 - a.background.panels / 100 : 1,
      fontScale: a.fontScale / 100,
      font: fontStack,
      density: a.density === 'compact' ? 0.7 : 1,
    };
    const identity =
      a.theme === 'steam' && !o.accent && o.panels === 1 && o.fontScale === 1 && !o.font && o.density === 1;
    return identity ? null : o;
  }
  const isShade = (l, alpha, prop) => l < 0.15 && alpha < 1 && /^background(?:-image)?$/.test(prop);
  // Surfaces and text: light turns them over, contrast pulls them apart, dark scales surfaces.
  function neutralLightness(t, l, prop) {
    // Greyish surfaces (not paper-white) and darker text: less glare, more contrast.
    // Text (also dimmed text, as of games not installed) stays dark enough to read.
    if (t.base === 'light')
      return l < 0.5 && prop !== 'color' ? clamp(0.92 - 0.95 * l) : clamp(0.62 - 0.62 * l);
    if (t.base === 'contrast')
      return l < 0.5 && prop !== 'color'
        ? l * t.surface
        : clamp(Math.max(l, 0.45) + (1 - Math.max(l, 0.45)) * 0.6);
    // Dark themes darken (or lighten) the surfaces; text keeps its lightness.
    return l < 0.5 && prop !== 'color' ? clamp(l * t.surface, 0, 0.48) : l;
  }
  // Coloured text (links, labels) dark enough to read on light surfaces.
  const lightColoured = (t, prop, l) => (t.base === 'light' && prop === 'color' ? Math.min(l, 0.32) : l);
  // One colour of a declaration: prop tells a surface (background) from text or shadow.
  // Accent (the blue of links and buttons), neutral (surfaces, text) or another colour.
  // Steam's deep blue panels (the store bar, rgb(22, 60, 104)) are surfaces, not accent.
  function kindOf(h, s, l, surfaceProp) {
    const deepBlue = surfaceProp && isBlue(h) && l < 0.3;
    const accentLike = !deepBlue && s >= 0.5 && isBlue(h) && l > 0.25 && l < 0.88;
    const neutral = !accentLike && (s < 0.5 || deepBlue || (isBlue(h) && (l < 0.22 || l > 0.88)));
    return { accentLike, neutral };
  }
  function mapColor(rgba, o, prop = 'color') {
    const [h, s, l] = toHsl(rgba);
    let alpha = rgba[3];
    const t = o.theme;
    const shadow = /shadow/.test(prop);
    const surfaceProp = /^background|^--/.test(prop);
    const { accentLike, neutral } = kindOf(h, s, l, surfaceProp);
    let nh = h,
      ns = s,
      nl = l;
    if (accentLike) {
      if (o.accent) {
        nh = o.accent.h;
        ns = clamp(s * o.accent.s);
      }
      if (t.base === 'light' && l > 0.55) nl = l * 0.78;
    } else if (neutral && t.base === 'light' && isShade(l, alpha, prop)) {
      // A dark shade over a picture (titles on covers): it stays dark in a light theme.
    } else if (neutral && !shadow) {
      if (t.hue !== null && (s < 0.12 || isBlue(h))) nh = t.hue;
      ns = clamp(s * t.sat * (t.base === 'light' ? 0.7 : 1));
      nl = neutralLightness(t, l, prop);
      // Panels over the background picture let it show through.
      if (o.panels < 1 && surfaceProp && l < 0.35 && alpha > 0.9) alpha = o.panels;
    } else if (!shadow && t.base === 'light' && l > 0.55) nl = l * 0.7;
    if (!neutral) nl = lightColoured(t, prop, nl);
    if (nh === h && ns === s && nl === l && alpha === rgba[3]) return rgba;
    return [...fromHsl(nh, ns, nl), alpha];
  }
  const COLOR = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|\b(?:white|black)\b/gi;
  const SHORTHANDS = [
    'background',
    'border',
    'border-top',
    'border-right',
    'border-bottom',
    'border-left',
    'outline',
  ];
  // Custom properties named for text (--sg-label, --sg-muted…) are text, not surfaces.
  const TEXT_VAR = /^--.*(?:label|muted|text|link|fg|ink|title)/;
  const SPACING = /^(?:padding|margin|gap$|row-gap$|column-gap$)/;
  const px = (text, k) =>
    text.replace(/(-?\d*\.?\d+)px/g, (_, n) => `${Math.round(parseFloat(n) * k * 2) / 2}px`);
  // One declaration of style.css → its themed value (the same text when unchanged).
  // keepSize: the room of the window's own buttons, which density must not shrink.
  // keepColors: a panel already light by design (the store's hover preview) in a light theme.
  function mapValue(prop, value, o, keepSize = false, keepColors = false) {
    if (!o || !value) return value;
    let v = value;
    if (!keepColors && !/url\(/i.test(v))
      v = v.replace(COLOR, c => {
        const rgba = parse(c);
        if (!rgba) return c;
        const next = mapColor(rgba, o, TEXT_VAR.test(prop) ? 'color' : prop);
        return next === rgba ? c : format(next);
      });
    // A layer the shorthand left empty reads «initial»: invalid inside a list of layers,
    // it would drop the whole themed declaration.
    if (v !== value && /^background-/.test(prop) && v.includes(',')) v = v.replace(/\binitial\b/g, 'none');
    if (o.fontScale !== 1 && prop === 'font-size') v = px(v, o.fontScale);
    // Lengths inside calc()/max()/min() place things (centring): only plain ones shrink.
    if (o.density !== 1 && !keepSize && SPACING.test(prop) && !/\(/.test(v)) v = px(v, o.density);
    if (o.font && prop === 'font-family' && !/mono|consolas|icon/i.test(v)) v = o.font;
    return v;
  }
  // The theme's own colours for its card in the settings.
  function preview(themeId, accent = '', custom = null) {
    const o = options({ theme: themeId, accent, custom }) || {
      theme: THEMES.steam,
      accent: null,
      panels: 1,
    };
    const one = (c, prop) => format(mapColor(parse(c), o, prop));
    return {
      bg: one('#171d25', 'background'),
      panel: one('#2a3442', 'background'),
      text: one('#c7d5e0', 'color'),
      accent: one('#1a9fff', 'color'),
      // For the small window of the card: the menu strip, the list beside the pages and
      // the dimmer text.
      top: one('#171a21', 'background'),
      side: one('#1b2838', 'background'),
      muted: one('#8f98a0', 'color'),
    };
  }

  // ---- the window (browser only) ----------------------------------------------------
  // Every rule of the page's own sheets with a changed value → the override sheet.
  // Panels light by design, and rules written for the light base itself, keep their colours.
  // A rule painted with a strong colour of its own (the green «Купить», accent buttons):
  // its text was chosen for that colour and stays as written in a light theme.
  const onColour = st =>
    ['background', 'background-color', 'background-image'].some(p => {
      // Every colour solid and strong: a fading underline is not a painted button.
      const colours = st.getPropertyValue(p).match(COLOR) || [];
      return (
        colours.length > 0 &&
        colours.every(c => {
          const rgba = parse(c);
          if (!rgba || rgba[3] < 0.8) return false;
          const [, sat, l] = toHsl(rgba);
          return sat >= 0.4 && l > 0.2 && l < 0.75;
        })
      );
    });
  const LIGHT_PANELS = /store-hover|store-list-preview|data-theme-base=["']light/;
  function buildCss(sheets, look) {
    if (!look) return '';
    const out = [];
    const walk = (rules, into) => {
      for (const rule of rules) {
        if (rule.style && rule.selectorText) {
          const decls = [];
          const st = rule.style;
          // Big Picture covers the whole window: the page must not show through it. Its text
          // lies on dark pictures, so it stays dark in a light theme, as in Steam. The window
          // of a post (.news-view) too.
          const own = /bigpicture|\.bp-|\.news-(?:view|post|video|spoiler)/.test(rule.selectorText);
          if (own && look.theme.base === 'light') continue;
          const o = own ? { ...look, panels: 1 } : look;
          const important = p => (st.getPropertyPriority(p) ? ' !important' : '');
          // The room of the window's own buttons keeps its size in the compact density.
          const keepSize = /native-window|mac-window|\.titlebar/.test(rule.selectorText);
          // The store's hover preview is light grey-blue already: a light theme leaves it.
          const keepColors = o.theme.base === 'light' && LIGHT_PANELS.test(rule.selectorText);
          // Text with a shadow lies on a picture: white stays white in a light theme…
          const onPicture =
            !keepColors && o.theme.base === 'light' && /\d/.test(st.getPropertyValue('text-shadow'));
          const ownColour = !keepColors && o.theme.base === 'light' && onColour(st);
          for (let i = 0; i < st.length; i++) {
            const prop = st[i];
            if ((onPicture || ownColour) && prop === 'color') continue;
            const value = st.getPropertyValue(prop);
            const next = mapValue(prop, value, o, keepSize, keepColors);
            if (next !== value) decls.push(`${prop}:${next}${important(prop)}`);
          }
          const listed = new Set(Array.from({ length: st.length }, (_, i) => st[i]));
          // …also when it only inherits its colour from a panel that turned dark.
          if (onPicture && !listed.has('color')) decls.push('color:#fff');
          // A shorthand with var() is not split into its parts: mapped as written.
          for (const prop of SHORTHANDS) {
            if (listed.has(prop)) continue;
            const value = st.getPropertyValue(prop);
            if (!/var\(/.test(value)) continue;
            const next = mapValue(prop, value, o, keepSize, keepColors);
            if (next !== value) decls.push(`${prop}:${next}${important(prop)}`);
          }
          if (decls.length) into.push(`${rule.selectorText}{${decls.join(';')}}`);
        } else if (rule.media && rule.cssRules) {
          const inner = [];
          walk(rule.cssRules, inner);
          if (inner.length) into.push(`@media ${rule.media.mediaText}{${inner.join('')}}`);
        }
      }
    };
    for (const sheet of sheets) {
      if (sheet.ownerNode?.id === 'nexus-theme') continue;
      try {
        walk(sheet.cssRules, out);
      } catch {}
    }
    return out.join('\n');
  }

  // ---- theme files («Экспорт» / «Импорт») -------------------------------------------
  function exportData(appearance, image = '') {
    const a = normalize(appearance);
    const look = Object.fromEntries(EXPORTED.map(k => [k, a[k]]));
    // The picture travels inside the file; a game background stays a game id.
    look.background = { ...a.background, image: 0 };
    if (look.background.kind === 'image' && !image) look.background.kind = 'none';
    return { format: FORMAT, version: 1, appearance: look, ...(image ? { image } : {}) };
  }
  const IMAGE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/;
  // A theme file → { look (only the exported keys), image: { ext, bytes } | null }.
  function importData(data) {
    if (!data || data.format !== FORMAT || data.version !== 1 || typeof data.appearance !== 'object')
      throw Error('not a theme');
    const a = normalize(data.appearance);
    const look = Object.fromEntries(EXPORTED.map(k => [k, a[k]]));
    const m = typeof data.image === 'string' ? IMAGE.exec(data.image) : null;
    const image = m ? { ext: m[1] === 'jpeg' ? 'jpg' : m[1], base64: m[2] } : null;
    if (look.background.kind === 'image' && !image) look.background.kind = 'none';
    return { look, image };
  }

  return {
    THEMES,
    ACCENTS,
    FONTS,
    START_PAGES,
    HIDEABLE_NAV,
    DEFAULTS,
    FORMAT,
    normalize,
    keepCustom,
    activeTheme,
    isLight,
    themeOf,
    parse,
    format,
    options,
    mapColor,
    mapValue,
    preview,
    buildCss,
    exportData,
    importData,
  };
});
