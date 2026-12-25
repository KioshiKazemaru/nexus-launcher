'use strict';
// The text of a Steam post (BBCode) → safe HTML for the news window (ui/app-social.js).
// Everything is escaped first; only the marks known here become elements, the rest stays
// as text («[RytoEX]» in patch notes is a name, not a mark). The main process uses
// imageUrl(), the tests all of it.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SteamNews = api;
  // The module's scope for the window and Node alike (not one long function of logic).
  // eslint-disable-next-line max-lines-per-function
})(typeof self !== 'undefined' ? self : this, function () {
  const IMAGES = 'https://clan.akamai.steamstatic.com/images/';
  const CODES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = s => String(s).replace(/[&<>"']/g, c => CODES[c]);
  // {STEAM_CLAN_IMAGE}/<clan>/<file> or an address: only pictures and videos of Steam.
  function imageUrl(value) {
    const s = String(value || '')
      .trim()
      .replace(/^\{STEAM_CLAN(?:_LOC)?_IMAGE\}\//, IMAGES);
    try {
      const u = new URL(s);
      return u.protocol === 'https:' && /(^|\.)steamstatic\.com$/.test(u.hostname) ? u.href : '';
    } catch {
      return '';
    }
  }
  function linkUrl(value) {
    let s = String(value || '').trim();
    if (/^www\./i.test(s)) s = 'https://' + s;
    try {
      const u = new URL(s);
      return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : '';
    } catch {
      return '';
    }
  }
  // Marks that become an element of their own: [opening, closing].
  const PLAIN = {
    b: ['<b>', '</b>'],
    i: ['<i>', '</i>'],
    u: ['<u>', '</u>'],
    strike: ['<s>', '</s>'],
    p: ['<p>', '</p>'],
    h1: ['<h2>', '</h2>'],
    h2: ['<h3>', '</h3>'],
    h3: ['<h4>', '</h4>'],
    h4: ['<h5>', '</h5>'],
    h5: ['<h5>', '</h5>'],
    quote: ['<blockquote>', '</blockquote>'],
    code: ['<pre>', '</pre>'],
    list: ['<ul>', '</ul>'],
    olist: ['<ol>', '</ol>'],
    '*': ['<li>', '</li>'],
    table: ['<table>', '</table>'],
    tr: ['<tr>', '</tr>'],
    th: ['<th>', '</th>'],
    td: ['<td>', '</td>'],
    spoiler: ['<span class="news-spoiler" tabindex="0">', '</span>'],
    expand: ['<div>', '</div>'],
    carousel: ['<div>', '</div>'],
  };
  const LISTS = ['list', 'olist'];
  const isPlain = name => Object.hasOwn(PLAIN, name);
  const linkOpen = url => `<button type="button" class="link" data-news-link="${esc(url)}">`;
  // name="value" or name=value.
  function attr(text, name) {
    const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|(\\S+))`, 'i').exec(text);
    return m ? (m[1] ?? m[2] ?? m[3]) : '';
  }
  // The value of the mark itself: [url=value].
  const ownValue = text =>
    text.startsWith('=')
      ? text
          .slice(1)
          .trim()
          .replace(/^(["'])(.*)\1.*$/, '$2')
      : '';
  const picture = url =>
    url ? `<img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '';
  function video(attrs) {
    const src = imageUrl(attr(attrs, 'mp4')) || imageUrl(attr(attrs, 'webm'));
    const poster = imageUrl(attr(attrs, 'poster'));
    return src
      ? `<video controls muted loop preload="none" src="${esc(src)}"${poster ? ` poster="${esc(poster)}"` : ''}></video>`
      : picture(poster);
  }
  // The page's rules allow no player of YouTube: a button that opens the video.
  function youtube(attrs, label) {
    const id = /^[\w-]{6,20}/.exec(ownValue(attrs))?.[0];
    return id
      ? `<button type="button" class="secondary news-video" data-news-link="https://www.youtube.com/watch?v=${id}">▶ ${esc(label)}</button>`
      : '';
  }
  function dynamicLink(attrs, inner) {
    const url = linkUrl(attr(attrs, 'href') || inner);
    return url ? `${linkOpen(url)}${esc(url.replace(/^https?:\/\/(www\.)?/, ''))}</button>` : '';
  }
  // Marks whose content is not text: replaced whole, by (attributes, content, labels).
  const WHOLE = {
    img: (attrs, inner) => picture(imageUrl(attr(attrs, 'src') || inner)),
    video: attrs => video(attrs),
    previewyoutube: (attrs, inner, labels) => youtube(attrs, labels.video),
    dynamiclink: (attrs, inner) => dynamicLink(attrs, inner),
    noparse: (attrs, inner) => esc(inner),
    hr: () => '<hr>',
  };
  // Line ends next to blocks are only the layout of the source.
  const BLOCK = '(?:p|h[2-5]|ul|ol|li|hr|table|tr|td|th|blockquote|pre|div)';
  const tidy = html =>
    html
      .replace(new RegExp(`(</?${BLOCK}>)\\s*\\n\\s*`, 'g'), '$1')
      .replace(new RegExp(`\\s*\\n\\s*(</?${BLOCK}>)`, 'g'), '$1')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

  function toHtml(body, labels = { video: 'YouTube' }) {
    const src = String(body || '').replace(/\r/g, '');
    const lower = src.toLowerCase();
    const open = []; // the marks not closed yet: { name, close }
    let out = '';
    let at = 0; // up to here the source is written
    // Text; an address in it becomes a link, except inside a link.
    const write = text => {
      if (open.some(x => x.name === 'url')) out += esc(text);
      else
        out += text
          .split(/(https?:\/\/[^\s<>"[\]]*[^\s<>"[\].,;:!?)])/)
          .map((s, i) => (i % 2 && linkUrl(s) ? `${linkOpen(linkUrl(s))}${esc(s)}</button>` : esc(s)))
          .join('');
    };
    const closeTo = i => {
      while (open.length > i) out += open.pop().close;
    };
    const lastOf = names => open.findLastIndex(x => names.includes(x.name));
    // The content of a mark from `from` on, and where the source goes on after it.
    const content = (name, from) => {
      const end = lower.indexOf(`[/${name}]`, from);
      return end < 0
        ? { inner: '', next: from }
        : { inner: src.slice(from, end), next: end + name.length + 3 };
    };
    const start = (name, html, close) => {
      // The next item of a list ends the one before it.
      if (name === '*') {
        const item = lastOf(['*']);
        if (item > lastOf(LISTS)) closeTo(item);
      }
      out += html;
      open.push({ name, close });
    };
    const mark = /\[(\/?)([a-z][a-z0-9]*|\*)((?:=|\s)[^\]]*)?\]/gi;
    for (let m; (m = mark.exec(src));) {
      const name = m[2].toLowerCase();
      const attrs = m[3] || '';
      if (!isPlain(name) && name !== 'url' && !Object.hasOwn(WHOLE, name)) continue; // stays as text
      write(src.slice(at, m.index));
      at = mark.lastIndex;
      if (m[1]) {
        const i = lastOf([name]);
        if (i >= 0) closeTo(i);
      } else if (name === 'url') {
        const url = linkUrl(ownValue(attrs) || attr(attrs, 'href') || content(name, at).inner);
        start(name, url ? linkOpen(url) : '', url ? '</button>' : '');
      } else if (isPlain(name)) start(name, ...PLAIN[name]);
      else {
        // [hr] often stands alone: a far [/hr] must not take the text between.
        const { inner, next } = content(name, at);
        out += WHOLE[name](attrs, inner, labels);
        if (name !== 'hr' || !inner.trim()) at = mark.lastIndex = next;
      }
    }
    write(src.slice(at));
    closeTo(0);
    return tidy(out);
  }
  return { imageUrl, linkUrl, toHtml };
});
