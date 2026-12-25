'use strict';
const { t } = require('../ui/i18n.js');
// «Активировать в Steam…»: a product key is registered by the same request Steam's own page
// makes (store.steampowered.com/account/registerkey, registerkey.js), signed in as the
// chosen account. The key goes to Steam only: it is not saved and not written to the log.

const PAGE = 'https://store.steampowered.com/account/registerkey';
const REGISTER = 'https://store.steampowered.com/account/ajaxregisterkey/';

// AAAAA-BBBBB-CCCCC, AAAAA-BBBBB-CCCCC-DDDDD-EEEEE, 237ABCDGHJLPRST 23: Steam checks the
// key itself, here only what cannot be one is refused.
function productKey(value) {
  const key = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-Z0-9][A-Z0-9 -]{3,98}[A-Z0-9]$/.test(key)) throw Error(t('Введите ключ активации Steam'));
  return key;
}

// The result codes of registerkey.js. Without a known one nothing is said to be certain.
function failure(code, name) {
  switch (code) {
    case 9:
      return t('Этот продукт уже есть на вашем аккаунте Steam.');
    case 13:
      return t('{0}: в вашей стране не продаётся. Ключ не активирован.', [name || t('Этот продукт')]);
    case 14:
      return t(
        'Ключ недействителен. Проверьте, нет ли опечатки: похожи I, L и 1, V и Y, 0 и O. Код кошелька Steam вводится на другой странице.'
      );
    case 15:
      return t('Этот ключ уже активирован на другом аккаунте Steam. Обратитесь к продавцу ключа.');
    case 24:
      return t('Сначала нужна основная игра: этот ключ — для дополнения к ней.');
    case 36:
      return t(
        'Для этого ключа игру нужно сначала запустить на PlayStation 3 с привязанным аккаунтом Steam.'
      );
    case 53:
      return t('Слишком много попыток активации. Подождите и попробуйте позже.');
    default:
      return t(
        'Steam не активировал ключ. Подождите 30 минут и попробуйте снова или напишите в поддержку Steam.'
      );
  }
}

function parseResult(json) {
  const lines = json?.purchase_receipt_info?.line_items;
  const names = (Array.isArray(lines) ? lines : [])
    .map(x => (typeof x?.line_item_description === 'string' ? x.line_item_description.trim() : ''))
    .filter(Boolean)
    .map(x => x.slice(0, 200));
  if (json?.success === 1) return { names };
  throw Error(failure(Number(json?.purchase_result_details), names[0]));
}

// session: the Electron session of the Steam account.
async function activateKey(session, value) {
  const key = productKey(value);
  const sessionId = async () =>
    (await session.cookies.get({ url: PAGE, name: 'sessionid' }).catch(() => []))[0]?.value || '';
  let sid = await sessionId();
  if (!sid) {
    // Steam sets the cookie with any page of the store.
    await session.fetch(PAGE, { credentials: 'include', signal: AbortSignal.timeout(15000) }).catch(() => {});
    sid = await sessionId();
  }
  let r;
  try {
    r = await session.fetch(REGISTER, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: new URLSearchParams({ product_key: key, sessionid: sid }).toString(),
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    // The request may have arrived: a second try would then say «already activated».
    throw Error(t('Steam не ответил. Проверьте библиотеку: ключ мог уже активироваться.'));
  }
  const json = r.ok ? await r.json().catch(() => null) : null;
  // A page instead of an answer: the sign-in has expired.
  if (!json || typeof json !== 'object')
    throw Error(
      r.ok || [401, 403].includes(r.status)
        ? t('Steam просит войти заново. Войдите в аккаунт Steam в «Аккаунтах» и повторите.')
        : `Steam: HTTP ${r.status}`
    );
  return parseResult(json);
}

module.exports = { activateKey, parseResult, productKey };
