'use strict';
const { t, mark } = require('../../ui/i18n.js');
// The official clients (Epic Games Launcher, Steam) that install games and
// open store links. When a client is missing — or Windows still has a link
// to a client that was deleted — Nexus offers to install it: the official
// installer is downloaded from the store's own servers, its digital
// signature is checked (Epic Games / Valve), it is installed (Windows asks
// for administrator rights) and the original action continues: the client
// opens, asks to sign in and then installs or starts the chosen game.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { app, dialog, shell } = require('electron');

const system = require('../os.cjs');

const run = promisify(execFile);

const CLIENTS = {
  epic: {
    name: 'Epic Games Launcher',
    protocol: 'com.epicgames.launcher',
    url: 'https://launcher-public-service-prod06.ol.epicgames.com/launcher/api/installer/download/EpicGamesLauncherInstaller.msi',
    hosts: ['launcher-public-service-prod06.ol.epicgames.com', 'epicgames-download1.akamaized.net'],
    file: 'EpicGamesLauncherInstaller.msi',
    signer: /Epic Games/i,
    signerName: 'Epic Games',
    size: mark('≈250 МБ'),
    site: 'https://store.epicgames.com/download',
    // The folder that holds "Launcher\…" (C:\Program Files (x86)\Epic Games by default).
    defaultDir: () => path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Epic Games'),
    // Install folder of an existing (or deleted) launcher from its program path.
    rootOf: exe => (/\\Launcher\\/i.test(exe) ? exe.slice(0, exe.search(/\\Launcher\\/i)) : ''),
    needBytes: 2 * 1024 ** 3,
    // msiexec installs the MSI into INSTALLDIR; "passive" shows only a progress bar.
    install: (file, dir) => ({
      exe: 'msiexec.exe',
      args: `/i "${file}" INSTALLDIR="${dir}" /passive /norestart`,
    }),
  },
  steam: {
    name: 'Steam',
    protocol: 'steam',
    url: 'https://cdn.akamai.steamstatic.com/client/installer/SteamSetup.exe',
    hosts: ['cdn.akamai.steamstatic.com'],
    file: 'SteamSetup.exe',
    signer: /Valve/i,
    signerName: 'Valve',
    size: mark('≈2 МБ (сам Steam загрузится после установки)'),
    site: 'https://store.steampowered.com/about/',
    defaultDir: () => path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam'),
    rootOf: exe => path.dirname(exe),
    needBytes: 1 * 1024 ** 3,
    // NSIS: /D= must be the last argument and is never quoted, even with spaces.
    install: (file, dir) => ({ exe: file, args: `/S /D=${dir}` }),
  },
};
const OK_EXIT = new Set([0, 1641, 3010]); // 1641/3010: installed, restart requested

// "C:\path\app.exe" %1 → C:\path\app.exe
function commandExecutable(command) {
  const s = String(command || '').trim();
  const m = s.startsWith('"') ? /^"([^"]+)"/.exec(s) : /^(\S+)/.exec(s);
  return m ? m[1] : '';
}
// Default value of a registry key from `reg query` output (any Windows language).
function regDefault(stdout) {
  const line = String(stdout)
    .split(/\r?\n/)
    .find(l => /\sREG_(EXPAND_)?SZ\s/.test(l));
  return line ? line.replace(/^.*?\sREG_(EXPAND_)?SZ\s+/, '').trim() : '';
}

class ClientInstaller {
  constructor(ctx) {
    this.ctx = ctx;
    this.busy = new Map(); // provider → promise of a running installation
  }
  // Program the link handler starts ('' when no handler is registered).
  async handlerExe(provider) {
    const c = CLIENTS[provider];
    try {
      const { stdout } = await run('reg.exe', ['query', `HKCR\\${c.protocol}\\shell\\open\\command`, '/ve'], {
        windowsHide: true,
        timeout: 5000,
      });
      return commandExecutable(regDefault(stdout));
    } catch {
      return '';
    }
  }
  // Installed = the link handler is registered AND its program exists.
  async installed(provider) {
    if (!CLIENTS[provider]) return true;
    // Tests isolated from the PC (NEXUS_NO_SYSTEM_SCAN) never ask its registry or link
    // handlers: the clients count as installed, whatever this machine has.
    if (process.env.NEXUS_NO_SYSTEM_SCAN) return true;
    if (system.platform() !== 'win32') return this.schemeRegistered(CLIENTS[provider].protocol);
    // Windows scenarios of the tests run on other systems: there is no registry to ask.
    if (process.platform !== 'win32') return true;
    const exe = await this.handlerExe(provider);
    return !!exe && fs.existsSync(exe);
  }
  // macOS and Linux: is any program registered for links of this scheme (steam, heroic…)?
  // When that cannot be told, the link is tried anyway.
  async schemeRegistered(scheme) {
    try {
      if (app.getApplicationNameForProtocol?.(`${scheme}://`)) return true;
    } catch {}
    if (system.platform() !== 'linux') return false;
    try {
      const { stdout } = await run('xdg-mime', ['query', 'default', `x-scheme-handler/${scheme}`], {
        timeout: 5000,
      });
      return !!stdout.trim();
    } catch {
      return true;
    }
  }
  // Where to install: the user chooses. The previous location of the client
  // (also of a deleted one) is suggested when its drive is still there.
  async chooseFolder(provider) {
    const c = CLIENTS[provider];
    const remembered = this.ctx.settings?.clientInstallDirs?.[provider];
    const old = c.rootOf(await this.handlerExe(provider));
    const driveOk = p => !!p && fs.existsSync(path.parse(p).root);
    const suggested = [remembered, old].find(driveOk) || c.defaultDir();
    for (;;) {
      const { canceled, filePaths } = await dialog.showOpenDialog(this.ctx.mainWindow?.() || null, {
        title: t('Куда установить {0}?', [c.name]),
        defaultPath: suggested,
        buttonLabel: t('Установить сюда'),
        properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
      });
      if (canceled || !filePaths?.[0]) return null;
      const dir = path.resolve(filePaths[0]);
      const problem = await this.folderProblem(c, dir);
      if (!problem) {
        this.ctx.settings && ((this.ctx.settings.clientInstallDirs ||= {})[provider] = dir);
        this.ctx.storage?.saveSettings();
        return dir;
      }
      const { response } = await dialog.showMessageBox(this.ctx.mainWindow?.() || null, {
        type: 'warning',
        buttons: [t('Выбрать другую папку'), t('Отмена')],
        defaultId: 0,
        cancelId: 1,
        title: t('Эта папка не подходит'),
        message: problem,
      });
      if (response !== 0) return null;
    }
  }
  // Why a folder cannot be used ('' when it can).
  async folderProblem(c, dir) {
    if (!path.isAbsolute(dir) || /["%]/.test(dir))
      return t('Выберите обычную папку на диске (без кавычек и знака %).');
    if (/^\\\\/.test(dir)) return t('Сетевые папки не подходят: выберите папку на диске этого ПК.');
    try {
      const st = await fsp.statfs(path.parse(dir).root);
      const free = st.bavail * st.bsize;
      if (free < c.needBytes)
        return t('На диске {0} свободно {1} ГБ, а {2} нужно не меньше {3} ГБ.', [
          path.parse(dir).root,
          (free / 1024 ** 3).toFixed(1),
          c.name,
          c.needBytes / 1024 ** 3,
        ]);
    } catch {
      return t('Этот диск недоступен.');
    }
    return '';
  }
  // Opens a client link (steam://…, com.epicgames.launcher://…). Returns
  // 'opened', 'install-started' or 'canceled'.
  async open(provider, uri, action = t('открыть игру')) {
    if (await this.installed(provider)) {
      await shell.openExternal(uri);
      return 'opened';
    }
    return this.offerInstall(provider, uri, action);
  }
  async offerInstall(provider, uri, action) {
    const c = CLIENTS[provider];
    // macOS and Linux: the client is installed from its site or the system's store.
    if (system.platform() !== 'win32') {
      const { response } = await dialog.showMessageBox(this.ctx.mainWindow?.() || null, {
        type: 'question',
        buttons: [t('Открыть сайт'), t('Всё равно открыть'), t('Отмена')],
        defaultId: 0,
        cancelId: 2,
        title: t('{0} не найден', [c.name]),
        message: t('Чтобы {0}, нужен {1}', [action, c.name]),
        detail:
          system.platform() === 'linux' && provider === 'steam'
            ? t(
                'Установите Steam из репозитория дистрибутива, Flatpak или с сайта Steam, войдите в аккаунт и повторите.'
              )
            : t('Установите {0} с официального сайта, войдите в аккаунт и повторите.', [c.name]),
      });
      if (response === 0) this.ctx.openUrl(c.site);
      else if (response === 1) {
        await shell.openExternal(uri);
        return 'opened';
      }
      return 'canceled';
    }
    if (this.busy.has(provider)) {
      this.ctx.toast?.(t('{0} уже устанавливается. Игра откроется, когда установка закончится.', [c.name]));
      return 'install-started';
    }
    const { response } = await dialog.showMessageBox(this.ctx.mainWindow?.() || null, {
      type: 'question',
      buttons: [t('Скачать и установить'), t('Открыть сайт'), t('Отмена')],
      defaultId: 0,
      cancelId: 2,
      title: t('{0} не установлен', [c.name]),
      message: t('Чтобы {0}, нужен {1}', [action, c.name]),
      detail: `${t('Nexus спросит, в какую папку установить, скачает официальный установщик с серверов {0} ({1}), проверит его цифровую подпись и установит — Windows попросит разрешение администратора.\n\nПосле установки {2} откроется: войдите в аккаунт, и выбранная игра откроется в нём автоматически.', [provider === 'epic' ? 'Epic Games' : 'Valve', t(c.size), c.name])}`,
    });
    if (response === 1) {
      this.ctx.openUrl(c.site);
      return 'canceled';
    }
    if (response !== 0) return 'canceled';
    const dir = await this.chooseFolder(provider);
    if (!dir) return 'canceled';
    const task = this.installAndContinue(provider, uri, dir)
      .catch(e => {
        this.ctx.log.warn('client-install', `${provider}: ${e.message}`);
        this.ctx.toast?.(t('{0} не установлен: {1}', [c.name, e.message]));
      })
      .finally(() => {
        this.busy.delete(provider);
        this.ctx.hub?.publish();
      });
    this.busy.set(provider, task);
    return 'install-started';
  }
  async installAndContinue(provider, uri, installDir) {
    const c = CLIENTS[provider];
    const dir = path.join(app.getPath('userData'), 'downloads');
    await fsp.mkdir(dir, { recursive: true });
    const file = path.join(dir, c.file);
    try {
      this.ctx.toast?.(t('Скачиваем {0}…', [c.name]));
      await this.download(c, file);
      await this.checkSignature(c, file);
      this.ctx.toast?.(`${t('Устанавливаем {0}. Подтвердите запрос Windows.', [c.name])}`);
      await this.runInstaller(c, file, installDir);
      // The installer registers the link handler; give Windows a moment.
      for (let i = 0; i < 30 && !(await this.installed(provider)); i++) await this.sleep(2000);
      if (!(await this.installed(provider))) throw Error(t('установка завершилась, но лаунчер не найден'));
      // Report honestly where the client really is (an installer may ignore the folder).
      const exe = await this.handlerExe(provider);
      const inside = exe.toLowerCase().startsWith(installDir.toLowerCase() + path.sep);
      this.ctx.log.info(
        'client-install',
        `${provider} installed${inside ? '' : ' (not in the chosen folder)'}`
      );
      this.ctx.toast?.(
        inside
          ? t('{0} установлен в {1}. Войдите в аккаунт — игра откроется в нём.', [c.name, installDir])
          : t('{0} установлен, но не в выбранную папку, а в {1}. Войдите в аккаунт — игра откроется в нём.', [
              c.name,
              path.dirname(exe),
            ])
      );
      await shell.openExternal(uri);
    } finally {
      await fsp.rm(file, { force: true }).catch(() => {});
      await fsp.rm(file + '.part', { force: true }).catch(() => {});
    }
  }
  sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
  }
  // Downloads only from the client's own hosts (redirects are checked too).
  async download(c, file) {
    const r = await this.ctx.publicFetch(c.url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(30 * 60 * 1000),
    });
    const host = new URL(r.url || c.url).hostname;
    if (!r.ok) throw Error(t('загрузка: HTTP {0}', [r.status]));
    if (!c.hosts.includes(host)) throw Error(t('установщик пришёл с постороннего адреса ({0})', [host]));
    const total = Number(r.headers.get('content-length')) || 0;
    const part = file + '.part';
    const out = fs.createWriteStream(part);
    let done = 0,
      shown = 0;
    try {
      const reader = r.body.getReader();
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        done += value.length;
        if (!out.write(Buffer.from(value))) await new Promise(res => out.once('drain', res));
        const percent = total ? Math.floor((done / total) * 100) : 0;
        if (percent >= shown + 25 && percent < 100) {
          shown = percent - (percent % 25);
          this.ctx.toast?.(t('Скачиваем {0}: {1}%', [c.name, shown]));
        }
      }
    } finally {
      await new Promise(res => out.end(res));
    }
    if (total && done !== total) throw Error(t('загрузка прервалась'));
    if (done < 1024 * 1024 && c.file.endsWith('.msi')) throw Error(t('скачан неполный установщик'));
    await fsp.rename(part, file);
  }
  // The installer must carry a valid signature of the store itself.
  async checkSignature(c, file) {
    const script =
      '$s = Get-AuthenticodeSignature -LiteralPath $env:NEXUS_FILE; ' +
      '[pscustomobject]@{ Status = [string]$s.Status; Subject = [string]$s.SignerCertificate.Subject } | ConvertTo-Json -Compress';
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      timeout: 60000,
      env: { ...process.env, NEXUS_FILE: file },
    });
    const sig = JSON.parse(stdout);
    if (sig.Status !== 'Valid')
      throw Error(t('у установщика нет действительной подписи ({0}): файл удалён', [sig.Status || t('нет')]));
    if (!c.signer.test(sig.Subject || ''))
      throw Error(t('установщик подписан не {0}: файл удалён', [c.signerName]));
  }
  // Runs the installer with administrator rights (Windows shows its own prompt).
  async runInstaller(c, file, dir) {
    const { exe, args } = c.install(file, dir);
    const script =
      '$p = Start-Process -FilePath $env:NEXUS_EXE -ArgumentList $env:NEXUS_ARGS -Verb RunAs -Wait -PassThru; exit $p.ExitCode';
    try {
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true,
        timeout: 45 * 60 * 1000,
        env: { ...process.env, NEXUS_EXE: exe, NEXUS_ARGS: args },
      });
    } catch (e) {
      if (/cancel|отмен/i.test(String(e.stderr || e.message)))
        throw Error(t('установка отменена в окне Windows'));
      if (Number.isInteger(e.code) && OK_EXIT.has(e.code)) return;
      throw Error(t('установщик завершился с кодом {0}', [e.code ?? '?']));
    }
  }
}

module.exports = { ClientInstaller, CLIENTS, commandExecutable, regDefault };
