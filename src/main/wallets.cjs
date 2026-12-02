'use strict';
// Balances of the connected Steam and Epic accounts (see ../wallets.cjs): read at
// start, every 15 minutes, after the purchase dialog closes and on demand. The window
// gets ready-made text per account key: { steam | epic: …, text, at, error }.

const i18n = require('../../ui/i18n.js');
const steamLib = require('../steam-library.cjs');
const w = require('../wallets.cjs');

const EVERY_MS = 15 * 60000;
const EPIC = 'https://accounts.epicgames.com/account/v2/';

class Wallets {
  constructor(ctx) {
    this.ctx = ctx;
    this.byKey = {}; // account key → { wallet, rewards, at, error }
    this.running = null;
  }
  // For the window state: what to show per account key.
  snapshot() {
    const loc = i18n.locale();
    const out = {};
    for (const [key, x] of Object.entries(this.byKey)) {
      const fmt = m => w.formatMoney(m, loc);
      out[key] = {
        wallet: x.wallet ? fmt(x.wallet.balance) : '',
        pending: x.wallet?.pending ? fmt(x.wallet.pending) : '',
        // Empty rewards next to a wallet would only be noise.
        rewards: x.rewards && (x.rewards.balance.amount > 0 || !x.wallet) ? fmt(x.rewards.balance) : '',
        rewardsPending: x.rewards?.pending ? fmt(x.rewards.pending) : '',
        rewardsExpiring: x.rewards?.expiring ? fmt(x.rewards.expiring) : '',
        rewardsExpiresAt: x.rewards?.expiresAt || 0,
        at: x.at,
        error: x.error || '',
      };
    }
    return out;
  }
  start() {
    this.timer = setInterval(() => this.refresh().catch(() => {}), EVERY_MS);
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
  }
  // All connected accounts; parallel calls share one run.
  refresh() {
    if (this.running) return this.running;
    this.running = (async () => {
      const accounts = [
        ...this.ctx.accounts.connected('steam').map(a => ['steam', a]),
        ...this.ctx.accounts.connected('epic').map(a => ['epic', a]),
      ];
      const keys = new Set(accounts.map(([, a]) => a.key));
      for (const key of Object.keys(this.byKey)) if (!keys.has(key)) delete this.byKey[key];
      await Promise.all(
        accounts.map(async ([provider, a]) => {
          try {
            const x = provider === 'steam' ? await this.steam(a) : await this.epic(a);
            this.byKey[a.key] = { ...x, at: Date.now(), error: '' };
          } catch (e) {
            // The last known balance stays; the error is only for the tooltip.
            this.byKey[a.key] = { ...(this.byKey[a.key] || {}), error: e.message };
            this.ctx.log?.debug?.('wallet', `${a.key}: ${e.message}`);
          }
        })
      );
      this.ctx.hub?.publish();
      return this.snapshot();
    })().finally(() => (this.running = null));
    return this.running;
  }
  async steam(a) {
    const s = this.ctx.accounts.session(a.key);
    const token = await steamLib.cachedSessionToken((u, o) => s.fetch(u, o), a.id, { session: s });
    const r = await this.ctx.publicFetch(
      'https://api.steampowered.com/IUserAccountService/GetClientWalletDetails/v1/',
      {
        method: 'POST',
        body: new URLSearchParams({ access_token: token, input_json: JSON.stringify({ steamid: a.id }) }),
        signal: AbortSignal.timeout(15000),
      }
    );
    if (!r.ok) throw Error(`Steam: HTTP ${r.status}`);
    return { wallet: w.parseSteamWallet(await r.json()), rewards: null };
  }
  async epic(a) {
    const token = await this.ctx.accounts.tokens.accessToken(a.id);
    const get = async path => {
      const r = await this.ctx.publicFetch(EPIC + path, {
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw Error(`Epic Games: HTTP ${r.status}`);
      return r.json();
    };
    // Rewards are there for everyone; the wallet only where Epic offers it.
    const [wallet, rewards] = await Promise.allSettled([get('wallet/balance'), get('reward-account')]);
    if (wallet.status === 'rejected' && rewards.status === 'rejected') throw wallet.reason;
    return {
      wallet: wallet.status === 'fulfilled' ? w.parseEpicWallet(wallet.value) : null,
      rewards: rewards.status === 'fulfilled' ? w.parseEpicRewards(rewards.value) : null,
    };
  }
}

module.exports = { Wallets };
