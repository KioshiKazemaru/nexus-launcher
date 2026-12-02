'use strict';
const i18n = require('../../ui/i18n.js');
const { t } = i18n;
// Friends list like Steam's "Друзья и чат": the friends of every connected
// Steam and Epic account. Steam: list + status through the Web API with the
// session token Nexus already uses (the Steam Community friends page as a
// fallback). Epic: list and names only.

const steamLib = require('../steam-library.cjs');
const f = require('../friends.cjs');
const { convKey } = require('../chat.cjs');

const CACHE_MS = 60000;
const PROFILE_MS = 5 * 60 * 1000;
const GAME_MS = 2 * 60 * 1000;
const GAME_LISTS = ['inGame', 'recent', 'ever', 'owns', 'wishlist'];

// The saved part of a profile page, from Steam's answers (fetchProfile).
function profileValue(person, { badges, owned, recent, items, page }, account, friend) {
  let games = null;
  try {
    games = owned ? f.parseOwnedGames(owned) : null;
  } catch {
    games = null;
  }
  const lvl = badges?.response;
  return {
    ...person,
    avatar: person.avatar.replace(/_medium\.jpg$/, '_full.jpg'),
    accountId: account.id,
    friend,
    level: lvl && lvl.player_level !== undefined ? Number(lvl.player_level) || 0 : null,
    badges: Array.isArray(lvl?.badges) ? lvl.badges.length : null,
    games,
    recent: recent ? f.parseRecentGames(recent) : [],
    ...f.parseProfileItems(items),
    realName: page?.realName || '',
    location: page?.location || '',
    summary: page?.summary || '',
    memberSince: page?.memberSince || '',
  };
}

class FriendsService {
  constructor(ctx) {
    this.ctx = ctx;
    this.cache = null;
    this.pending = null;
    this.profiles = new Map(); // steam id → { at, value }
    this.games = new Map(); // steam app id → { at, value }
  }
  async list({ force = false } = {}) {
    if (force || !this.cache || Date.now() - this.cache.checkedAt >= CACHE_MS) {
      if (!this.pending)
        this.pending = this.load()
          .then(r => (this.cache = r))
          .finally(() => (this.pending = null));
      await this.pending;
    }
    return this.decorate(this.cache);
  }
  // Live parts on top of the cached list: Epic presence from the chat
  // connection, conversation keys and unread messages.
  decorate(data) {
    const chat = this.ctx.chat;
    const unread = chat?.unreadMap() || {};
    const group = provider => g => ({
      ...g,
      friends: f.sortFriends(
        g.friends.map(x => {
          const conv = convKey(provider, g.account.id, x.id);
          const live = provider === 'epic' ? chat?.epicStatus(x.id) : this.ctx.presence?.steamStatus(x.id);
          return { ...x, ...(live || {}), conv, unread: unread[conv] || 0 };
        })
      ),
    });
    return {
      ...data,
      steam: data.steam.map(group('steam')),
      epic: data.epic.map(group('epic')),
      epicLive: [...(chat?.epic?.values() || [])].some(x => x.state === 'online'),
      ...this.me(),
    };
  }
  // My accounts with "В игре: …" (for the top of the friends window) and unread counts.
  me() {
    const running = Object.values(this.ctx.running?.snapshot() || {});
    const playing = p =>
      running.find(r => r.provider === p) ||
      (p === 'steam' ? running.find(r => r.provider === 'custom') : null);
    return {
      me: ['steam', 'epic'].flatMap(p =>
        this.ctx.accounts.connected(p).map(a => ({
          provider: p,
          name: a.name || '',
          avatar: a.avatar || '',
          playing: playing(p)?.name || '',
        }))
      ),
      unread: this.ctx.chat?.unreadMap() || {},
      myStatus: this.ctx.presence?.status() || 'online',
      chatState: this.ctx.chat?.chatState() || {},
    };
  }
  async load() {
    const out = { steam: [], epic: [], errors: [], checkedAt: Date.now() };
    // Every account at once; the order of the lists stays the order of the accounts.
    const one = (provider, account) =>
      (provider === 'steam' ? this.steamFriends(account) : this.epicFriends(account)).then(
        friends => ({
          provider,
          group: {
            account: { key: account.key, id: account.id, name: account.name },
            friends: f.sortFriends(friends),
          },
        }),
        e => ({
          provider,
          error: `${provider === 'steam' ? 'Steam' : 'Epic Games'} (${account.name}): ${e.message}`,
        })
      );
    const results = await Promise.all([
      ...this.ctx.accounts.connected('steam').map(a => one('steam', a)),
      ...this.ctx.accounts.connected('epic').map(a => one('epic', a)),
    ]);
    for (const r of results) {
      if (r.error) out.errors.push(r.error);
      else out[r.provider].push(r.group);
    }
    return out;
  }
  // Steam Web API with the account's session token (IPlayerService etc. take it).
  async steamApi(account) {
    const s = this.ctx.accounts.session(account.key);
    const token = await steamLib.cachedSessionToken((url, o) => s.fetch(url, o), account.id, { session: s });
    return async (method, params) => {
      const u = new URL(`https://api.steampowered.com/${method}`);
      u.search = new URLSearchParams({ access_token: token, ...params });
      const r = await this.ctx.publicFetch(u.href, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) {
        // A rejected token is asked again next time.
        if (r.status === 401 || r.status === 403) steamLib.forgetSessionToken(account.id);
        const text = await r.text().catch(() => '');
        const why = text
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120);
        throw Error(`Steam ${method.split('/')[1]}: HTTP ${r.status}${why ? ' — ' + why : ''}`);
      }
      return r.json();
    };
  }
  // ---- comments under a Steam profile, as on Steam Community ----
  commentAccount(id) {
    const accounts = this.ctx.accounts.connected('steam');
    if (!accounts.length) throw Error(t('Подключите Steam в «Аккаунтах»'));
    const isFriend = a =>
      !!this.cache?.steam.some(g => g.account.id === a.id && g.friends.some(x => x.id === id));
    return accounts.find(a => a.id === id) || accounts.find(isFriend) || accounts[0];
  }
  // The community "sessionid" cookie: Steam wants it in every comment request.
  async communitySession(account) {
    const s = this.ctx.accounts.session(account.key);
    if (!s) throw Error(t('Войдите в Steam в «Аккаунтах»'));
    const cookie = async () =>
      (await s.cookies.get({ url: 'https://steamcommunity.com', name: 'sessionid' }).catch(() => []))[0]
        ?.value || '';
    let sid = await cookie();
    if (!sid) {
      await s
        .fetch('https://steamcommunity.com/my/', {
          credentials: 'include',
          signal: AbortSignal.timeout(15000),
        })
        .catch(() => {});
      sid = await cookie();
    }
    return { s, sid };
  }
  async commentCall(id, action, form) {
    id = String(id || '');
    if (!/^7656119\d{10}$/.test(id)) throw Error(t('Профиль недоступен'));
    const account = this.commentAccount(id);
    const { s, sid } = await this.communitySession(account);
    const body = new URLSearchParams({ ...form, count: '10', feature2: '-1', sessionid: sid });
    const r = await s.fetch(`https://steamcommunity.com/comment/Profile/${action}/${id}/-1/`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: body.toString(),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw Error(`Steam: HTTP ${r.status}`);
    const json = await r.json().catch(() => null);
    return { ...f.parseProfileComments(json), mine: account.id === id, me: account.id };
  }
  // Badges of a Steam profile, read from its community page (all pages, up to 20).
  async badges(id) {
    id = String(id || '');
    if (!/^7656119\d{10}$/.test(id)) throw Error(t('Профиль недоступен'));
    const hit = this.badgeCache?.get(id);
    if (hit && Date.now() - hit.at < PROFILE_MS) return hit.value;
    const account = this.commentAccount(id);
    const s = this.ctx.accounts.session(account.key);
    const get = async page => {
      const r = await (s || { fetch: this.ctx.publicFetch }).fetch(
        `https://steamcommunity.com/profiles/${id}/badges/?l=${i18n.steamLanguage()}${page > 1 ? '&p=' + page : ''}`,
        { credentials: 'include', signal: AbortSignal.timeout(20000) }
      );
      if (!r.ok) throw Error(`Steam: HTTP ${r.status}`);
      return f.parseBadgePage(await r.text());
    };
    const first = await get(1);
    if (first.private && !first.badges.length) throw Error(t('Значки этого профиля скрыты'));
    const badges = [...first.badges];
    for (let p = 2; p <= Math.min(first.pages, 20); p++) badges.push(...(await get(p)).badges);
    const value = { id, badges };
    (this.badgeCache ||= new Map()).set(id, { at: Date.now(), value });
    return value;
  }
  async comments(id, start = 0) {
    const n = Math.max(0, Math.min(100000, Number(start) || 0));
    const key = id + ':' + n;
    this.commentCache ||= new Map();
    const hit = this.commentCache.get(key);
    if (hit && Date.now() - hit.at < 60000) return hit.value;
    const value = await this.commentCall(id, 'render', { start: String(n) });
    if (this.commentCache.size > 100) this.commentCache.delete(this.commentCache.keys().next().value);
    this.commentCache.set(key, { at: Date.now(), value });
    return value;
  }
  forgetComments(id) {
    for (const k of [...(this.commentCache?.keys() || [])])
      if (k.startsWith(id + ':')) this.commentCache.delete(k);
  }
  postComment(id, text) {
    const comment = String(text || '').trim();
    if (!comment) throw Error(t('Комментарий пустой'));
    if (comment.length > 1000) throw Error(t('Steam принимает комментарии до 1000 символов'));
    this.forgetComments(String(id));
    return this.commentCall(id, 'post', { comment, start: '0' });
  }
  deleteComment(id, commentId) {
    if (!/^\d{1,25}$/.test(String(commentId || ''))) throw Error(t('Комментарий не найден'));
    this.forgetComments(String(id));
    return this.commentCall(id, 'delete', { gidcomment: String(commentId), start: '0' });
  }
  // "Играющие друзья" for a Steam game, like the game page of the Steam client.
  async gameFriends(appId) {
    appId = String(appId || '');
    if (!/^\d{1,10}$/.test(appId)) throw Error(t('Это не игра Steam'));
    const hit = this.games.get(appId);
    if (hit && Date.now() - hit.at < GAME_MS) return this.decorateGame(hit.value);
    const accounts = this.ctx.accounts.connected('steam');
    if (!accounts.length) throw Error(t('Подключите Steam в «Аккаунтах»'));
    await this.list().catch(() => {});
    const value = Object.fromEntries(GAME_LISTS.map(k => [k, []]));
    const seen = new Set();
    let failed = null;
    for (const account of accounts) {
      try {
        const api = await this.steamApi(account);
        const info = f.parseGameplayInfo(
          await api('IPlayerService/GetFriendsGameplayInfo/v1/', { appid: appId })
        );
        for (const k of GAME_LISTS)
          for (const x of info[k])
            if (!seen.has(x.id) && x.id !== String(account.id)) {
              seen.add(x.id);
              value[k].push({ ...x, account: account.key });
            }
      } catch (e) {
        failed = e;
        this.ctx.log.debug?.('friends', 'game friends: ' + e.message);
      }
    }
    if (failed && !seen.size) throw failed;
    // Names and avatars: the friends list has them; ask Steam for anyone missing.
    const known = this.knownFriends();
    const missing = [...seen].filter(id => !known.has(id)).slice(0, 100);
    if (missing.length)
      try {
        const api = await this.steamApi(accounts[0]);
        const params = Object.fromEntries(missing.map((id, n) => ['steamids[' + n + ']', id]));
        for (const x of f.parseSteamLinkDetails(await api('IPlayerService/GetPlayerLinkDetails/v1/', params)))
          known.set(x.id, x);
      } catch (e) {
        this.ctx.log.debug?.('friends', 'game friends names: ' + e.message);
      }
    for (const k of GAME_LISTS)
      value[k] = value[k].map(x => ({
        ...x,
        name: known.get(x.id)?.name || '',
        avatar: known.get(x.id)?.avatar || '',
      }));
    this.games.set(appId, { at: Date.now(), value });
    return this.decorateGame(value);
  }
  knownFriends() {
    const known = new Map();
    for (const g of this.cache?.steam || [])
      for (const x of g.friends) if (!known.has(x.id)) known.set(x.id, x);
    return known;
  }
  // Live status and chat keys on top of the cached lists.
  decorateGame(v) {
    const accountId = key => this.ctx.accounts.connected('steam').find(a => a.key === key)?.id;
    const known = this.knownFriends();
    const live = k => x => {
      const p = this.ctx.presence?.steamStatus(x.id) || known.get(x.id);
      const id = accountId(x.account);
      return {
        ...x,
        status: p?.status || (k === 'inGame' ? 'ingame' : ''),
        game: p?.game || '',
        conv: id ? convKey('steam', id, x.id) : '',
      };
    };
    return Object.fromEntries(GAME_LISTS.map(k => [k, v[k].map(live(k))]));
  }
  // A Steam profile page inside Nexus: who, status, level, games, games in common.
  async profile(id) {
    id = String(id || '');
    if (!/^7656119\d{10}$/.test(id)) throw Error(t('Профиль недоступен'));
    const hit = this.profiles.get(id);
    if (hit && Date.now() - hit.at < PROFILE_MS) return this.decorateProfile(hit.value);
    const { account, friend } = await this.profileAccount(id);
    const soft = (promise, what) =>
      promise.catch(e => {
        this.ctx.log.debug?.('friends', `profile ${what}: ${e.message}`);
        return null;
      });
    const parts = await this.fetchProfile(account, id, soft);
    const person = f.parseSteamLinkDetails(parts.details)[0];
    if (!person) throw Error(t('Steam не отдал этот профиль'));
    if (person.gameId && !person.game) {
      const client = this.ctx.presence?.clients?.get(String(account.id));
      person.game = (await this.ctx.presence?.appName(client, Number(person.gameId)).catch(() => '')) || '';
    }
    const value = profileValue(person, parts, account, friend);
    value.store = await this.profileStore(value, person, soft);
    this.profiles.set(id, { at: Date.now(), value });
    return this.decorateProfile(value);
  }
  // The account this person is a friend of (their friends-only details are visible to it);
  // my own profile goes through my own account.
  async profileAccount(id) {
    const accounts = this.ctx.accounts.connected('steam');
    if (!accounts.length) throw Error(t('Подключите Steam в «Аккаунтах»'));
    // Only needed with several Steam accounts, and only when the list is not loaded yet.
    if (accounts.length > 1 && !accounts.some(a => a.id === id) && !this.cache)
      await this.list().catch(() => {});
    const isFriend = a =>
      !!this.cache?.steam.some(g => g.account.id === a.id && g.friends.some(x => x.id === id));
    const account = accounts.find(a => a.id === id) || accounts.find(isFriend) || accounts[0];
    return { account, friend: isFriend(account) };
  }
  // Everything Steam has about the profile, in parallel; only the link details are required.
  async fetchProfile(account, id, soft) {
    const api = await this.steamApi(account);
    // The profile page's own data (real name, "О себе"), signed in: friends-only parts are visible.
    const session = this.ctx.accounts.session(account.key);
    const xml = async () => {
      const r = await session.fetch(`https://steamcommunity.com/profiles/${id}/?xml=1`, {
        credentials: 'include',
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw Error(`HTTP ${r.status}`);
      return f.parseSteamProfileXml(await r.text());
    };
    const [details, badges, owned, recent, items, page] = await Promise.all([
      api('IPlayerService/GetPlayerLinkDetails/v1/', { 'steamids[0]': id }),
      soft(api('IPlayerService/GetBadges/v1/', { steamid: id }), 'badges'),
      soft(
        api('IPlayerService/GetOwnedGames/v1/', {
          steamid: id,
          include_appinfo: 'true',
          include_played_free_games: 'true',
        }),
        'games'
      ),
      soft(api('IPlayerService/GetRecentlyPlayedGames/v1/', { steamid: id, count: '10' }), 'recent'),
      soft(api('IPlayerService/GetProfileItemsEquipped/v1/', { steamid: id }), 'items'),
      soft(xml(), 'page'),
    ]);
    return { details, badges, owned, recent, items, page };
  }
  // Images and names of the games the page shows: one store request.
  async profileStore(value, person, soft) {
    const lib = this.libraryApps();
    const ownedGames = value.games?.games || [];
    const shown = [
      ...new Set([
        ...(person.gameId ? [String(person.gameId)] : []),
        ...value.recent.map(g => g.appId),
        ...[...ownedGames]
          .sort((a, b) => b.minutes - a.minutes)
          .slice(0, 10)
          .map(g => g.appId),
        ...ownedGames.filter(g => lib.has(g.appId)).map(g => g.appId),
      ]),
    ].slice(0, 100);
    const storeHits = shown.length
      ? await soft(steamLib.storeItems(this.ctx.publicFetch, shown, this.ctx.settings?.storeCountry), 'store')
      : null;
    return Object.fromEntries(
      [...(storeHits || new Map())].map(([k, x]) => [String(k), { name: x.name || '', image: x.image || '' }])
    );
  }
  // Steam games of the library: app id → { id, minutes }.
  libraryApps() {
    const lib = new Map();
    for (const g of this.ctx.library?.games || [])
      for (const o of g.offers || [])
        if (o.provider === 'steam' && (o.owned || o.installed))
          lib.set(String(o.appId), { id: g.id, minutes: Number(o.playtime) || 0 });
    return lib;
  }
  // Live status, chat key and games in common with the library.
  decorateProfile(v) {
    const live = this.ctx.presence?.steamStatus(v.id);
    const lib = this.libraryApps();
    // Store images and names (new games keep their images under hashed paths).
    const store = v.store || {};
    const withArt = g => ({
      ...g,
      image: store[g.appId]?.image || '',
      name: g.name || store[g.appId]?.name || '',
    });
    const common = (v.games?.games || [])
      .filter(g => lib.has(g.appId))
      .map(g => ({ ...g, gameId: lib.get(g.appId).id, mine: lib.get(g.appId).minutes }))
      .sort((a, b) => b.minutes + b.mine - (a.minutes + a.mine));
    const top = [...(v.games?.games || [])].filter(g => g.minutes > 0).sort((a, b) => b.minutes - a.minutes);
    const inLib = appId => lib.get(appId)?.id || '';
    const lastPlayed = new Map((v.games?.games || []).map(g => [g.appId, g.lastPlayed]));
    const status = live?.status || v.status;
    const gameId = status === 'ingame' ? v.gameId : '';
    return {
      ...v,
      status,
      // The status poll may have no game name: the profile's own, then the store's.
      game: (status === 'ingame' && (live?.game || v.game || store[gameId]?.name)) || '',
      gameId,
      gameImage: store[gameId]?.image || '',
      conv: v.friend ? convKey('steam', v.accountId, v.id) : '',
      games: v.games && {
        hidden: v.games.hidden,
        count: v.games.count,
        minutes: v.games.minutes,
        played: v.games.games.filter(g => g.minutes > 0).length,
      },
      top: top.slice(0, 10).map(g => withArt({ ...g, gameId: inLib(g.appId) })),
      recent: v.recent.map(g =>
        withArt({
          ...g,
          gameId: inLib(g.appId),
          lastPlayed: lastPlayed.get(g.appId) || null,
        })
      ),
      common: common.slice(0, 60).map(withArt),
      commonCount: common.length,
      // Full lists for «Игры», «Запускались» and «Общие игры» on the page (art comes from the app id).
      allGames: (v.games?.games || [])
        .map(g => ({
          appId: g.appId,
          name: g.name || store[g.appId]?.name || '',
          minutes: g.minutes,
          lastPlayed: g.lastPlayed || null,
          gameId: inLib(g.appId),
        }))
        .sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name)),
      commonAll: common.map(g => ({
        appId: g.appId,
        name: g.name,
        minutes: g.minutes,
        mine: g.mine,
        gameId: g.gameId,
      })),
    };
  }
  async steamFriends(account) {
    const s = this.ctx.accounts.session(account.key);
    try {
      const api = await this.steamApi(account);
      const ids = f.parseSteamFriendIds(await api('IFriendsListService/GetFriendsList/v1/', {}));
      // GetPlayerLinkDetails takes the session token (GetPlayerSummaries needs a developer key).
      const friends = [];
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        const params = Object.fromEntries(chunk.map((id, n) => [`steamids[${n}]`, id]));
        friends.push(
          ...f.parseSteamLinkDetails(await api('IPlayerService/GetPlayerLinkDetails/v1/', params))
        );
      }
      // Only an app id comes for a friend in game: the name from the library or the Steam client.
      const client = this.ctx.presence?.clients?.get(String(account.id));
      // One store request for all the games friends play now, not one per friend.
      await this.ctx.presence
        ?.appNamesFor?.(
          client,
          friends.filter(x => x.gameId && !x.game).map(x => x.gameId)
        )
        .catch(() => {});
      for (const x of friends)
        if (x.gameId && !x.game)
          x.game = (await this.ctx.presence?.appName(client, Number(x.gameId)).catch(() => '')) || '';
      return friends;
    } catch (e) {
      this.ctx.log.debug?.('friends', `steam api: ${e.message}`);
      // The friends page of Steam Community, signed in as the user.
      const r = await s.fetch(`https://steamcommunity.com/profiles/${account.id}/friends/`, {
        credentials: 'include',
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw Error(t('страница друзей: HTTP {0}', [r.status]));
      return f.parseSteamFriendsPage(await r.text());
    }
  }
  async epicFriends(account) {
    const token = await this.ctx.accounts.tokens.accessToken(account.id);
    const headers = { Authorization: `bearer ${token}` };
    const r = await this.ctx.publicFetch(
      `https://friends-public-service-prod.ol.epicgames.com/friends/api/v1/${account.id}/summary`,
      { headers, signal: AbortSignal.timeout(15000) }
    );
    if (!r.ok) throw Error(`HTTP ${r.status}`);
    const ids = f.parseEpicFriendIds(await r.json());
    const names = new Map();
    for (let i = 0; i < ids.length; i += 100) {
      const u = new URL('https://account-public-service-prod03.ol.epicgames.com/account/api/public/account');
      ids.slice(i, i + 100).forEach(id => u.searchParams.append('accountId', id));
      const a = await this.ctx.publicFetch(u.href, { headers, signal: AbortSignal.timeout(15000) });
      if (a.ok) for (const [id, name] of f.parseEpicAccounts(await a.json())) names.set(id, name);
    }
    return ids.map(id => ({
      id,
      name: names.get(id) || t('Игрок Epic'),
      avatar: '',
      status: 'unknown',
      game: '',
    }));
  }
}

module.exports = { FriendsService };
