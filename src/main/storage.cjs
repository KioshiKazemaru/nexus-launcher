'use strict';
const { t } = require('../../ui/i18n.js');
// Persistent files in %APPDATA%\Nexus Launcher:
//   settings.json        — preferences, lists, price watches (plain JSON)
//   sessions.bin         — vault encrypted by the system (DPAPI / Keychain / Keyring):
//                          cookies, Epic refresh tokens, API keys
//   owned-library.json   — last account libraries per account
//   integrations.json    — cache of external ids / metadata
// Writes are atomic (temp file + rename), asynchronous and debounced; flushSync()
// is used on quit.

const fs = require('node:fs');
const theme = require('../../ui/theme.js');
const fsp = require('node:fs/promises');
const path = require('node:path');

const defaults = () => ({
  version: 2,
  remember: { steam: false, epic: false },
  // «Продолжить без аккаунта» in the sign-in window (main/welcome.cjs): it is not shown again.
  welcomeSkipped: false,
  // «Язык» (ui/i18n.js): 'system' follows the language of the system, or 'ru' / 'en'.
  language: 'system',
  steamSlots: [0],
  preferred: {},
  favorites: [],
  steamFavorites: {}, // Steam account id → its Steam favourites already in favorites (steam-favorites.cjs)
  wishlist: [],
  // Where each wishlist entry came from and what was removed in Nexus (main/store.cjs).
  wishlistFrom: {},
  wishlistDismissed: {},
  // The bell: notices and what was already announced (main/notices.cjs).
  notices: [],
  noticeKeys: {},
  notifyWishSales: true,
  recent: [],
  // «Итоги Nexus»: finished game sessions (see year-review.cjs).
  playLog: [],
  // Desktop shortcuts Nexus made: { game id: file name } (main/shortcuts.cjs).
  shortcuts: {},
  custom: [],
  // «Другие игры»: folders with games the user added, and found games they turned down.
  gameFolders: [],
  otherIgnored: [],
  // Friend and chat notifications as Windows notifications instead of the Nexus popup.
  nativeNotifications: false,
  // A desktop shortcut for a game installed through Nexus.
  shortcutOnInstall: true,
  steamRoot: '',
  autoStart: false,
  storeCountry: 'US',
  savedGames: {},
  priceWatches: [],
  libraryView: 'installed',
  links: [],
  splits: [],
  seenGiveaways: [],
  notifyGiveaways: true,
  autoUpdate: true,
  betaUpdates: false,
  hidden: [],
  privateGames: [], // friends do not see them (main/private-games.cjs)
  steamPrivate: {}, // Steam account id → its private app ids
  collections: [],
  customPlaytime: {},
  epicPartitions: {},
  purchaseAccount: {},
  knownAccounts: {},
  diagnostics: true,
  // Starting games: Epic without the Epic launcher (with cloud saves), Steam hidden in the tray.
  epicDirectLaunch: true,
  // Downloads of Epic games by Nexus itself (main/epic-install.cjs).
  nexusDownloads: true,
  epicJobs: {},
  epicInstallRoot: '',
  // Downloads: limit in KB/s (0 = none), allowed hours, auto-updates, notifications.
  downloadLimit: 0,
  downloadSchedule: { enabled: false, from: '01:00', to: '07:00' },
  epicAutoUpdate: true,
  downloadNotify: true,
  downloadPauseWhilePlaying: false,
  downloadSteam: false,
  epicCloudSaves: true,
  steamSilent: true,
  steamCloseAfter: true,
  epicSaveSync: {},
  keptSaves: {}, // gameId → when its saves were copied before removal (kept-saves.cjs)
  nexusPlaytime: {},
  clientInstallDirs: {}, // where the user installed Epic Games Launcher / Steam last time
  // Status and notifications (main/presence.cjs), tray, per-game launch options, overlay.
  myStatus: 'online',
  showPlaying: true,
  showDiscord: true, // the running game in Discord (main/discord.cjs)
  notifyFriendOnline: false,
  notifyFriendGame: true,
  // About whom: 'all' friends or only the 'selected' ones ("steam:<id>", "epic:<id>").
  notifyWho: 'all',
  notifyFriends: [],
  notifyAchievements: true,
  // «Активность друзей»: what is recorded and how many days it is kept.
  activityRecord: true,
  activityOnline: true,
  activityGame: true,
  activityStop: true,
  activityDays: 7,
  closeToTray: true,
  startHidden: false,
  launchOptions: {},
  overlay: true,
  overlayHotkey: 'Shift+Tab',
  overlayFps: false,
  overlaySteam: false,
  // «Внешний вид»: theme, accent, scale, background, font… (ui/theme.js).
  appearance: theme.normalize(),
  // The covers of the library grew from 140 to 180 px (see loadSettings).
  coversEnlarged: true,
});

class JsonFile {
  constructor(filename, delay = 400) {
    this.filename = filename;
    this.delay = delay;
    this.timer = null;
    this.data = null;
    this.writing = Promise.resolve();
  }
  readSync(fallback) {
    try {
      return JSON.parse(fs.readFileSync(this.filename, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') this.corrupt = true;
      return fallback;
    }
  }
  schedule(data) {
    this.data = data;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush().catch(() => {}), this.delay);
  }
  async flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.data === null) return;
    const text = typeof this.data === 'function' ? this.data() : JSON.stringify(this.data, null, 2);
    this.data = null;
    const tmp = this.filename + '.tmp';
    // A failed write (e.g. EPERM while an antivirus holds the file) must not
    // block every later write: the chain continues after a rejection.
    const write = this.writing
      .catch(() => {})
      .then(async () => {
        await fsp.writeFile(tmp, text, { mode: 0o600 });
        await fsp.rename(tmp, this.filename);
      });
    this.writing = write.catch(() => {});
    return write;
  }
  flushSync() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.data === null) return;
    const text = typeof this.data === 'function' ? this.data() : JSON.stringify(this.data, null, 2);
    this.data = null;
    // Own temp file: an asynchronous write may still be using ".tmp".
    const tmp = this.filename + '.sync.tmp';
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, this.filename);
  }
}

// Where secrets are kept on each system, for the messages when it is missing.
function noVault(platform = process.platform) {
  if (platform === 'linux')
    return t(
      'Хранилище паролей системы (GNOME Keyring или KWallet) не найдено — установите его и перезапустите Nexus.'
    );
  if (platform === 'darwin') return t('Связка ключей macOS недоступна.');
  return t('Защищённое хранилище Windows недоступно.');
}

class Storage {
  constructor(dir, safeStorage, platform = process.platform) {
    this.dir = dir;
    this.safeStorage = safeStorage;
    this.platform = platform;
    fs.mkdirSync(dir, { recursive: true });
    this.settingsFile = new JsonFile(path.join(dir, 'settings.json'));
    this.ownedFile = new JsonFile(path.join(dir, 'owned-library.json'), 1000);
    this.integrationsFile = new JsonFile(path.join(dir, 'integrations.json'), 2000);
    this.vaultFile = path.join(dir, 'sessions.bin');
    this.warning = '';
  }
  file(name) {
    return path.join(this.dir, name);
  }
  loadSettings() {
    const settings = defaults();
    const saved = this.settingsFile.readSync(null);
    if (this.settingsFile.corrupt) this.warning = t('Настройки повреждены; загружены значения по умолчанию.');
    if (saved && typeof saved === 'object') Object.assign(settings, saved);
    // Nexus was only in Russian before the «Язык» setting: it stays so after an update.
    if (saved && typeof saved === 'object' && !('language' in saved)) settings.language = 'ru';
    // Migrate v1 → v2 and repair partially written or hand-edited files: a
    // value of the wrong type (a list that is not an array, …) is reset.
    const kind = v => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
    for (const [k, v] of Object.entries(defaults())) if (kind(settings[k]) !== kind(v)) settings[k] = v;
    if (!Array.isArray(settings.steamSlots) || !settings.steamSlots.includes(0)) settings.steamSlots = [0];
    settings.appearance = theme.normalize(settings.appearance);
    // Once: the old default size of the covers becomes the new one; a size of the user stays.
    if (saved && typeof saved === 'object' && saved.coversEnlarged !== true) {
      if (settings.appearance.cover === 140) settings.appearance.cover = theme.DEFAULTS.cover;
      settings.coversEnlarged = true;
    }
    // A fresh install remembers sign-ins (the vault is encrypted by the system),
    // except where the system has no protected storage for it.
    if (!saved) {
      const remember = this.encryptionAvailable();
      settings.remember = { steam: remember, epic: remember };
    }
    settings.version = 2;
    this.settings = settings;
    return settings;
  }
  saveSettings() {
    this.settingsFile.schedule(() => JSON.stringify(this.settings, null, 2));
  }
  loadOwned() {
    return this.ownedFile.readSync({}) || {};
  }
  saveOwned(cache) {
    this.ownedFile.schedule(() => JSON.stringify(cache));
  }
  loadIntegrations() {
    return this.integrationsFile.readSync({}) || {};
  }
  saveIntegrations(cache) {
    this.integrationsFile.schedule(() => JSON.stringify(cache));
  }
  encryptionAvailable() {
    try {
      if (!this.safeStorage.isEncryptionAvailable()) return false;
      // Linux without GNOME Keyring / KWallet: Electron "encrypts" with a key built into
      // it (basic_text) — that is not protection, so nothing secret is saved then.
      if (this.platform === 'linux' && this.safeStorage.getSelectedStorageBackend?.() === 'basic_text')
        return false;
      return true;
    } catch {
      return false;
    }
  }
  loadVault() {
    try {
      if (!fs.existsSync(this.vaultFile)) return {};
      if (!this.encryptionAvailable()) throw Error('no encryption');
      return JSON.parse(this.safeStorage.decryptString(fs.readFileSync(this.vaultFile)));
    } catch {
      this.warning =
        this.platform === 'linux' && !this.encryptionAvailable()
          ? t('{0} Войдите снова — вход будет работать до закрытия Nexus.', [noVault('linux')])
          : t('Сохранённый вход не удалось восстановить. Войдите снова.');
      return {};
    }
  }
  // Vault writes are rare and must not be lost: synchronous and atomic.
  saveVault(vault) {
    const empty = !Object.values(vault).some(v => v && (typeof v !== 'object' || Object.keys(v).length));
    if (empty) {
      fs.rmSync(this.vaultFile, { force: true });
      return;
    }
    if (!this.encryptionAvailable())
      throw Error(t('{0} Сохранение входа и ключей отключено.', [noVault(this.platform)]));
    const tmp = this.vaultFile + '.tmp';
    fs.writeFileSync(tmp, this.safeStorage.encryptString(JSON.stringify(vault)), { mode: 0o600 });
    fs.renameSync(tmp, this.vaultFile);
  }
  async flush() {
    await Promise.all([this.settingsFile.flush(), this.ownedFile.flush(), this.integrationsFile.flush()]);
  }
  flushSync() {
    for (const f of [this.settingsFile, this.ownedFile, this.integrationsFile]) {
      try {
        f.flushSync();
      } catch {}
    }
  }
}

module.exports = { Storage, JsonFile, defaults, noVault };
