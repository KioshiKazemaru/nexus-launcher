// Store front in the window, modelled on the Steam store: carousel with
// screenshots and reviews, one price format, categories, price shelf.
// Run with `npm run test:ui`; skipped when Playwright is missing.
const test = require('node:test'),
  assert = require('node:assert/strict'),
  path = require('node:path'),
  { pathToFileURL } = require('node:url');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {}
const page = pathToFileURL(path.join(__dirname, '../../ui/index.html')).href;

function mockStore(options = {}) {
  const shot = n =>
    `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${n}/ss_${n}.600x338.jpg`;
  const items = [];
  for (let i = 0; i < 16; i++) {
    const steam = i % 4 !== 3;
    items.push({
      id: steam ? 'steam:' + (100 + i) : 'epic:e' + i,
      name: 'Game ' + i,
      steam: steam ? String(100 + i) : undefined,
      tags: steam ? [i % 2 ? 'Экшен' : 'Хоррор', 'Кооператив', i % 3 ? 'Инди' : 'Стратегия'] : [],
      desc: 'Описание ' + i,
      capsule: steam
        ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${100 + i}/capsule.jpg`
        : '',
      reviews: steam ? { label: 'Очень положительные', score: 8, percent: 91, count: 12345 } : null,
      released: Date.now() - 400 * 86400000,
      storeOffers: [
        steam
          ? {
              provider: 'steam',
              appId: String(100 + i),
              country: 'US',
              currency: 'USD',
              amount: 4.99 + i,
              // Steam store pages write prices this way.
              price: '$' + (4 + i) + '.99',
              priceStatus: 'ready',
              screenshots: [shot(1), shot(2), shot(3), shot(4)],
              ...(i === 0 ? { discount: 50, originalPrice: '$9.99' } : {}),
            }
          : {
              provider: 'epic',
              appId: 'e' + i,
              country: 'US',
              currency: 'USD',
              amount: 0,
              // Epic writes "0" for free games.
              price: '0',
              priceStatus: 'ready',
            },
      ],
    });
  }
  const state = {
    catalog: [],
    // With options.library: one Steam and one Epic game on the accounts.
    games: options.library
      ? [
          {
            id: 'steam:1145360',
            name: 'Hades',
            tags: [],
            offers: [{ provider: 'steam', appId: '1145360', owned: true, playtime: 2700 }],
          },
          {
            id: 'epic:Salt',
            name: 'Slay the Spire',
            tags: [],
            offers: [
              {
                provider: 'epic',
                appId: 'Salt',
                namespace: 'ns',
                itemId: 'salt1',
                owned: true,
                playtime: 1500,
              },
            ],
          },
        ]
      : options.friends
        ? // The running game is installed in the library.
          [
            {
              id: 'steam:100',
              name: 'Game 0',
              tags: [],
              offers: [{ provider: 'steam', appId: '100', installed: true, owned: true }],
            },
          ]
        : [],
    // The Steam game of the library is owned: it must never be offered in the carousel.
    ownedOffers: options.library ? [{ provider: 'steam', appId: '1145360' }] : [],
    native: true,
    platform: 'win32',
    version: '0.10.4',
    online: true,
    settings: {
      remember: {},
      preferred: {},
      favorites: [],
      wishlist: [],
      recent: [],
      storeCountry: 'US',
      libraryView: 'owned',
      priceWatches: [],
      collections: [],
      hidden: [],
    },
    accounts: options.friends
      ? {
          steam: { status: 'connected', name: 'SteamPlayer' },
          epic: { status: 'connected', name: 'EpicPlayer' },
        }
      : { steam: { status: 'signedOut' }, epic: { status: 'signedOut' } },
    accountList: options.friends
      ? [
          { key: 'steam:0', provider: 'steam', status: 'connected', name: 'SteamPlayer' },
          { key: 'epic:' + 'a'.repeat(32), provider: 'epic', status: 'connected', name: 'EpicPlayer' },
        ]
      : [],
    // With options.friends: "Game 0" (Steam) is running.
    running: options.friends
      ? { 'steam:100': { name: 'Game 0', provider: 'steam', since: Date.now() - 60000 } }
      : {},
    libraryAccounts: [],
    libraryState: {},
    suggestions: [],
    integrations: { itad: {}, igdb: {}, sgdb: {}, steamWebApi: {}, encryption: true },
    free: null,
    updater: { status: 'current' },
    warnings: [],
    // With options.downloads: a Steam download and an Epic installation.
    progress: options.downloads
      ? {
          'steam:100': {
            provider: 'steam',
            state: 'downloading',
            percent: 40,
            done: 400 * 1024 ** 2,
            total: 1000 * 1024 ** 2,
            speed: 12 * 1024 ** 2,
            eta: 50,
          },
          'epic:e3': {
            provider: 'epic',
            state: 'installing',
            percent: 90,
            done: 900,
            total: 1000,
            installSize: 2048,
          },
        }
      : {},
  };
  const items0 = (provider, n) => ({
    tags: [],
    storeOffers: [
      {
        provider,
        appId: provider + n,
        country: 'US',
        currency: 'USD',
        amount: 5,
        priceStatus: 'ready',
        releaseDate: '1 окт. 2026 г.',
      },
    ],
  });
  window.__calls = [];
  window.nexus = new Proxy(
    { onStateChanged() {}, onShowPage() {}, onToast() {} },
    {
      get: (t, k) =>
        k in t
          ? t[k]
          : async p => {
              window.__calls.push([k, p]);
              if (k === 'homeCatalog')
                return {
                  items,
                  promotions: [],
                  // Popular new releases: one is owned already, one came out long ago.
                  newReleases: options.library
                    ? [
                        {
                          ...items[4],
                          id: 'steam:900',
                          name: 'New Hit',
                          steam: '900',
                          released: Date.now() - 3 * 86400000,
                          reviews: { label: 'Очень положительные', score: 8, count: 5000 },
                        },
                        {
                          ...items[5],
                          id: 'steam:901',
                          name: 'New Small',
                          steam: '901',
                          released: Date.now() - 5 * 86400000,
                          reviews: { label: 'Положительные', score: 7, count: 40 },
                        },
                        {
                          ...items[6],
                          id: 'steam:1145360',
                          name: 'Hades',
                          steam: '1145360',
                          released: Date.now() - 86400000,
                        },
                        {
                          ...items[7],
                          id: 'steam:902',
                          name: 'Old Game',
                          steam: '902',
                          released: Date.now() - 400 * 86400000,
                        },
                      ]
                    : [],
                  providers: {},
                  checkedAt: Date.now(),
                  free: null,
                };
              if (k === 'browseCatalog') {
                // Two games per store and list, e.g. "steam new 1", "epic new 2".
                const items = [1, 2].map(n => ({
                  ...items0(p.provider, n),
                  id: `${p.provider}:${p.kind}${n}`,
                  name: `${p.provider} ${p.kind} ${n}`,
                }));
                return {
                  items,
                  note:
                    p.provider === 'epic' && p.kind === 'top'
                      ? 'Самые продаваемые в Steam игры, которые есть в Epic Games'
                      : '',
                  checkedAt: Date.now(),
                };
              }
              if (k === 'browseDlc') return { items: [], checkedAt: Date.now() };
              if (k === 'getArtwork') throw Error('offline');
              if (k === 'closeGame') return { result: 'closed', state: { ...state, running: {} } };
              if (k === 'installOptions')
                return {
                  title: 'Slay the Spire',
                  root: 'D:\\Games\\Epic',
                  folderName: 'SlayTheSpire',
                  free: 500 * 1024 ** 3,
                  downloadSize: 6 * 1024 ** 3,
                  installSize: 10 * 1024 ** 3,
                  baseSize: 7 * 1024 ** 3,
                  components: [
                    { tag: 'de', label: 'Немецкий язык', size: 2 * 1024 ** 3 },
                    { tag: 'hd', label: 'Текстуры высокого разрешения (hd)', size: 1024 ** 3 },
                  ],
                  dlcs: [
                    { appId: 'SaltDlc', title: 'Bonus Pack', installed: false },
                    { appId: 'SaltOld', title: 'Old Pack', installed: true },
                  ],
                  thirdParty: false,
                };
              if (k === 'chooseInstallRoot') return { root: 'E:\\Games', free: 100 * 1024 ** 3 };
              if (k === 'startInstall') return { result: { how: 'started' }, state };
              if (k === 'storageInfo')
                return {
                  checkedAt: Date.now(),
                  drives: [
                    {
                      root: 'D:\\',
                      total: 1000 * 1024 ** 3,
                      free: 300 * 1024 ** 3,
                      gamesSize: 100 * 1024 ** 3,
                      other: 600 * 1024 ** 3,
                      games: [
                        {
                          id: 'epic:Salt',
                          name: 'Slay the Spire',
                          provider: 'epic',
                          dir: 'D:\\Games\\Salt',
                          size: 60 * 1024 ** 3,
                        },
                        {
                          id: 'steam:1145360',
                          name: 'Hades',
                          provider: 'steam',
                          dir: 'D:\\Steam\\Hades',
                          size: 40 * 1024 ** 3,
                        },
                      ],
                    },
                  ],
                };
              if (k === 'openGameFolder' || k === 'moveGame')
                return k === 'moveGame' ? { result: { how: 'moving', to: 'E:\\Salt' }, state } : true;
              if (k === 'friends')
                return {
                  steam: [
                    {
                      account: { key: 'steam:0', name: 'SteamPlayer' },
                      friends: [
                        {
                          id: '76561198000000001',
                          name: 'Alpha',
                          status: 'ingame',
                          game: 'Dota 2',
                          avatar: '',
                        },
                        { id: '76561198000000002', name: 'Beta', status: 'online', game: '', avatar: '' },
                        { id: '76561198000000003', name: 'Gamma', status: 'offline', game: '', avatar: '' },
                      ],
                    },
                  ],
                  epic: [
                    {
                      account: { key: 'epic:x', name: 'EpicPlayer' },
                      friends: [
                        { id: 'b'.repeat(32), name: 'EpicPal', status: 'unknown', game: '', avatar: '' },
                      ],
                    },
                  ],
                  errors: [],
                  checkedAt: Date.now(),
                };
              // Like the Steam client: activity, news, Workshop, profile, settings.
              if (k === 'activity')
                return [
                  {
                    at: Date.now() - 60000,
                    type: 'game',
                    provider: 'steam',
                    friendId: '7656119800000000' + '1',
                    name: 'Alpha',
                    avatar: '',
                    game: 'Hades',
                    appId: 1145360,
                    conv: 'steam|1|2',
                  },
                  {
                    at: Date.now() - 2 * 86400000,
                    type: 'online',
                    provider: 'epic',
                    friendId: 'b'.repeat(32),
                    name: 'EpicPal',
                    avatar: '',
                    game: '',
                    appId: 0,
                    conv: 'epic|x|y',
                  },
                ];
              if (k === 'newsFeed' || k === 'gameNews') {
                const list = [
                  {
                    id: '1',
                    appId: 1145360,
                    title: 'Патч 1.1',
                    url: 'https://store.steampowered.com/news/1',
                    date: Date.now() - 86400000,
                    kind: 'update',
                    patch: true,
                    text: 'Исправления',
                    subtitle: '',
                    body: '[h2]Список[/h2][url=https://example.com/]сайт[/url]',
                    image: '',
                    header: '',
                    game: 'Hades',
                    gameId: 'steam:1145360',
                  },
                ];
                return k === 'gameNews' ? { available: true, items: list } : list;
              }
              if (k === 'workshop')
                return {
                  available: true,
                  appId: '1145360',
                  total: 1,
                  size: 2048,
                  folder: 'E:\\SteamLibrary\\steamapps\\workshop\\content\\1145360',
                  items: [{ id: '42', title: 'Мод', preview: '', size: 2048, updated: Date.now() }],
                };
              if (k === 'profile')
                return {
                  accounts: [
                    {
                      provider: 'steam',
                      name: 'SteamPlayer',
                      avatar: '',
                      id: '76561198000000009',
                      level: 12,
                      badges: 3,
                      xp: 1500,
                      xpNeeded: 100,
                    },
                  ],
                  stats: {
                    games: 2,
                    installed: 0,
                    played: 2,
                    neverPlayed: 0,
                    minutes: 4200,
                    playedThisMonth: 1,
                    byProvider: {
                      steam: { games: 1, minutes: 2700 },
                      epic: { games: 1, minutes: 1500 },
                      custom: { games: 0, minutes: 0 },
                    },
                    top: [
                      { id: 'steam:1145360', name: 'Hades', minutes: 2700 },
                      { id: 'epic:Salt', name: 'Slay the Spire', minutes: 1500 },
                    ],
                  },
                  achievements: [],
                  status: 'online',
                };
              if (k === 'setLaunchOptions')
                return { ...state, settings: { ...state.settings, launchOptions: { [p.id]: p.options } } };
              if (k === 'presenceSetting')
                return { ...state, settings: { ...state.settings, [p.name]: p.value } };
              if (k === 'recommendations')
                return {
                  items: [
                    {
                      ...items[1],
                      id: 'steam:1145350',
                      name: 'Hades II',
                      steam: '1145350',
                      match: 61,
                      reason: {
                        id: 'steam:1145360',
                        name: 'Hades',
                        provider: 'steam',
                        minutes: 2700,
                        tags: ['Рогалик'],
                      },
                    },
                    {
                      ...items[2],
                      id: 'steam:2379780',
                      name: 'Balatro',
                      steam: '2379780',
                      match: 48,
                      reason: {
                        id: 'epic:Salt',
                        name: 'Slay the Spire',
                        provider: 'epic',
                        minutes: 1500,
                        tags: [],
                      },
                    },
                  ],
                  profile: [
                    { tag: 'Рогалик', share: 20 },
                    { tag: 'Хоррор', share: 9 },
                  ],
                  basedOn: { steam: 1, epic: 1, epicMatched: 1 },
                  checkedAt: Date.now(),
                };
              return state;
            },
    }
  );
}

test(
  'store front: carousel, one price format, categories and price shelf',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore);
      await p.goto(page);
      await p.waitForSelector('#showcase-block');
      // The carousel turns by itself every 8 s; a slow first start could see the
      // second game. Hold the rotation (as a recent click does) and start at the first.
      await p.evaluate(() => {
        lastStoreInput = Date.now() + 3600000;
        if (featuredIndex !== 0) {
          featuredIndex = 0;
          render();
        }
      });
      // Carousel: at most 12 games, large capsule, screenshots, reviews and tags.
      assert.equal(await p.locator('.carousel-dots button').count(), 12);
      const main = p.locator('#showcase-main');
      assert.match(await main.getAttribute('src'), /100\/capsule\.jpg$/);
      assert.equal(await p.locator('.store-showcase .screenshot-grid img').count(), 4);
      assert.match(await p.locator('.store-showcase .review-summary').textContent(), /Очень положительные/);
      assert.match(await p.locator('.store-showcase .showcase-tags').textContent(), /Хоррор/);
      // Hovering a screenshot shows it large at once: first the loaded thumbnail,
      // then Steam's 1920×1080 copy when it has arrived (asked for in advance).
      await p.hover('.store-showcase .screenshot-grid img >> nth=1');
      assert.match(await main.getAttribute('src'), /ss_2\.600x338\.jpg$/);
      assert.match(
        await p.evaluate(
          () => showcaseFull.get([...showcaseFull.keys()].find(k => /ss_2\.jpg$/.test(k)))?.src || ''
        ),
        /ss_2\.1920x1080\.jpg$/
      );
      await p.hover('.store-subnav');
      assert.match(await main.getAttribute('src'), /capsule\.jpg$/);
      // Arrows change only the carousel.
      await p.click('.carousel-arrow.right');
      assert.match(await p.locator('.store-showcase h2').textContent(), /Game 1/);
      await p.click('.carousel-dots button >> nth=3');
      assert.match(await p.locator('.store-showcase h2').textContent(), /Game 3/);
      // Prices: Steam "$4.99" and Epic "0" are shown in one format.
      const content = await p.locator('#content').textContent();
      assert.match(content, /4,99\s\$/);
      assert.doesNotMatch(content, /\$4\.99/);
      assert.match(await p.locator('.store-showcase .showcase-prices').textContent(), /Бесплатно/);
      assert.match(await p.locator('#content del').first().textContent(), /^9,99\s\$$/);
      // Categories from the tags; a tile filters the catalogue.
      assert.ok((await p.locator('.category-tile').count()) >= 2);
      await p.click('.category-tile[data-store-tag="Хоррор"]');
      assert.match(await p.locator('#store-catalog h2').textContent(), /ХОРРОР/);
      const shown = await p.locator('.grid .game-card').count();
      assert.equal(shown, 8, 'only games with the tag');
      await p.click('[data-store-tag-clear]');
      assert.equal(await p.locator('.grid .game-card').count(), 16);
      // "До 10,00 $": priced games up to the limit of the region.
      assert.match(await p.locator('#content').textContent(), /ДО 10,00\s\$/);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  'Steam-style window: back / forward through pages, add game from the bottom bar',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore);
      await p.goto(page);
      await p.waitForSelector('#showcase-block');
      const current = () => p.evaluate(() => document.body.dataset.page);
      assert.equal(await p.locator('#nav-back').isDisabled(), true);
      await p.click('button.nav[data-page="library"]');
      await p.hover('button.nav[data-page="store"]');
      await p.click('.nav-menu button[data-page="wishlist"]');
      await p.click('#nav-back');
      assert.equal(await current(), 'library');
      await p.click('#nav-back');
      assert.equal(await current(), 'store');
      assert.equal(await p.locator('#nav-back').isDisabled(), true);
      await p.click('#nav-forward');
      assert.equal(await current(), 'library');
      await p.keyboard.press('Alt+ArrowRight');
      assert.equal(await current(), 'wishlist');
      // A new page after going back drops the forward steps.
      await p.keyboard.press('Alt+ArrowLeft');
      await p.click('button.nav[data-page="tracking"]');
      assert.equal(await p.locator('#nav-forward').isDisabled(), true);
      // Bottom bar: "Добавить игру" is the same action as in the side panel.
      await p.click('#footer-add');
      // On Windows a small menu first: a file, a folder of games, or a search of the PC.
      if (await p.locator('.add-game-dialog').count()) {
        assert.equal(await p.locator('.add-game-choices button').count(), 3);
        await p.click('.add-game-choices button[value=file]');
      }
      await p.waitForFunction(() => window.__calls.some(c => c[0] === 'add'));
      assert.equal(await p.locator('#footer-downloads').textContent(), 'Нет активных загрузок');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  'recommendations from the Steam and Epic libraries, with the reason for each game',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore, { library: true });
      await p.goto(page);
      await p.waitForSelector('.rec-card');
      const shelf = p.locator('#recommendations');
      assert.match(await shelf.locator('h2').textContent(), /РЕКОМЕНДОВАНО НА ОСНОВЕ ИГР/);
      assert.match(await shelf.textContent(), /На основе 1 игры Steam и 1 игры Epic Games/);
      assert.equal(await shelf.locator('.rec-card').count(), 2);
      const first = shelf.locator('.rec-card').first();
      assert.match(await first.textContent(), /Потому что вы играли в Hades · 45 ч/);
      assert.match(await first.textContent(), /Совпадение 61%/);
      assert.match(await shelf.locator('.rec-card >> nth=1').textContent(), /Slay the Spire \(Epic Games\)/);
      // The favourite tags filter the catalogue.
      await shelf.locator('.rec-tag', { hasText: 'Хоррор' }).click();
      assert.match(await p.locator('#store-catalog h2').textContent(), /ХОРРОР/);
      // "↻" asks for a fresh selection.
      await p.click('#refresh-recs');
      const asked = await p.evaluate(() =>
        window.__calls.filter(c => c[0] === 'recommendations').map(c => c[1])
      );
      assert.deepEqual(asked.at(-1), { country: 'US', force: true });
      // A card opens the game.
      await first.locator('.rec-open').click();
      await p.waitForSelector('#store-game #detail-content');
      assert.equal(await p.evaluate(() => page), 'game');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  'without account games the recommendations ask to sign in',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      await p.addInitScript(mockStore);
      await p.goto(page);
      await p.waitForSelector('#recommendations');
      assert.match(await p.locator('#recommendations').textContent(), /Войдите в Steam или Epic Games/);
      assert.ok(!(await p.evaluate(() => window.__calls.some(c => c[0] === 'recommendations'))));
    } finally {
      await browser.close();
    }
  }
);

test(
  'carousel takes turns: recommended for you, popular new releases, top sellers; owned games are skipped',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore, { library: true });
      await p.goto(page);
      await p.waitForSelector('.rec-card');
      await p.waitForFunction(
        () => document.querySelector('.feature-label')?.textContent === 'Рекомендуем вам'
      );
      const slides = [];
      for (let i = 0; i < 7; i++) {
        await p.click(`.carousel-dots button >> nth=${i}`);
        slides.push({
          name: await p.locator('.store-showcase h2').textContent(),
          label: await p.locator('.store-showcase .feature-label').textContent(),
          note: (await p.locator('.store-showcase .feature-note').count())
            ? await p.locator('.store-showcase .feature-note').textContent()
            : '',
        });
      }
      assert.deepEqual(
        slides.map(x => x.label),
        [
          'Рекомендуем вам',
          'Новинка',
          'Лидер продаж',
          'Рекомендуем вам',
          'Новинка',
          'Лидер продаж',
          'Лидер продаж',
        ]
      );
      assert.equal(slides[0].name, 'Hades II');
      assert.match(slides[0].note, /Потому что вы играли в Hades/);
      assert.equal(slides[1].name, 'New Hit', 'the most played new release first');
      assert.match(slides[1].note, /^Вышла /);
      assert.equal(slides[4].name, 'New Small');
      const names = slides.map(x => x.name);
      assert.ok(!names.includes('Hades'), 'an owned game is never featured');
      assert.ok(!names.includes('Old Game'), 'an old game is not a new release');
      assert.ok((await p.locator('.carousel-dots button').count()) <= 12);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  'list preview like Steam: facts, tags without placeholders, large screenshots, cover never over the prices',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore);
      await p.goto(page);
      await p.waitForSelector('.store-list-row');
      const panel = p.locator('#store-list-preview');
      // Steam game: release date, reviews, stores, 4 screenshots in one column.
      await p.hover('.store-list-row[data-list-preview="steam:100"]');
      assert.match(await panel.locator('.preview-facts').textContent(), /Обзоры:.*Очень положительные/);
      assert.match(await panel.locator('.preview-facts').textContent(), /Магазины: Steam/);
      assert.equal(await panel.locator('.preview-images > img').count(), 4);
      const boxes = await panel
        .locator('.preview-images > img')
        .evaluateAll(list => list.filter(i => i.offsetParent).map(i => i.getBoundingClientRect().left));
      // All screenshots are there; the preview scrolls inside when taller than the list.
      assert.equal(boxes.length, 4);
      assert.equal(await panel.evaluate(el => getComputedStyle(el).overflowY), 'auto');
      assert.equal(new Set(boxes.map(Math.round)).size, 1, 'screenshots one under another');
      // Epic game without a gallery: no placeholder tags, the cover keeps its own space.
      await p.hover('.store-list-row[data-list-preview="epic:e3"]');
      const text = await panel.textContent();
      assert.doesNotMatch(text, /Метки пока недоступны|Моя библиотека/);
      assert.equal(await panel.locator('.preview-images.no-shots').count(), 1);
      const [cover, prices] = await Promise.all([
        panel.locator('.preview-images').evaluate(e => e.getBoundingClientRect().bottom),
        panel.locator('.preview-prices').evaluate(e => e.getBoundingClientRect().top),
      ]);
      assert.ok(cover <= prices + 1, 'the cover does not cover the prices');
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  '«Настройки»: "Запуск игр" switches are sent to the main process',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore);
      await p.goto(page);
      await p.evaluate(() => openSettings('launch'));
      const card = p.locator('.launch-card');
      assert.match(await card.textContent(), /без Epic Games Launcher/);
      for (const name of ['epicDirectLaunch', 'epicCloudSaves', 'steamSilent', 'steamCloseAfter'])
        assert.equal(await card.locator(`[data-launch-setting="${name}"]`).isChecked(), true, name);
      await card.locator('[data-launch-setting="steamSilent"]').uncheck();
      const sent = await p.evaluate(() =>
        window.__calls.filter(c => c[0] === 'launchSetting').map(c => c[1])
      );
      assert.deepEqual(sent, [{ name: 'steamSilent', value: false }]);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  'store lists: new releases, top sellers and coming soon from Steam and Epic, together or each store',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore);
      await p.goto(page);
      await p.waitForSelector('.store-list-tabs');
      const rows = () => p.locator('.store-list-row strong').allTextContents();
      assert.deepEqual(await p.locator('.store-list-tabs [data-store-list]').allTextContents(), [
        'Актуальное',
        'Новинки',
        'Лидеры',
        'Скоро',
        'Скидки',
        'Бесплатные',
      ]);
      await p.click('[data-store-list="new"]');
      await p.waitForFunction(() => document.querySelectorAll('.store-list-row').length === 4);
      assert.deepEqual(
        await rows(),
        ['steam new 1', 'epic new 1', 'steam new 2', 'epic new 2'],
        'both stores take turns'
      );
      await p.click('[data-list-store="epic"]');
      assert.deepEqual(await rows(), ['epic new 1', 'epic new 2']);
      await p.click('[data-store-list="coming"]');
      await p.waitForFunction(
        () => document.querySelector('.store-list-row strong')?.textContent === 'epic coming 1'
      );
      assert.deepEqual(await rows(), ['epic coming 1', 'epic coming 2']);
      await p.click('[data-store-list="top"]');
      await p.waitForSelector('.list-note');
      assert.match(await p.locator('.list-note').textContent(), /которые есть в Epic Games/);
      await p.click('[data-list-store="steam"]');
      await p.waitForFunction(
        () => document.querySelector('.store-list-row strong')?.textContent === 'steam top 1'
      );
      assert.equal(await p.locator('.list-note').count(), 0);
      const asked = await p.evaluate(() =>
        window.__calls.filter(c => c[0] === 'browseCatalog').map(c => c[1].provider + ':' + c[1].kind)
      );
      for (const k of ['steam:new', 'epic:new', 'epic:coming', 'epic:top', 'steam:top'])
        assert.ok(asked.includes(k), k);
      assert.match(await p.locator('.store-list-row em').first().textContent(), /Дата выхода: 1 окт. 2026/);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  'downloads: Steam and Epic installations with stage, speed and time left; the bottom bar shows the first',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore, { downloads: true });
      await p.goto(page);
      await p.waitForSelector('#showcase-block');
      assert.match(
        await p.locator('#footer-downloads').textContent(),
        /^2 загрузки · Game 0 · Загрузка · 40% · 12 МБ\/с · осталось 50 сек.$/
      );
      assert.equal(await p.locator('#footer-downloads-bar').evaluate(e => e.style.width), '40%');
      await p.click('.footer-downloads');
      assert.equal(await p.evaluate(() => document.body.dataset.page), 'downloads');
      const rows = p.locator('.download-row');
      assert.equal(await rows.count(), 2);
      const first = await rows.nth(0).textContent();
      assert.match(first, /Game 0/);
      assert.match(first, /Steam/);
      assert.match(first, /400 МБ из 1\s000 МБ/);
      assert.match(first, /12 МБ\/с/);
      const second = await rows.nth(1).textContent();
      assert.match(second, /Game 3/);
      assert.match(second, /Epic Games/);
      assert.match(second, /Установка/);
      assert.match(second, /900 Б из 1\s000 Б · на диске 2 КБ/, 'download size, then the size on disk');
      await rows.nth(1).locator('[data-client-downloads]').click();
      const asked = await p.evaluate(() =>
        window.__calls.filter(c => c[0] === 'openClientDownloads').map(c => c[1])
      );
      assert.deepEqual(asked, ['epic']);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  'downloads page without downloads explains where they come from',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      await p.addInitScript(mockStore);
      await p.goto(page);
      await p.click('.footer-downloads');
      assert.match(await p.locator('#content').textContent(), /Нет активных загрузок/);
      assert.equal(await p.locator('#footer-downloads').textContent(), 'Нет активных загрузок');
    } finally {
      await browser.close();
    }
  }
);

test(
  'in game: green status on top, "Закрыть" instead of "Играть", friends list like Steam',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore, { friends: true });
      await p.goto(page);
      await p.waitForSelector('#showcase-block');
      // Top: the Steam account plays "Game 0" (green), Epic is just online.
      const steamChip = p.locator('.profile-chip').first();
      assert.match(await steamChip.getAttribute('class'), /in-game/);
      assert.match(await steamChip.textContent(), /В игре: Game 0/);
      assert.doesNotMatch(await p.locator('.profile-chip').nth(1).getAttribute('class'), /in-game/);
      // Friends.
      await p.waitForFunction(() =>
        /в сети/.test(document.querySelector('#friends-count')?.textContent || '')
      );
      assert.match(await p.locator('#friends-count').textContent(), /2 в сети/);
      // The friends list is its own window (see test/ui/social.test.cjs).
      await p.click('#friends-toggle');
      assert.ok(await p.evaluate(() => window.__calls.some(c => c[0] === 'openFriendsWindow')));
      assert.equal(await p.locator('#friends-panel').count(), 0);
      // The running game cannot be started again: its button closes it.
      await p.evaluate(() => showDetail('steam:100'));
      await p.waitForSelector('[data-sg-act="detail-stop"]');
      assert.equal(await p.locator('#store-game [data-sg-act="play"]').count(), 0);
      await p.click('[data-sg-act="detail-stop"]');
      assert.deepEqual(
        await p.evaluate(() => window.__calls.filter(c => c[0] === 'closeGame').map(c => c[1])),
        ['steam:100']
      );
      // Closed: "Играть" again, and the account is no longer "В игре".
      await p.waitForSelector('#store-game [data-sg-act="play"]');
      assert.doesNotMatch(await p.locator('.profile-chip').first().getAttribute('class'), /in-game/);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  'Epic install window: sizes, folder, optional parts and DLC',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore, { library: true });
      await p.goto(page);
      await p.waitForSelector('#showcase-block');
      await p.evaluate(() => {
        page = 'library';
        showDetail('epic:Salt');
      });
      await p.click('#library-play');
      const dlg = p.locator('#install-dialog');
      await dlg.locator('[data-install-start]').waitFor();
      const text = await dlg.textContent();
      assert.match(text, /Установка «Slay the Spire»/);
      assert.match(text, /D:\\Games\\Epic\\SlayTheSpire/);
      assert.match(text, /Немецкий язык/);
      assert.match(text, /Bonus Pack/);
      assert.equal(await dlg.locator('[data-install-dlc="SaltOld"]').isDisabled(), true);
      // Everything: 10 GB; without German: 8 GB.
      assert.match(await dlg.locator('.install-sizes').textContent(), /10(,0)? ГБ/);
      await dlg.locator('[data-install-tag="de"]').uncheck();
      assert.match(await dlg.locator('.install-sizes').textContent(), /8(,0)? ГБ/);
      await dlg.locator('[data-install-dlc="SaltDlc"]').check();
      await dlg.locator('[data-install-root]').click();
      await p.waitForFunction(() =>
        /E:\\Games/.test(document.querySelector('.install-folder')?.textContent || '')
      );
      await dlg.locator('[data-install-start]').click();
      await p.waitForFunction(() => !document.querySelector('#install-dialog')?.open);
      const sent = await p.evaluate(() => window.__calls.filter(c => c[0] === 'startInstall').map(c => c[1]));
      assert.deepEqual(sent, [{ id: 'epic:Salt', root: 'E:\\Games', tags: ['hd'], dlcs: ['SaltDlc'] }]);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  '"Хранилище": drives, games by size, open folder / move / uninstall',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore, { library: true });
      await p.goto(page);
      await p.waitForSelector('#showcase-block');
      await p.evaluate(() => setPage('storage'));
      await p.waitForSelector('.drive');
      const text = await p.locator('#content').textContent();
      assert.match(text, /Диск D:\\/);
      assert.match(text, /Свободно 300 ГБ из 1\s?000 ГБ/);
      assert.deepEqual(await p.locator('.storage-name strong').allTextContents(), [
        'Slay the Spire',
        'Hades',
      ]);
      assert.equal(await p.locator('.storage-row').first().locator('[data-move-game]').count(), 1);
      assert.equal(
        await p.locator('.storage-row').nth(1).locator('[data-move-game]').count(),
        0,
        'Steam moves its games itself'
      );
      await p.locator('.storage-row').first().locator('[data-open-folder]').click();
      await p.locator('.storage-row').first().locator('[data-move-game]').click();
      const calls = await p.evaluate(() =>
        window.__calls.filter(c => ['openGameFolder', 'moveGame'].includes(c[0]))
      );
      assert.deepEqual(calls, [
        ['openGameFolder', 'D:\\Games\\Salt'],
        ['moveGame', 'epic:Salt'],
      ]);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  'gamepad mode: full screen tiles, navigation with keys and a gamepad, details, exit',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore, { library: true });
      // A fake gamepad: the test sets which buttons are held.
      await p.addInitScript(() => {
        window.__pad = {
          index: 0,
          buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
          axes: [0, 0],
        };
        navigator.getGamepads = () => [window.__pad];
      });
      await p.goto(page);
      await p.waitForSelector('#showcase-block');
      await p.click('#bp-enter');
      const bp = p.locator('#bigpicture');
      await bp.locator('.bp-tile').first().waitFor();
      // Nothing installed: the whole library is shown.
      assert.match(await bp.locator('.bp-tab.active').textContent(), /Вся библиотека/);
      assert.deepEqual(await bp.locator('.bp-tile-name').allTextContents(), ['Hades', 'Slay the Spire']);
      assert.equal(await p.evaluate(() => document.activeElement.dataset.bpGame), 'steam:1145360');
      await p.keyboard.press('ArrowRight');
      assert.equal(await p.evaluate(() => document.activeElement.dataset.bpGame), 'epic:Salt');
      // Gamepad: D-pad left, then A opens the game.
      const tap = async i => {
        await p.evaluate(i => (window.__pad.buttons[i].pressed = true), i);
        await p.waitForTimeout(80);
        await p.evaluate(i => (window.__pad.buttons[i].pressed = false), i);
        await p.waitForTimeout(80);
      };
      await tap(14);
      assert.equal(await p.evaluate(() => document.activeElement.dataset.bpGame), 'steam:1145360');
      await tap(0);
      await bp.locator('.bp-detail').waitFor();
      assert.match(await bp.locator('.bp-detail h1').textContent(), /Hades/);
      assert.equal(await p.evaluate(() => document.activeElement.dataset.bpAct), 'install');
      // B goes back to the tiles (focus on the same game), RB switches the section.
      await tap(1);
      await bp.locator('.bp-grid').waitFor();
      assert.equal(await p.evaluate(() => document.activeElement.dataset.bpGame), 'steam:1145360');
      await tap(5);
      assert.match(await bp.locator('.bp-tab.active').textContent(), /Загрузки/);
      assert.equal(await p.evaluate(() => document.activeElement.dataset.bpTab), 'downloads');
      // In another window (a game) the same gamepad does nothing here.
      await p.evaluate(() => (document.hasFocus = () => false));
      await tap(5);
      await tap(1);
      assert.match(await bp.locator('.bp-tab.active').textContent(), /Загрузки/);
      await p.evaluate(() => delete document.hasFocus);
      // A download: the game's page can pause it; new data keeps the picture and the focus.
      const progress = percent =>
        p.evaluate(percent => {
          state.progress = {
            'steam:1145360': { provider: 'steam', state: 'downloading', percent, control: true },
          };
          bigPicture.refresh();
        }, percent);
      await progress(40);
      await tap(13);
      await tap(0);
      await bp.locator('.bp-progress').waitFor();
      assert.equal(await p.evaluate(() => document.activeElement.dataset.bpAct), 'pause');
      await p.evaluate(() => (window.__hero = document.querySelector('.bp-hero')));
      await progress(41);
      assert.match(await bp.locator('.bp-progress').textContent(), /41%/);
      assert.equal(await p.evaluate(() => window.__hero === document.querySelector('.bp-hero')), true);
      assert.equal(await p.evaluate(() => document.activeElement.dataset.bpAct), 'pause');
      // A question on top: B answers «Отмена» and the mode stays.
      await p.evaluate(() => void confirmDialog({ title: 'x' }).then(v => (window.__answer = v)));
      await tap(1);
      assert.equal(await p.evaluate(() => window.__answer), false);
      assert.equal(await bp.locator('.bp-detail').isVisible(), true);
      await tap(1);
      // Esc leaves the mode; the window left full screen.
      await p.keyboard.press('Escape');
      assert.equal(await bp.isVisible(), false);
      assert.deepEqual(
        await p.evaluate(() => window.__calls.filter(c => c[0] === 'bigPicture').map(c => c[1])),
        [true, false]
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);

test(
  'like the Steam client: activity, news, profile, launch options, status settings; no prices in the library',
  { skip: !chromium && 'playwright is not installed' },
  async () => {
    const browser = await chromium.launch();
    try {
      const p = await browser.newPage({ viewport: { width: 1440, height: 940 } });
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      await p.addInitScript(mockStore, { library: true });
      await p.goto(page);
      await p.waitForSelector('#showcase-block');
      // Friends' activity grouped by day, with the library game linked.
      await p.evaluate(() => setPage('activity'));
      await p.waitForSelector('.activity-item');
      const activity = await p.locator('#content').innerText();
      assert.match(activity, /Сегодня/i);
      assert.match(activity, /Alpha начал\(а\) играть в Hades/);
      assert.match(activity, /EpicPal теперь в сети/);
      assert.equal(await p.locator('.activity-item.game [data-detail="steam:1145360"]').count(), 1);
      // News of the library's games.
      await p.evaluate(() => setPage('news'));
      await p.waitForSelector('.news-item');
      assert.match(await p.locator('.news-item').first().innerText(), /ОБНОВЛЕНИЕ[\s\S]*Патч 1\.1/);
      // The post opens over the page, like in Steam; a link in it leads to its page.
      await p.click('.news-item [data-news-open]');
      const post = p.locator('#news-view');
      assert.match(await post.innerText(), /ОБНОВЛЕНИЕ ОПУБЛИКОВАНО[\s\S]*Патч 1\.1[\s\S]*Список/);
      await p.keyboard.press('Escape');
      assert.equal(await post.isVisible(), false);
      await p.click('.news-item [data-news-open]');
      await post.locator('.news-post-body [data-news-link]').click();
      assert.equal(await post.isVisible(), false);
      // Profile: level, statistics, most played.
      await p.evaluate(() => setPage('profile'));
      await p.waitForSelector('.stat-tile');
      const profile = await p.locator('#content').innerText();
      assert.match(profile, /12\s*уровень/);
      assert.match(profile, /70\s*часов в играх/);
      assert.deepEqual(await p.locator('.top-name').allTextContents(), ['Hades', 'Slay the Spire']);
      // Library: no prices on cards; the game page has launch options, news and Workshop.
      await p.evaluate(() => setPage('library'));
      await p.waitForSelector('.library-card');
      assert.equal(await p.locator('.library-card-price').count(), 0);
      assert.doesNotMatch(await p.locator('.library-grid').innerText(), /\$|₽/);
      await p.locator('.library-grid [data-detail="steam:1145360"]').first().click();
      await p.waitForSelector('#launch-options-form');
      assert.doesNotMatch(await p.locator('.library-game-providers').innerText(), /\$/);
      await p.fill('#launch-options', '-novid');
      await p.click('#launch-options-form button[type="submit"]');
      await p.waitForSelector('.workshop-item');
      assert.match(await p.locator('.workshop').innerText(), /1 предмет/);
      await p.click('.workshop-item');
      assert.ok(await p.locator('.news-list .news-item').count());
      // Settings: status, tray and overlay switches.
      await p.evaluate(() => openSettings('social'));
      await p.waitForSelector('.social-card');
      await p.selectOption('#overlay-hotkey', 'Shift+F1');
      await p.locator('[data-presence-setting="notifyFriendOnline"]').check();
      const calls = await p.evaluate(() =>
        window.__calls
          .filter(c => ['setLaunchOptions', 'presenceSetting', 'openLink', 'openWorkshop'].includes(c[0]))
          .map(c => [c[0], c[1]])
      );
      assert.deepEqual(calls, [
        ['openLink', 'https://example.com/'],
        ['setLaunchOptions', { id: 'steam:1145360', options: '-novid' }],
        ['openWorkshop', { id: '42' }],
        ['presenceSetting', { name: 'overlayHotkey', value: 'Shift+F1' }],
        ['presenceSetting', { name: 'notifyFriendOnline', value: true }],
      ]);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  }
);
