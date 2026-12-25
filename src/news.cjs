'use strict';
const { t } = require('../ui/i18n.js');
const { imageUrl } = require('../ui/steam-news.js');
// News and patch notes of games, as Steam's own library shows them: the posts of the
// game's developers with their pictures and translations (no key needed). Press articles,
// which Steam's public news feed mixes in, are not here.

// Steam's numbers of languages: 0 English, 8 Russian.
const LANGUAGES = { english: 0, russian: 8 };

function newsUrl(appId, count = 10, language = 'russian') {
  const u = new URL('https://store.steampowered.com/events/ajaxgetadjacentpartnerevents/');
  u.search = new URLSearchParams({
    appid: String(appId),
    count_before: '0',
    count_after: String(count),
    lang_list: [...new Set([LANGUAGES[language] ?? 0, 0])].join('_'),
  });
  return u.href;
}

// BBCode / HTML of a post → plain text (paragraphs kept), at most `max` characters.
function plainText(text, max = 600) {
  const s = String(text || '')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/\{STEAM_CLAN_(?:LOC_)?IMAGE\}\/\S+/g, ' ')
    .replace(/\[img\][\s\S]*?\[\/img\]/gi, ' ')
    .replace(/\[\/?img[^\]]*\]/gi, ' ')
    .replace(/\[(?:previewyoutube|video)[^\]]*\][\s\S]*?\[\/(?:previewyoutube|video)\]/gi, ' ')
    .replace(/<br\s*\/?>|\[br\]|\[\/?(?:p|h\d|list|olist)\]|<\/?(?:p|h\d|ul|ol|div)[^>]*>/gi, '\n')
    .replace(/\[\*\]|<li[^>]*>/gi, '\n• ')
    .replace(/\[\/?[a-z0-9]+(?:[= ][^\]]*)?\]/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return s.length > max ? s.slice(0, max).replace(/\s+\S*$/, '') + '…' : s;
}

// Steam's kinds of posts: 12 a small update, 13 an update, 14 a major one, 15 a DLC, 20 a sale.
const KINDS = { 12: 'patch', 13: 'update', 14: 'major', 15: 'dlc', 20: 'sale' };
const isNumber = v => /^\d{1,20}$/.test(String(v || ''));

function parseData(text) {
  try {
    return JSON.parse(text) || {};
  } catch {
    return {};
  }
}
// One event of Steam → { id, title, subtitle, url, date (ms), kind, patch, text, body, image, header }.
function parseEvent(e, appId, lang) {
  const post = e.announcement_body || {};
  const data = parseData(e.jsondata);
  // Texts and pictures come as lists by language; without a translation, the English one.
  const localized = key => {
    const list = Array.isArray(data[key]) ? data[key] : [];
    const v = list[lang] || list[0] || '';
    return typeof v === 'string' ? v : '';
  };
  const picture = key => {
    const file = localized(key);
    return /^[\w-]+\.\w+$/.test(file) && isNumber(post.clanid)
      ? imageUrl(`{STEAM_CLAN_IMAGE}/${post.clanid}/${file}`)
      : '';
  };
  const body = String(post.body || '').slice(0, 60000);
  const subtitle = localized('localized_subtitle').slice(0, 400);
  const kind = KINDS[e.event_type] || 'news';
  return {
    id: String(e.gid),
    appId: Number(appId),
    title: String(post.headline || e.event_name || '').slice(0, 200),
    subtitle,
    url: `https://store.steampowered.com/news/app/${appId}/view/${e.gid}`,
    // An event announced ahead of time is dated by its post.
    date: Math.min(Number(e.rtime32_start_time) || Infinity, Number(post.posttime) || Infinity) * 1000,
    kind,
    patch: ['patch', 'update', 'major'].includes(kind),
    text: subtitle || localized('localized_summary').slice(0, 400) || plainText(body),
    body,
    image: picture('localized_capsule_image') || picture('localized_title_image'),
    header: picture('localized_title_image'),
  };
}
function parseNews(json, appId, language = 'russian') {
  if (!Array.isArray(json?.events)) throw Error(t('Steam не отдал новости'));
  return json.events
    .filter(e => e && isNumber(e.gid) && !e.hidden && !e.announcement_body?.hidden)
    .map(e => parseEvent(e, appId, LANGUAGES[language] ?? 0))
    .filter(x => x.title && Number.isFinite(x.date) && x.date <= Date.now() + 3600 * 1000);
}

// News of several games, newest first, without duplicates.
function mergeFeeds(lists, max = 40) {
  const seen = new Set();
  return lists
    .flat()
    .filter(x => (seen.has(x.id) ? false : (seen.add(x.id), true)))
    .sort((a, b) => b.date - a.date)
    .slice(0, max);
}

module.exports = { newsUrl, parseNews, plainText, mergeFeeds };
