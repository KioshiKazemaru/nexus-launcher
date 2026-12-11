'use strict';
const { t } = require('../../ui/i18n.js');
// «Темы сообщества»: theme files kept in the repository's themes/ folder (themes/index.json
// lists them). Shown in «Настройки» → «Внешний вид»; applying one is like loading its file.

const theme = require('../../ui/theme.js');

const REPO = 'https://raw.githubusercontent.com/KioshiKazemaru/nexus-launcher';
// The stable branch first; the folder may be on the beta branch only.
const SOURCES = ['main', 'beta'].map(b => `${REPO}/${b}/themes/`);
const MAX_INDEX = 256 * 1024;
const MAX_FILE = 8 * 1024 * 1024;
const MAX_THEMES = 60;
const FRESH = 60 * 60 * 1000;

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
// One entry of index.json → a safe entry, or null.
function entryOf(x) {
  if (!x || typeof x !== 'object') return null;
  const id = typeof x.id === 'string' && /^[a-z0-9-]{1,40}$/.test(x.id) ? x.id : '';
  const file = typeof x.file === 'string' && /^[a-z0-9-]{1,60}\.nexustheme$/.test(x.file) ? x.file : '';
  const name = text(x.name, 40);
  if (!id || !file || !name) return null;
  return { id, file, name, author: text(x.author, 40), description: text(x.description, 200) };
}
function parseIndex(json) {
  if (!json || json.format !== 'nexus-theme-gallery' || json.version !== 1 || !Array.isArray(json.themes))
    throw Error(t('Список тем сообщества повреждён'));
  const seen = new Set();
  return json.themes
    .map(entryOf)
    .filter(e => e && !seen.has(e.id) && seen.add(e.id))
    .slice(0, MAX_THEMES);
}

class ThemeGallery {
  constructor(ctx, { sources = SOURCES } = {}) {
    this.ctx = ctx;
    this.sources = sources;
    this.cache = null; // { at, themes: [{ ...entry, look, hasImage, text }] }
  }
  async get(url, max) {
    const r = await this.ctx.publicFetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!r.ok) {
      const e = Error(`HTTP ${r.status}`);
      e.status = r.status;
      throw e;
    }
    const body = await r.text();
    if (body.length > max) throw Error(t('Файл темы слишком большой'));
    return body;
  }
  // The themes with what their cards show; asked again after an hour or when forced.
  async list(force = false) {
    if (!force && this.cache && Date.now() - this.cache.at < FRESH) return this.cache.themes.map(card);
    let lastError = null;
    for (const base of this.sources) {
      let entries;
      try {
        entries = parseIndex(JSON.parse(await this.get(base + 'index.json', MAX_INDEX)));
      } catch (e) {
        lastError = e;
        continue;
      }
      const themes = (
        await Promise.all(
          entries.map(async e => {
            try {
              const body = await this.get(base + e.file, MAX_FILE);
              const { look, image } = theme.importData(JSON.parse(body));
              return { ...e, look, hasImage: !!image, text: body };
            } catch (err) {
              this.ctx.log?.debug?.('theme-gallery', `${e.id}: ${err.message}`);
              return null;
            }
          })
        )
      ).filter(Boolean);
      this.cache = { at: Date.now(), themes };
      return themes.map(card);
    }
    this.ctx.log?.warn?.('theme-gallery', lastError?.message || 'no source');
    throw Error(t('Не удалось загрузить темы сообщества. Проверьте интернет и попробуйте ещё раз.'));
  }
  async apply(id) {
    if (!this.cache) await this.list();
    const entry = this.cache.themes.find(x => x.id === id);
    if (!entry) throw Error(t('Тема не найдена — обновите список'));
    return this.ctx.appearance.applyThemeFile(entry.text);
  }
}
// What the window gets: no file text.
function card(x) {
  return {
    id: x.id,
    name: x.name,
    author: x.author,
    description: x.description,
    look: x.look,
    hasImage: x.hasImage,
  };
}

module.exports = { ThemeGallery, parseIndex, SOURCES };
