'use strict';
const { t } = require('../../ui/i18n.js');
// Installs, updates and repairs Epic games without the Epic launcher (see
// ../epic-download.cjs). A job downloads every needed chunk once (several at a
// time), writes it into the files, checks the files and registers the game
// where the Epic launcher keeps its installs, so both Nexus and the Epic
// launcher see it. Jobs can be paused and continue after a restart of Nexus.

const { friendlyError } = require('../errors.cjs');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { dialog } = require('electron');
const d = require('../epic-download.cjs');
const { readChunkAsync } = require('../epic-saves.cjs');
const { HashPool } = require('./hash-pool.cjs');
const api = require('../epic-games-api.cjs');
const { waitReason, playingNow } = require('./download-rules.cjs');

const programData = () => process.env.ProgramData || 'C:\\ProgramData';
const epicManifestDir = () => path.join(programData(), 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
const launcherInstalledFile = () =>
  path.join(programData(), 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat');
// Parallel chunk downloads: 16 fill a fast line (measured on Epic's CDNs: 8 → 36 MB/s,
// 16 → 42 MB/s, 32 no faster).
const WORKERS = 16;
const TMP = '.nexus-new';
const gb = n => (n / 1024 ** 3).toFixed(1);

class Paused extends Error {}

// A few open files at once (a game can have tens of thousands). Workers that
// write into the same file share one handle (16 workers used to open a file up
// to 16 times and lose all handles but the last), and a handle is closed only
// when no worker is writing through it.
class FilePool {
  constructor(max = 48) {
    this.max = max;
    this.open = new Map(); // file → { handle: Promise<FileHandle>, users }, most recently used last
  }
  async write(file, data, offset, size, position) {
    let e = this.open.get(file);
    if (e) this.open.delete(file);
    else e = { handle: fsp.open(file, 'r+'), users: 0 };
    this.open.set(file, e);
    e.users++;
    try {
      const h = await e.handle;
      await h.write(data, offset, size, position);
    } catch (err) {
      if (this.open.get(file) === e) this.open.delete(file); // not reused after a failed open
      throw err;
    } finally {
      e.users--;
      await this.trim();
    }
  }
  async trim() {
    for (const [file, e] of this.open) {
      if (this.open.size <= this.max) return;
      if (e.users) continue;
      this.open.delete(file);
      await e.handle.then(h => h.close()).catch(() => {});
    }
  }
  async closeAll() {
    const all = [...this.open.values()];
    this.open.clear();
    await Promise.all(all.map(e => e.handle.then(h => h.close()).catch(() => {})));
  }
}

// Runs fn over the items, `n` at a time; after a failure no new item starts.
async function eachLimit(items, n, fn) {
  let next = 0;
  let failed = false;
  const run = async () => {
    while (!failed && next < items.length) {
      try {
        await fn(items[next++]);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(n, items.length) }, run));
  const bad = results.find(r => r.status === 'rejected');
  if (bad) throw bad.reason;
}

const hashPool = new HashPool();
async function fileSha1(file, size = Infinity) {
  // Small files in one read (a stream allocates 4 MiB for each).
  if (size <= 4 * 1024 * 1024)
    return Buffer.from(await crypto.subtle.digest('SHA-1', await fsp.readFile(file)));
  // Large ones on another core (see hash-pool.cjs).
  try {
    return await hashPool.sha1(file);
  } catch (e) {
    if (!e.noWorkers) throw e;
  }
  const hash = crypto.createHash('sha1');
  await new Promise((resolve, reject) =>
    fs
      .createReadStream(file, { highWaterMark: 4 * 1024 * 1024 })
      .on('data', b => hash.update(b))
      .on('end', resolve)
      .on('error', reject)
  );
  return hash.digest();
}

class EpicInstaller {
  constructor(ctx, { fetcher } = {}) {
    this.ctx = ctx;
    this.fetch = fetcher || ((u, o) => ctx.publicFetch(u, o));
    this.injectedFetch = !!fetcher;
    this.jobs = new Map(); // gameId → job
    this.updates = new Map(); // gameId → new build version
    this.prepared = new Map(); // gameId → what the install window showed
    this.dlcCache = new Map(); // account id → { at, records }
    this.moves = new Map(); // gameId → { title, done, total } while a game is moved
    // A game closed: downloads that waited for it go on.
    ctx.gameEvents?.on?.('stop', () => setTimeout(() => this.next(), 2000).unref?.());
    ctx.gameEvents?.on?.('start', () => this.publish?.());
  }
  get saved() {
    return (this.ctx.settings.epicJobs ||= {});
  }
  save() {
    this.ctx.storage.saveSettings();
  }
  // Interrupted jobs come back paused after a restart.
  init() {
    for (const [gameId, s] of Object.entries(this.saved))
      if (s?.appId && s.installDir)
        this.jobs.set(gameId, { ...s, gameId, state: 'paused', done: s.done || 0 });
  }
  // ---- for the window ------------------------------------------------------------
  progress() {
    const out = {};
    for (const [id, j] of this.jobs) {
      const speed = j.state === 'downloading' ? this.speed(j) : 0;
      const left = Math.max(0, (j.total || 0) - (j.done || 0));
      out[id] = {
        state: j.state,
        provider: 'epic',
        nexus: true,
        kind: j.kind,
        title: j.title,
        dlc: j.dlc || undefined,
        done: j.done || 0,
        total: j.total || undefined,
        installSize: j.installSize || undefined,
        percent: j.total ? Math.min(99, Math.floor(((j.done || 0) / j.total) * 100)) : undefined,
        speed: speed || undefined,
        // Writing to disk (uncompressed), for the graph of the downloads page.
        diskSpeed: j.state === 'downloading' ? Math.round(this.speed(j, 'written')) || undefined : undefined,
        eta: speed > 0 ? Math.round(left / speed) : undefined,
        error: j.error || undefined,
        wait: j.state === 'scheduled' ? this.waitingFor() : undefined,
        // Place in the queue (1 = next).
        queue:
          j.state === 'queued' || j.state === 'scheduled'
            ? [...this.jobs.values()]
                .filter(x => x.state === 'queued' || x.state === 'scheduled')
                .sort((a, b) => (a.queuedAt || 0) - (b.queuedAt || 0))
                .indexOf(j) + 1
            : undefined,
      };
    }
    for (const [id, m] of this.moves)
      out[id] = {
        state: 'moving',
        provider: 'epic',
        nexus: true,
        title: m.title,
        done: m.done,
        total: m.total,
        percent: m.total ? Math.min(99, Math.floor((m.done / m.total) * 100)) : undefined,
      };
    return out;
  }
  speed(j, field = 'bytes') {
    const s = j.samples || [];
    if (s.length < 2) return 0;
    const [a, b] = [s[0], s[s.length - 1]];
    return b.t > a.t ? Math.max(0, (((b[field] || 0) - (a[field] || 0)) / (b.t - a.t)) * 1000) : 0;
  }
  sample(j) {
    const now = Date.now();
    (j.samples ||= []).push({ t: now, bytes: j.done, written: j.written || 0 });
    while (j.samples.length > 2 && now - j.samples[0].t > 10000) j.samples.shift();
  }
  updatesMap() {
    return Object.fromEntries(this.updates);
  }
  publish() {
    this.ctx.hub?.publish();
  }
  // ---- what to install -------------------------------------------------------------
  game(gameId) {
    const g = (this.ctx.library.games || []).find(x => x.id === gameId);
    if (!g) throw Error(t('Игра не найдена'));
    return g;
  }
  ownedOffer(g) {
    const o = g.offers.find(
      x => x.provider === 'epic' && x.namespace && x.itemId && (x.owned || x.installed)
    );
    if (!o) throw Error(t('Для загрузки нужна игра из библиотеки аккаунта Epic'));
    return o;
  }
  account(offer) {
    const list = this.ctx.accounts.connected('epic');
    const a =
      list.find(x => x.id === offer.accountId) ||
      list.find(x => (offer.accountIds || []).includes(x.id)) ||
      list[0];
    if (!a) throw Error(t('Войдите в аккаунт Epic Games в «Аккаунтах»'));
    return a;
  }
  async token(accountId) {
    return this.ctx.accounts.tokens.accessToken(accountId);
  }
  async assets(token, offer) {
    const r = await this.fetch(d.assetsUrl(offer), {
      headers: { Authorization: `bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(20000),
    });
    if (r.status === 403 || r.status === 404) throw Error(t('Epic не выдал файлы: игры нет в этом аккаунте'));
    if (!r.ok) throw Error(`Epic: HTTP ${r.status}`);
    return d.parseAssets(await r.json());
  }
  async manifest(assets) {
    let last;
    for (const m of assets.manifests) {
      try {
        const r = await this.fetch(m.url, { signal: AbortSignal.timeout(60000) });
        if (!r.ok) throw Error(`HTTP ${r.status}`);
        const bytes = Buffer.from(await r.arrayBuffer());
        return { bytes, manifest: d.parseManifest(bytes) };
      } catch (e) {
        last = e;
      }
    }
    throw Error(t('Манифест игры не загрузился: {0}', [last?.message || t('нет ответа')]));
  }
  async catalogInfo(token, offer) {
    try {
      const item = await api.catalogItem(this.fetch, token, offer.namespace, offer.itemId);
      const attr = name => item?.customAttributes?.[name]?.value;
      return {
        folder: attr('FolderName'),
        ownershipToken: String(attr('OwnershipToken')).toLowerCase() === 'true',
        canRunOffline: String(attr('CanRunOffline')).toLowerCase() !== 'false',
        thirdParty: attr('ThirdPartyManagedApp') || attr('partnerLinkType') || '',
        title: item?.title,
      };
    } catch {
      return {};
    }
  }
  // Default place for Epic games: next to the games already installed, else <system drive>\Epic Games.
  defaultRoot() {
    if (this.ctx.settings.epicInstallRoot) return this.ctx.settings.epicInstallRoot;
    const installed = (this.ctx.library.games || [])
      .flatMap(g => g.offers)
      .find(o => o.provider === 'epic' && o.installLocation);
    if (installed && !/\\Program Files( \(x86\))?\\/i.test(installed.installLocation))
      return path.dirname(installed.installLocation);
    return path.join((process.env.SystemDrive || 'C:') + '\\', 'Epic Games');
  }
  async folderProblem(root, need) {
    if (!path.isAbsolute(root) || /["%]/.test(root)) return t('Выберите обычную папку на диске.');
    if (/^\\\\/.test(root)) return t('Сетевые папки не подходят: выберите папку на диске этого ПК.');
    if (/\\(Windows|Program Files( \(x86\))?)(\\|$)/i.test(root))
      return t(
        'В Program Files и Windows Nexus писать не может без прав администратора — выберите другую папку, например D:\\Games.'
      );
    try {
      const st = await fsp.statfs(path.parse(root).root);
      const free = st.bavail * st.bsize;
      if (free < need + 512 * 1024 ** 2)
        return t('На диске {0} свободно {1} ГБ, а игре нужно {2} ГБ.', [
          path.parse(root).root,
          gb(free),
          gb(need),
        ]);
      await fsp.mkdir(root, { recursive: true });
      const probe = path.join(root, `.nexus-write-test-${process.pid}`);
      await fsp.writeFile(probe, '');
      await fsp.rm(probe, { force: true });
    } catch (e) {
      return e.code === 'EPERM' || e.code === 'EACCES'
        ? t('Нет прав на запись в эту папку — выберите другую.')
        : t('Эта папка недоступна.');
    }
    return '';
  }
  // ---- install / update / repair -----------------------------------------------------
  // Returns { how: 'started' | 'client' | 'canceled' }.
  async install(gameId) {
    const g = this.game(gameId);
    if (this.jobs.get(gameId) && this.jobs.get(gameId).state !== 'paused')
      throw Error(t('Игра уже загружается'));
    if (this.jobs.get(gameId)) return this.resume(gameId);
    const offer = this.ownedOffer(g);
    if (offer.installed) throw Error(t('Игра уже установлена'));
    const account = this.account(offer);
    const token = await this.token(account.id);
    const [assets, info] = await Promise.all([this.assets(token, offer), this.catalogInfo(token, offer)]);
    if (info.thirdParty)
      this.ctx.log.info(
        'epic-install',
        `${offer.appId}: third-party ${info.thirdParty} (its launcher will be needed to play)`
      );
    const { manifest } = await this.manifest(assets);
    const p = d.plan(manifest);
    const title = g.name || info.title || offer.appId;
    let root = this.defaultRoot();
    for (;;) {
      const folder = path.join(root, d.folderName(title, info.folder));
      const { response } = await dialog.showMessageBox(this.ctx.mainWindow?.() || null, {
        type: 'question',
        buttons: [t('Установить'), t('Выбрать папку…'), t('Через Epic Games Launcher'), t('Отмена')],
        defaultId: 0,
        cancelId: 3,
        title: t('Установка игры'),
        message: t('Установить «{0}»?', [title]),
        detail: `${t('Скачать: {0} ГБ · на диске: {1} ГБ\nПапка: {2}\n\nNexus скачает игру с серверов Epic сам, без Epic Games Launcher. Загрузку можно поставить на паузу на странице «Загрузки».', [gb(p.downloadSize), gb(p.installSize), folder])}${info.thirdParty ? '\n\n' + t('Эта игра работает через лаунчер издателя (EA, Ubisoft и т. п.): для игры понадобится он.') : ''}`,
      });
      if (response === 3) return { how: 'canceled' };
      if (response === 2) return { how: 'client' };
      if (response === 1) {
        const r = await dialog.showOpenDialog(this.ctx.mainWindow?.() || null, {
          title: t('Папка для игр Epic'),
          defaultPath: root,
          properties: ['openDirectory', 'createDirectory'],
        });
        if (!r.canceled && r.filePaths[0]) root = r.filePaths[0];
        continue;
      }
      const problem = await this.folderProblem(root, p.installSize);
      if (problem) {
        await dialog.showMessageBox(this.ctx.mainWindow?.() || null, {
          type: 'warning',
          title: t('Эта папка не подходит'),
          message: problem,
        });
        continue;
      }
      if (
        fs.existsSync(folder) &&
        (await fsp.readdir(folder)).length &&
        !fs.existsSync(path.join(folder, '.egstore'))
      ) {
        const { response: r2 } = await dialog.showMessageBox(this.ctx.mainWindow?.() || null, {
          type: 'warning',
          buttons: [t('Установить сюда'), t('Выбрать другую папку')],
          defaultId: 1,
          cancelId: 1,
          message: t('Папка {0} не пустая', [folder]),
          detail: t('Файлы игры с такими же именами будут перезаписаны.'),
        });
        if (r2 !== 0) continue;
      }
      this.ctx.settings.epicInstallRoot = root;
      return this.begin(gameId, {
        kind: 'install',
        appId: offer.appId,
        namespace: offer.namespace,
        itemId: offer.itemId,
        accountId: account.id,
        title,
        installDir: folder,
        ownershipToken: !!info.ownershipToken,
        canRunOffline: info.canRunOffline !== false,
      });
    }
  }
  // ---- the install window in Nexus -------------------------------------------------
  async freeBytes(dir) {
    try {
      const st = await fsp.statfs(path.parse(dir).root);
      return st.bavail * st.bsize;
    } catch {
      return 0;
    }
  }
  // Sizes, folder, optional parts (languages, …) and the DLC of the account.
  async options(gameId) {
    const g = this.game(gameId);
    if (this.jobs.has(gameId)) throw Error(t('Игра уже в загрузках'));
    const offer = this.ownedOffer(g);
    if (offer.installed) throw Error(t('Игра уже установлена'));
    const account = this.account(offer);
    const token = await this.token(account.id);
    const [assets, info] = await Promise.all([this.assets(token, offer), this.catalogInfo(token, offer)]);
    const { manifest } = await this.manifest(assets);
    const all = d.plan(manifest);
    const base = d.plan(manifest, d.selectFiles(manifest, []));
    const dlcs = await this.ownedDlcs(token, account, offer).catch(e => {
      this.ctx.log.debug?.('epic-install', `dlc list: ${e.message}`);
      return [];
    });
    const title = g.name || info.title || offer.appId;
    const root = this.defaultRoot();
    this.prepared.set(gameId, { at: Date.now(), offer, account, info, title, manifest, dlcs });
    return {
      title,
      root,
      folderName: d.folderName(title, info.folder),
      free: await this.freeBytes(root),
      downloadSize: all.downloadSize,
      installSize: all.installSize,
      baseSize: base.installSize,
      components: d.components(manifest).map(c => ({ tag: c.tag, label: c.label, size: c.size })),
      dlcs: dlcs.map(x => ({ appId: x.appId, title: x.title, installed: x.installed })),
      thirdParty: !!info.thirdParty,
    };
  }
  async chooseRoot(current) {
    const r = await dialog.showOpenDialog(this.ctx.mainWindow?.() || null, {
      title: t('Папка для игр Epic'),
      defaultPath: current || this.defaultRoot(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    return { root: r.filePaths[0], free: await this.freeBytes(r.filePaths[0]) };
  }
  async start(gameId, { root, tags = null, dlcs = [] } = {}) {
    const prep = this.prepared.get(gameId);
    if (!prep || Date.now() - prep.at > 30 * 60000) throw Error(t('Откройте окно установки ещё раз'));
    if (this.jobs.has(gameId)) throw Error(t('Игра уже в загрузках'));
    const known = new Set(d.components(prep.manifest).map(c => c.tag));
    if (tags !== null && (!Array.isArray(tags) || tags.some(t => !known.has(t))))
      throw Error(t('Неизвестный компонент игры'));
    const wanted = (Array.isArray(dlcs) ? dlcs : []).map(String);
    const dlcList = prep.dlcs.filter(x => wanted.includes(x.appId) && !x.installed);
    if (dlcList.length !== new Set(wanted).size) throw Error(t('Это дополнение недоступно'));
    const files = d.selectFiles(prep.manifest, tags);
    const need = d.plan(prep.manifest, files).installSize;
    const dir = String(root || '');
    const problem = await this.folderProblem(dir, need);
    if (problem) throw Error(problem);
    const folder = path.join(dir, d.folderName(prep.title, prep.info.folder));
    if (
      fs.existsSync(folder) &&
      (await fsp.readdir(folder)).length &&
      !fs.existsSync(path.join(folder, '.egstore'))
    )
      throw Error(t('Папка {0} уже занята другими файлами — выберите другую', [folder]));
    this.ctx.settings.epicInstallRoot = dir;
    this.prepared.delete(gameId);
    const r = this.begin(gameId, {
      kind: 'install',
      appId: prep.offer.appId,
      namespace: prep.offer.namespace,
      itemId: prep.offer.itemId,
      accountId: prep.account.id,
      title: prep.title,
      installDir: folder,
      tags: tags === null ? null : [...tags],
      ownershipToken: !!prep.info.ownershipToken,
      canRunOffline: prep.info.canRunOffline !== false,
    });
    for (const x of dlcList) this.beginDlc(gameId, prep.offer, prep.account, prep.title, folder, x);
    return r;
  }
  // ---- a game that is already on disk (after reinstalling Windows, a copy, …) -----------
  // The folder is checked against the manifest; it is registered like an install,
  // and missing or damaged files are downloaded by a repair job.
  async importFolder(gameId, dirArg) {
    const g = this.game(gameId);
    if (this.jobs.has(gameId)) throw Error(t('Игра уже в загрузках'));
    const offer = this.ownedOffer(g);
    if (offer.installed) throw Error(t('Игра уже установлена'));
    let dir = dirArg;
    if (!dir) {
      const r = await dialog.showOpenDialog(this.ctx.mainWindow?.() || null, {
        title: t('Папка с игрой «{0}»', [g.name]),
        defaultPath: this.defaultRoot(),
        properties: ['openDirectory'],
      });
      if (r.canceled || !r.filePaths[0]) return { how: 'canceled' };
      dir = r.filePaths[0];
    }
    if (!path.isAbsolute(dir) || !fs.existsSync(dir)) throw Error(t('Папка не найдена'));
    const account = this.account(offer);
    const token = await this.token(account.id);
    const [assets, info] = await Promise.all([this.assets(token, offer), this.catalogInfo(token, offer)]);
    const { bytes, manifest } = await this.manifest(assets);
    // Untagged files decide: a folder of this game has (almost) all of them.
    const required = manifest.files.filter(f => !(f.installTags || []).length && !f.symlinkTarget);
    let present = 0,
      wrong = 0;
    for (const f of required) {
      try {
        const st = await fsp.stat(d.safeTarget(dir, f.filename));
        if (st.size === f.size) present++;
        else wrong++;
      } catch {
        wrong++;
      }
    }
    if (!required.length || present / required.length < 0.5)
      throw Error(
        t('В папке {0} нет файлов «{1}» (найдено {2} из {3}). Выберите папку самой игры.', [
          dir,
          g.name,
          present,
          required.length,
        ])
      );
    const title = g.name || info.title || offer.appId;
    const job = {
      gameId,
      kind: 'install',
      appId: offer.appId,
      namespace: offer.namespace,
      itemId: offer.itemId,
      accountId: account.id,
      title,
      installDir: dir,
      ownershipToken: !!info.ownershipToken,
      canRunOffline: info.canRunOffline !== false,
    };
    await this.register(job, assets, manifest, bytes, {});
    await this.ctx.library.scanLocal().catch(e => this.ctx.log.warn('scan', e.message));
    this.ctx.log.info('epic-install', `${offer.appId}: imported from ${dir} (${present}/${required.length})`);
    if (wrong) {
      // The registered game is checked file by file; damaged and missing ones are downloaded.
      await this.repair(gameId).catch(e => this.ctx.toast?.(`«${title}»: ${e.message}`));
      return { how: 'imported', missing: wrong };
    }
    return { how: 'imported', missing: 0 };
  }
  // ---- moving an installed game to another folder or drive ----------------------------
  async move(gameId, targetRoot) {
    const g = this.game(gameId);
    const offer = g.offers.find(o => o.provider === 'epic' && o.installed);
    if (!offer?.installLocation || !offer.manifestFile) throw Error(t('Игра не установлена'));
    if (this.jobs.has(gameId) || this.moves.has(gameId))
      throw Error(t('С игрой уже идёт загрузка или перенос'));
    if (this.ctx.running?.isRunning(gameId)) throw Error(t('Сначала закройте игру'));
    let rootDir = targetRoot;
    if (!rootDir) {
      const r = await dialog.showOpenDialog(this.ctx.mainWindow?.() || null, {
        title: t('Куда перенести «{0}»', [g.name]),
        defaultPath: path.dirname(offer.installLocation),
        properties: ['openDirectory', 'createDirectory'],
      });
      if (r.canceled || !r.filePaths[0]) return { how: 'canceled' };
      rootDir = r.filePaths[0];
    }
    const from = path.resolve(offer.installLocation);
    const to = path.join(path.resolve(rootDir), path.basename(from));
    if (to.toLowerCase() === from.toLowerCase()) throw Error(t('Игра уже в этой папке'));
    if ((to.toLowerCase() + path.sep).startsWith(from.toLowerCase() + path.sep))
      throw Error(t('Нельзя перенести игру внутрь её же папки'));
    if (fs.existsSync(to)) throw Error(t('Папка {0} уже существует', [to]));
    const size = await require('../core.cjs').folderBytes(from);
    const problem = await this.folderProblem(rootDir, size);
    if (problem) throw Error(problem);
    const m = { title: g.name, done: 0, total: size };
    this.moves.set(gameId, m);
    this.publish();
    this.moveFiles(gameId, offer, from, to, m)
      .then(() => {
        this.ctx.toast?.(t('«{0}» перенесена в {1}', [g.name, to]));
        this.notify(t('«{0}» перенесена', [g.name]), to, gameId);
      })
      .catch(e => {
        this.ctx.log.warn('epic-install', `move ${offer.appId}: ${e.message}`);
        this.ctx.toast?.(t('«{0}» не перенесена: {1}', [g.name, e.message]));
      })
      .finally(async () => {
        this.moves.delete(gameId);
        await this.ctx.library.scanLocal().catch(() => {});
        this.publish();
      });
    return { how: 'moving', to };
  }
  async moveFiles(gameId, offer, from, to, m) {
    await fsp.mkdir(path.dirname(to), { recursive: true });
    let moved = false;
    try {
      // Same drive: one rename, instantly.
      await fsp.rename(from, to);
      moved = true;
      m.done = m.total;
    } catch (e) {
      if (e.code !== 'EXDEV' && e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
    }
    if (!moved) {
      // Another drive: copied file by file (the progress moves), then the old folder is removed.
      let tick = 0;
      const copy = async (src, dst) => {
        await fsp.mkdir(dst, { recursive: true });
        for (const e of await fsp.readdir(src, { withFileTypes: true })) {
          const a = path.join(src, e.name),
            b = path.join(dst, e.name);
          if (e.isDirectory()) await copy(a, b);
          else if (e.isFile()) {
            await fsp.copyFile(a, b);
            m.done += (await fsp.stat(b)).size;
            if (++tick % 50 === 0) this.publish();
          }
        }
      };
      try {
        await copy(from, to);
      } catch (e) {
        await fsp.rm(to, { recursive: true, force: true }).catch(() => {});
        throw e;
      }
    }
    // The records follow the folder (the game's and its DLC's).
    await this.relocate(offer, from, to);
    if (!moved) await fsp.rm(from, { recursive: true, force: true });
  }
  async relocate(offer, from, to) {
    const swap = p => {
      const s = String(p || '');
      return s.toLowerCase().startsWith(from.toLowerCase()) ? to + s.slice(from.length) : s;
    };
    const dir = path.dirname(offer.manifestFile);
    for (const n of await fsp.readdir(dir).catch(() => [])) {
      if (!n.endsWith('.item')) continue;
      const file = path.join(dir, n);
      let v;
      try {
        v = JSON.parse(await fsp.readFile(file, 'utf8'));
      } catch {
        continue;
      }
      if (v.AppName !== offer.appId && v.MainGameAppName !== offer.appId) continue;
      for (const k of ['InstallLocation', 'ManifestLocation', 'StagingLocation']) if (v[k]) v[k] = swap(v[k]);
      await fsp.writeFile(file, JSON.stringify(v, null, '\t'));
    }
    const dat = launcherInstalledFile();
    try {
      const json = JSON.parse(await fsp.readFile(dat, 'utf8'));
      if (Array.isArray(json.InstallationList)) {
        for (const x of json.InstallationList) if (x?.AppName === offer.appId) x.InstallLocation = to;
        const tmp = dat + '.nexus.tmp';
        await fsp.writeFile(tmp, JSON.stringify(json, null, '\t'));
        await fsp.rename(tmp, dat);
      }
    } catch {}
  }
  // DLC with their own files (the account's library lists them with the main game).
  async ownedDlcs(token, account, offer) {
    let cache = this.dlcCache.get(account.id);
    if (!cache || Date.now() - cache.at > 10 * 60000) {
      const records = [];
      let cursor = null;
      for (let page = 0; page < 50; page++) {
        const u = new URL('https://library-service.live.use1a.on.epicgames.com/library/api/public/items');
        u.search = new URLSearchParams({ includeMetadata: 'true', ...(cursor ? { cursor } : {}) });
        const r = await this.fetch(u.href, {
          headers: { Authorization: `bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) throw Error(`HTTP ${r.status}`);
        const j = await r.json();
        records.push(...(j.records || []));
        cursor = j.responseMetadata?.nextCursor;
        if (!cursor) break;
      }
      cache = { at: Date.now(), records };
      this.dlcCache.set(account.id, cache);
    }
    const installed = await this.installedApps();
    return cache.records
      .filter(r => r?.appName && r.metadata?.mainGameItem?.id === offer.itemId && r.appName !== offer.appId)
      .map(r => ({
        appId: String(r.appName),
        namespace: String(r.namespace || offer.namespace),
        itemId: String(r.catalogItemId || ''),
        title: String(r.metadata?.title || r.appName).slice(0, 120),
        installed: installed.has(r.appName),
      }))
      .filter(x => x.itemId);
  }
  // AppNames with an install record (games and DLC).
  async installedApps() {
    const out = new Set();
    for (const dir of [epicManifestDir(), this.ctx.storage.file('epic-manifests')]) {
      for (const n of await fsp.readdir(dir).catch(() => [])) {
        if (!n.endsWith('.item')) continue;
        try {
          const v = JSON.parse(await fsp.readFile(path.join(dir, n), 'utf8'));
          if (v.AppName && !v.bIsIncompleteInstall) out.add(v.AppName);
        } catch {}
      }
    }
    return out;
  }
  // DLC of an installed game: the list for its page, and installing one.
  async dlcs(gameId) {
    const g = this.game(gameId);
    const inst = g.offers.find(o => o.provider === 'epic' && o.installed);
    const offer = this.ownedOffer(g);
    const account = this.account(offer);
    const list = await this.ownedDlcs(await this.token(account.id), account, offer);
    return list.map(x => ({
      appId: x.appId,
      title: x.title,
      installed: x.installed,
      downloading: this.jobs.has(`${gameId}#${x.appId}`),
      canInstall: !!inst?.installLocation,
    }));
  }
  async installDlc(gameId, appId) {
    const g = this.game(gameId);
    const inst = g.offers.find(o => o.provider === 'epic' && o.installed);
    if (!inst?.installLocation) throw Error(t('Сначала установите игру'));
    const offer = this.ownedOffer(g);
    const account = this.account(offer);
    const list = await this.ownedDlcs(await this.token(account.id), account, offer);
    const x = list.find(y => y.appId === String(appId));
    if (!x) throw Error(t('Это дополнение не найдено в аккаунте'));
    if (x.installed) throw Error(t('Дополнение уже установлено'));
    this.beginDlc(gameId, offer, account, g.name, inst.installLocation, x);
    return { how: 'started' };
  }
  beginDlc(gameId, offer, account, gameTitle, folder, x) {
    const key = `${gameId}#${x.appId}`;
    if (this.jobs.has(key)) return;
    this.begin(key, {
      kind: 'install',
      dlc: true,
      mainGameId: gameId,
      mainAppId: offer.appId,
      mainNamespace: offer.namespace,
      mainItemId: offer.itemId,
      appId: x.appId,
      namespace: x.namespace,
      itemId: x.itemId,
      accountId: account.id,
      title: `${gameTitle}: ${x.title}`,
      installDir: folder,
    });
  }
  // Update to the current build: only new and changed files are downloaded.
  async update(gameId) {
    const g = this.game(gameId);
    const offer = g.offers.find(o => o.provider === 'epic' && o.installed);
    if (!offer) throw Error(t('Игра не установлена'));
    if (this.ctx.running?.isRunning(gameId)) throw Error(t('Сначала закройте игру'));
    if (this.jobs.has(gameId)) return this.resume(gameId);
    const owned = this.ownedOffer(g);
    const tagsOf = async () => {
      try {
        const v = JSON.parse(await fsp.readFile(offer.manifestFile, 'utf8'));
        return Array.isArray(v.InstallTags) && v.InstallTags.length ? v.InstallTags.map(String) : null;
      } catch {
        return null;
      }
    };
    return this.begin(gameId, {
      tags: await tagsOf(),
      kind: 'update',
      appId: offer.appId,
      namespace: offer.namespace || owned.namespace,
      itemId: offer.itemId || owned.itemId,
      accountId: this.account(owned).id,
      title: g.name,
      installDir: offer.installLocation,
      itemFile: offer.manifestFile,
    });
  }
  // Check the files and download the damaged ones again.
  async repair(gameId) {
    const g = this.game(gameId);
    const offer = g.offers.find(o => o.provider === 'epic' && o.installed);
    if (!offer?.installLocation) throw Error(t('Игра не установлена'));
    if (this.ctx.running?.isRunning(gameId)) throw Error(t('Сначала закройте игру'));
    if (this.jobs.has(gameId)) throw Error(t('С игрой уже идёт загрузка'));
    const owned = this.ownedOffer(g);
    return this.begin(gameId, {
      kind: 'repair',
      appId: offer.appId,
      namespace: offer.namespace || owned.namespace,
      itemId: offer.itemId || owned.itemId,
      accountId: this.account(owned).id,
      title: g.name,
      installDir: offer.installLocation,
      itemFile: offer.manifestFile,
    });
  }
  begin(gameId, spec) {
    const job = { ...spec, gameId, state: 'downloading', done: 0, total: 0 };
    this.jobs.set(gameId, job);
    this.saved[gameId] = spec;
    this.save();
    this.launch(job);
    return { how: 'started' };
  }
  resume(gameId) {
    const job = this.jobs.get(gameId);
    if (!job) throw Error(t('Загрузка не найдена'));
    if (job.state !== 'paused' && job.state !== 'error') return { how: 'started' };
    job.state = 'downloading';
    job.error = '';
    job.pause = false;
    this.launch(job);
    return { how: 'started' };
  }
  pause(gameId) {
    const job = this.jobs.get(gameId);
    if (!job) throw Error(t('Загрузка не найдена'));
    if (job.running) job.pause = true;
    else {
      job.state = 'paused';
      delete job.queuedAt;
    }
    this.publish();
    this.next();
    return true;
  }
  // "▲ Первой": the job is the next one to download.
  first(gameId) {
    const job = this.jobs.get(gameId);
    if (!job) throw Error(t('Загрузка не найдена'));
    const waiting = [...this.jobs.values()].filter(j => j.queuedAt);
    job.queuedAt = Math.min(Date.now(), ...waiting.map(j => j.queuedAt)) - 1;
    if (job.state === 'paused' || job.state === 'error') this.resume(gameId);
    this.publish();
    return true;
  }
  // "Загрузить сейчас": this job ignores the download schedule.
  now(gameId) {
    const job = this.jobs.get(gameId);
    if (!job) throw Error(t('Загрузка не найдена'));
    job.ignoreSchedule = true;
    if (job.state === 'paused' || job.state === 'error') return this.resume(gameId);
    if (!job.running) this.launch(job);
    return { how: 'started' };
  }
  // ---- queue and schedule -------------------------------------------------------------
  // Downloads may run only in the hours the user chose (e.g. at night).
  // While a game runs they wait too, if the user asked so («Не скачивать во время игры»).
  allowedNow(job, date = new Date()) {
    if (job?.ignoreSchedule) return true;
    return !waitReason(this.ctx.settings, { playing: playingNow(this.ctx), date });
  }
  // Why the waiting jobs wait (shown on their rows).
  waitingFor() {
    return waitReason(this.ctx.settings, { playing: playingNow(this.ctx) }) || 'hours';
  }
  // The next waiting job starts when nothing downloads (and the schedule allows it).
  next() {
    if ([...this.jobs.values()].some(j => j.running)) return;
    const waiting = [...this.jobs.values()]
      .filter(j => j.state === 'queued' || j.state === 'scheduled')
      .sort((a, b) => (a.queuedAt || 0) - (b.queuedAt || 0));
    const job = waiting.find(j => this.allowedNow(j));
    if (job) this.launch(job);
    else if (waiting.length) this.armSchedule();
  }
  armSchedule() {
    if (this.scheduleTimer) return;
    this.scheduleTimer = setInterval(() => {
      if (![...this.jobs.values()].some(j => j.state === 'scheduled' || j.state === 'queued')) {
        clearInterval(this.scheduleTimer);
        this.scheduleTimer = null;
        return;
      }
      this.next();
    }, 60000);
    this.scheduleTimer.unref?.();
  }
  async cancel(gameId) {
    const job = this.jobs.get(gameId);
    if (!job) throw Error(t('Загрузка не найдена'));
    const { response } = await dialog.showMessageBox(this.ctx.mainWindow?.() || null, {
      type: 'warning',
      buttons: [t('Отменить загрузку'), t('Продолжить')],
      defaultId: 1,
      cancelId: 1,
      message: t('Отменить {0} «{1}»?', [
        job.kind === 'install' ? t('установку') : job.kind === 'update' ? t('обновление') : t('проверку'),
        job.title,
      ]),
      detail:
        job.kind === 'install'
          ? t('Скачанные файлы будут удалены из {0}.', [job.installDir])
          : t('Установленная версия игры останется как была.'),
    });
    if (response !== 0) return false;
    job.pause = true;
    job.canceled = true;
    await job.running?.catch(() => {});
    this.jobs.delete(gameId);
    delete this.saved[gameId];
    this.save();
    if (job.kind === 'install')
      await fsp.rm(job.installDir, { recursive: true, force: true }).catch(() => {});
    else await this.removeTemp(job).catch(() => {});
    this.publish();
    return true;
  }
  launch(job) {
    // One download at a time: the others wait in the queue (or for the schedule).
    const active = [...this.jobs.values()].some(j => j !== job && j.running);
    if (active || !this.allowedNow(job)) {
      job.state = active ? 'queued' : 'scheduled';
      job.queuedAt ??= Date.now();
      this.publish();
      if (!active) this.armSchedule();
      return;
    }
    delete job.queuedAt;
    job.state = 'downloading';
    this.publish();
    job.running = this.run(job)
      .catch(e => {
        if (e instanceof Paused) {
          // The user's pause, or the end of the allowed hours.
          if (!job.canceled) {
            job.state = job.pause ? 'paused' : 'scheduled';
            if (job.state === 'scheduled') job.queuedAt ??= Date.now();
          }
          return;
        }
        job.state = 'error';
        job.error = friendlyError(e);
        this.ctx.log.warn('epic-install', `${job.appId}: ${e.message}`);
        this.ctx.toast?.(`«${job.title}»: ${job.error}`);
        this.notify(t('Загрузка «{0}» остановилась', [job.title]), job.error, job.gameId);
      })
      .finally(() => {
        job.running = null;
        job.pause = false;
        this.publish();
        this.next();
      });
  }
  // A Windows notification (setting "Уведомлять о загрузках").
  notify(title, body, gameId) {
    if (this.ctx.settings.downloadNotify === false) return;
    try {
      this.ctx.store?.notify?.(title, body, () => gameId && this.ctx.showGame?.(gameId));
    } catch {}
  }
  // Waits so that downloads stay under the user's limit (KB/s; 0 = no limit).
  async throttle(bytes) {
    const limit = Number(this.ctx.settings.downloadLimit) * 1024;
    if (!(limit > 0)) return;
    const now = Date.now();
    this.nextSlot = Math.max(this.nextSlot || 0, now) + (bytes / limit) * 1000;
    const wait = this.nextSlot - now - 1000; // up to one second of burst
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
  }
  // ---- the job ---------------------------------------------------------------------
  stateFile(job) {
    return path.join(
      job.installDir,
      '.egstore',
      job.dlc ? `nexus-download-${job.appId}.json` : 'nexus-download.json'
    );
  }
  async readState(job) {
    try {
      return JSON.parse(await fsp.readFile(this.stateFile(job), 'utf8'));
    } catch {
      return null;
    }
  }
  // One write at a time per file, each through its own temporary file: two saves
  // that overlapped (16 workers, the final save) renamed the same .tmp and the
  // second one failed with ENOENT at the very end of a download.
  writeState(job, data) {
    const file = this.stateFile(job);
    const chains = (this.stateWrites ||= new Map());
    const run = (chains.get(file) || Promise.resolve())
      .catch(() => {})
      .then(async () => {
        await fsp.mkdir(path.dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.${(this.stateSeq = (this.stateSeq || 0) + 1)}.tmp`;
        try {
          await fsp.writeFile(tmp, JSON.stringify(data));
          await fsp.rename(tmp, file);
        } catch (e) {
          await fsp.rm(tmp, { force: true }).catch(() => {});
          throw e;
        }
      });
    chains.set(file, run);
    run.finally(() => chains.get(file) === run && chains.delete(file)).catch(() => {});
    return run;
  }
  async oldManifest(job) {
    const item = job.itemFile ? JSON.parse(await fsp.readFile(job.itemFile, 'utf8').catch(() => '{}')) : {};
    const dir = item.ManifestLocation || path.join(job.installDir, '.egstore');
    const names = (await fsp.readdir(dir).catch(() => [])).filter(n => n.endsWith('.manifest'));
    const pick =
      names.find(n => n.toUpperCase() === `${String(item.InstallationGuid || '').toUpperCase()}.MANIFEST`) ||
      names[0];
    if (!pick) return { item, manifest: null };
    return { item, manifest: d.parseManifest(await fsp.readFile(path.join(dir, pick))) };
  }
  async run(job) {
    if (this.ctx.running?.isRunning(job.mainGameId || job.gameId)) throw Error(t('Сначала закройте игру'));
    const token = await this.token(job.accountId);
    const assets = await this.assets(token, job);
    const { bytes, manifest } = await this.manifest(assets);
    job.buildVersion = assets.buildVersion;
    let files = null; // all
    let removed = [];
    let old = { item: {}, manifest: null };
    // Only the chosen optional parts (languages, …); null = everything.
    const tags = Array.isArray(job.tags) ? job.tags : null;
    const chosen = d.selectFiles(manifest, tags);
    if (job.kind === 'install') files = chosen;
    else if (job.kind === 'update') {
      old = await this.oldManifest(job);
      const diff = d.diff(old.manifest, manifest);
      const keep = chosen && new Set(chosen);
      files = keep ? diff.changed.filter(f => keep.has(f)) : diff.changed;
      removed = diff.removed;
    } else if (job.kind === 'repair') {
      old = await this.oldManifest(job);
      job.state = 'verifying';
      this.publish();
      files = await this.badFiles(job, manifest, chosen, false);
    }
    const temp = job.kind !== 'install';
    for (let attempt = 0; ; attempt++) {
      const p = d.plan(manifest, files);
      job.total = p.downloadSize;
      job.installSize = p.installSize;
      const st = await this.readState(job);
      const done = new Set(
        st && st.build === assets.buildVersion && st.kind === job.kind && attempt === 0 ? st.done : []
      );
      job.done = p.chunks.filter(c => done.has(c.key)).reduce((n, c) => n + (c.chunk.fileSize || 0), 0);
      job.state = 'downloading';
      this.publish();
      await this.prepareFiles(job, p.files, temp);
      await this.download(job, assets, p, done, temp);
      job.state = 'verifying';
      this.publish();
      const bad = await this.badFiles(
        job,
        manifest,
        p.files.map(f => f.filename),
        temp
      );
      if (!bad.length) break;
      if (attempt >= 1)
        throw Error(t('после повторной загрузки не сходятся файлы: {0}', [bad.slice(0, 3).join(', ')]));
      files = bad;
      await this.writeState(job, { build: assets.buildVersion, kind: job.kind, done: [] });
    }
    job.state = 'installing';
    this.publish();
    if (temp) await this.commitTemp(job, manifest, files, removed);
    await this.register(job, assets, manifest, bytes, old.item);
    await fsp.rm(this.stateFile(job), { force: true });
    this.jobs.delete(job.gameId);
    delete this.saved[job.gameId];
    this.updates.delete(job.gameId);
    this.save();
    await this.ctx.library.scanLocal().catch(e => this.ctx.log.warn('scan', e.message));
    this.ctx.log.info('epic-install', `${job.appId}: ${job.kind} ${assets.buildVersion} done`);
    this.ctx.toast?.(
      job.kind === 'install'
        ? t('«{0}» установлена — можно играть.', [job.title])
        : job.kind === 'update'
          ? t('«{0}» обновлена.', [job.title])
          : t('Файлы «{0}» проверены и исправлены.', [job.title])
    );
    this.notify(
      job.kind === 'install'
        ? t('«{0}» установлена', [job.title])
        : job.kind === 'update'
          ? t('«{0}» обновлена', [job.title])
          : t('«{0}» проверена', [job.title]),
      job.kind === 'install'
        ? t('Можно играть — нажмите, чтобы открыть игру в Nexus.')
        : t('Игра готова к запуску.'),
      job.gameId
    );
    if (job.kind === 'install') await this.offerPrereqs(job, manifest).catch(() => {});
  }
  // Every file is created at its full size before the download. Games with tens of
  // thousands of files spent long seconds here one file at a time (each creation
  // also goes past the antivirus), so 8 files are prepared at once and every
  // folder is made once.
  async prepareFiles(job, files, temp) {
    let n = 0;
    const dirs = new Map();
    const mkdir = dir => {
      if (!dirs.has(dir)) dirs.set(dir, fsp.mkdir(dir, { recursive: true }));
      return dirs.get(dir);
    };
    await eachLimit(files, 8, async f => {
      if (job.pause) throw new Paused();
      const target = d.safeTarget(job.installDir, f.filename) + (temp ? TMP : '');
      await mkdir(path.dirname(target));
      const h = await fsp.open(target, fs.constants.O_RDWR | fs.constants.O_CREAT);
      try {
        if ((await h.stat()).size !== f.size) await h.truncate(f.size);
      } finally {
        await h.close();
      }
      if (++n % 500 === 0) this.publish();
    });
    if (job.pause) throw new Paused();
  }
  // Epic lists several CDNs; their speed differs a lot by region. Each one has a
  // running score (ms per KiB, failures count as slow) and the best is tried first.
  cdnOrder(assets) {
    const score = (this.cdnScores ||= new Map());
    return assets.manifests
      .map((m, i) => ({ base: m.base, s: score.get(m.base) ?? i * 0.01 }))
      .sort((a, b) => a.s - b.s)
      .map(x => x.base);
  }
  rate(base, msPerKb) {
    const score = (this.cdnScores ||= new Map());
    const old = score.get(base);
    score.set(base, old === undefined ? msPerKb : old * 0.8 + msPerKb * 0.2);
  }
  // Chunks go through Node's own HTTP client: Chromium's (session.fetch) is about 8×
  // slower for many parallel 1 MiB downloads (Styx 2 from Epic's CDNs: 4.5 MB/s with
  // Chromium, 36 MB/s with Node, same 8 workers). Node does not use the system proxy:
  // when it cannot reach the CDNs at all, the chunks go through Chromium again.
  chunkFetch(url, options) {
    if (this.injectedFetch || this.nodeBlocked) return this.fetch(url, options);
    return fetch(url, options).then(
      r => {
        this.nodeWorks = true;
        return r;
      },
      e => {
        // A network failure (TypeError), not a timeout: no route without the proxy.
        if (!this.nodeWorks && e?.name === 'TypeError' && (this.nodeFails = (this.nodeFails || 0) + 1) >= 3) {
          this.nodeBlocked = true;
          this.ctx.log?.warn('epic-install', 'CDN unreachable without the system proxy: chunks via Chromium');
        }
        throw e;
      }
    );
  }
  async fetchChunk(assets, c) {
    let last;
    for (let i = 0; i < assets.manifests.length * 2; i++) {
      const order = this.cdnOrder(assets);
      const base = order[i % order.length];
      const t0 = Date.now();
      try {
        const r = await this.chunkFetch(`${base}/${c.chunk.path}`, { signal: AbortSignal.timeout(60000) });
        if (!r.ok) throw Error(`HTTP ${r.status}`);
        const raw = Buffer.from(await r.arrayBuffer());
        this.rate(base, (Date.now() - t0) / Math.max(1, raw.length / 1024));
        await this.throttle(raw.length);
        // Unpacking and SHA-1 run in the thread pool, not in the main process.
        const { data } = await readChunkAsync(raw);
        if (c.chunk.sha && !Buffer.from(await crypto.subtle.digest('SHA-1', data)).equals(c.chunk.sha))
          throw Error(t('повреждённая часть'));
        return data;
      } catch (e) {
        last = e;
        this.rate(base, 1000);
        await new Promise(r => setTimeout(r, 300 * (i + 1)));
      }
    }
    throw Error(t('часть {0} не скачалась ({1})', [c.key, last?.message]));
  }
  async download(job, assets, p, done, temp) {
    const queue = p.chunks.filter(c => !done.has(c.key));
    const pool = new FilePool();
    let saveAt = Date.now();
    const persist = () =>
      this.writeState(job, { build: assets.buildVersion, kind: job.kind, done: [...done] });
    try {
      // The first failure stops every worker (they would keep downloading otherwise).
      let abort = null;
      const worker = async () => {
        for (let c = queue.shift(); c && !abort; c = queue.shift()) {
          if (job.pause || !this.allowedNow(job)) throw (abort = new Paused());
          let data;
          try {
            data = await this.fetchChunk(assets, c);
          } catch (e) {
            throw (abort = e);
          }
          for (const t of c.targets) {
            const file = d.safeTarget(job.installDir, t.file) + (temp ? TMP : '');
            await pool.write(file, data, t.chunkOffset, t.size, t.fileOffset);
            job.written = (job.written || 0) + t.size;
          }
          done.add(c.key);
          job.done += c.chunk.fileSize || 0;
          this.sample(job);
          if (Date.now() - saveAt > 5000) {
            saveAt = Date.now();
            // Only where to continue after a pause: a failed save (antivirus, a
            // full disk for a moment) costs a few chunks later, not the download.
            await persist().catch(e =>
              this.ctx.log?.warn('epic-install', `progress not saved: ${e.message}`)
            );
            this.publish();
          }
        }
      };
      const results = await Promise.allSettled(Array.from({ length: WORKERS }, worker));
      const failed = results.find(r => r.status === 'rejected');
      if (failed) throw abort || failed.reason;
    } finally {
      await pool.closeAll();
      await persist().catch(() => {});
    }
  }
  // Files whose SHA-1 differs from the manifest (all files when `names` is null).
  // Large files are hashed on other cores, two at a time (read in 16 MiB pieces,
  // so a hard disk seeks rarely between them); small ones, where opening the file
  // costs more than reading it, 8 at a time.
  async badFiles(job, manifest, names, temp) {
    const wanted = names ? new Set(names) : null;
    const list = manifest.files.filter(f => (!wanted || wanted.has(f.filename)) && !f.symlinkTarget);
    const bad = new Set();
    let n = 0;
    const check = async f => {
      const file = d.safeTarget(job.installDir, f.filename) + (temp ? TMP : '');
      try {
        if ((await fsp.stat(file)).size !== f.size || !(await fileSha1(file, f.size)).equals(f.hash))
          bad.add(f.filename);
      } catch {
        bad.add(f.filename);
      }
      if (++n % 100 === 0) {
        if (job.pause) throw new Paused();
        this.publish();
      }
    };
    const BIG = 16 * 1024 * 1024;
    await eachLimit(
      list.filter(f => f.size >= BIG),
      2,
      check
    );
    await eachLimit(
      list.filter(f => f.size < BIG),
      8,
      check
    );
    return list.filter(f => bad.has(f.filename)).map(f => f.filename);
  }
  async commitTemp(job, manifest, files, removed) {
    const names = files || manifest.files.map(f => f.filename);
    for (const name of names) {
      const target = d.safeTarget(job.installDir, name);
      await fsp.rename(target + TMP, target);
    }
    for (const name of removed)
      await fsp.rm(d.safeTarget(job.installDir, name), { force: true }).catch(() => {});
  }
  async removeTemp(job) {
    const walk = async dir => {
      for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (e.name.endsWith(TMP)) await fsp.rm(p, { force: true });
      }
    };
    await walk(job.installDir);
    await fsp.rm(this.stateFile(job), { force: true });
  }
  // Where the Epic launcher (and Nexus) find installed games.
  async register(job, assets, manifest, bytes, oldItem = {}) {
    const installGuid = /^[0-9A-F]{32}$/i.test(oldItem.InstallationGuid || '')
      ? oldItem.InstallationGuid
      : crypto.randomBytes(16).toString('hex').toUpperCase();
    const egstore = path.join(job.installDir, '.egstore');
    await fsp.mkdir(egstore, { recursive: true });
    await fsp.writeFile(path.join(egstore, `${installGuid}.manifest`), bytes);
    await fsp.writeFile(
      path.join(egstore, `${installGuid}.mancpn`),
      JSON.stringify(
        { FormatVersion: 0, AppName: job.appId, CatalogItemId: job.itemId, CatalogNamespace: job.namespace },
        null,
        '\t'
      )
    );
    // An existing record keeps the launcher's own fields; the build data is replaced.
    const item = {
      ...oldItem,
      ...d.launcherItem({
        manifest,
        assets,
        offer: { appId: job.appId, namespace: job.namespace, itemId: job.itemId },
        title: job.title,
        installDir: job.installDir,
        installGuid,
        ownershipToken: job.ownershipToken ?? String(oldItem.OwnershipToken).toLowerCase() === 'true',
        canRunOffline: job.canRunOffline ?? oldItem.bCanRunOffline !== false,
        tags: Array.isArray(job.tags) ? job.tags : null,
      }),
      ...(Array.isArray(job.tags) ? { InstallTags: job.tags } : {}),
      // DLC: the record names its main game (the Epic launcher and Nexus list it under it).
      ...(job.dlc
        ? {
            MainGameAppName: job.mainAppId,
            MainGameCatalogNamespace: job.mainNamespace,
            MainGameCatalogItemId: job.mainItemId,
            bIsExecutable: false,
          }
        : {}),
    };
    const itemFile = job.itemFile || path.join(epicManifestDir(), `${installGuid}.item`);
    try {
      await fsp.mkdir(path.dirname(itemFile), { recursive: true });
      await fsp.writeFile(itemFile, JSON.stringify(item, null, '\t'));
    } catch (e) {
      // Without access to the Epic folder Nexus keeps the record in its own folder.
      const own = path.join(this.ctx.storage.file('epic-manifests'), `${installGuid}.item`);
      await fsp.mkdir(path.dirname(own), { recursive: true });
      await fsp.writeFile(own, JSON.stringify(item, null, '\t'));
      this.ctx.log.warn('epic-install', `item in Nexus folder (${e.code || e.message})`);
    }
    if (!job.dlc)
      await this.updateLauncherInstalled(job, assets).catch(e =>
        this.ctx.log.warn('epic-install', `dat: ${e.message}`)
      );
  }
  async updateLauncherInstalled(job, assets) {
    const file = launcherInstalledFile();
    let json = { InstallationList: [] };
    try {
      json = JSON.parse(await fsp.readFile(file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    const list = (Array.isArray(json.InstallationList) ? json.InstallationList : []).filter(
      x => x?.AppName !== job.appId
    );
    list.push({
      InstallLocation: job.installDir,
      NamespaceId: job.namespace,
      ItemId: job.itemId,
      ArtifactId: job.appId,
      AppVersion: assets.buildVersion,
      AppName: job.appId,
    });
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = file + '.nexus.tmp';
    await fsp.writeFile(tmp, JSON.stringify({ ...json, InstallationList: list }, null, '\t'));
    await fsp.rename(tmp, file);
  }
  // Components the game needs (Visual C++, DirectX…), as the Epic launcher runs them.
  async offerPrereqs(job, manifest) {
    const rel = manifest.meta.prereqPath;
    if (!rel) return;
    const exe = d.safeTarget(job.installDir, rel);
    if (!fs.existsSync(exe)) return;
    const { response } = await dialog.showMessageBox(this.ctx.mainWindow?.() || null, {
      type: 'question',
      buttons: [t('Установить'), t('Пропустить')],
      defaultId: 0,
      cancelId: 1,
      message: t('Установить компоненты для «{0}»?', [job.title]),
      detail: `${t('{0} — без них игра может не запуститься. Windows может попросить разрешение.', [manifest.meta.prereqName || t('Необходимые компоненты')])}`,
    });
    if (response !== 0) return;
    const child = spawn(exe, api.splitArgs(manifest.meta.prereqArgs || ''), {
      cwd: path.dirname(exe),
      detached: true,
      stdio: 'ignore',
      shell: false,
      windowsHide: false,
    });
    child.on('error', e => this.ctx.log.warn('epic-install', `prereq: ${e.message}`));
    child.unref();
  }
  // ---- updates ---------------------------------------------------------------------
  // Installed games whose build is older than the current one on Epic's servers.
  async checkUpdates() {
    const games = (this.ctx.library.games || []).filter(g =>
      g.offers.some(o => o.provider === 'epic' && o.installed && o.version)
    );
    for (const g of games) {
      if (this.jobs.has(g.id)) continue;
      const inst = g.offers.find(o => o.provider === 'epic' && o.installed);
      let owned;
      try {
        owned = this.ownedOffer(g);
        const token = await this.token(this.account(owned).id);
        const assets = await this.assets(token, {
          ...inst,
          namespace: inst.namespace || owned.namespace,
          itemId: inst.itemId || owned.itemId,
        });
        if (assets.buildVersion && assets.buildVersion !== inst.version)
          this.updates.set(g.id, assets.buildVersion);
        else this.updates.delete(g.id);
      } catch (e) {
        this.ctx.log.debug?.('epic-install', `update check ${inst.appId}: ${e.message}`);
      }
    }
    this.publish();
    // Like the Epic launcher: new builds are downloaded by themselves (in the queue and the schedule).
    if (this.ctx.settings.epicAutoUpdate !== false)
      for (const id of this.updates.keys())
        if (!this.jobs.has(id) && !this.ctx.running?.isRunning(id))
          await this.update(id).catch(e =>
            this.ctx.log.warn('epic-install', `auto-update ${id}: ${e.message}`)
          );
    return this.updatesMap();
  }
}

module.exports = { EpicInstaller, FilePool, fileSha1, Paused };
