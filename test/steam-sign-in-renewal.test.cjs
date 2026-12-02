// Steam keeps a separate sign-in for the store and for the community; the refresh
// token renews only the site named in "redir". Both are renewed before they expire.
const test = require('node:test'),
  assert = require('node:assert/strict');
const { AccountsService, steamTokenExpiry } = require('../src/main/accounts.cjs');

const ID = '76561198012345678';
const cookieFor = exp =>
  encodeURIComponent(
    `${ID}||${['x', Buffer.from(JSON.stringify({ sub: ID, exp })).toString('base64url'), 'sig'].join('.')}`
  );
const now = () => Math.floor(Date.now() / 1000);

function fakeSession(jar) {
  const asked = [];
  return {
    asked,
    cookies: {
      get: async ({ url, name }) => {
        if (url === 'https://login.steampowered.com/') return [{ name: 'steamRefresh_steam', value: 'r' }];
        const v = jar[url];
        return v && (!name || name === 'steamLoginSecure') ? [{ name: 'steamLoginSecure', value: v }] : [];
      },
    },
    fetch: async url => {
      const site = decodeURIComponent(new URL(url).searchParams.get('redir'));
      asked.push(site);
      jar[site] = cookieFor(now() + 86400);
      return { ok: true };
    },
  };
}
function service() {
  const svc = Object.create(AccountsService.prototype);
  svc.ctx = { log: { info() {}, debug() {} } };
  return svc;
}

test('the expiry of a sign-in cookie is read from its token', () => {
  const exp = now() + 100;
  assert.equal(steamTokenExpiry(cookieFor(exp)), exp * 1000);
  assert.equal(steamTokenExpiry(''), 0);
  assert.equal(steamTokenExpiry('garbage'), 0);
});

test('an expiring community sign-in is renewed even when the store one is fresh', async () => {
  const jar = {
    'https://store.steampowered.com/': cookieFor(now() + 20 * 3600),
    'https://steamcommunity.com/': cookieFor(now() + 600),
  };
  const s = fakeSession(jar);
  const svc = service();
  await svc.steamKeepFresh('steam:0', s);
  assert.deepEqual(
    s.asked,
    ['https://steamcommunity.com/'],
    'only the site that needs it, with its own redir'
  );
  assert.ok(steamTokenExpiry(jar['https://steamcommunity.com/']) > Date.now() + 20 * 3600000);
  await svc.steamKeepFresh('steam:0', s);
  assert.equal(s.asked.length, 1, 'fresh now: nothing more to do');
});

test('a renewal without result is not repeated at every check', async () => {
  const jar = { 'https://store.steampowered.com/': cookieFor(now() + 20 * 3600) };
  const s = fakeSession(jar);
  s.fetch = async url => (s.asked.push(url), { ok: true }); // Steam gives nothing
  const svc = service();
  await svc.steamKeepFresh('steam:0', s);
  await svc.steamKeepFresh('steam:0', s);
  assert.equal(s.asked.length, 1);
});

test('the renewal asks the store and the community apart', async () => {
  const jar = {};
  const s = fakeSession(jar);
  assert.equal(await service().steamRefresh('steam:0', s), true);
  assert.deepEqual(s.asked, ['https://store.steampowered.com/', 'https://steamcommunity.com/']);
});
