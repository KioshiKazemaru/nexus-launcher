'use strict';
// The top menus (like the Steam client): every item leads somewhere real.
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');

const ui = f => fs.readFileSync(path.join(__dirname, '..', 'ui', f), 'utf8');
const html = ui('index.html');
const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));

test('top menus: Steam client menus and tabs are all there', () => {
  for (const name of ['Nexus', 'Вид', 'Друзья', 'Игры', 'Справка', 'МАГАЗИН', 'БИБЛИОТЕКА', 'СООБЩЕСТВО'])
    assert.ok(
      header.includes(`>${name}<`) || header.includes(`">${name}</button>`) || header.includes(name),
      name
    );
  assert.match(header, /id="nav-persona"/, 'the account name tab');
  assert.equal((header.match(/data-set-status="/g) || []).length, 4, 'four statuses');
  assert.match(header, /data-page="review">Итоги Nexus</, 'Итоги Nexus instead of Итоги Steam');
  assert.doesNotMatch(header, /Итоги Steam|Трансляции|>ЖЕЛАЕМОЕ/, 'removed items');
  for (const s of ['discussions', 'workshop', 'market'])
    assert.match(header, new RegExp('data-section="' + s + '"'), s);
});

test('top menus: every action is handled and every page exists', () => {
  const events = ui('app-events.js');
  const actions = [...header.matchAll(/data-menu-action="([\w-]+)"/g)].map(m => m[1]);
  assert.ok(actions.length > 10);
  for (const a of new Set(actions))
    assert.ok(new RegExp(`\n  '?${a}'?: `).test(events), `MENU_ACTIONS has ${a}`);
  const pages = new Set([
    'store',
    'library',
    'recent',
    'favorites',
    'downloads',
    'storage',
    'activity',
    'news',
    'profile',
    'wishlist',
    'tracking',
    'accounts',
    'settings',
    'review',
    'community',
  ]);
  for (const [, p] of header.matchAll(/data-page="(\w+)"/g)) assert.ok(pages.has(p), p);
  const statuses = [...header.matchAll(/data-set-status="(\w+)"/g)].map(m => m[1]);
  const { STATUSES } = require('../src/presence.cjs');
  if (STATUSES) for (const s of statuses) assert.ok(STATUSES.includes(s), s);
});

test('top menus: every link passes the openLink rule of the main process', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ipc', 'app.cjs'), 'utf8');
  assert.match(source, /register\('quitApp'/);
  // The same rule as register('openLink').
  const allowed = u =>
    u.protocol === 'https:' &&
    (/(^|\.)(steampowered\.com|steamcommunity\.com|steamstatic\.com|epicgames\.com)$/.test(u.hostname) ||
      (u.hostname === 'github.com' && /^\/KioshiKazemaru\/nexus-launcher(\/|$)/.test(u.pathname)));
  const links = [...header.matchAll(/data-open-link="([^"]+)"/g)].map(m => m[1]);
  assert.ok(links.length >= 10);
  for (const l of links) assert.ok(allowed(new URL(l)), l);
  assert.ok(!allowed(new URL('https://github.com/someone/else')));
  assert.ok(!allowed(new URL('http://store.steampowered.com/')));
});

// The guard of the window's webviews on a stand-in window: attach() lets a webview in and
// returns its preferences, guest() a page inside it.
function guarded(options = {}) {
  const { EventEmitter } = require('node:events');
  const { guardCommunityViews } = require('../src/main/community-view.cjs');
  const main = new EventEmitter();
  const seen = { sent: [], windows: [], apps: [], prepared: 0 };
  main.send = (channel, value) => seen.sent.push([channel, value]);
  const views = guardCommunityViews(main, {
    partition: () => 'nexus-steam',
    prepareWeb: () => seen.prepared++,
    openWindow: u => seen.windows.push(u),
    openApp: u => seen.apps.push(u),
    ...options,
  });
  const attach = (src, params = {}) => {
    const prefs = {
      preload: '/nexus/preload.cjs',
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false,
    };
    let refused = false;
    main.emit('will-attach-webview', { preventDefault: () => (refused = true) }, prefs, { src, ...params });
    return { prefs, refused };
  };
  const guest = src => {
    assert.equal(attach(src).refused, false, src);
    const g = new EventEmitter();
    g.loaded = [];
    g.setWindowOpenHandler = fn =>
      (g.open = (url, disposition = 'foreground-tab') => fn({ url, disposition }));
    g.loadURL = async u => g.loaded.push(u);
    main.emit('did-attach-webview', {}, g);
    // True when the page was not let there.
    g.go = (event, url, ...rest) => {
      let stopped = false;
      g.emit(event, { preventDefault: () => (stopped = true) }, url, ...rest);
      return stopped;
    };
    return g;
  };
  return { attach, guest, seen, views };
}

test('web pages in the window: the main process gives each kind of site its own session', () => {
  const { steamUrl, viewKind, WEB_PARTITION } = require('../src/main/community-view.cjs');
  assert.equal(
    WEB_PARTITION,
    require('../src/main/browser.cjs').PARTITION,
    'the profile of the Nexus browser'
  );
  assert.ok(steamUrl('https://steamcommunity.com/market/'));
  assert.ok(steamUrl('https://store.steampowered.com/app/10/'));
  for (const bad of [
    'http://steamcommunity.com/',
    'https://evil.com/',
    'https://steamcommunity.com.evil.com/',
    'https://a:b@steamcommunity.com/',
    'javascript:alert(1)',
  ])
    assert.equal(steamUrl(bad), null, bad);
  assert.equal(viewKind('http://steamcommunity.com/'), 'web', 'not https: without the Steam sign-in');
  assert.equal(viewKind('https://steamcommunity.com.evil.com/'), 'web');

  const { attach, seen } = guarded();
  for (const [src, partition] of [
    ['https://steamcommunity.com/workshop/', 'nexus-steam'],
    ['https://github.com/', WEB_PARTITION],
  ]) {
    // Whatever session the page names, the address decides.
    const { prefs, refused } = attach(src, { partition: 'nexus-steam' });
    assert.equal(refused, false);
    assert.equal(prefs.partition, partition);
    assert.equal(prefs.preload, undefined, 'never the Nexus preload');
    assert.equal(prefs.nodeIntegration, false);
    assert.equal(prefs.contextIsolation, true);
    assert.equal(prefs.sandbox, true);
    assert.equal(prefs.webviewTag, false);
  }
  assert.equal(seen.prepared, 1, 'permissions and downloads of the web profile are set first');
  for (const bad of [
    'file:///C:/x',
    'javascript:alert(1)',
    'https://a:b@github.com/',
    'steam://run/10',
    'about:blank',
    '',
  ])
    assert.equal(attach(bad).refused, true, bad);
});

test('web pages in the window: a page never leaves its session; the other kind opens beside it', () => {
  const { guest, seen } = guarded();
  const steam = guest('https://steamcommunity.com/workshop/');
  assert.equal(steam.go('will-navigate', 'https://steamcommunity.com/market/'), false);
  assert.equal(steam.go('will-navigate', 'https://evil.com/'), true);
  assert.deepEqual(seen.sent.pop(), [
    'web-page',
    { url: 'https://evil.com/', kind: 'web', renew: false, from: 'steam' },
  ]);
  assert.equal(steam.go('will-redirect', 'http://steamcommunity.com/', false, true), true);
  assert.equal(seen.sent.pop()[1].kind, 'web');
  // The lost «/» of my own profile pages.
  assert.equal(steam.go('will-redirect', 'https://steamcommunity.com/id/me/groups', false, true), true);
  assert.deepEqual(steam.loaded, ['https://steamcommunity.com/id/me/groups/']);

  const web = guest('https://github.com/');
  assert.equal(web.go('will-navigate', 'http://example.com/'), false);
  assert.equal(web.go('will-redirect', 'https://store.steampowered.com/app/10/', false, true), true);
  assert.equal(seen.sent.pop()[1].kind, 'steam');
  // Program links go to the program, anything else nowhere.
  assert.equal(web.go('will-navigate', 'steam://run/10'), true);
  assert.deepEqual(seen.apps, ['steam://run/10']);
  // A frame's redirect never moves the page.
  assert.equal(web.go('will-redirect', 'https://steamcommunity.com/x', false, false), false);
  assert.equal(steam.go('will-redirect', 'http://ads.example/', false, false), true);
  assert.equal(seen.sent.length, 0);
  assert.deepEqual(web.loaded, []);
});

test('web pages in the window: new windows open on the page, a wheel click in the Nexus browser', () => {
  const { guest, seen } = guarded();
  const steam = guest('https://steamcommunity.com/workshop/');
  assert.deepEqual(steam.open('https://steamcommunity.com/id/x'), { action: 'deny' });
  assert.deepEqual(steam.loaded, ['https://steamcommunity.com/id/x']);
  assert.deepEqual(steam.open('https://github.com/'), { action: 'deny' });
  assert.equal(seen.sent.pop()[1].kind, 'web');
  assert.deepEqual(seen.windows, []);
  assert.deepEqual(steam.open('https://github.com/', 'background-tab'), { action: 'deny' });
  assert.deepEqual(seen.windows, ['https://github.com/']);
  steam.open('javascript:alert(1)', 'background-tab');
  assert.equal(seen.windows.length, 1);
  assert.equal(seen.sent.length, 0);
});

test('web pages in the window: another Steam account needs the Steam webview made again', () => {
  let account = 'nexus-steam';
  const { guest, views } = guarded({ partition: () => account });
  assert.equal(views.describe('https://steamcommunity.com/market/').renew, false, 'none open yet');
  guest('https://steamcommunity.com/market/');
  assert.equal(views.describe('https://steamcommunity.com/market/').renew, false);
  account = 'nexus-steam-1';
  assert.equal(views.describe('https://steamcommunity.com/market/').renew, true);
  assert.equal(views.describe('https://github.com/').renew, false);
  assert.equal(views.describe('steam://run/10'), null);
});

test('ctx.openUrl: the main window shows the page; the separate window only when it cannot', () => {
  const { pageOpener } = require('../src/main/community-view.cjs');
  const { views } = guarded();
  const sent = [],
    fallen = [];
  let focused = 0,
    loading = false;
  const contents = {
    isLoadingMainFrame: () => loading,
    isCrashed: () => false,
    send: (...a) => sent.push(a),
  };
  let win = { webContents: contents };
  const open = pageOpener({
    getMain: () => win,
    describe: views.describe,
    focus: () => focused++,
    fallback: u => fallen.push(u),
  });
  open('https://steamcommunity.com/my/groups/');
  assert.deepEqual(sent, [
    ['web-page', { url: 'https://steamcommunity.com/my/groups/', kind: 'steam', renew: false }],
  ]);
  assert.equal(focused, 1);
  loading = true;
  open('https://github.com/');
  loading = false;
  win = null;
  open('https://example.com/');
  assert.deepEqual(fallen, ['https://github.com/', 'https://example.com/']);
  assert.equal(sent.length, 1);
  for (const bad of [
    'javascript:alert(1)',
    'file:///C:/x',
    'steam://run/10',
    'about:blank',
    'https://a:b@x.com/',
  ])
    assert.throws(() => open(bad), /недоступна/, bad);
});
