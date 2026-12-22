'use strict';
// "Профиль" page (see ../profile.cjs).

const steamLib = require('../steam-library.cjs');
const pr = require('../profile.cjs');

const CACHE_MS = 15 * 60 * 1000;

class ProfileService {
  constructor(ctx) {
    this.ctx = ctx;
    this.badges = new Map(); // steam account id → { at, value }
    this.epic = new Map(); // epic account id → { at, name, avatar, country }
  }
  async steamBadges(account) {
    const hit = this.badges.get(account.id);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const s = this.ctx.accounts.session(account.key);
    const token = await steamLib.cachedSessionToken((u, o) => s.fetch(u, o), account.id, { session: s });
    const u = new URL('https://api.steampowered.com/IPlayerService/GetBadges/v1/');
    u.search = new URLSearchParams({ access_token: token, steamid: account.id });
    const r = await this.ctx.publicFetch(u.href, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) {
      if (r.status === 401 || r.status === 403) steamLib.forgetSessionToken(account.id);
      throw Error(`Steam: HTTP ${r.status}`);
    }
    const value = pr.parseBadges(await r.json());
    this.badges.set(account.id, { at: Date.now(), value });
    return value;
  }
  // An Epic account for the "Epic Games" tab: name, avatar, country, friends and its games.
  async epicProfile(a, games, force) {
    const out = {
      id: a.id,
      name: a.name || '',
      avatar: a.avatar || '',
      country: '',
      friends: this.ctx.friends?.cache?.epic.find(g => g.account.id === a.id)?.friends.length ?? null,
      ...pr.epicStats(games),
    };
    // Epic gives other programs no avatars (the avatar service answers 403): a letter, as in Epic.
    let hit = this.epic.get(a.id);
    if (force || !hit || Date.now() - hit.at > CACHE_MS) {
      hit = { at: Date.now(), country: '', name: '' };
      try {
        const token = await this.ctx.accounts.tokens.accessToken(a.id);
        const r = await this.ctx.publicFetch(
          'https://account-public-service-prod03.ol.epicgames.com/account/api/public/account/' +
            encodeURIComponent(a.id),
          { headers: { Authorization: 'bearer ' + token }, signal: AbortSignal.timeout(15000) }
        );
        if (!r.ok) throw Error('HTTP ' + r.status);
        const account = await r.json();
        // Only the display name and the country: the account also holds e-mail and real name.
        hit.name = String(account?.displayName || '').slice(0, 100);
        hit.country = /^[A-Z]{2}$/.test(account?.country || '') ? account.country : '';
      } catch (e) {
        this.ctx.log.debug?.('profile', 'epic account: ' + e.message);
      }
      this.epic.set(a.id, hit);
    }
    return {
      ...out,
      name: hit.name || out.name,
      country: hit.country,
    };
  }
  // Up to 8 Steam games played in the last two weeks, 3 at a time; failures are skipped.
  async recentAchievements(games, force) {
    const accounts = this.ctx.accounts.connected('steam').map(a => a.id);
    if (!accounts.length || !this.ctx.library.achievements) return;
    const since = Date.now() - 14 * 24 * 3600 * 1000;
    const recentIds = new Set((this.ctx.settings.recent || []).filter(r => r.time > since).map(r => r.id));
    const list = games
      .filter(g => g.offers?.some(o => o.provider === 'steam'))
      .map(g => ({ g, at: Math.max((g.lastPlayed || 0) * 1000, recentIds.has(g.id) ? since + 1 : 0) }))
      .filter(x => x.at > since)
      .sort((a, b) => b.at - a.at)
      .slice(0, 8)
      // Each Steam account that played it has achievements of its own.
      .flatMap(({ g }) => {
        const by = g.offers.find(o => o.provider === 'steam').playtimeBy || {};
        const players = accounts.filter(id => by[id] > 0);
        return (accounts.length > 1 && players.length ? players : ['']).map(id => ({ g, id }));
      });
    for (let i = 0; i < list.length; i += 3)
      await Promise.all(
        list
          .slice(i, i + 3)
          .map(({ g, id }) => this.ctx.library.achievements(g.id, { force, accountId: id }).catch(() => null))
      );
  }
  async info({ force = false } = {}) {
    const steamAccounts = this.ctx.accounts.connected('steam');
    const mine = steamAccounts[0];
    // ↻ on the page: fresh level, badges and Steam pages.
    if (force)
      for (const a of steamAccounts) {
        this.badges.delete(a.id);
        this.ctx.friends?.profiles?.delete(a.id);
      }
    const games = this.ctx.library.games || [];
    // Level and badges, the Steam page and the Epic accounts load at the same time.
    const accountsJob = Promise.all(
      ['steam', 'epic'].flatMap(provider =>
        this.ctx.accounts.connected(provider).map(async a => {
          const x = {
            provider,
            name: a.name || '',
            avatar: a.avatar || '',
            id: provider === 'steam' ? a.id : '',
          };
          if (provider === 'steam')
            try {
              Object.assign(x, (await this.steamBadges(a)) || {});
            } catch (e) {
              this.ctx.log.debug?.('profile', e.message);
            }
          return x;
        })
      )
    );
    const nameOf = appId =>
      games.find(g => g.offers.some(o => o.provider === 'steam' && String(o.appId) === String(appId)))
        ?.name || '';
    // The Steam page of every Steam account (a tab each): background, frame, «О себе»,
    // recent games; with two or more, each tab counts that account's own games and hours.
    const several = steamAccounts.length > 1;
    const steamJob = Promise.all(
      steamAccounts.map(async a => ({
        id: a.id,
        name: a.name || '',
        page: this.ctx.friends
          ? await this.ctx.friends.profile(a.id).catch(e => {
              this.ctx.log.debug?.('profile', 'steam page: ' + e.message);
              return null;
            })
          : null,
        stats: several ? pr.steamAccountStats(games, a.id) : null,
      }))
    );
    const epicJob = Promise.all(
      this.ctx.accounts.connected('epic').map(a => this.epicProfile(a, games, force))
    );
    // «Последние достижения»: the recently played Steam games are asked fresh (the
    // cache otherwise holds only games whose page was opened, and gets old).
    const achievementsJob = this.recentAchievements(games, force);
    const [accounts, steamProfiles, epic] = await Promise.all([
      accountsJob,
      steamJob,
      epicJob,
      achievementsJob,
    ]);
    const cached = [...(this.ctx.library.achievementCache || new Map())];
    if (steamAccounts.length > 1)
      for (const x of steamProfiles) x.achievements = pr.latestAchievements(cached, nameOf, 12, x.id);
    return {
      steamProfile: steamProfiles.find(x => x.id === mine?.id)?.page || null,
      steamProfiles: steamProfiles.filter(x => x.page),
      epic,
      accounts,
      stats: pr.libraryStats(games),
      achievements: pr.latestAchievements(cached, nameOf),
      status: this.ctx.presence?.status() || 'online',
    };
  }
}

module.exports = { ProfileService };
