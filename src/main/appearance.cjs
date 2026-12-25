'use strict';
const { t } = require('../../ui/i18n.js');
// «Внешний вид» on disk: the background picture of the window (userData/appearance/
// background.<ext>, shown through nexus-art://background/<stamp>) and theme files
// («Экспорт» / «Импорт», the format of ui/theme.js).

const fsp = require('node:fs/promises');
const path = require('node:path');
const theme = require('../../ui/theme.js');

const MAX_IMAGE = 15 * 1024 * 1024;
const MAX_THEME = 25 * 1024 * 1024;
const TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};
// The first bytes of each kind: a file named .png must really be a picture.
const MAGIC = {
  png: b => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  jpg: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  webp: b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
  gif: b => b.toString('latin1', 0, 4) === 'GIF8',
};
const kindOf = ext => (ext === 'jpeg' ? 'jpg' : ext);
function checkImage(bytes, ext) {
  const k = kindOf(ext);
  if (!MAGIC[k]) throw Error(t('Поддерживаются картинки PNG, JPG, WEBP и GIF'));
  if (bytes.length > MAX_IMAGE) throw Error(t('Картинка больше 15 МБ'));
  if (!MAGIC[k](bytes)) throw Error(t('Файл не похож на картинку'));
  return k;
}

class AppearanceService {
  constructor(ctx, { dir, dialog, fs = fsp } = {}) {
    this.ctx = ctx;
    this.dir = dir;
    this.dialog = dialog;
    this.fs = fs;
  }
  get settings() {
    return this.ctx.settings;
  }
  async imageFile() {
    const names = await this.fs.readdir(this.dir).catch(() => []);
    const name = names.find(n => /^background\.(png|jpg|webp|gif)$/.test(n));
    return name ? path.join(this.dir, name) : null;
  }
  // The window's changes: one or more fields; the rest stays.
  update(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw Error(t('Некорректные настройки'));
    const old = this.settings.appearance;
    const next = { ...old, ...patch };
    if (patch.background) next.background = { ...old.background, ...patch.background };
    // The picture is set only by choosing a file (setImage), never by the window.
    next.background.image = old.background.image;
    if (next.background.kind === 'image' && !old.background.image) next.background.kind = 'none';
    this.settings.appearance = theme.normalize(theme.keepCustom(old, next));
    this.ctx.storage.saveSettings();
    return this.settings.appearance;
  }
  reset() {
    const keep = {
      startPage: this.settings.appearance.startPage,
      hiddenNav: this.settings.appearance.hiddenNav,
    };
    this.settings.appearance = theme.normalize(keep);
    this.ctx.storage.saveSettings();
    return this.settings.appearance;
  }
  async setImage(bytes, ext) {
    const k = checkImage(bytes, ext);
    await this.fs.mkdir(this.dir, { recursive: true });
    const old = await this.imageFile();
    if (old) await this.fs.rm(old, { force: true });
    await this.fs.writeFile(path.join(this.dir, 'background.' + k), bytes);
    const a = this.settings.appearance;
    a.background = { ...a.background, kind: 'image', image: Date.now() };
    this.ctx.storage.saveSettings();
    return a;
  }
  async pickImage(win) {
    const { canceled, filePaths } = await this.dialog.showOpenDialog(win, {
      title: t('Картинка для фона Nexus'),
      properties: ['openFile'],
      filters: [{ name: t('Картинки'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    });
    if (canceled || !filePaths?.[0]) return null;
    const file = filePaths[0];
    const stat = await this.fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_IMAGE) throw Error(t('Картинка больше 15 МБ'));
    return this.setImage(await this.fs.readFile(file), path.extname(file).slice(1).toLowerCase());
  }
  // nexus-art://background/<stamp> → the picture (404 without one).
  async serve() {
    const file = await this.imageFile();
    if (!file) return new Response('', { status: 404 });
    const type = TYPES[path.extname(file).slice(1)];
    return new Response(await this.fs.readFile(file), {
      headers: { 'content-type': type, 'cache-control': 'no-store' },
    });
  }
  async exportTheme(win) {
    const { canceled, filePath } = await this.dialog.showSaveDialog(win, {
      title: t('Сохранить оформление Nexus'),
      defaultPath: `nexus-${this.settings.appearance.theme}.nexustheme`,
      filters: [{ name: t('Оформление Nexus'), extensions: ['nexustheme'] }],
    });
    if (canceled || !filePath) return null;
    let image = '';
    const file = this.settings.appearance.background.kind === 'image' ? await this.imageFile() : null;
    if (file)
      image = `data:${TYPES[path.extname(file).slice(1)]};base64,${(await this.fs.readFile(file)).toString('base64')}`;
    const data = theme.exportData(this.settings.appearance, image);
    await this.fs.writeFile(filePath, JSON.stringify(data));
    return { file: path.basename(filePath) };
  }
  async importTheme(win) {
    const { canceled, filePaths } = await this.dialog.showOpenDialog(win, {
      title: t('Загрузить оформление Nexus'),
      properties: ['openFile'],
      filters: [{ name: t('Оформление Nexus'), extensions: ['nexustheme', 'json'] }],
    });
    if (canceled || !filePaths?.[0]) return null;
    const stat = await this.fs.stat(filePaths[0]);
    if (!stat.isFile() || stat.size > MAX_THEME) throw Error(t('Файл оформления слишком большой'));
    return this.applyThemeFile(await this.fs.readFile(filePaths[0], 'utf8'));
  }
  // The text of a theme file → the look applied (start page and menu stay as they are).
  async applyThemeFile(text) {
    let parsed;
    try {
      parsed = theme.importData(JSON.parse(text));
    } catch {
      throw Error(t('Это не файл оформления Nexus'));
    }
    const { look, image } = parsed;
    const a = this.settings.appearance;
    const next = { ...a, ...look, background: { ...look.background, image: a.background.image } };
    // A look of a built-in theme does not touch the user's own «Своя».
    this.settings.appearance = theme.normalize(
      look.theme === 'custom' ? next : theme.keepCustom(a, { ...next, custom: a.custom })
    );
    if (image) await this.setImage(Buffer.from(image.base64, 'base64'), image.ext);
    else this.ctx.storage.saveSettings();
    return this.settings.appearance;
  }
}

module.exports = { AppearanceService, checkImage, MAX_IMAGE };
