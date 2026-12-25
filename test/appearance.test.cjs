'use strict';
// «Внешний вид»: settings, the colour mapping of the themes, theme files and the picture.
const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const T = require('../ui/theme.js');
const { AppearanceService, checkImage } = require('../src/main/appearance.cjs');
const { restoreBackup, createBackup } = require('../src/backup.cjs');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const hsl = c => {
  const [r, g, b] = T.parse(c).map(v => v / 255);
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  return { l: (max + min) / 2, s: max - min };
};

test('settings: anything → a complete, valid appearance', () => {
  assert.deepEqual(T.normalize(), T.DEFAULTS);
  const a = T.normalize({
    theme: 'nope',
    accent: 'red',
    scale: 400,
    cover: 'x',
    hiddenNav: ['store', 'library', 'store'],
    startPage: 'settings',
    background: { kind: 'image', blur: -5, game: 5 },
    font: 'comic',
    fontScale: 90,
  });
  assert.equal(a.theme, 'steam');
  assert.equal(a.accent, '');
  assert.equal(a.scale, 150);
  assert.equal(a.cover, 180);
  assert.deepEqual(a.hiddenNav, ['store']);
  assert.equal(a.startPage, 'last');
  assert.equal(a.background.blur, 0);
  assert.equal(a.background.game, '');
  assert.equal(a.font, 'default');
  assert.equal(a.fontScale, 90);
  assert.equal(T.normalize({ accent: '#FF8A1F' }).accent, '#ff8a1f');
  assert.equal(T.normalize({ pageArt: 250 }).pageArt, 100);
  assert.equal(T.normalize({ pageArt: 'x' }).pageArt, T.DEFAULTS.pageArt);
});

test('the default look changes nothing; every theme has a name and its own colours', () => {
  assert.equal(T.options(T.DEFAULTS), null);
  assert.equal(T.buildCss([], null), '');
  const seen = new Set();
  for (const id of Object.keys(T.THEMES)) {
    assert.ok(T.THEMES[id].name);
    const p = T.preview(id);
    for (const c of Object.values(p)) assert.ok(T.parse(c), `${id}: ${c}`);
    seen.add(p.bg + p.accent);
  }
  assert.equal(seen.size, Object.keys(T.THEMES).length, 'two themes look the same');
});

const forestOpts = () => T.options({ theme: 'forest' });

test('colours: the accent follows the choice, surfaces follow the theme, other colours stay', () => {
  const o = T.options({ theme: 'steam', accent: '#ff8a1f' });
  const accent = T.format(T.mapColor(T.parse('#1a9fff'), o));
  assert.notEqual(accent, '#1a9fff');
  const [r, , b] = T.parse(accent);
  assert.ok(r > b, 'the blue accent turned orange');
  // The green «Купить» and a red warning are not the accent.
  assert.deepEqual(T.mapColor(T.parse('#a4d007'), o), T.parse('#a4d007'));
  // Light: dark surfaces become light, light text dark.
  const light = T.options({ theme: 'light' });
  assert.ok(hsl(T.format(T.mapColor(T.parse('#171d25'), light, 'background'))).l > 0.8);
  assert.ok(hsl(T.format(T.mapColor(T.parse('#c7d5e0'), light, 'color'))).l < 0.35);
  // OLED: the surfaces almost black.
  const oled = T.options({ theme: 'midnight' });
  assert.ok(hsl(T.format(T.mapColor(T.parse('#1b2838'), oled, 'background'))).l < 0.07);
  // …but dimmed text (games not installed) stays readable on it.
  const dim = T.parse('#5b6068');
  assert.ok(hsl(T.format(T.mapColor(dim, oled, 'color'))).l >= hsl('#5b6068').l - 0.01);
  assert.ok(hsl(T.format(T.mapColor(dim, T.options({ theme: 'contrast' }), 'color'))).l > 0.6);
  // A coloured theme tints the surfaces with its hue.
  const forest = T.format(T.mapColor(T.parse('#1b2838'), T.options({ theme: 'forest' }), 'background'));
  const [fr, fg, fb] = T.parse(forest);
  assert.ok(fg > fr && fg > fb, forest);
  // An empty layer of the shorthand («initial») becomes «none»: the list stays valid.
  assert.match(
    T.mapValue(
      'background-image',
      'radial-gradient(90% 500px at 50% 0px, #254765, transparent 100%), initial',
      forestOpts()
    ),
    /, none$/
  );
  // A deep blue panel of the store takes the theme's colour too.
  assert.notEqual(
    T.mapValue('background-image', 'linear-gradient(100deg, rgb(22, 60, 104) 64%)', oled),
    'linear-gradient(100deg, rgb(22, 60, 104) 64%)'
  );
  // Shadows keep their darkness in the light theme.
  assert.equal(T.mapValue('box-shadow', '0 2px 4px #000', light), '0 2px 4px #000');
});

test('declarations: transparent panels over a picture, text size, density, font', () => {
  const o = T.options({ background: { panels: 40 } }, { backgroundOn: true });
  assert.equal(T.mapValue('background-color', '#171d25', o), 'rgba(23, 29, 37, 0.6)');
  assert.equal(T.mapValue('color', '#171d25', o), '#171d25');
  const sized = T.options({ fontScale: 120, density: 'compact', font: 'serif' });
  assert.equal(T.mapValue('font-size', '10px', sized), '12px');
  assert.equal(T.mapValue('padding', '10px 20px', sized), '7px 14px');
  // Centring with calc()/max() keeps its lengths: the page stays centred and as wide.
  const centred = '12px max(16px, calc(50% - 470px)) 40px';
  assert.equal(T.mapValue('padding', centred, sized), centred);
  assert.equal(T.mapValue('font-family', "'Motiva Sans', Arial", sized), T.FONTS.serif.stack);
  assert.equal(T.mapValue('font-family', 'Consolas, monospace', sized), 'Consolas, monospace');
  assert.equal(T.mapValue('background-image', 'url(x.png#fff)', sized), 'url(x.png#fff)');
});

test('the override sheet: rules, !important and @media', () => {
  const rule = (selectorText, decls) => ({
    selectorText,
    style: Object.assign(Object.keys(decls), {
      getPropertyValue: p => decls[p]?.[0] || '',
      getPropertyPriority: p => (decls[p]?.[1] ? 'important' : ''),
    }),
  });
  const sheets = [
    {
      cssRules: [
        rule('.a', { color: ['rgb(26, 159, 255)', true], width: ['10px'] }),
        rule('.b', { color: ['rgb(164, 208, 7)'] }),
        {
          media: { mediaText: '(max-width: 900px)' },
          cssRules: [rule('.c', { 'border-color': ['#1a9fff'] })],
        },
      ],
    },
    { ownerNode: { id: 'nexus-theme' }, cssRules: [rule('.x', { color: ['#1a9fff'] })] },
  ];
  const css = T.buildCss(sheets, T.options({ accent: '#ff4d4f' }));
  // A shorthand with var() keeps its own colours themed; text on a picture stays white.
  const light = T.buildCss(
    [
      {
        cssRules: [
          rule('#main', { background: ['linear-gradient(#282c34, var(--st-lib) 470px)'] }),
          rule('.title', { color: ['#fff'], 'text-shadow': ['1px 1px 0 #000'] }),
          rule('.on-cover', { 'text-shadow': ['1px 1px #000'] }),
          rule('.store-hover p', { color: ['#30455a'], 'font-size': ['12px'] }),
          rule('.under', {
            color: ['#fff'],
            background: ['linear-gradient(to right, #3b6e8c, rgba(59, 110, 140, 0))'],
          }),
          rule('.buy', {
            color: ['#d2efa9'],
            background: ['linear-gradient(to right, #75b022 5%, #588a1b 95%)'],
          }),
          rule('body[data-theme-base="light"] .sg-top', { background: ['rgba(255, 255, 255, 0.4)'] }),
        ],
      },
    ],
    T.options({ theme: 'light' })
  );
  assert.match(light, /#main\{background:linear-gradient\(#[0-9a-f]{6}, var\(--st-lib\) 470px\)\}/);
  assert.match(light, /\.on-cover\{color:#fff\}/);
  assert.match(light, /.under{color:#[0-9a-f]{6}/, 'a fading underline does not keep white text');
  assert.doesNotMatch(light, /#282c34|\.title\{color|store-hover|sg-top|\.buy\{color/);
  assert.match(css, /^\.a\{color:#[0-9a-f]{6} !important\}$/m);
  assert.doesNotMatch(css, /\.b\{|\.x\{|[;{]width/);
  assert.match(css, /@media \(max-width: 900px\)\{\.c\{border-color:#[0-9a-f]{6}\}\}/);
});

test('Big Picture: solid over the window with a background picture, dark in a light theme', () => {
  const sheets = [
    {
      cssRules: ['.bigpicture', '.panel'].map(selectorText => ({
        selectorText,
        style: Object.assign(['background-color'], {
          getPropertyValue: p => (p === 'background-color' ? '#171d25' : ''),
          getPropertyPriority: () => '',
        }),
      })),
    },
  ];
  const look = { background: { panels: 40 } };
  const steam = T.buildCss(sheets, T.options(look, { backgroundOn: true }));
  assert.match(steam, /\.panel\{background-color:rgba\(23, 29, 37, 0\.6\)\}/);
  assert.doesNotMatch(steam, /bigpicture/);
  const light = T.buildCss(sheets, T.options({ ...look, theme: 'light' }, { backgroundOn: true }));
  assert.match(light, /\.panel/);
  assert.doesNotMatch(light, /bigpicture/);
});

test('theme files: the look and the picture travel, personal choices do not', () => {
  const a = T.normalize({
    theme: 'violet',
    accent: '#ff5fa2',
    startPage: 'library',
    hiddenNav: ['store'],
    background: { kind: 'image', image: 5, blur: 12 },
  });
  const file = T.exportData(a, 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(file.format, T.FORMAT);
  assert.equal(file.appearance.startPage, undefined);
  assert.equal(file.appearance.hiddenNav, undefined);
  assert.equal(file.appearance.background.image, 0);
  const back = T.importData(JSON.parse(JSON.stringify(file)));
  assert.equal(back.look.theme, 'violet');
  assert.equal(back.look.background.kind, 'image');
  assert.deepEqual(back.image, { ext: 'png', base64: 'iVBORw0KGgo=' });
  // Without its picture, an image background falls back to none.
  assert.equal(T.exportData(a).appearance.background.kind, 'none');
  assert.equal(T.importData({ ...file, image: 'data:text/html;base64,PGI+' }).look.background.kind, 'none');
  assert.throws(() => T.importData({ format: 'other' }));
});

function service() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-look-'));
  const settings = { appearance: T.normalize() };
  let saved = 0;
  const s = new AppearanceService({ settings, storage: { saveSettings: () => saved++ } }, { dir });
  return { s, settings, dir, saves: () => saved };
}

test('service: changes are merged and checked; the picture is set only from a file', async () => {
  const { s, settings, dir, saves } = service();
  s.update({ theme: 'forest', background: { blur: 20 } });
  assert.equal(settings.appearance.theme, 'forest');
  assert.equal(settings.appearance.background.blur, 20);
  assert.equal(settings.appearance.background.shade, T.DEFAULTS.background.shade);
  s.update({ background: { kind: 'image', image: 123 } });
  assert.equal(settings.appearance.background.kind, 'none', 'no picture yet');
  assert.throws(() => s.update(null));
  await s.setImage(PNG, 'png');
  assert.equal(settings.appearance.background.kind, 'image');
  assert.ok(settings.appearance.background.image > 0);
  assert.ok(fs.existsSync(path.join(dir, 'background.png')));
  // A new picture replaces the old one.
  await s.setImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'jpeg');
  assert.deepEqual(fs.readdirSync(dir), ['background.jpg']);
  const r = await s.serve();
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  s.update({ startPage: 'library' });
  s.reset();
  assert.equal(settings.appearance.theme, 'steam');
  assert.equal(settings.appearance.startPage, 'library', 'reset keeps the start page');
  assert.ok(saves() >= 4);
});

test('pictures: only real images of the allowed kinds', () => {
  assert.equal(checkImage(PNG, 'png'), 'png');
  assert.throws(() => checkImage(PNG, 'svg'), /PNG, JPG/);
  assert.throws(() => checkImage(Buffer.from('<html>'), 'png'), /не похож/);
});

test('service: a theme file sets the look and its picture, keeps the start page', async () => {
  const { s, settings, dir } = service();
  s.update({ startPage: 'downloads' });
  const file = T.exportData(
    T.normalize({ theme: 'sunset', background: { kind: 'image' } }),
    'data:image/png;base64,' + PNG.toString('base64')
  );
  await s.applyThemeFile(JSON.stringify(file));
  assert.equal(settings.appearance.theme, 'sunset');
  assert.equal(settings.appearance.startPage, 'downloads');
  assert.equal(settings.appearance.background.kind, 'image');
  assert.ok(fs.existsSync(path.join(dir, 'background.png')));
  await assert.rejects(s.applyThemeFile('{"format":"nexus-backup"}'), /не файл оформления/);
  await assert.rejects(s.applyThemeFile('not json'), /не файл оформления/);
});

test('backup: the look is restored, a picture of its own is not', () => {
  const settings = { appearance: T.normalize(), priceWatches: [] };
  const data = createBackup(
    { appearance: T.normalize({ theme: 'mint', background: { kind: 'image', image: 7 } }) },
    {},
    '1'
  );
  restoreBackup(settings, data);
  assert.equal(settings.appearance.theme, 'mint');
  assert.equal(settings.appearance.background.kind, 'none');
});

test('«Смена темы»: the light theme by day or as the system has it, the dark one else', () => {
  const a = T.normalize({ theme: 'forest', themeAuto: 'time', lightTheme: 'mint', darkTheme: 'ocean' });
  assert.equal(T.activeTheme(a, { hour: 12 }), 'mint');
  assert.equal(T.activeTheme(a, { hour: 7 }), 'mint');
  assert.equal(T.activeTheme(a, { hour: 20 }), 'ocean');
  assert.equal(T.activeTheme(a, { hour: 3 }), 'ocean');
  // A day over midnight (from 22 to 6).
  const night = T.normalize({ themeAuto: 'time', dayStart: 22, nightStart: 6 });
  assert.equal(T.activeTheme(night, { hour: 23 }), 'light');
  assert.equal(T.activeTheme(night, { hour: 12 }), 'steam');
  const sys = T.normalize({ themeAuto: 'system', lightTheme: 'sand', darkTheme: 'midnight' });
  assert.equal(T.activeTheme(sys, { systemDark: true }), 'midnight');
  assert.equal(T.activeTheme(sys, { systemDark: false }), 'sand');
  assert.equal(T.activeTheme(T.normalize({ theme: 'forest' }), { systemDark: false }), 'forest');
  // A dark theme is never the light one, nor a light theme the dark one.
  const wrong = T.normalize({ themeAuto: 'nope', lightTheme: 'ocean', darkTheme: 'mint', dayStart: 30 });
  assert.equal(wrong.themeAuto, 'off');
  assert.equal(wrong.lightTheme, 'light');
  assert.equal(wrong.darkTheme, 'steam');
  assert.equal(wrong.dayStart, 23);
});

test('«Своя»: colours within the limits of the built-in themes, a light base turns text dark', () => {
  const a = T.normalize({ theme: 'custom', custom: { base: 'light', hue: 400, sat: 999, surface: 5 } });
  assert.deepEqual(a.custom, { base: 'light', hue: 359, sat: 160, surface: 30, accent: '' });
  assert.equal(T.themeOf(a).base, 'light');
  assert.equal(T.themeOf(T.normalize({ theme: 'forest' })).hue, 140);
  const dark = T.preview('custom', '', { base: 'dark', hue: 150, sat: 130, surface: 140 });
  const light = T.preview('custom', '', { base: 'light', hue: 20, sat: 120, surface: 100 });
  const lum = hex =>
    parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16);
  assert.ok(lum(dark.text) - lum(dark.bg) > 300, 'light text on a dark background');
  assert.ok(lum(light.bg) - lum(light.text) > 300, 'dark text on a light background');
  // «Своя» is never a slot of «Смена темы»; it travels in theme files.
  assert.equal(T.normalize({ darkTheme: 'custom' }).darkTheme, 'steam');
  assert.equal(T.isLight('custom'), false);
  assert.deepEqual(T.importData(T.exportData(a)).look.custom, a.custom);
});

test('background: the part of the picture that shows and its zoom are kept and travel in theme files', () => {
  const a = T.normalize({ background: { kind: 'game', game: 'steam:1', x: 20, y: 85, zoom: 180 } });
  assert.deepEqual([a.background.x, a.background.y, a.background.zoom], [20, 85, 180]);
  const d = T.normalize({ background: { x: 'a', y: 300, zoom: 10 } }).background;
  assert.deepEqual([d.x, d.y, d.zoom], [50, 100, 100]);
  const back = T.importData(T.exportData(a)).look.background;
  assert.deepEqual([back.x, back.y, back.zoom], [20, 85, 180]);
  // The friends window: the same part unless it has its own.
  assert.equal(a.background.friends, null);
  const own = T.normalize({ background: { x: 20, friends: { x: 900, zoom: 150 } } });
  assert.deepEqual(own.background.friends, { x: 100, y: 50, zoom: 150 });
  assert.deepEqual(T.importData(T.exportData(own)).look.background.friends, own.background.friends);
});

test('«Своя» is kept when another theme or a community look is chosen, with its accent', async () => {
  const { AppearanceService } = require('../src/main/appearance.cjs');
  const service = Object.create(AppearanceService.prototype);
  service.ctx = { settings: { appearance: T.normalize() }, storage: { saveSettings() {} } };
  const now = () => service.settings.appearance;
  const mine = { base: 'dark', hue: 279, sat: 160, surface: 85 };
  service.update({ theme: 'custom', accent: '', custom: mine });
  service.update({ accent: '#ff5fa2' });
  // What a click on a theme's tile sends.
  service.update({ theme: 'nord', accent: '' });
  assert.equal(now().accent, '');
  service.update({ theme: 'custom', accent: '' });
  assert.deepEqual(now().custom, { ...mine, accent: '#ff5fa2' });
  assert.equal(now().accent, '#ff5fa2');
  // «Как в теме» chosen for «Своя» is remembered too.
  service.update({ accent: '' });
  service.update({ theme: 'forest', accent: '' });
  service.update({ theme: 'custom', accent: '' });
  assert.equal(now().accent, '');
  service.update({ accent: '#ff5fa2' });
  // A community look is a file without the colours of «Своя».
  const look = { theme: 'synthwave', accent: '#00e5ff' };
  await service.applyThemeFile(JSON.stringify({ format: T.FORMAT, version: 1, appearance: look }));
  assert.deepEqual([now().theme, now().accent], ['synthwave', '#00e5ff']);
  service.update({ theme: 'custom', accent: '' });
  assert.deepEqual(now().custom, { ...mine, accent: '#ff5fa2' });
  assert.equal(now().accent, '#ff5fa2');
});

test('the old default size of the covers grows once; a chosen size stays', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { Storage } = require('../src/main/storage.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-covers-'));
  const load = saved => {
    fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(saved));
    return new Storage(dir, { isEncryptionAvailable: () => false }).loadSettings();
  };
  try {
    const grown = load({ appearance: { cover: 140 } });
    assert.equal(grown.appearance.cover, 180);
    assert.equal(load({ appearance: { cover: 120 } }).appearance.cover, 120);
    // 140 chosen after the update.
    assert.equal(load({ ...grown, appearance: { cover: 140 } }).appearance.cover, 140);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
