'use strict';
// The interface in two languages (ui/i18n.js, ui/locales/en.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const espree = require('espree');
const i18n = require('../ui/i18n.js');
const en = require('../ui/locales/en.js');
const { collect, missing } = require('../scripts/i18n-keys.cjs');

const root = path.join(__dirname, '..');
const placeholders = s => (s.match(/\{\w+\}/g) || []).sort().join(' ');
const withLang = (lang, fn) => {
  const before = i18n.lang();
  i18n.setLang(lang);
  try {
    return fn();
  } finally {
    i18n.setLang(before);
  }
};

test('every text of the interface has its English entry', () => {
  const list = missing();
  assert.deepEqual(
    list.map(([key, where]) => `${where[0]}: ${key}`),
    [],
    'add them to ui/locales/en.js (node scripts/i18n-keys.cjs lists them)'
  );
  assert.ok(collect().size > 1500);
});

test('English entries keep the placeholders and plural forms of their key', () => {
  for (const [key, value] of Object.entries(en)) {
    assert.equal(typeof value, 'string', key);
    assert.ok(value.trim(), `empty translation: ${key}`);
    assert.equal(placeholders(value), placeholders(key), `placeholders of «${key}»`);
    assert.equal(key.includes('|'), value.includes('|'), `plural forms of «${key}»`);
    assert.ok(!/[А-Яа-яЁё]/.test(value), `Russian left in the translation of «${key}»`);
  }
});

// A Russian string in a window's script that t() never sees would show in English mode.
test('window scripts show no Russian text outside t(), plural() and mark()', () => {
  const allowedCalls = new Set(['t', 'mark', 'plural', 'require']);
  // Values compared with data (tags of the stores), not shown.
  const dataMethods = new Set([
    'includes',
    'has',
    'startsWith',
    'endsWith',
    'indexOf',
    'test',
    'replace',
    'split',
  ]);
  // The «Язык» card names each language in that language (ui/app-library.js languageCard).
  const native = ['Русский', 'Язык · Language'];
  const found = [];
  for (const name of fs.readdirSync(path.join(root, 'ui'))) {
    if (!name.endsWith('.js') || ['demo.js', 'i18n.js'].includes(name)) continue;
    const source = fs.readFileSync(path.join(root, 'ui', name), 'utf8');
    const ast = espree.parse(source, { ecmaVersion: 2024, sourceType: 'script', loc: true });
    (function walk(n, parents) {
      if (!n || typeof n.type !== 'string') return;
      const text =
        n.type === 'Literal' && typeof n.value === 'string'
          ? n.value
          : n.type === 'TemplateElement'
            ? n.value.cooked
            : '';
      if (/[А-Яа-яЁё]/.test(text) && !native.some(x => text.includes(x))) {
        const chain = n.type === 'TemplateElement' ? parents.slice(0, -1) : parents;
        const ok = chain.some((p, i) => {
          const child = chain[i + 1] || (n.type === 'TemplateElement' ? parents[parents.length - 1] : n);
          if (p.type === 'CallExpression' && p.arguments.includes(child)) {
            const c = p.callee;
            const fn = c.type === 'Identifier' ? c.name : c.property?.name;
            return allowedCalls.has(fn) || dataMethods.has(fn);
          }
          if (p.type === 'BinaryExpression' && /^[!=]==?$/.test(p.operator)) return true;
          if (p.type === 'Property' && p.key === child) return true;
          if (p.type === 'NewExpression' && p.callee.name === 'Set') return true;
          return false;
        });
        if (!ok) found.push(`ui/${name}:${n.loc.start.line}: ${text.trim().slice(0, 60)}`);
      }
      for (const k of Object.keys(n)) {
        if (k === 'loc') continue;
        const v = n[k];
        if (Array.isArray(v)) v.forEach(c => walk(c, [...parents, n]));
        else if (v && typeof v.type === 'string') walk(v, [...parents, n]);
      }
    })(ast, []);
  }
  assert.deepEqual(found, []);
});

test('t: English with values, Russian as the key itself, fallback for a missing entry', () => {
  withLang('en', () => {
    assert.equal(i18n.t('Библиотека'), 'Library');
    assert.equal(i18n.t('Показаны 60 из {0}', [120]), 'Showing 60 of 120');
    assert.equal(i18n.t('Текст, которого нет в словаре'), 'Текст, которого нет в словаре');
    assert.equal(i18n.locale(), 'en-US');
    assert.equal(i18n.steamLanguage(), 'english');
  });
  withLang('ru', () => {
    assert.equal(i18n.t('Библиотека'), 'Библиотека');
    assert.equal(i18n.t('Показаны 60 из {0}', [120]), 'Показаны 60 из 120');
    assert.equal(i18n.steamLanguage(), 'russian');
  });
});

test('plural: three Russian forms, two English ones', () => {
  const games = n => i18n.plural(n, 'игра', 'игры', 'игр');
  withLang('ru', () =>
    assert.deepEqual([1, 2, 5, 11, 21, 22].map(games), ['игра', 'игры', 'игр', 'игр', 'игра', 'игры'])
  );
  withLang('en', () => assert.deepEqual([1, 2, 5, 21].map(games), ['game', 'games', 'games', 'games']));
});

test('«Язык»: system follows the locale, an explicit choice wins', () => {
  assert.equal(i18n.resolve('system', 'ru-RU'), 'ru');
  assert.equal(i18n.resolve('system', 'en-GB'), 'en');
  assert.equal(i18n.resolve('system', 'de'), 'en');
  assert.equal(i18n.resolve('ru', 'en-US'), 'ru');
  assert.equal(i18n.resolve('en', 'ru'), 'en');
  assert.equal(i18n.resolve('fr', ''), 'ru');
});

test('static pages: texts are translated without the icons around them, and back', () => {
  withLang('en', () => {
    assert.equal(i18n.translateText('  ▶ Играть '), '  ▶ Play ');
    assert.equal(i18n.translateText('Steam'), 'Steam');
  });
});

test('friendly errors: messages Nexus wrote in English pass unchanged', () => {
  const { friendlyError } = require('../src/errors.cjs');
  withLang('en', () => {
    const own = i18n.t('Папка {0} уже существует', ['D:\\Games\\X']);
    assert.equal(friendlyError(Error(own)), own);
    assert.match(friendlyError(Error('ENOSPC: no space left on device')), /disk space/);
    assert.match(friendlyError(Error('weird internal failure')), /Couldn't complete the action/);
  });
});

test('settings: Nexus stays Russian after an update, a new install follows the system', () => {
  const { Storage } = require('../src/main/storage.cjs');
  const safe = { isEncryptionAvailable: () => false };
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-i18n-'));
  assert.equal(new Storage(fresh, safe).loadSettings().language, 'system');
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-i18n-'));
  fs.writeFileSync(path.join(old, 'settings.json'), JSON.stringify({ version: 2, favorites: [] }));
  assert.equal(new Storage(old, safe).loadSettings().language, 'ru');
  fs.writeFileSync(path.join(old, 'settings.json'), JSON.stringify({ version: 2, language: 'en' }));
  assert.equal(new Storage(old, safe).loadSettings().language, 'en');
});

test('every page loads the dictionary and i18n.js before its own scripts; every preload gives the language', () => {
  for (const name of fs.readdirSync(path.join(root, 'ui')).filter(n => n.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(root, 'ui', name), 'utf8');
    const first = html.indexOf('<script src=');
    assert.equal(
      html.indexOf('<script src="locales/en.js"></script><script src="i18n.js"></script>'),
      first,
      name
    );
  }
  for (const name of fs.readdirSync(path.join(root, 'src')).filter(n => n.endsWith('preload.cjs')))
    assert.match(
      fs.readFileSync(path.join(root, 'src', name), 'utf8'),
      /nexusI18n.*sendSync\('nexus:lang'\)/,
      name
    );
});
