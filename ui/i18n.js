'use strict';
// Translations of the interface, shared by the windows (a classic <script>, before the
// others) and the main process (require('../ui/i18n.js')).
//
// Keys are the Russian text itself, the source language of Nexus: t('Библиотека') gives
// 'Library' in English and the key as it is in Russian, or when a translation is missing.
// Values go in by name or position: t('Показаны {0} из {1}', [60, 120]).
// The dictionaries are ui/locales/*.js; test/i18n.test.cjs checks that every text of the
// interface has its English entry.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    root.I18N = api;
    root.t = api.t;
    root.plural = api.plural;
    // The window's preload gives its language before any other script runs; the
    // static page above this script is translated at once.
    api.setLang(root.nexusI18n?.lang);
    if (api.lang() !== 'ru') api.translateDom();
  }
})(typeof globalThis === 'object' ? globalThis : this, root => {
  const dictionaries = { ru: {} };
  const LANGS = ['ru', 'en'];
  const LOCALES = { ru: 'ru-RU', en: 'en-US' };
  // Systems in these languages get Russian; the rest, English.
  const RUSSIAN_SYSTEMS = ['ru', 'be', 'kk', 'ky', 'tg'];
  let lang = 'ru';
  let patterns = null; // see known()

  function load(name, dict) {
    dictionaries[name] = dict || {};
    patterns = null;
  }
  if (typeof module === 'object' && module.exports) load('en', require('./locales/en.js'));
  else if (root.NEXUS_LOCALES)
    for (const [name, dict] of Object.entries(root.NEXUS_LOCALES)) load(name, dict);

  // The «Язык» setting (system / ru / en) and the system locale → 'ru' | 'en'.
  function resolve(setting, systemLocale) {
    if (LANGS.includes(setting)) return setting;
    const base = String(systemLocale || '')
      .toLowerCase()
      .split(/[-_]/)[0];
    return !base || RUSSIAN_SYSTEMS.includes(base) ? 'ru' : 'en';
  }
  function setLang(next) {
    lang = LANGS.includes(next) ? next : 'ru';
    patterns = null;
    if (root.document?.documentElement) root.document.documentElement.lang = lang;
    return lang;
  }
  function fill(text, vars) {
    if (vars == null) return text;
    return text.replace(/\{(\w+)\}/g, (m, k) =>
      vars[k] === undefined || vars[k] === null ? m : String(vars[k])
    );
  }
  function t(key, vars) {
    const text = String(key ?? '');
    const found = lang === 'ru' ? undefined : dictionaries[lang]?.[text];
    return fill(typeof found === 'string' ? found : text, vars);
  }
  // Is this text one of the dictionary's own (a message Nexus wrote, values filled in)?
  function known(text) {
    const dict = dictionaries[lang];
    if (lang === 'ru' || !dict || !text) return false;
    if (!patterns) {
      const values = Object.values(dict).filter(v => typeof v === 'string' && v.length > 3);
      const own = new Set(values);
      const shaped = values
        .filter(v => /\{\w+\}/.test(v))
        .map(
          v =>
            new RegExp(
              '^' +
                v
                  .split(/\{\w+\}/)
                  .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
                  .join('[\\s\\S]*?') +
                '$'
            )
        );
      patterns = { own, shaped };
    }
    return patterns.own.has(text) || patterns.shaped.some(re => re.test(text));
  }
  // Russian has three forms (1 игра, 2 игры, 5 игр); English two. The English entry of
  // 'игра|игры|игр' is 'game|games'.
  function plural(n, one, few, many) {
    if (lang !== 'ru') {
      const found = dictionaries[lang]?.[`${one}|${few}|${many}`];
      if (typeof found === 'string') {
        const [single, other = single] = found.split('|');
        return Math.abs(n) === 1 ? single : other;
      }
    }
    const a = Math.abs(n) % 10,
      b = Math.abs(n) % 100;
    return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
  }

  // Static pages (ui/*.html): texts and the title / placeholder / aria-label / alt
  // attributes are looked up as keys, without the spaces, arrows and icons around them.
  const EDGE =
    /^([\s·•|—–\p{So}\p{Sm}\p{Extended_Pictographic}️]*)([\s\S]*?)([\s·•|—–\p{So}\p{Sm}\p{Extended_Pictographic}️]*)$/u;
  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
  const originals = new WeakMap();
  function translateText(text) {
    const m = EDGE.exec(text);
    if (!m || !m[2] || !/[А-Яа-яЁё]/.test(m[2])) return text;
    return m[1] + t(m[2]) + m[3];
  }
  function translateDom(rootNode) {
    const doc = root.document;
    if (!doc) return;
    const start = rootNode || doc.documentElement;
    const walker = doc.createTreeWalker(start, 4 /* NodeFilter.SHOW_TEXT */);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!originals.has(node)) originals.set(node, node.nodeValue);
      const next = translateText(originals.get(node));
      if (next !== node.nodeValue) node.nodeValue = next;
    }
    for (const el of start.querySelectorAll?.('[title],[placeholder],[aria-label],[alt]') || []) {
      let saved = originals.get(el);
      if (!saved) originals.set(el, (saved = {}));
      for (const name of ATTRS) {
        if (!el.hasAttribute(name)) continue;
        if (!(name in saved)) saved[name] = el.getAttribute(name);
        const next = translateText(saved[name]);
        if (next !== el.getAttribute(name)) el.setAttribute(name, next);
      }
    }
  }

  return {
    LANGS,
    t,
    plural,
    resolve,
    setLang,
    load,
    translateText,
    translateDom,
    lang: () => lang,
    locale: () => LOCALES[lang] || 'ru-RU',
    known,
    // Language of the content Steam and Epic send (descriptions, tags, news).
    steamLanguage: () => (lang === 'ru' ? 'russian' : 'english'),
    epicLocale: () => (lang === 'ru' ? 'ru' : 'en-US'),
    // Marks a text kept in a constant for the dictionary; t() translates it where it is shown.
    mark: key => key,
    has: key => typeof dictionaries.en?.[key] === 'string',
  };
});
