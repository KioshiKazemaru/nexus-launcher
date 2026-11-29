'use strict';
// «Другие игры»: games on this PC that neither Steam nor Epic installed — GOG,
// other launchers, a game copied into a folder. Windows only (the games are .exe).
// Nothing is added on its own: the list goes to the user, who ticks what to add.
//   - GOG writes every installed game into the registry (name, folder, .exe);
//   - «Установка и удаление программ»: only entries that look like games;
//   - game folders: C:\Games, D:\Games… and the folders the user added — every
//     subfolder is a game, its main .exe the biggest one that is not a helper.

const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');

const win = path.win32;
// Programs inside a game folder that are not the game.
const HELPER_EXE =
  /^(unins\d*|uninstall.*|setup.*|install.*|.*redist.*|vc_?redist.*|dxsetup|dxwebsetup|directx.*|dotnet.*|ndp\d.*|crashpad.*|.*crash.*report.*|unitycrashhandler.*|crashhandler.*|.*launcherhelper.*|ue4prereq.*|ueprereq.*|easyanticheat.*|eac.*setup.*|battleye.*|be.*service.*|cefsharp.*|quicksfv|config.*|settings.*|.*updater.*|update.*|patch.*|7z.*|winrar.*|python.*|java.*|node.*|vcredist.*|oalinst|physx.*|touchup|cleanup|activation.*|register.*|notification_helper|ffmpeg.*|.*server.*|.*dedicated.*)\.exe$/i;
// Folders inside a game folder that hold no main .exe.
const SKIP_DIRS =
  /^(_commonredist|commonredist|redist|redistributables?|directx|dotnet|vcredist|support|__installer|installer|_installer|prereq.*|engine|tools?|docs?|manual|soundtrack|ost|mods?|saves?|screenshots|logs?|crashreport.*|cache|shadercache|.egstore|__macosx)$/i;
// Publishers and folders of the launchers whose games are games for sure.
const GAME_PUBLISHERS =
  /(gog\.com|gog ltd|cd projekt|ubisoft|electronic arts|\bea\b|blizzard|riot games|rockstar games|bethesda|paradox|2k games|bandai namco|square enix|sega|capcom|devolver|thq|deep silver|focus (home )?entertainment|team17|annapurna|playstation|wargaming|gaijin|hoyoverse|mihoyo|miHoYo|nexon|krafton|bungie|innersloth|re-logic|mojang|warner bros\. games|codemasters|frontier developments|ccp|valve)/i;
const GAME_PATH =
  /[\\/](games?|gog games|gog galaxy[\\/]games|ubisoft game launcher[\\/]games|ea games|origin games|riot games|rockstar games|battle\.net)[\\/]/i;
// Never a «game», whatever the folder: system parts, drivers, runtimes, launchers themselves.
const NOT_GAME =
  /(redistributable|runtime|driver|directx|\.net|visual c\+\+|microsoft|windows|nvidia|amd |radeon|intel|realtek|steam$|^steam |epic games launcher|ea app|ea desktop|origin$|ubisoft connect|uplay|battle\.net$|gog galaxy$|riot client|rockstar games launcher|launcher$|anti-?cheat|easyanticheat|battleye|update|hotfix|sdk|toolkit|physx|openal|vulkan|java|python|node\.js|7-zip|winrar|chrome|firefox|edge|discord|obs studio|nexus launcher)/i;

function run(cmd, args) {
  return new Promise(resolve => {
    execFile(cmd, args, { windowsHide: true, timeout: 20000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) =>
      resolve(err ? '' : String(stdout || ''))
    );
  });
}

// `reg query <key> /s` → [{ key, values: { name: value } }]
function parseReg(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    if (/^HKEY_/i.test(raw)) {
      cur = { key: raw.trim(), values: {} };
      out.push(cur);
      continue;
    }
    const m =
      /^\s{2,}(.+?)\s{2,}(REG_\w+)\s{2,}(.*)$/.exec(raw) || /^\s{2,}(.+?)\s{2,}(REG_\w+)\s*$/.exec(raw);
    if (cur && m) cur.values[m[1].toLowerCase()] = (m[3] || '').trim();
  }
  return out;
}

const unquote = s =>
  String(s || '')
    .trim()
    .replace(/^"([^"]*)".*$/, '$1')
    .replace(/,\s*-?\d+$/, '')
    .trim();

async function isFile(p) {
  try {
    return (await fsp.stat(p)).isFile();
  } catch {
    return false;
  }
}

// The main .exe of a game folder: the biggest non-helper .exe up to two levels deep
// (games keep it in the root or in bin/Binaries/x64).
async function mainExe(dir, depth = 2) {
  let best = null;
  const walk = async (d, level) => {
    let entries;
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = win.join(d, e.name);
      if (e.isFile() && /\.exe$/i.test(e.name) && !HELPER_EXE.test(e.name)) {
        let size = 0;
        try {
          size = (await fsp.stat(p)).size;
        } catch {}
        // A file in the root wins over a bigger one deeper (often a tool).
        const score = size * (level === 0 ? 1.5 : 1);
        if (!best || score > best.score) best = { exe: p, score };
      } else if (e.isDirectory() && level < depth && !SKIP_DIRS.test(e.name)) await walk(p, level + 1);
    }
  };
  await walk(dir, 0);
  return best?.exe || '';
}

// A readable name from a folder: «the_witcher_3» → «the witcher 3».
const folderTitle = dir => win.basename(dir).replace(/[_.]+/g, ' ').replace(/\s+/g, ' ').trim();

// Registry keys with their values, read by PowerShell as UTF-8 JSON (`reg query`
// prints in the console code page and breaks non-Latin names).
async function readKeys(roots) {
  const list = roots.map(r => `'Registry::${r.replace(/'/g, "''")}\\*'`).join(',');
  const script =
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8;' +
    `$r=foreach($p in @(${list})){Get-ItemProperty -Path $p -ErrorAction SilentlyContinue|ForEach-Object{` +
    "$o=@{key=[string]$_.PSPath};foreach($n in $_.PSObject.Properties){if($n.Name -notlike 'PS*'){$o[$n.Name.ToLower()]=[string]$n.Value}};$o}};" +
    'ConvertTo-Json -InputObject @($r) -Compress -Depth 3';
  const text = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  try {
    const data = JSON.parse(text || '[]');
    return (Array.isArray(data) ? data : [data]).map(o => ({ key: String(o.key || ''), values: o }));
  } catch {
    return [];
  }
}

async function gogGames() {
  const out = [];
  for (const { values: v } of await readKeys([
    'HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games',
    'HKLM\\SOFTWARE\\GOG.com\\Games',
  ])) {
    const dir = v.path || v.workingdir || '';
    const name = v.gamename || v.game_name || '';
    let exe = v.exe || v.launchcommand || '';
    exe = unquote(exe);
    if (exe && !win.isAbsolute(exe) && dir) exe = win.join(dir, exe);
    if (name && exe) out.push({ name, exe, dir: dir || win.dirname(exe), source: 'gog' });
  }
  return out;
}

async function uninstallGames() {
  const roots = [
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  ];
  const out = [];
  for (const { key, values: v } of await readKeys(roots)) {
    const name = v.displayname || '';
    const dir = unquote(v.installlocation || '');
    if (!name || !dir || v.systemcomponent === '0x1' || /\\Steam App \d+$/i.test(key)) continue;
    if (NOT_GAME.test(name)) continue;
    const publisher = v.publisher || '';
    if (!GAME_PUBLISHERS.test(publisher) && !GAME_PATH.test(dir + '\\')) continue;
    let exe = unquote(v.displayicon || '');
    if (!/\.exe$/i.test(exe) || HELPER_EXE.test(win.basename(exe))) exe = '';
    out.push({ name, exe, dir, source: 'programs' });
  }
  return out;
}

// Every subfolder of a game folder is one game.
async function folderGames(folder) {
  let entries;
  try {
    entries = await fsp.readdir(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const e of entries.slice(0, 400)) {
    if (!e.isDirectory() || SKIP_DIRS.test(e.name) || e.name.startsWith('.')) continue;
    const dir = win.join(folder, e.name);
    const exe = await mainExe(dir);
    if (exe) out.push({ name: folderTitle(dir), exe, dir, source: 'folder' });
  }
  return out;
}

// Standard game folders on every fixed drive: X:\Games, X:\Игры.
async function defaultFolders() {
  const out = [];
  for (const letter of 'CDEFGHIJ') {
    for (const name of ['Games', 'Игры']) {
      const dir = `${letter}:\\${name}`;
      try {
        if ((await fsp.stat(dir)).isDirectory()) out.push(dir);
      } catch {}
    }
  }
  return out;
}

const norm = p =>
  win
    .normalize(String(p || ''))
    .replace(/[\\/]+$/, '')
    .toLowerCase();
const inside = (child, parent) => {
  const c = norm(child),
    p = norm(parent);
  return !!p && (c === p || c.startsWith(p + '\\'));
};

// known: { exes: [...], dirs: [...] } — already in Nexus (manual games, Steam, Epic);
// ignored: folders the user said «не добавлять»; folders: the user's game folders.
async function findOtherGames({ folders = [], known = {}, ignored = [], platform = process.platform } = {}) {
  if (platform !== 'win32') return [];
  const searchFolders = [...new Set([...(await defaultFolders()), ...folders].map(f => win.normalize(f)))];
  const lists = await Promise.all([gogGames(), uninstallGames(), ...searchFolders.map(f => folderGames(f))]);
  const knownExes = new Set((known.exes || []).map(norm));
  const knownDirs = (known.dirs || []).filter(Boolean);
  const seenDirs = [];
  const out = [];
  for (const c of lists.flat()) {
    if (!c.dir) continue;
    if (!c.exe) c.exe = await mainExe(c.dir);
    if (!c.exe || !(await isFile(c.exe))) continue;
    if (knownExes.has(norm(c.exe))) continue;
    // Inside a Steam/Epic game, a manual game's folder, or a folder the user turned down.
    if (knownDirs.some(d => inside(c.dir, d) || inside(c.exe, d))) continue;
    if (ignored.some(d => norm(d) === norm(c.dir))) continue;
    // The same game from two sources (GOG + its uninstall entry): the first one stays.
    if (seenDirs.some(d => norm(d) === norm(c.dir))) continue;
    seenDirs.push(c.dir);
    out.push({ name: String(c.name).slice(0, 120), exe: c.exe, dir: c.dir, source: c.source });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { findOtherGames, parseReg, mainExe, folderTitle, HELPER_EXE, NOT_GAME };
