'use strict';
const { t } = require('../ui/i18n.js');
// A picture into a Steam chat, the way Steam's web chat sends one
// (steamcommunity.com/chat): three steps with the account's own web session.
//   1. chat/beginfileupload  → where to put the file (a signed cloud address) and an hmac;
//   2. PUT the file to that address (Steam's cloud storage, no cookies);
//   3. chat/commitfileupload with friend_steamid → Steam posts the picture into the
//      conversation itself and answers with its address on images.steamusercontent.com.

const crypto = require('node:crypto');

const TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_BYTES = 10 * 1024 * 1024;
const BASE = 'https://steamcommunity.com/chat/';
const STEAM64_BASE = 76561197960265728n;

// A friend id of a conversation (32-bit account id or SteamID64) → SteamID64 text.
function steam64(id) {
  const s = String(id || '');
  if (!/^\d{1,20}$/.test(s)) throw Error(t('Некорректный собеседник'));
  return BigInt(s) < STEAM64_BASE ? String(STEAM64_BASE + BigInt(s)) : s;
}

function checkImage({ type, data, width, height } = {}) {
  if (!TYPES.has(type)) throw Error(t('Можно отправить PNG, JPG, GIF или WebP'));
  if (!data?.length) throw Error(t('Пустая картинка'));
  if (data.length > MAX_BYTES) throw Error(t('Картинка больше 10 МБ'));
  if (!(width > 0 && height > 0 && width < 20000 && height < 20000))
    throw Error(t('Неизвестный размер картинки'));
}

const form = fields => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, String(v));
  return f;
};

// sessionFetch(url, opts): fetch with the Steam account's cookies (its Electron session);
// sessionId: the «sessionid» cookie of steamcommunity.com; cloudFetch: plain fetch.
async function uploadChatImage({
  sessionFetch,
  cloudFetch = fetch,
  sessionId,
  friendId,
  image,
  language = 'russian',
}) {
  checkImage(image);
  if (!sessionId) throw Error(t('Нет сессии Steam — войдите в аккаунт Steam заново'));
  const data = Buffer.from(image.data);
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[
    image.type
  ];
  const base = String(image.name || 'image')
    .replace(/\.[^.]*$/, '')
    .replace(/[^\p{L}\p{N} _.-]/gu, '')
    .slice(0, 60);
  const fileName = `${Date.now()}_${base || 'image'}.${ext}`;
  // Steam's web chat sends a random 40-hex value here; Steam answers with the real SHA-1.
  const sha = crypto.randomBytes(20).toString('hex');
  const common = {
    sessionid: sessionId,
    l: language,
    file_name: fileName,
    file_sha: sha,
    file_image_width: image.width,
    file_image_height: image.height,
    file_type: image.type,
  };
  const json = async (r, step) => {
    let body = null;
    try {
      body = await r.json();
    } catch {}
    if (!r.ok || !body || body.success !== 1)
      throw Error(`Steam: ${body?.message || `${step}: HTTP ${r.status}`}`);
    return body;
  };
  const begin = await json(
    await sessionFetch(`${BASE}beginfileupload/?l=${language}`, {
      method: 'POST',
      body: form({ ...common, file_size: data.length }),
    }),
    'beginfileupload'
  );
  const target = begin.result;
  if (!target?.url_host || !target.url_path) throw Error(t('Steam не выдал адрес для загрузки'));
  const headers = {};
  for (const h of target.request_headers || []) {
    const name = String(h.name || '');
    if (!name || /^(content-length|host)$/i.test(name)) continue;
    headers[/^content-type$/i.test(name) ? 'Content-Type' : name] = String(h.value ?? '');
  }
  const put = await cloudFetch(
    `${target.use_https ? 'https' : 'http'}://${target.url_host}${target.url_path}`,
    {
      method: 'PUT',
      headers,
      body: data,
    }
  );
  const ok = put.ok;
  const commit = await json(
    await sessionFetch(`${BASE}commitfileupload/`, {
      method: 'POST',
      body: form({
        ...common,
        success: ok ? 1 : 0,
        ugcid: target.ugcid,
        timestamp: begin.timestamp,
        hmac: begin.hmac,
        friend_steamid: steam64(friendId),
        spoiler: 0,
      }),
    }),
    'commitfileupload'
  );
  if (!ok) throw Error(t('Steam: загрузка в облако не удалась (HTTP {0})', [put.status]));
  const url = commit.result?.details?.url || '';
  if (!/^https:\/\/images\.steamusercontent\.com\//.test(url))
    throw Error(t('Steam не вернул адрес картинки'));
  return { url };
}

module.exports = { uploadChatImage, steam64, checkImage, MAX_BYTES };
