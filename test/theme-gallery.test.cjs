'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ThemeGallery, parseIndex } = require('../src/main/theme-gallery.cjs');
const T = require('../ui/theme.js');

const dir = path.join(__dirname, '..', 'themes');
const response = (status, body = '') => ({ ok: status === 200, status, text: async () => body });

test('community themes: every theme of the folder is listed and opens as a theme file', () => {
  const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  const themes = parseIndex(index);
  assert.equal(themes.length, index.themes.length, 'no entry is refused');
  for (const e of themes) {
    const { look } = T.importData(JSON.parse(fs.readFileSync(path.join(dir, e.file), 'utf8')));
    assert.ok(T.THEMES[look.theme], e.id);
  }
});

test('community themes: unsafe entries are dropped, a broken list is an error', () => {
  const themes = parseIndex({
    format: 'nexus-theme-gallery',
    version: 1,
    themes: [
      { id: 'ok', name: 'Ok', file: 'ok.nexustheme' },
      { id: 'ok', name: 'Twice', file: 'ok.nexustheme' },
      { id: '../x', name: 'Path', file: 'x.nexustheme' },
      { id: 'y', name: 'File', file: '../../y.nexustheme' },
      { id: 'z', name: '', file: 'z.nexustheme' },
    ],
  });
  assert.deepEqual(
    themes.map(x => x.id),
    ['ok']
  );
  assert.throws(() => parseIndex({ themes: [] }));
});

test('community themes: the second source when the first has none; apply loads the file', async () => {
  const file = JSON.stringify(T.exportData({ theme: 'forest', accent: '#ff0000' }));
  const index = JSON.stringify({
    format: 'nexus-theme-gallery',
    version: 1,
    themes: [
      { id: 'f', name: 'F', author: 'A', file: 'f.nexustheme' },
      { id: 'bad', name: 'Bad', file: 'bad.nexustheme' },
    ],
  });
  const asked = [];
  let applied = null;
  const ctx = {
    publicFetch: async url => {
      asked.push(url);
      if (url.startsWith('https://one/')) return response(404);
      if (url.endsWith('index.json')) return response(200, index);
      if (url.endsWith('f.nexustheme')) return response(200, file);
      return response(200, '{"format":"nope"}');
    },
    appearance: { applyThemeFile: async text => (applied = text) },
  };
  const g = new ThemeGallery(ctx, { sources: ['https://one/', 'https://two/'] });
  const list = await g.list();
  assert.deepEqual(
    list.map(x => [x.id, x.look.theme, x.look.accent]),
    [['f', 'forest', '#ff0000']]
  );
  assert.equal(list[0].text, undefined, 'the window gets no file text');
  await g.apply('f');
  assert.equal(applied, file);
  await assert.rejects(() => g.apply('bad'));
  const before = asked.length;
  await g.list();
  assert.equal(asked.length, before, 'kept for an hour');
});

test('community themes: no source answers → a clear error', async () => {
  const g = new ThemeGallery({ publicFetch: async () => response(500) }, { sources: ['https://a/'] });
  await assert.rejects(() => g.list(), /темы сообщества/);
});
