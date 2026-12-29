'use strict';
// The rules for downloads the user set in «Загрузки»: speed limit, allowed hours, pause
// while a game runs. Nexus's own (Epic) downloads follow them in epic-install.cjs; with
// «Применять к Steam» the Steam client follows them too, set the way its own
// Settings → Downloads page sets them (see steam-cef.cjs, setDownloads).

// The allowed hours ({ enabled, from: 'HH:MM', to: 'HH:MM' }); from > to spans midnight.
function scheduleAllows(s, date = new Date()) {
  if (!s?.enabled) return true;
  const min = v => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || ''));
    return m ? Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]) : null;
  };
  const from = min(s.from),
    to = min(s.to);
  if (from === null || to === null || from === to) return true;
  const now = date.getHours() * 60 + date.getMinutes();
  return from < to ? now >= from && now < to : now >= from || now < to;
}
// Why downloads wait now: 'hours', 'playing' or '' (they may run).
function waitReason(settings, { playing = false, date = new Date() } = {}) {
  if (!scheduleAllows(settings?.downloadSchedule, date)) return 'hours';
  if (settings?.downloadPauseWhilePlaying && playing) return 'playing';
  return '';
}
// Programs that Steam's library lists next to games (OBS, Wallpaper Engine, Soundpad…) run
// for hours in the background: downloads do not wait for them.
const STEAM_SOFTWARE = 6; // EStoreAppType, see steam-library.cjs
const PROGRAMS = new Set(['431960', '1905180']); // Wallpaper Engine, OBS Studio
function isProgram(ctx, gameId) {
  const g = (ctx.library?.games || []).find(x => x.id === gameId);
  const appIds = (g?.offers || []).filter(o => o.provider === 'steam').map(o => String(o.appId));
  return appIds.some(id => PROGRAMS.has(id) || ctx.library.steamTypes?.get(id) === STEAM_SOFTWARE);
}
const playingNow = ctx => Object.keys(ctx.running?.snapshot?.() || {}).some(id => !isProgram(ctx, id));

class SteamDownloadRules {
  constructor(ctx, { cef, now } = {}) {
    this.ctx = ctx;
    this.cef = cef || require('./steam-cef.cjs');
    this.now = now || (() => new Date());
    this.timer = null;
    this.busy = null;
  }
  // What Nexus set in Steam: { limit: KB/s or null (not touched), before: the limit Steam
  // had, paused, released: the user resumed the downloads in Steam during this pause,
  // keep: they were paused before Nexus paused them }.
  get applied() {
    return (this.ctx.settings.steamDownloadRules ||= { limit: null, paused: false });
  }
  start() {
    this.ctx.gameEvents?.on('start', () => this.soon());
    this.ctx.gameEvents?.on('stop', () => this.soon());
    this.timer = setInterval(() => this.apply().catch(() => {}), 60000);
    this.timer.unref?.();
    this.soon(15000);
  }
  soon(ms = 1500) {
    clearTimeout(this.soonTimer);
    this.soonTimer = setTimeout(() => this.apply().catch(() => {}), ms);
    this.soonTimer.unref?.();
  }
  // Brings the Steam client in line with the rules (or gives back what Nexus changed
  // when the option is off). Quiet when Steam is closed: done again when it is open.
  apply() {
    return (this.busy ||= this.applyNow().finally(() => (this.busy = null)));
  }
  // What Steam should have now.
  wanted() {
    const s = this.ctx.settings;
    if (!s.downloadSteam) return { limit: null, paused: false };
    return {
      // No limit in Nexus: Steam keeps its own.
      limit: Math.max(0, Math.round(Number(s.downloadLimit) || 0)) || null,
      paused: !!waitReason(s, { playing: playingNow(this.ctx), date: this.now() }),
    };
  }
  // What has to be told to Steam for that (nothing: null).
  patchFor({ limit, paused }) {
    const a = this.applied;
    const patch = {};
    if (limit !== a.limit) patch.limit = limit ?? a.before ?? 0;
    // Given back only if it is still the one Nexus set.
    if (limit === null && a.limit !== null) patch.ifLimit = a.limit;
    // Paused: said again each time (Steam forgets it on restart); resumed once.
    if (paused && !a.released) Object.assign(patch, { pause: true, again: !!a.paused });
    if (!paused && a.paused && !a.keep) patch.pause = false;
    return Object.keys(patch).length ? patch : null;
  }
  // Steam did it: remembered, with what it had before.
  remember({ limit, paused }, r) {
    const a = this.applied;
    if (limit !== a.limit) {
      if (a.limit === null) a.before = r.before || 0;
      if (limit === null) delete a.before;
      a.limit = limit;
    }
    const note = m => this.ctx.log?.info?.('steam-downloads', m);
    if (paused && r.resumedByUser) {
      Object.assign(a, { paused: false, keep: false, released: true });
      return note('resumed by the user in Steam: left alone until the next pause');
    }
    const now = paused && !a.released;
    if (a.paused !== now) note(now ? 'paused by the rules' : 'resumed');
    a.keep = now && (a.paused ? !!a.keep : !!r.wasPaused);
    a.paused = now;
  }
  async applyNow() {
    const want = this.wanted();
    if (!want.paused) this.applied.released = false;
    const patch = this.patchFor(want);
    if (!patch) {
      this.remember(want, {});
      return { changed: false };
    }
    if (!(await this.steamOpen())) return { changed: false, closed: true };
    try {
      this.remember(want, (await this.cef.setDownloads(patch)) || {});
    } catch (e) {
      if (e.code !== 'NO_PORT') this.ctx.log?.warn?.('steam-downloads', e.message);
      else this.ctx.chat?.prepareSteamClient?.();
      return { changed: false, error: e.message };
    }
    this.ctx.storage?.saveSettings?.();
    return { changed: true, patch };
  }
  async steamOpen() {
    if (this.ctx.steamOpen) return this.ctx.steamOpen();
    if (process.env.NEXUS_TEST === '1') return false;
    return !!(await this.ctx.actions?.processRunning?.('steam.exe'));
  }
}

module.exports = { isProgram, scheduleAllows, waitReason, playingNow, SteamDownloadRules };
