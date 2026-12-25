'use strict';
// «Активировать в Steam…»: the request and Steam's answers.
const test = require('node:test');
const assert = require('node:assert/strict');
const { activateKey, parseResult, productKey } = require('../src/steam-key.cjs');

const receipt = name => ({ line_items: [{ packageid: 1, line_item_description: name }] });
function session(reply, sid = 'abc') {
  const calls = [];
  return {
    calls,
    cookies: { get: async () => (sid ? [{ value: sid }] : []) },
    fetch: async (url, options) => {
      calls.push({ url, ...options });
      return reply();
    },
  };
}
const json = value => () => ({ ok: true, status: 200, json: async () => value });

test('Steam key: only what may be a key is sent', () => {
  assert.equal(productKey(' aaaaa-bbbbb-ccccc '), 'AAAAA-BBBBB-CCCCC');
  assert.equal(productKey('237ABCDGHJLPRST 23'), '237ABCDGHJLPRST 23');
  for (const bad of ['', '   ', null, {}, 'abc', 'AAAAA&sessionid=1', 'A'.repeat(200)])
    assert.throws(() => productKey(bad), /ключ активации/);
});

test('Steam key: sent once to Steam with the session id; the products come back', async () => {
  const s = session(json({ success: 1, purchase_receipt_info: receipt('Portal 2') }));
  assert.deepEqual(await activateKey(s, 'aaaaa-bbbbb-ccccc'), { names: ['Portal 2'] });
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].url, 'https://store.steampowered.com/account/ajaxregisterkey/');
  assert.equal(s.calls[0].method, 'POST');
  assert.equal(s.calls[0].body, 'product_key=AAAAA-BBBBB-CCCCC&sessionid=abc');
});

test('Steam key: refusals are explained', async () => {
  const refuse = code => () =>
    parseResult({ success: 2, purchase_result_details: code, purchase_receipt_info: receipt('Portal 2') });
  assert.throws(refuse(14), /недействителен/);
  assert.throws(refuse(15), /другом аккаунте/);
  assert.throws(refuse(9), /уже есть/);
  assert.throws(refuse(13), /^Error: Portal 2/);
  assert.throws(refuse(53), /Слишком много/);
  assert.throws(() => parseResult({ success: 2 }), /не активировал/);
  const page = () => ({ ok: true, status: 200, json: async () => JSON.parse('<html>') });
  await assert.rejects(activateKey(session(page), 'AAAAA-BBBBB-CCCCC'), /войти заново/);
  const offline = () => {
    throw Error('net::ERR');
  };
  await assert.rejects(activateKey(session(offline), 'AAAAA-BBBBB-CCCCC'), /мог уже активироваться/);
});
