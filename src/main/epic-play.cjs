'use strict';
const i18n = require('../../ui/i18n.js');
const { t } = i18n;
// Starts Epic games without the Epic Games Launcher, like Legendary/Heroic:
// the game gets a one-time login code of the connected account on its
// command line. Cloud saves are synchronised with Epic's own save storage
// before the game starts and after it exits, in the launcher's format, so
// they stay compatible with the official launcher on other PCs.
//
// Every local save is copied to %APPDATA%\Nexus Launcher\save-backups before
// it is replaced by a cloud save. If anything here fails, the caller falls
// back to the Epic launcher (play through com.epicgames.launcher://).

const system = require('../os.cjs');
const processes = require('./processes.cjs');
const fs = require('node:fs');
const launchOptions = require('../launch-options.cjs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { app, dialog } = require('electron');
const api = require('../epic-games-api.cjs');
const saves = require('../epic-saves.cjs');

const MAX_SAVE_BYTES = 512 * 1024 * 1024; // larger folders are not synchronised
const MAX_SAVE_FILES = 5000;
const KEEP_BACKUPS = 5;
// Whose saves lie in a save folder shared by every Epic account (one without {EpicId}:
// the game folder, AppData…): the Epic account id. Two people on one PC (one Windows
// user or two, with the game folder shared) must never get each other's saves — not in
// the game and not in their cloud. Not synchronised.
const OWNER_FILE = '.nexus-owner';
const EPIC_ID = /^[0-9a-f]{32}$/i;

class FallbackToLauncher extends Error {}

// The same save file as its copy, by content.
async function sameFile(a, b) {
  if (!a || a.size !== b.size) return false;
  const [x, y] = await Promise.all([fsp.readFile(a.full), fsp.readFile(b.full)]);
  return x.equals(y);
}
// The files that are the same in one of these copies (see stashes()).
async function filesIn(copies, files) {
  const out = new Set();
  for (const f of files)
    for (const s of copies)
      if (!out.has(f) && (await sameFile(s.files.get(f.path), f))) out.add(f);
  return out;
}
async function copySaves(files, folder) {
  for (const f of files) {
    const dest = path.join(folder, ...f.path.split('/'));
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(f.full, dest);
    await fsp.utimes(dest, new Date(f.mtime), new Date(f.mtime));
  }
}

class EpicPlayService {
  constructor(ctx) {
    this.ctx = ctx;
    this.running = new Map(); // appName → { started, exe }
    this.metaCache = new Map(); // namespace:item → { at, item }
  }
  settings() {
    return this.ctx.settings;
  }
  // Epic games are started directly only on Windows (see ../os.cjs).
  enabled() {
    return system.features().epicDirect && this.settings().epicDirectLaunch !== false;
  }
  // The connected Epic account that owns the game (or the first connected one).
  account(offer) {
    const list = this.ctx.accounts.connected('epic');
    return list.find(a => offer.accountIds?.includes(a.id)) || list[0] || null;
  }
  canStart(offer) {
    return !!(
      this.enabled() &&
      offer?.provider === 'epic' &&
      offer.installed &&
      offer.executable &&
      offer.installLocation &&
      offer.namespace &&
      offer.itemId
    );
  }
  // Full path of the game executable, never outside the install folder.
  executablePath(offer) {
    const root = path.resolve(offer.installLocation);
    const exe = path.resolve(root, String(offer.executable).replace(/^[\\/]+/, ''));
    if (
      !exe.toLowerCase().startsWith(root.toLowerCase() + path.sep) ||
      path.extname(exe).toLowerCase() !== '.exe'
    )
      throw new FallbackToLauncher(t('Некорректный исполняемый файл игры'));
    if (!fs.existsSync(exe)) throw new FallbackToLauncher(t('Файл игры не найден'));
    return exe;
  }
  async metadata(token, offer) {
    const key = `${offer.namespace}:${offer.itemId}`;
    const cached = this.metaCache.get(key);
    if (cached && Date.now() - cached.at < 3600000) return cached.item;
    const item = await api.catalogItem(this.ctx.publicFetch, token, offer.namespace, offer.itemId);
    this.metaCache.set(key, { at: Date.now(), item });
    return item;
  }

  // ---- launch ------------------------------------------------------------------

  // Returns { direct: true } when the game was started by Nexus. Throws
  // FallbackToLauncher when the Epic launcher has to start it instead.
  async play(offer, game) {
    if (!this.canStart(offer)) throw new FallbackToLauncher(t('Прямой запуск недоступен'));
    if (this.running.has(offer.appId))
      throw Object.assign(Error(t('Игра уже запущена')), { alreadyRunning: true });
    const exe = this.executablePath(offer);
    const account = this.account(offer);
    if (!account) throw new FallbackToLauncher(t('Аккаунт Epic не подключён в Nexus'));
    const online = this.ctx.online();
    let token = null,
      info = { canRunOffline: offer.canRunOffline !== false };
    if (online) {
      token = await this.ctx.accounts.tokens.accessToken(account.id);
      const item = await this.metadata(token, offer).catch(e => {
        this.ctx.log.warn('epic-play', `metadata: ${e.message}`);
        return null;
      });
      info = { ...api.launchInfo(item), canRunOffline: offer.canRunOffline !== false };
      if (info.thirdParty)
        throw new FallbackToLauncher(
          `${t('Игру запускает лаунчер {0}: Nexus передаёт её Epic Launcher', [info.thirdParty])}`
        );
    } else if (!info.canRunOffline) throw new FallbackToLauncher(t('Эта игра не запускается без сети'));

    // Saves first: a game must never start on an older save than the cloud has.
    let sync = null;
    if (online && info.cloudFolder && this.settings().epicCloudSaves !== false) {
      sync = { account, offer, info, folder: this.saveFolder(offer, account, info.cloudFolder) };
      if (sync.folder) {
        const proceed = await this.syncBefore(token, sync).catch(e => {
          sync.unchecked = true;
          this.ctx.log.warn('epic-saves', `${offer.appId}: ${e.message}`);
          this.ctx.toast?.(
            t('Облачные сохранения «{0}» не синхронизированы: {1}', [game?.name || offer.name, e.message])
          );
          return true;
        });
        if (proceed === false) return { direct: true, canceled: true };
      } else sync = null;
    }

    const loginCode = online ? await api.gameLoginCode(this.ctx.publicFetch, token) : '';
    let ovtPath = '';
    if (online && offer.ownershipToken) {
      const ovt = await api.ownershipToken(
        this.ctx.publicFetch,
        token,
        account.id,
        offer.namespace,
        offer.itemId
      );
      const dir = path.join(app.getPath('userData'), 'tmp');
      await fsp.mkdir(dir, { recursive: true });
      ovtPath = path.join(dir, `${offer.namespace}${offer.itemId}.ovt`);
      await fsp.writeFile(ovtPath, ovt, { mode: 0o600 });
    }
    const args = api.launchArgs({
      appName: offer.appId,
      namespace: offer.namespace,
      accountId: account.id,
      displayName: this.ctx.accounts.tokens.accounts.get(account.id)?.displayName || account.name || '',
      loginCode,
      ovtPath,
      launchCommand: offer.launchCommand,
      extraArgs: info.extraArgs,
    });
    // The user's "Параметры запуска" go after Epic's own arguments.
    args.push(...launchOptions.splitArgs(launchOptions.optionsFor(this.ctx.settings, game?.id)));
    const started = Date.now();
    await new Promise((resolve, reject) => {
      const child = spawn(exe, args, {
        cwd: path.dirname(exe),
        detached: true,
        stdio: 'ignore',
        shell: false,
      });
      child.once('error', e => reject(new FallbackToLauncher(t('Игра не запустилась: {0}', [e.message]))));
      child.once('spawn', () => {
        this.running.set(offer.appId, { started, exe });
        child.once('exit', () =>
          this.exited(offer, exe, started, sync).catch(e => this.ctx.log.warn('epic-play', e.message))
        );
        child.unref();
        resolve();
      });
    });
    // The login code is in the arguments: they are never logged.
    this.ctx.log.info('epic-play', `started ${offer.appId} without the Epic launcher`);
    return { direct: true };
  }
  // A game may restart itself as another process with the same executable:
  // the session ends when no process of that executable is left.
  async exited(offer, exe, started, sync) {
    const image = path.basename(exe);
    await this.sleep(4000);
    const deadline = started + 24 * 3600 * 1000;
    while (Date.now() < deadline && (await this.processRunning(image))) await this.sleep(15000);
    this.running.delete(offer.appId);
    this.addPlaytime(offer, started);
    if (sync) {
      try {
        const token = await this.ctx.accounts.tokens.accessToken(sync.account.id);
        await this.syncAfter(token, sync);
      } catch (e) {
        this.ctx.log.warn('epic-saves', `${offer.appId} upload: ${e.message}`);
        this.ctx.toast?.(
          t('Сохранения не загружены в облако Epic: {0}. Nexus попробует при следующем запуске.', [e.message])
        );
      }
    }
    this.ctx.library.scanLocal().catch(e => this.ctx.log.warn('scan', e.message));
  }
  // Epic records playtime only for its own launcher: Nexus keeps its own.
  addPlaytime(offer, started, now = Date.now()) {
    const key = `epic:${offer.appId}`;
    const s = this.settings();
    s.nexusPlaytime ||= {};
    const old = s.nexusPlaytime[key] || { minutes: 0 };
    s.nexusPlaytime[key] = {
      minutes: (old.minutes || 0) + Math.max(0, Math.round((now - started) / 60000)),
      lastPlayed: Math.floor(now / 1000),
    };
    this.ctx.storage.saveSettings();
  }
  sleep(ms) {
    return new Promise(r => setTimeout(r, ms).unref?.());
  }
  processRunning(image) {
    return processes.processRunning(image);
  }

  // ---- cloud saves ----------------------------------------------------------------

  saveFolder(offer, account, template) {
    const folder = saves.resolveSaveFolder(template, {
      installdir: offer.installLocation,
      epicid: account.id,
      appdata: process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'),
      userdir: app.getPath('documents'),
      userprofile: app.getPath('home'),
      usersavedgames: path.join(app.getPath('home'), 'Saved Games'),
    });
    return folder ? path.resolve(folder) : null;
  }
  async localFiles(sync) {
    const out = [];
    let bytes = 0;
    const walk = async (dir, base) => {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch (e) {
        if (e.code === 'ENOENT') return;
        throw e;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full, base);
        else if (e.isFile()) {
          const rel = path.relative(base, full).replace(/\\/g, '/');
          if (rel === OWNER_FILE) continue;
          const st = await fsp.stat(full);
          out.push({ path: rel, full, size: st.size, mtime: st.mtimeMs });
          bytes += st.size;
          if (out.length > MAX_SAVE_FILES || bytes > MAX_SAVE_BYTES)
            throw Error(t('Папка сохранений слишком большая для синхронизации'));
        }
      }
    };
    await walk(sync.folder, sync.folder);
    const keep = new Set(
      saves.filterSaveFiles(
        out.map(f => f.path),
        sync.info
      )
    );
    return out.filter(f => keep.has(f.path));
  }
  // The last sync of this game for this account (each account has its own cloud).
  // Before 0.17.2-beta.3 it was kept per game, without the account. That one is this
  // account's only when it names the newest save of this account's cloud (remote).
  state(sync, remote = null) {
    const all = this.settings().epicSaveSync || {};
    const old = all[sync.offer.appId];
    return (
      all[`${sync.account.id}:${sync.offer.appId}`] || (old?.manifest && old.manifest === remote ? old : null)
    );
  }
  setState(sync, value) {
    const s = this.settings();
    s.epicSaveSync ||= {};
    s.epicSaveSync[`${sync.account.id}:${sync.offer.appId}`] = { ...value, at: Date.now() };
    // This account's now: the old per-game record must not speak for another one.
    delete s.epicSaveSync[sync.offer.appId];
    this.ctx.storage.saveSettings();
  }
  // ---- whose saves are in the folder ----
  // A folder with the account id in its path belongs to that account alone.
  sharedFolder(sync) {
    return !sync.folder.toLowerCase().includes(String(sync.account.id).toLowerCase());
  }
  async folderOwner(sync) {
    try {
      const id = (await fsp.readFile(path.join(sync.folder, OWNER_FILE), 'utf8')).trim();
      return EPIC_ID.test(id) ? id.toLowerCase() : null;
    } catch {
      return null;
    }
  }
  async markOwner(sync) {
    if (!this.sharedFolder(sync) || !fs.existsSync(sync.folder)) return;
    await fsp
      .writeFile(path.join(sync.folder, OWNER_FILE), String(sync.account.id).toLowerCase())
      .catch(() => {});
  }
  // Could another Epic account have put saves here? Yes with two accounts in Nexus, and
  // in the game folder (other Windows users of this PC play from it too). People may also
  // take turns signing in: then this game was synced here for an account that is not
  // connected now, or by a Nexus that did not note the account (the old per-game record).
  othersPossible(sync) {
    if (this.ctx.accounts.connected('epic').length > 1) return true;
    const mine = `${sync.account.id}:${sync.offer.appId}`;
    if (
      Object.keys(this.settings().epicSaveSync || {}).some(
        k => k !== mine && (k === sync.offer.appId || k.endsWith(`:${sync.offer.appId}`))
      )
    )
      return true;
    if (!sync.offer.installLocation) return false;
    const dir = path.resolve(sync.offer.installLocation).toLowerCase();
    return `${path.resolve(sync.folder).toLowerCase()}${path.sep}`.startsWith(dir + path.sep);
  }
  // The saves in the folder may go to this account's cloud without a question.
  async surelyMine(sync) {
    if (!this.sharedFolder(sync)) return true;
    const owner = await this.folderOwner(sync);
    return owner ? owner === String(sync.account.id).toLowerCase() : !this.othersPossible(sync);
  }
  // The saves of another account (owner) in the shared folder: not for this player.
  async foreign(sync) {
    if (!this.sharedFolder(sync)) return null;
    const owner = await this.folderOwner(sync);
    return owner && owner !== String(sync.account.id).toLowerCase() ? owner : null;
  }
  stashDir(accountId, appId) {
    return path.join(
      app.getPath('userData'),
      'save-stash',
      String(accountId)
        .toLowerCase()
        .replace(/[^\w-]/g, '_'),
      appId.replace(/[^\w.-]/g, '_')
    );
  }
  // Copies of this game's saves kept for others: [{ name, files: Map path → file }].
  // name: an account id, or `not-<account>-<time>` — files that account said are not its own.
  async stashes(sync) {
    const root = path.join(app.getPath('userData'), 'save-stash');
    const names = await fsp.readdir(root).catch(() => []);
    const out = [];
    for (const name of names) {
      const files = await this.localFiles({ ...sync, folder: this.stashDir(name, sync.offer.appId) });
      if (files.length) out.push({ name, files: new Map(files.map(f => [f.path, f])) });
    }
    return out;
  }
  // Nexus never deletes saves from the game's folder, so another account's files may stay
  // there. Those the game has not changed since (same as the copy kept for their owner)
  // are not this account's: they do not count in decisions and never go to its cloud.
  async ownFiles(sync, local, accountId = sync.account.id) {
    if (!local.length || !this.sharedFolder(sync)) return local;
    const me = String(accountId).toLowerCase();
    const others = (await this.stashes(sync)).filter(
      s => s.name !== me && (!s.name.startsWith('not-') || s.name.startsWith(`not-${me}-`))
    );
    const theirs = await filesIn(others, local);
    return local.filter(f => !theirs.has(f));
  }
  // Keeps a copy of the saves for their owner (it gets them back when it plays here
  // again), next to the usual backup. The files themselves stay where they are.
  async keepFor(sync, local, owner) {
    await this.backup(sync, local);
    const files = await this.ownFiles(sync, local, owner);
    if (!files.length) return;
    const dir = this.stashDir(owner, sync.offer.appId);
    // The earlier copy goes only when the new one is complete.
    const fresh = `${dir}.new`;
    await fsp.rm(fresh, { recursive: true, force: true });
    await copySaves(files, fresh);
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.rename(fresh, dir);
    this.ctx.log.info(
      'epic-saves',
      `${sync.offer.appId}: ${files.length} files of another Epic account copied for it`
    );
  }
  // This account's own saves copied earlier (another account played here since).
  async restoreStash(sync) {
    const dir = this.stashDir(sync.account.id, sync.offer.appId);
    const stashed = await this.localFiles({ ...sync, folder: dir });
    if (!stashed.length) return false;
    await copySaves(stashed, sync.folder);
    this.ctx.log.info('epic-saves', `${sync.offer.appId}: ${stashed.length} own files back from the stash`);
    return true;
  }
  // No mark yet (saves from before this check, or put there by the Epic launcher):
  // asked once, when the local save would go to this account's cloud.
  async askOwner(sync) {
    const name =
      this.ctx.accounts.tokens?.accounts?.get(sync.account.id)?.displayName || sync.account.name || '';
    const { response } = await dialog.showMessageBox(this.ctx.mainWindow?.() || null, {
      type: 'question',
      buttons: [t('Это мои сохранения'), t('Это сохранения другого аккаунта'), t('Отменить запуск')],
      defaultId: 1,
      cancelId: 2,
      title: t('Облачные сохранения Epic'),
      message: t('Чьи сохранения «{0}» лежат на этом ПК?', [sync.offer.name]),
      detail: t(
        'В папке сохранений уже есть сохранения, и Nexus не знает, какого аккаунта Epic они: {0} или другого, который тоже играл на этом ПК.\n\nЕсли они другого аккаунта, Nexus сохранит их копию и возьмёт сохранения {0} из облака. Если в облаке пусто, файлы останутся на месте.',
        [name || t('этого аккаунта')]
      ),
    });
    return ['mine', 'foreign', 'cancel'][response] || 'cancel';
  }
  // Another account played here last: its saves are copied for it, ours come back over them.
  // Done before anything is asked from the network, so it also works without it.
  async takeOver(sync, local, owner) {
    const mine = String(sync.account.id).toLowerCase();
    if (owner && owner !== mine) await this.keepFor(sync, local, owner);
    else if (local.length) return local;
    const restored = await this.restoreStash(sync);
    // Nothing of ours on this PC: the game may go on from the other's files. What it
    // makes of them must not win over our cloud save by itself (the user is asked).
    if (!restored && local.length)
      this.setState(sync, { manifest: null, localTime: Math.max(...local.map(f => f.mtime)) });
    if (local.length || restored) await this.markOwner(sync);
    return restored ? this.localFiles(sync) : local;
  }
  // Nobody marked these files, or another account said they are not its own.
  async ownerUnknown(sync, own, owner) {
    if (!own.length || !this.sharedFolder(sync) || owner === String(sync.account.id).toLowerCase())
      return false;
    if (!owner) return this.othersPossible(sync);
    const disowned = (await this.stashes(sync)).filter(s => s.name.startsWith('not-'));
    return (await filesIn(disowned, own)).size > 0;
  }
  async syncBefore(token, sync) {
    const { offer, account } = sync;
    let local = await this.localFiles(sync);
    const shared = this.sharedFolder(sync);
    const owner = shared && local.length ? await this.folderOwner(sync) : null;
    if (shared) local = await this.takeOver(sync, local, owner);
    let own = await this.ownFiles(sync, local);
    const files = await api.cloudFiles(this.ctx.publicFetch, token, account.id, offer.appId);
    const remote = api.latestManifest(files);
    const time = () => Math.max(0, ...own.map(f => f.mtime));
    const decide = () =>
      saves.syncDecision({
        localTime: time(),
        remote: remote?.name || null,
        lastSync: this.state(sync, remote?.name),
      });
    let decision = decide();
    // The local save may be someone else's: before it goes to this account's cloud (or
    // wins over it), the user says whose it is.
    if ((decision === 'upload' || decision === 'conflict') && (await this.ownerUnknown(sync, own, owner))) {
      const whose = await this.askOwner(sync);
      if (whose === 'cancel') return false;
      if (whose === 'foreign') {
        await this.keepFor(sync, own, `not-${account.id}-${Date.now()}`);
        own = [];
        decision = decide();
      }
    }
    if (decision === 'conflict') decision = await this.askConflict(offer, time(), remote);
    if (decision === 'cancel') return false;
    if (decision === 'download') await this.download(sync, files, remote, local);
    else if (decision === 'upload') await this.upload(token, sync, own);
    else this.setState(sync, { manifest: remote?.name || null, localTime: time() });
    if (decision === 'none' && local.length)
      this.ctx.toast?.(
        t(
          'У этого аккаунта Epic ещё нет сохранений «{0}»: игра откроется на тех, что уже лежат на этом ПК.',
          [offer.name]
        )
      );
    await this.markOwner(sync);
    this.ctx.log.info('epic-saves', `${offer.appId}: before play — ${decision}`);
    return true;
  }
  async syncAfter(token, sync) {
    // The check before the game did not finish (network, Epic): whose the saves are and
    // what the cloud has is not known, so nothing is uploaded; the next start decides.
    if (sync.unchecked) {
      this.ctx.log.info(
        'epic-saves',
        `${sync.offer.appId}: after play — not checked before, left for the next start`
      );
      return;
    }
    // Saves of another account (it played while this game ran?): never into this cloud.
    if (await this.foreign(sync)) {
      this.ctx.log.warn(
        'epic-saves',
        `${sync.offer.appId}: after play — the folder is another account's, not uploaded`
      );
      return;
    }
    const local = await this.ownFiles(sync, await this.localFiles(sync));
    if (local.length) await this.markOwner(sync);
    const localTime = Math.max(0, ...local.map(f => f.mtime));
    const last = this.state(sync);
    if (!local.length || (last && localTime <= (last.localTime || 0) + 2000)) {
      this.ctx.log.info('epic-saves', `${sync.offer.appId}: after play — nothing changed`);
      return;
    }
    await this.upload(token, sync, local);
    this.ctx.log.info('epic-saves', `${sync.offer.appId}: after play — uploaded`);
    this.ctx.toast?.(t('Сохранения «{0}» загружены в облако Epic.', [sync.offer.name]));
  }
  async askConflict(offer, localTime, remote) {
    const fmt = t => (t ? new Date(t).toLocaleString(i18n.locale()) : '—');
    const { response } = await dialog.showMessageBox(this.ctx.mainWindow?.() || null, {
      type: 'question',
      buttons: [t('Взять из облака'), t('Оставить с этого ПК'), t('Отменить запуск')],
      defaultId: 0,
      cancelId: 2,
      title: t('Облачные сохранения Epic'),
      message: t('Сохранения «{0}» изменились и в облаке, и на этом ПК', [offer.name]),
      detail: `${t('В облаке: {0}\nНа этом ПК: {1}\n\nВерсия с ПК в любом случае будет скопирована в резервные копии Nexus.', [fmt(saves.manifestDate(remote?.name)), fmt(localTime)])}`,
    });
    return ['download', 'upload', 'cancel'][response] || 'cancel';
  }
  // Copies the current local save before it is replaced; keeps the latest few.
  async backup(sync, local) {
    if (!local.length) return null;
    const root = path.join(
      app.getPath('userData'),
      'save-backups',
      sync.offer.appId.replace(/[^\w.-]/g, '_')
    );
    const dir = path.join(root, new Date().toISOString().replace(/[:.]/g, '-'));
    for (const f of local) {
      const dest = path.join(dir, ...f.path.split('/'));
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.copyFile(f.full, dest);
    }
    const old = (await fsp.readdir(root)).sort().slice(0, -KEEP_BACKUPS);
    for (const name of old) await fsp.rm(path.join(root, name), { recursive: true, force: true });
    return dir;
  }
  async download(sync, files, remote, local) {
    const fetcher = this.ctx.publicFetch;
    const manifest = saves.readManifest(await api.downloadLink(fetcher, files[remote.path].readLink));
    const chunks = new Map();
    for (const c of manifest.chunks) {
      const entry = files[api.chunkRemotePath(remote.path, c.path)];
      if (!entry?.readLink) throw Error(t('В облаке не хватает части сохранения'));
      const chunk = saves.readChunk(await api.downloadLink(fetcher, entry.readLink));
      chunks.set(saves.guidKey(chunk.guid), chunk.data);
    }
    // Everything is checked (SHA-1 per file) before a single local file is touched.
    const unpacked = saves.unpackSave(manifest, chunks);
    const root = path.resolve(sync.folder);
    for (const f of unpacked) {
      const dest = path.resolve(root, ...f.path.split('/'));
      if (!dest.toLowerCase().startsWith(root.toLowerCase() + path.sep))
        throw Error(t('Некорректный путь в сохранении'));
    }
    const backup = await this.backup(sync, local);
    const when = saves.manifestDate(remote.name) || Date.now();
    for (const f of unpacked) {
      const dest = path.resolve(root, ...f.path.split('/'));
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, f.data);
      await fsp.utimes(dest, new Date(when), new Date(when));
    }
    this.setState(sync, { manifest: remote.name, localTime: when });
    this.ctx.log.info(
      'epic-saves',
      `${sync.offer.appId}: downloaded ${unpacked.length} files${backup ? ', local copy kept' : ''}`
    );
  }
  async upload(token, sync, local) {
    if (!local.length) return;
    const data = await Promise.all(
      local.map(async f => ({ path: f.path, data: await fsp.readFile(f.full) }))
    );
    const localTime = Math.max(...local.map(f => f.mtime));
    const { manifestPath, uploads } = saves.packSave(data, {
      appName: sync.offer.appId,
      accountId: sync.account.id,
      cloudFolder: sync.info.cloudFolder,
      date: new Date(localTime),
    });
    const links = await api.cloudUploadLinks(this.ctx.publicFetch, token, sync.account.id, sync.offer.appId, [
      ...uploads.keys(),
    ]);
    // Chunks first, the manifest last: a half-finished upload is never the newest save.
    const order = [...uploads.keys()].sort((a, b) => (a === manifestPath ? 1 : b === manifestPath ? -1 : 0));
    for (const p of order) {
      const link =
        links[p]?.writeLink || Object.entries(links).find(([k]) => k.endsWith('/' + p))?.[1]?.writeLink;
      if (!link) throw Error(t('Epic не выдал ссылку для части сохранения'));
      await api.uploadLink(this.ctx.publicFetch, link, uploads.get(p));
    }
    this.setState(sync, { manifest: manifestPath.split('/').pop(), localTime });
  }
  // "Синхронизировать сейчас" on the game page.
  async syncNow(offer) {
    const account = this.account(offer);
    if (!account) throw Error(t('Войдите в аккаунт Epic в Nexus'));
    const token = await this.ctx.accounts.tokens.accessToken(account.id);
    const info = api.launchInfo(await this.metadata(token, offer));
    if (!info.cloudFolder) return { supported: false };
    const folder = this.saveFolder(offer, account, info.cloudFolder);
    if (!folder) return { supported: false };
    await this.syncBefore(token, { account, offer, info, folder });
    return { supported: true, folder };
  }
}

module.exports = { EpicPlayService, FallbackToLauncher };
