'use strict';
// Private games: Steam's own mark for Steam games, silence of Nexus for the others.
const test = require('node:test'),
  assert = require('node:assert/strict');
const { PrivateGames, parsePrivateApps, steamCall } = require('../src/main/private-games.cjs');
const { PresenceService } = require('../src/main/presence.cjs');
const { DiscordPresence } = require('../src/main/discord.cjs');

const A = '76561198000000001',
  B = '76561198000000002';

// Steam: a private list per account.
function setup({ accounts = [A], broken = false, deaf = false } = {}) {
  const steam = { [A]: new Set(), [B]: new Set() };
  const calls = [];
  const settings = { hidden: [], privateGames: [], steamPrivate: {} };
  const ctx = {
    settings,
    log: { info() {}, warn() {}, debug() {} },
    storage: { saveSettings() {} },
    accounts: { connected: () => accounts.map(id => ({ id, key: 'steam:' + id })) },
    library: {
      rebuild() {},
      games: [
        { id: 'dota', name: 'Dota 2', offers: [{ provider: 'steam', appId: '570', accountIds: [A, B] }] },
        { id: 'only-b', name: 'B', offers: [{ provider: 'steam', appId: '10', accountIds: [B] }] },
        { id: 'alan', name: 'Alan Wake', offers: [{ provider: 'epic', appId: 'x' }] },
      ],
    },
    publicFetch: async (url, options = {}) => {
      if (broken) return { ok: false, status: 500, headers: new Headers() };
      const u = new URL(url);
      const params = options.body || u.searchParams;
      const id = params.get('access_token');
      if (options.method === 'POST') {
        const input = JSON.parse(params.get('input_json'));
        calls.push([id, u.pathname, input]);
        if (!deaf) for (const a of input.appids) steam[id][input.private ? 'add' : 'delete'](a);
        return Response.json({ response: {} });
      }
      return Response.json({ response: { private_apps: { appids: [...steam[id]] } } });
    },
  };
  const games = (ctx.privateGames = new PrivateGames(ctx));
  games.token = async account => account.id; // the token names the account here
  const shown = id => games.shown(ctx.library.games.find(g => g.id === id));
  return { ctx, settings, games, steam, calls, shown };
}

test('a Steam game is marked in every account that has it, and unmarked again', async () => {
  const s = setup({ accounts: [A, B] });
  await s.games.set({ id: 'dota', on: true });
  const path = '/IAccountPrivateAppsService/ToggleAppPrivacy/v1/';
  assert.deepEqual(s.calls, [
    [A, path, { appids: [570], private: true }],
    [B, path, { appids: [570], private: true }],
  ]);
  assert.equal(s.shown('dota'), true);
  assert.equal(s.games.is('dota'), true);
  await s.games.set({ id: 'only-b', on: true });
  assert.equal(s.steam[A].has(10), false, 'only in the account of the owner');
  await s.games.set({ id: 'dota', on: false });
  assert.equal(s.steam[A].size, 0);
  assert.equal(s.shown('dota'), false);
  assert.equal(s.games.is('dota'), false);
});

test('a game is never called private when Steam did not take the mark', async () => {
  for (const [options, message] of [
    [{ broken: true }, /ошибка 500/],
    [{ deaf: true }, /не изменил/],
    [{ accounts: [] }, /Войдите в Steam/],
  ]) {
    const s = setup(options);
    await assert.rejects(s.games.set({ id: 'dota', on: true }), message);
    assert.equal(s.shown('dota'), false);
    assert.deepEqual(s.settings.privateGames, []);
  }
  // A mark of one account of two; a list from a backup without Steam's word.
  const s = setup({ accounts: [A, B] });
  s.steam[A].add(570);
  s.settings.privateGames = ['dota'];
  await s.games.refresh({ id: A, key: 'steam:' + A });
  assert.equal(s.shown('dota'), false);
  assert.equal(s.games.is('dota'), true, 'but Nexus itself keeps silent');
});

test('marks made and taken off in Steam come to Nexus', async () => {
  const s = setup();
  const account = { id: A, key: 'steam:' + A };
  s.steam[A].add(570);
  await s.games.refresh(account);
  assert.equal(s.shown('dota'), true);
  s.settings.privateGames = ['dota'];
  s.steam[A].clear();
  await s.games.refresh(account);
  assert.equal(s.shown('dota'), false);
  assert.equal(s.games.is('dota'), false);
});

test('an Epic game needs no Steam; friends and Discord are not told about it', async () => {
  const s = setup({ accounts: [] });
  const running = { alan: { name: 'Alan Wake', provider: 'epic', since: 1 } };
  s.ctx.running = { snapshot: () => running };
  const discord = new DiscordPresence(s.ctx, { id: '123456789012345678', paths: [] });
  const played = [];
  const presence = Object.assign(Object.create(PresenceService.prototype), {
    ctx: s.ctx,
    playing: { id: 'alan', name: 'Alan Wake', provider: 'epic' },
    reported: new Map(),
    clients: new Map(),
  });
  const client = { setPersona() {}, gamesPlayed: list => played.push(list.length) };
  presence.applySteam(A, client);
  assert.equal(presence.epicPresence().game, 'Alan Wake');
  assert.equal(discord.wanted().details, 'Alan Wake');
  await s.games.set({ id: 'alan', on: true });
  presence.applySteam(A, client);
  assert.deepEqual(played, [1, 0], 'the status is taken back during the game');
  assert.equal(presence.epicPresence().game, '');
  assert.equal(discord.wanted(), null);
  assert.equal(s.shown('alan'), true);
  assert.deepEqual(s.calls, []);
});

test('the answer of Steam: only app ids', () => {
  assert.deepEqual(parsePrivateApps({ private_apps: { appids: [570, '10', 'x', null] } }), ['570', '10']);
  assert.deepEqual(parsePrivateApps({}), []);
});

test('«already so» from Steam is no error, other results are', async () => {
  const answer = eresult => async () =>
    Response.json({ response: {} }, { headers: { 'x-eresult': String(eresult) } });
  const input = { appids: [1], private: true };
  assert.deepEqual(await steamCall(answer(29), 't', 'ToggleAppPrivacy', input), {});
  await assert.rejects(steamCall(answer(8), 't', 'ToggleAppPrivacy', input), /ошибка 8/);
});
