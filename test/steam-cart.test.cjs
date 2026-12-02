'use strict';
// «Купить» inside Nexus: the Steam package for the cart and the purchase dialog's webview.
const test = require('node:test'),
  assert = require('node:assert/strict');
const cart = require('../src/steam-cart.cjs');
const { CheckoutViews, CHECKOUT_PARTITION } = require('../src/main/checkout-view.cjs');

const sub = (packageid, price, text = '') => ({
  packageid,
  price_in_cents_with_discount: price,
  option_text: text,
  is_free_license: false,
});
const app = (final, subs) => ({ price_overview: { final }, package_groups: [{ name: 'default', subs }] });

test('cart package: the one at the price Nexus shows; otherwise the buyer chooses on Steam', () => {
  // Portal 2: the game, a licence for businesses and a film, each with its own price.
  assert.equal(
    cart.cartPackage(
      app(288000, [sub(204528, 185000, 'Commercial License'), sub(7877, 288000), sub(8187, 45000)])
    ),
    7877
  );
  assert.equal(cart.cartPackage(app(288000, [sub(1, 288000, 'Commercial License'), sub(2, 288000)])), 2);
  assert.equal(
    cart.cartPackage(app(500, [sub(1, 500, 'Standard'), sub(2, 500, 'Deluxe')])),
    0,
    'two editions'
  );
  assert.equal(cart.cartPackage(app(500, [sub(3, 900)])), 3, 'one package, price changed since');
  assert.equal(cart.cartPackage(app(500, [sub(3, 900), sub(4, 700)])), 0);
  assert.equal(cart.cartPackage({ is_free: true }), 0, 'free: «В библиотеку» on the page');
  assert.equal(cart.cartPackage(null), 0);
});

test('cart: added once, through IAccountCartService with the session token', async () => {
  const calls = [];
  let items = [];
  const fetch = async (url, o = {}) => {
    const u = new URL(url);
    const params = o.body ? new URLSearchParams(o.body) : u.searchParams;
    const input = JSON.parse(params.get('input_json'));
    calls.push({
      method: u.pathname.split('/')[2],
      token: params.get('access_token'),
      input,
      post: o.method === 'POST',
    });
    if (u.pathname.includes('AddItemsToCart')) {
      items = [...items, { packageid: input.items[0].packageid, line_item_id: '1' }];
      return {
        ok: true,
        headers: new Map([['x-eresult', '1']]),
        json: async () => ({ response: { line_item_ids: ['1'], cart: { line_items: items } } }),
      };
    }
    return {
      ok: true,
      headers: new Map([['x-eresult', '1']]),
      json: async () => ({ response: { cart: { line_items: items } } }),
    };
  };
  assert.deepEqual(await cart.addToCart({ fetch, token: 'tok', packageId: 7877, country: 'kz' }), {
    added: true,
    items: 1,
  });
  assert.deepEqual(
    calls.map(c => [c.method, c.post]),
    [
      ['GetCart', false],
      ['AddItemsToCart', true],
    ]
  );
  assert.equal(calls[1].token, 'tok');
  assert.deepEqual(calls[1].input, { user_country: 'KZ', items: [{ packageid: 7877 }] });
  assert.equal(
    (await cart.addToCart({ fetch, token: 'tok', packageId: 7877, country: 'KZ' })).added,
    false,
    'already in the cart'
  );
  const refused = async () => ({ ok: true, headers: new Map([['x-eresult', '15']]), json: async () => ({}) });
  await assert.rejects(
    cart.addToCart({ fetch: refused, token: 't', packageId: 1, country: 'KZ' }),
    /ошибка 15/
  );
});

function attach(views, src, partition = CHECKOUT_PARTITION) {
  let refused = false;
  const prefs = { preload: 'x', nodeIntegration: true };
  const handled = views.attach({ preventDefault: () => (refused = true) }, prefs, { src, partition });
  return { handled, refused, prefs };
}

test('purchase webview: the session comes from «Купить», only for a store address, once', () => {
  const views = new CheckoutViews();
  assert.equal(
    attach(views, 'https://steamcommunity.com/', 'persist:x').handled,
    false,
    'other webviews: not ours'
  );
  const early = attach(views, 'https://checkout.steampowered.com/checkout/');
  assert.equal(early.refused, true, 'nothing prepared: refused');
  views.prepare('nexus-steam-1');
  const bad = attach(views, 'https://evil.example/checkout');
  assert.equal(bad.refused, true, 'another site: refused');
  views.prepare('nexus-steam-1');
  const ok = attach(views, 'https://checkout.steampowered.com/checkout/?accountcart=1');
  assert.equal(ok.refused, false);
  assert.equal(ok.prefs.partition, 'nexus-steam-1');
  assert.equal(ok.prefs.preload, undefined);
  assert.equal(ok.prefs.nodeIntegration, false);
  assert.equal(ok.prefs.sandbox, true);
  assert.equal(
    attach(views, 'https://store.epicgames.com/p/x').refused,
    true,
    'the preparation is used once'
  );
});

test('purchase webview: https only inside, pop-ups as small windows over Nexus', () => {
  const views = new CheckoutViews({ getMain: () => null });
  const handlers = {};
  const guest = {
    on: (name, fn) => (handlers[name] = fn),
    setWindowOpenHandler: fn => (handlers.open = fn),
  };
  views.prepare('nexus-epic');
  attach(views, 'https://store.epicgames.com/purchase');
  assert.equal(views.takeGuest(guest), true);
  assert.equal(views.takeGuest(guest), false, 'only the one just attached');
  let stopped = false;
  handlers['will-navigate']({ preventDefault: () => (stopped = true) }, 'https://www.paypal.com/checkoutnow');
  assert.equal(stopped, false, 'a payment provider may open');
  handlers['will-navigate']({ preventDefault: () => (stopped = true) }, 'http://insecure.example/');
  assert.equal(stopped, true);
  assert.equal(handlers.open({ url: 'https://acs.bank.example/3ds' }).action, 'allow');
  assert.equal(handlers.open({ url: 'file:///C:/x' }).action, 'deny');
});
