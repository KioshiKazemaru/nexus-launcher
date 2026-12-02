'use strict';
const { t } = require('../ui/i18n.js');
// «Купить» for a Steam game: the game goes into the account's own Steam cart through
// Steam's Web API (IAccountCartService, the same calls the store page makes), and the
// purchase opens on Steam's checkout of that cart. Nexus never sees payment details:
// paying happens on checkout.steampowered.com.
//
// The package (what Steam sells: the game, an edition, a bundle) is chosen only when
// it is unambiguous — the one whose price is the price Nexus shows. Several editions
// at that price, or a free game: the game's store page opens instead and the buyer
// chooses there.

const CHECKOUT_URL = 'https://checkout.steampowered.com/checkout/?accountcart=1';
const API = 'https://api.steampowered.com/IAccountCartService/';

// appdetails data (with price_overview and package_groups) → package id or 0.
function cartPackage(data) {
  if (!data || data.is_free) return 0;
  const price = Number(data.price_overview?.final);
  if (!Number.isFinite(price) || price <= 0) return 0;
  const groups = Array.isArray(data.package_groups) ? data.package_groups : [];
  const group = groups.find(g => g?.name === 'default') || groups[0];
  const subs = (Array.isArray(group?.subs) ? group.subs : []).filter(
    s => Number.isInteger(Number(s?.packageid)) && Number(s.packageid) > 0 && !s.is_free_license
  );
  const atPrice = subs.filter(s => Number(s.price_in_cents_with_discount) === price);
  // Licences for businesses («Commercial License») are not what a player buys.
  const personal = atPrice.filter(s => !/commercial license/i.test(String(s.option_text || '')));
  const pick = personal.length ? personal : atPrice;
  if (pick.length === 1) return Number(pick[0].packageid);
  if (!atPrice.length && subs.length === 1) return Number(subs[0].packageid);
  return 0;
}

// One IAccountCartService call with the session token; the response or an error.
async function cartCall(fetch, token, method, input, post = false) {
  const u = new URL(API + method + '/v1/');
  const params = new URLSearchParams({ access_token: token, input_json: JSON.stringify(input) });
  const r = post
    ? await fetch(u.href, { method: 'POST', body: params, signal: AbortSignal.timeout(15000) })
    : await fetch(((u.search = params.toString()), u.href), { signal: AbortSignal.timeout(15000) });
  const eresult = Number(r.headers?.get?.('x-eresult') || 1);
  if (!r.ok || eresult !== 1)
    throw Error(t('Steam не положил игру в корзину (ошибка {0})', [r.ok ? eresult : r.status]));
  return (await r.json().catch(() => ({})))?.response || {};
}

// The package in the account's cart (added once: a second «Купить» does not add it again).
async function addToCart({ fetch, token, packageId, country }) {
  const user_country = String(country || '').toUpperCase();
  const cart = await cartCall(fetch, token, 'GetCart', { user_country });
  const items = cart.cart?.line_items || [];
  if (items.some(x => Number(x.packageid) === Number(packageId)))
    return { added: false, items: items.length };
  const r = await cartCall(
    fetch,
    token,
    'AddItemsToCart',
    { user_country, items: [{ packageid: packageId }] },
    true
  );
  if (!r.line_item_ids?.length) throw Error(t('Steam не положил игру в корзину'));
  return { added: true, items: (r.cart?.line_items || []).length };
}

module.exports = { CHECKOUT_URL, cartPackage, addToCart };
