'use strict';
// Money on the store accounts, read with the account's own token (no store window):
//   Steam: IUserAccountService/GetClientWalletDetails — the Steam Wallet and the part
//          still pending (e.g. a Market sale that has not settled).
//   Epic:  accounts.epicgames.com/account/v2/wallet/balance — the Epic Wallet (not in
//          every country), and …/reward-account — Epic Rewards (cash back to spend in
//          the store; part of it can be pending or expire soon).
// Every amount comes in minor units (cents, kopecks) and is kept as such.

// Steam's ECurrencyCode → ISO 4217.
const STEAM_CURRENCY = {
  1: 'USD',
  2: 'GBP',
  3: 'EUR',
  4: 'CHF',
  5: 'RUB',
  6: 'PLN',
  7: 'BRL',
  8: 'JPY',
  9: 'NOK',
  10: 'IDR',
  11: 'MYR',
  12: 'PHP',
  13: 'SGD',
  14: 'THB',
  15: 'VND',
  16: 'KRW',
  17: 'TRY',
  18: 'UAH',
  19: 'MXN',
  20: 'CAD',
  21: 'AUD',
  22: 'NZD',
  23: 'CNY',
  24: 'INR',
  25: 'CLP',
  26: 'PEN',
  27: 'COP',
  28: 'ZAR',
  29: 'HKD',
  30: 'TWD',
  31: 'SAR',
  32: 'AED',
  34: 'ARS',
  35: 'ILS',
  37: 'KZT',
  38: 'KWD',
  39: 'QAR',
  40: 'CRC',
  41: 'UYU',
};

const cents = v => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
};
const iso = v => (/^[A-Z]{3}$/.test(String(v || '')) ? String(v) : '');
const money = (amount, currency) =>
  amount === null || !iso(currency) ? null : { amount, currency: iso(currency) };

// GetClientWalletDetails response → { balance, pending } or null (no wallet).
function parseSteamWallet(json) {
  const r = json?.response;
  if (!r || r.has_wallet === false) return null;
  const currency = STEAM_CURRENCY[Number(r.currency_code)] || '';
  const balance = money(cents(r.balance), currency);
  if (!balance) return null;
  const delayed = cents(r.delayed_balance);
  return { balance, pending: delayed ? money(delayed, currency) : null };
}
// wallet/balance → { balance } or null (Epic Wallet not available / not active).
function parseEpicWallet(json) {
  if (!json || json.isActive === false) return null;
  const b = json.walletBalance;
  const balance = money(cents(b?.amount ?? b), b?.currency || json.currency);
  return balance ? { balance } : null;
}
// reward-account → { balance, pending, expiring, expiresAt } or null.
function parseEpicRewards(json) {
  const balance = money(cents(json?.totalAvailableBalance?.amount), json?.totalAvailableBalance?.currency);
  if (!balance) return null;
  const pick = x => {
    const m = money(cents(x?.amount), x?.currency);
    return m && m.amount > 0 ? m : null;
  };
  const when = json.expirationDate;
  const expiresAt =
    typeof when === 'string' ? Date.parse(when) || 0 : Date.parse(when?.date || when?.value || '') || 0;
  return {
    balance,
    pending: pick(json.totalPendingBalance),
    expiring: pick(json.soonestExpiringBalance),
    expiresAt,
  };
}

// { amount (minor units), currency } → "4 005 ₸", "$12.50" in the interface language.
function formatMoney(m, locale = 'ru') {
  if (!m) return '';
  try {
    // narrowSymbol: "₸", "₴", "$" instead of "KZT", "UAH", "US$".
    const f = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: m.currency,
      currencyDisplay: 'narrowSymbol',
    });
    const digits = f.resolvedOptions().maximumFractionDigits;
    const value = m.amount / 100;
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: m.currency,
      currencyDisplay: 'narrowSymbol',
      // Whole amounts without ",00"; kopecks when there are some.
      minimumFractionDigits: Number.isInteger(value) ? 0 : digits,
      maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return `${(m.amount / 100).toFixed(2)} ${m.currency}`;
  }
}

module.exports = { STEAM_CURRENCY, parseSteamWallet, parseEpicWallet, parseEpicRewards, formatMoney };
