'use strict';
// Every text of the interface that needs a translation (ui/i18n.js):
//   t('…') and mark('…') in the windows' scripts and the main process,
//   plural(n, 'игра', 'игры', 'игр') → 'игра|игры|игр',
//   texts and title / placeholder / aria-label / alt of the static pages (ui/*.html).
// `node scripts/i18n-keys.cjs` lists the ones the English dictionary lacks (as JSON);
// test/i18n.test.cjs fails on them.
const fs = require('node:fs');
const path = require('node:path');
const espree = require('espree');

const root = path.join(__dirname, '..');
const CYR = /[А-Яа-яЁё]/;
// The same edges ui/i18n.js leaves around a text of a static page.
const EDGE =
  /^([\s·•|—–\p{So}\p{Sm}\p{Extended_Pictographic}️]*)([\s\S]*?)([\s·•|—–\p{So}\p{Sm}\p{Extended_Pictographic}️]*)$/u;

function files() {
  const list = [];
  const walk = dir => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'locales' && e.name !== 'assets') walk(rel);
      } else if (/\.(c?js|html)$/.test(e.name) && !['ui/demo.js', 'ui/i18n.js'].includes(rel)) list.push(rel);
    }
  };
  walk('ui');
  walk('src');
  return list;
}

function fromScript(source, add) {
  const ast = espree.parse(source, { ecmaVersion: 2024, sourceType: 'script', loc: true });
  const literal = n => (n?.type === 'Literal' && typeof n.value === 'string' ? n.value : null);
  (function walk(n) {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'CallExpression') {
      const c = n.callee;
      const name = c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' ? c.property?.name : '';
      const line = n.loc.start.line;
      if ((name === 't' || name === 'mark') && literal(n.arguments[0]) !== null)
        add(literal(n.arguments[0]), line);
      if (name === 'plural' && n.arguments.slice(1, 4).every(a => literal(a) !== null))
        add(n.arguments.slice(1, 4).map(literal).join('|'), line);
    }
    for (const k of Object.keys(n)) {
      if (k === 'loc') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === 'string') walk(v);
    }
  })(ast);
}

function fromPage(html, add) {
  const body = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, '');
  const decode = s =>
    s
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');
  const take = (text, line) => {
    const m = EDGE.exec(decode(text));
    if (m && m[2] && CYR.test(m[2])) add(m[2], line);
  };
  const lineAt = i => body.slice(0, i).split('\n').length;
  for (const m of body.matchAll(/>([^<]+)</g)) take(m[1], lineAt(m.index));
  for (const m of body.matchAll(/\s(?:title|placeholder|aria-label|alt)="([^"]*)"/g))
    take(m[1], lineAt(m.index));
}

// → Map(key → ['file:line', …])
function collect() {
  const keys = new Map();
  for (const rel of files()) {
    const source = fs.readFileSync(path.join(root, rel), 'utf8');
    const add = (key, line) => {
      if (!CYR.test(key)) return;
      if (!keys.has(key)) keys.set(key, []);
      keys.get(key).push(`${rel}:${line}`);
    };
    if (rel.endsWith('.html')) fromPage(source, add);
    else fromScript(source, add);
  }
  return keys;
}

function missing(dict = require('../ui/locales/en.js')) {
  return [...collect()].filter(([key]) => typeof dict[key] !== 'string');
}

module.exports = { collect, missing };

if (require.main === module) {
  const list = missing();
  const out = Object.fromEntries(list.map(([k, where]) => [k, where[0]]));
  process.stdout.write(JSON.stringify(out, null, 1) + '\n');
  process.stderr.write(`${list.length} missing of ${collect().size}\n`);
}
