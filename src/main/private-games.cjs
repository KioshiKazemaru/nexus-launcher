'use strict';
const { t } = require('../../ui/i18n.js');
// Private games: friends do not see that the user has or plays them.
//   Steam: its own «Приватная» mark on the account (IAccountPrivateAppsService), the one
//     in the client's menu «Управление». Steam itself then hides the game, its status and
//     hours. A game counts as private only once Steam's list has it; marks made in Steam
//     come here with the library.
//   Epic and manually added games: Nexus tells nobody about them (main/presence.cjs), and
//     no private game goes to Discord (main/discord.cjs).
// settings.privateGames: ids of the games; settings.steamPrivate: Steam's lists by account.

const steamLib = require('../steam-library.cjs');

const API = 'https://api.steampowered.com/IAccountPrivateAppsService/';

async function steamCall(fetch, token, method, input) {
  const params = new URLSearchParams({ access_token: token, input_json: JSON.stringify(input || {}) });
  const signal = AbortSignal.timeout(15000);
  const url = API + method + '/v1/';
  const r = input
    ? await fetch(url, { method: 'POST', body: params, signal })
    : await fetch(`${url}?${params}`, { signal });
  const eresult = Number(r.headers?.get?.('x-eresult') || 1);
  // 29, «duplicate request»: the game is that way already.
  if (!r.ok || (eresult !== 1 && eresult !== 29))
    throw Object.assign(
      Error(t('Steam не ответил на запрос о приватных играх (ошибка {0})', [r.ok ? eresult : r.status])),
      {
        status: r.status,
      }
    );
  return (await r.json().catch(() => ({})))?.response || {};
}
function parsePrivateApps(response) {
  const list = response?.private_apps?.appids;
  return (Array.isArray(list) ? list : []).map(String).filter(id => /^\d{1,10}$/.test(id));
}

const steamApps = game => (game?.offers || []).filter(o => o.provider === 'steam').map(o => String(o.appId));

class PrivateGames {
  constructor(ctx) {
    this.ctx = ctx;
  }
  lists() {
    return (this.ctx.settings.steamPrivate ||= {});
  }
  game(id) {
    return (this.ctx.library?.games || []).find(g => g.id === id);
  }
  // Not to be told about: marked here or in any of the Steam accounts.
  is(id, game = this.game(id)) {
    return (this.ctx.settings.privateGames || []).includes(id) || this.inSteam(game);
  }
  inSteam(game, lists = Object.values(this.lists())) {
    const apps = steamApps(game);
    return !!apps.length && lists.some(list => apps.some(a => list.includes(a)));
  }
  // What the window says: a Steam game is private only when every account that plays it
  // has the mark, not because a setting of Nexus says so.
  shown(game) {
    if (!steamApps(game).length)
      return [game.id, ...(game.aliases || [])].some(id =>
        (this.ctx.settings.privateGames || []).includes(id)
      );
    const accounts = this.accountsFor(game);
    return accounts.length
      ? accounts.every(a => this.inSteam(game, [this.lists()[a.id] || []]))
      : this.inSteam(game);
  }
  // The accounts that play the Steam copy: its owners, for a family game every connected one.
  accountsFor(game) {
    const all = this.ctx.accounts.connected('steam');
    const owners = new Set(game.offers.filter(o => o.provider === 'steam').flatMap(o => o.accountIds || []));
    const own = all.filter(a => owners.has(a.id));
    return own.length ? own : all;
  }
  async token(account) {
    const s = this.ctx.accounts.session(account.key);
    return steamLib.cachedSessionToken((url, o) => s.fetch(url, o), account.id, { session: s });
  }
  async call(account, method, input) {
    try {
      return await steamCall(this.ctx.publicFetch, await this.token(account), method, input);
    } catch (e) {
      if (e.status === 401 || e.status === 403) steamLib.forgetSessionToken(account.id);
      throw e;
    }
  }
  // Steam's list of the account. A mark taken off in Steam is taken off here too.
  async refresh(account) {
    const now = parsePrivateApps(await this.call(account, 'GetPrivateAppList'));
    const before = this.lists()[account.id] || [];
    if ([...before].sort().join() === [...now].sort().join()) return now;
    this.lists()[account.id] = now;
    const gone = before.filter(a => !now.includes(a));
    const s = this.ctx.settings;
    s.privateGames = (s.privateGames || []).filter(
      id => !steamApps(this.game(id)).some(a => gone.includes(a))
    );
    this.changed();
    return now;
  }
  async set({ id, on }) {
    const game = this.game(String(id));
    if (!game) throw Error(t('Игра не найдена'));
    const apps = steamApps(game);
    if (apps.length) await this.setSteam(game, apps, on === true);
    const s = this.ctx.settings;
    const rest = (s.privateGames || []).filter(x => x !== game.id);
    s.privateGames = on === true ? [...rest, game.id] : rest;
    this.changed();
  }
  // Fails when Steam did not take it: a game must not look private while friends see it.
  async setSteam(game, apps, on) {
    const accounts = this.accountsFor(game);
    if (!accounts.length)
      throw Error(t('Войдите в Steam в «Аккаунтах»: приватность игры Steam хранится в вашем аккаунте.'));
    for (const account of accounts) {
      const list = await this.refresh(account);
      const todo = apps.filter(a => list.includes(a) !== on);
      if (!todo.length) continue;
      await this.call(account, 'ToggleAppPrivacy', { appids: todo.map(Number), private: on });
      const after = await this.refresh(account);
      if (todo.some(a => after.includes(a) !== on))
        throw Error(t('Steam не изменил приватность игры. Попробуйте ещё раз.'));
    }
  }
  changed() {
    this.ctx.storage.saveSettings();
    this.ctx.library.rebuild();
    this.ctx.presence?.applyAll();
    this.ctx.discord?.update();
  }
}

module.exports = { PrivateGames, parsePrivateApps, steamCall };
