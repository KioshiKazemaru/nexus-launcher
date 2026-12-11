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
const playingNow = ctx => Object.keys(ctx.running?.snapshot?.() || {}).length > 0;

class SteamDownloadRules {
  constructor(ctx, { cef, now } = {}) {
    this.ctx = ctx;
    this.cef = cef || require('./steam-cef.cjs');
    this.now = now || (() => new Date());
    this.timer = null;
    this.busy = null;
  }
  // What Nexus last set in Steam: { limit: KB/s or null, paused: bool }.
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
  async applyNow() {
    const s = this.ctx.settings;
    const a = this.applied;
    const on = !!s.downloadSteam;
    const want = {
      limit: on ? Math.max(0, Math.round(Number(s.downloadLimit) || 0)) : a.limit === null ? null : 0,
      paused: on && !!waitReason(s, { playing: playingNow(this.ctx), date: this.now() }),
    };
    const patch = {};
    if (want.limit !== null && want.limit !== a.limit) patch.limit = want.limit;
    // Paused: said again each time (Steam forgets it on restart); resumed once.
    if (want.paused || a.paused) patch.enabled = !want.paused;
    if (!Object.keys(patch).length) return { changed: false };
    if (!(await this.steamOpen())) return { changed: false, closed: true };
    try {
      await this.cef.setDownloads(patch);
    } catch (e) {
      if (e.code !== 'NO_PORT') this.ctx.log?.warn?.('steam-downloads', e.message);
      else this.ctx.chat?.prepareSteamClient?.();
      return { changed: false, error: e.message };
    }
    if ('limit' in patch) a.limit = on ? patch.limit : null;
    if ('enabled' in patch) {
      if (a.paused !== want.paused)
        this.ctx.log?.info?.('steam-downloads', want.paused ? 'paused by the rules' : 'resumed');
      a.paused = want.paused;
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

module.exports = { scheduleAllows, waitReason, playingNow, SteamDownloadRules };
