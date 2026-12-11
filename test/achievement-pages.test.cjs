'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('achievements: closed profile pages are not asked again for 12 hours', async () => {
  const { LibraryService } = require('../src/main/library.cjs');
  const lib = Object.create(LibraryService.prototype);
  const pages = [];
  const settings = {};
  let saved = 0;
  const account = { id: '7656', key: 'steam:0', name: 'Me' };
  Object.assign(lib, {
    games: [1, 2].map(n => ({
      id: 'g' + n,
      offers: [{ provider: 'steam', appId: String(n), accountIds: ['7656'] }],
    })),
    achievementCache: new Map(),
    ctx: {
      settings,
      storage: { saveSettings: () => saved++ },
      log: { debug() {} },
      accounts: {
        connected: () => [account],
        session: () => ({
          fetch: async url => {
            pages.push(url);
            return { ok: true, url, text: async () => '<html>private</html>' };
          },
        }),
      },
      // The Web API answers: the achievements are there without the pages.
      publicFetch: async () => ({
        ok: true,
        json: async () => ({ playerstats: { achievements: [{ apiname: 'A', name: 'A', achieved: 1 }] } }),
      }),
    },
  });
  const steamLib = require('../src/steam-library.cjs');
  const original = steamLib.cachedSessionToken;
  steamLib.cachedSessionToken = async () => 'token';
  try {
    const first = await lib.achievements('g1');
    assert.equal(first.available, true);
    assert.equal(pages.length, 2, 'both pages tried once');
    assert.ok(settings.achievementPagesClosed['7656'] > Date.now());
    assert.equal(saved, 1);
    const second = await lib.achievements('g2');
    assert.equal(second.available, true);
    assert.equal(pages.length, 2, 'not asked again');
  } finally {
    steamLib.cachedSessionToken = original;
  }
});
