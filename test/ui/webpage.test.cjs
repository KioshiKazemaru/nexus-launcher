// Web pages inside the window (ui/app-community.js): menu links open on the page, the
// address line, «←», the wheel click. The main process is a stand-in that answers
// openLink like src/main/community-view.cjs; <webview> is a plain element with its calls.
// Run with `npm run test:ui`; skipped without Playwright.
const test = require('node:test'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  { pathToFileURL } = require('node:url');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {}
const page = pathToFileURL(path.join(__dirname, '../../ui/index.html')).href;

function mockApi() {
  const state = {
    catalog: [],
    games: [],
    ownedOffers: [],
    native: true,
    platform: 'win32',
    version: '0.17.3',
    online: true,
    settings: {
      remember: {},
      preferred: {},
      favorites: [],
      wishlist: [],
      recent: [],
      storeCountry: 'RU',
      libraryView: 'owned',
      priceWatches: [],
      collections: [],
      hidden: [],
    },
    accounts: { steam: { status: 'connected', name: 'Alpha' }, epic: { status: 'signedOut' } },
    accountList: [
      { key: 'steam:0', provider: 'steam', status: 'connected', id: '76561198000000001', name: 'Alpha' },
    ],
    libraryAccounts: [],
    libraryState: {},
    suggestions: [],
    integrations: {},
    free: { checkedAt: 0, current: [], upcoming: [] },
    updater: { status: 'current' },
    warnings: [],
  };
  window.__calls = [];
  window.nexus = new Proxy(
    { onStateChanged() {}, onShowPage() {}, onToast() {}, onWebPage: cb => (window.__webPage = cb) },
    {
      get: (o, k) =>
        k in o
          ? o[k]
          : async p => {
              window.__calls.push([k, p]);
              if (k === 'openLink')
                window.__webPage({ url: p, kind: /steam(community|powered)\.com/.test(p) ? 'steam' : 'web' });
              return ['state', 'stateUpdate'].includes(k) ? state : null;
            },
    }
  );
  // The part of <webview> the page uses, with a history of its own.
  const create = Document.prototype.createElement;
  Document.prototype.createElement = function (name, ...rest) {
    const el = create.call(this, name, ...rest);
    if (name !== 'webview') return el;
    let list = [],
      at = -1;
    const emit = (type, more) => el.dispatchEvent(Object.assign(new Event(type), more));
    el.arrive = url => {
      list = [...list.slice(0, at + 1), url];
      at = list.length - 1;
      emit('dom-ready');
      emit('did-navigate');
    };
    el.titled = title => emit('page-title-updated', { title });
    const step = n => ((at += n), emit('did-navigate'));
    return Object.assign(el, {
      loads: [],
      getURL: () => list[at] || '',
      getTitle: () => '',
      insertCSS: async () => {},
      setAudioMuted() {},
      loadURL: async url => el.loads.push(url),
      reload: () => el.loads.push('reload'),
      canGoBack: () => at > 0,
      canGoForward: () => at < list.length - 1,
      goBack: () => step(-1),
      goForward: () => step(1),
      clearHistory: () => ((list = [list[at]]), (at = 0)),
    });
  };
}

async function open(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.addInitScript(mockApi);
  await p.goto(page);
  await p.waitForSelector('body[data-page="store"]');
  return { p, errors };
}
const skip = { skip: !chromium && 'playwright is not installed' };
const MENU = '[data-open-link="https://steamcommunity.com/my/groups/"]';
const calls = (p, name) => p.evaluate(n => window.__calls.filter(c => c[0] === n).map(c => c[1]), name);
const current = p => p.evaluate(() => document.body.dataset.page);

test('«Группы» opens on the page: address line, menu tab, breadcrumb, «←»', skip, async t => {
  const { p, errors } = await open(t);
  await p.hover('#nav-persona');
  await p.click(MENU);
  await p.waitForSelector('#community webview.steam');
  assert.equal(await current(p), 'community');
  assert.deepEqual(await calls(p, 'openLinkWindow'), [], 'no separate window');
  assert.equal(await p.locator('webview.steam').getAttribute('src'), 'https://steamcommunity.com/my/groups/');
  await p.evaluate(() =>
    document.querySelector('webview.steam').arrive('https://steamcommunity.com/id/me/groups/')
  );
  assert.equal(await p.locator('#web-address').innerText(), 'steamcommunity.com/id/me/groups/');
  assert.equal(await p.locator('#breadcrumb').innerText(), 'ПРОФИЛЬ / ГРУППЫ');
  assert.equal(await p.locator('.topbar nav .nav.active').getAttribute('id'), 'nav-persona');

  // A link in the page, then «←»: the page's own history first, then the Nexus page before.
  await p.evaluate(() =>
    document.querySelector('webview.steam').arrive('https://steamcommunity.com/groups/nexus')
  );
  assert.equal(await p.locator('.topbar nav .nav.active').getAttribute('data-page'), 'activity');
  await p.click('#nav-back');
  assert.equal(await current(p), 'community');
  assert.equal(await p.locator('#web-address').innerText(), 'steamcommunity.com/id/me/groups/');
  await p.click('#nav-back');
  assert.equal(await current(p), 'store');
  // «→»: the page kept its place, nothing is loaded again.
  await p.click('#nav-forward');
  assert.equal(await current(p), 'community');
  assert.deepEqual(await p.evaluate(() => document.querySelector('webview.steam').loads), []);

  await p.click('#web-separate');
  assert.deepEqual(await calls(p, 'openLinkWindow'), ['https://steamcommunity.com/id/me/groups/']);
  assert.deepEqual(errors, []);
});

test('Steam and other sites have a webview each; «←» goes between them', skip, async t => {
  const { p, errors } = await open(t);
  await p.evaluate(() => window.__webPage({ url: 'https://steamcommunity.com/market/', kind: 'steam' }));
  await p.evaluate(() =>
    document.querySelector('webview.steam').arrive('https://steamcommunity.com/market/')
  );
  assert.equal(await p.locator('#web-bar').isVisible(), false, 'СООБЩЕСТВО has no address line');
  // A link of the Steam page to another site.
  await p.evaluate(() => window.__webPage({ url: 'https://example.com/<b>x', kind: 'web', from: 'steam' }));
  assert.equal(await p.locator('webview.web').isVisible(), true);
  assert.equal(await p.locator('webview.steam').isVisible(), false);
  await p.evaluate(() => {
    const v = document.querySelector('webview.web');
    v.arrive('https://example.com/');
    v.titled('Hello <img src=x>');
  });
  assert.equal(await p.locator('#breadcrumb').innerText(), 'EXAMPLE.COM / Hello <img src=x>');
  await p.click('#nav-back');
  assert.equal(await p.locator('webview.steam').isVisible(), true);
  assert.match(await p.locator('#breadcrumb').innerText(), /ТОРГОВАЯ ПЛОЩАДКА/);

  // An address that only redirects to the other kind is no step for «←».
  await p.evaluate(() => {
    window.__webPage({ url: 'http://steamcommunity.com/app/10', kind: 'web' });
    window.__webPage({ url: 'https://steamcommunity.com/app/10', kind: 'steam', from: 'web' });
  });
  assert.equal(await p.locator('webview.steam').isVisible(), true);
  await p.evaluate(() => document.querySelector('webview.steam').arrive('https://steamcommunity.com/app/10'));
  await p.click('#nav-back');
  assert.match(await p.locator('#breadcrumb').innerText(), /ТОРГОВАЯ ПЛОЩАДКА/);
  // A page out of sight does not bring itself back.
  await p.click('button.nav[data-page="library"]');
  await p.evaluate(() => window.__webPage({ url: 'https://example.com/ad', kind: 'web', from: 'steam' }));
  assert.equal(await current(p), 'library');
  assert.deepEqual(errors, []);
});

test('the wheel click and Ctrl+click open a window of its own, the page stays', skip, async t => {
  const { p, errors } = await open(t);
  await p.hover('#nav-persona');
  await p.click(MENU, { button: 'middle' });
  assert.deepEqual(await calls(p, 'openLinkWindow'), ['https://steamcommunity.com/my/groups/']);
  assert.equal(await p.locator(MENU).isVisible(), false, 'the menu closes');
  await p.mouse.move(700, 600);
  await p.hover('.nav[data-page="activity"]');
  await p.click('[data-menu-action="community"][data-section="market"]', { button: 'middle' });
  await p.mouse.move(700, 600);
  await p.hover('#nav-persona');
  await p.click(MENU, { modifiers: ['Control'] });
  assert.deepEqual((await calls(p, 'openLinkWindow')).slice(1), [
    'https://steamcommunity.com/market/',
    'https://steamcommunity.com/my/groups/',
  ]);
  // A button that leads to no web page ignores the wheel.
  await p.click('button.nav[data-page="library"]', { button: 'middle' });
  assert.equal(await current(p), 'store');
  assert.deepEqual(await calls(p, 'openLink'), []);
  assert.equal(await p.locator('webview').count(), 0);
  assert.deepEqual(errors, []);
});
