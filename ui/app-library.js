// Nexus window, part 3 of 6: Library, game pages, downloads, storage, install window, settings, details.
// The parts are classic scripts loaded in order by index.html and share one
// global scope (see eslint.config.cjs); app-boot.js starts the window.
// ---- downloads (Steam and Epic Games), like the downloads page of Steam ----
const PROGRESS_LABELS = {
  downloading: t('Загрузка'),
  installing: t('Установка'),
  updating: t('Обновление'),
  paused: t('Пауза'),
  uninstalling: t('Удаление'),
  moving: t('Перенос'),
  verifying: t('Проверка файлов'),
  error: t('Ошибка'),
  queued: t('В очереди'),
  scheduled: t('Ждёт разрешённых часов'),
  waitgame: t('Ждёт, пока вы играете'),
};
function bytesText(n) {
  if (!Number.isFinite(n)) return '';
  const units = [t('Б'), t('КБ'), t('МБ'), t('ГБ'), t('ТБ')];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toLocaleString(I18N.locale(), { maximumFractionDigits: i >= 2 ? 1 : 0 })} ${units[i]}`;
}
function etaText(sec) {
  if (!Number.isFinite(sec)) return '';
  if (sec < 60) return t('{0} сек.', [Math.max(1, sec)]);
  if (sec < 3600) return t('{0} мин.', [Math.round(sec / 60)]);
  return t('{0} ч {1} мин.', [Math.floor(sec / 3600), Math.round((sec % 3600) / 60)]);
}
// "Загрузка · 45% · 12,3 МБ/с · осталось 2 мин."
function progressText(p) {
  return [
    PROGRESS_LABELS[p.wait === 'playing' ? 'waitgame' : p.state] || t('Загрузка'),
    Number.isFinite(p.percent) ? p.percent + '%' : '',
    p.speed > 0 ? bytesText(p.speed) + t('/с') : '',
    Number.isFinite(p.eta) && p.state !== 'paused' ? t('осталось') + ' ' + etaText(p.eta) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
function progressLine(g) {
  const p = state.progress?.[g.id] || g.progress;
  if (!p) return '';
  const store = names[p.provider] || t('клиенте');
  return `<div class="install-progress ${esc(p.state || '')}" title="${t('{0} в {1}', [esc(PROGRESS_LABELS[p.wait === 'playing' ? 'waitgame' : p.state] || t('Загрузка')), esc(store)])}"><span>${esc(progressText(p))}</span>${Number.isFinite(p.percent) ? `<i style="width:${p.percent}%"></i>` : '<i class="indeterminate"></i>'}</div>`;
}
// A download keyed by its store id ("epic:AppName") of a game merged under another id.
function gameByOffer(key) {
  return activeGames().find(g => g.offers?.some(o => `${o.provider}:${o.appId}` === key)) || null;
}
// Steam downloads while the client answers Nexus (its DevTools port): paused right here.
function steamDownloadButtons(id, p) {
  const stopped = p.state === 'paused' || p.state === 'queued';
  const text = stopped
    ? `▶ ${p.state === 'queued' ? t('Загрузить сейчас') : t('Продолжить')}`
    : `❚❚ ${t('Пауза')}`;
  return `<button class="secondary" data-steam-download="${stopped ? 'resume' : 'pause'}" data-download-id="${esc(id)}">${text}</button><button class="secondary" data-client-downloads="steam" title="${t('Отмена и очередь — в клиенте Steam')}">${t('Отменить в Steam')}</button>`;
}
function downloadsPage() {
  const list = Object.entries(state.progress || {});
  const rows = list
    .map(([id, p]) => {
      const found = game(id) ||
        game(p.dlc ? id.split('#')[0] : '') ||
        gameByOffer(id) || { id, name: p.title || t('Игра') };
      // A DLC row: the main game's picture with the DLC's own title.
      const g = p.dlc ? { ...found, name: p.title || found.name } : found;
      // Epic: download size (compressed), plus the size on disk after installation.
      const size = Number.isFinite(p.total)
        ? `${t('{0} из {1}', [bytesText(p.done), bytesText(p.total)])}${p.installSize ? ` · ${t('на диске {0}', [bytesText(p.installSize)])}` : ''}`
        : Number.isFinite(p.done)
          ? t('Записано {0}', [bytesText(p.done)])
          : '';
      return `<article class="download-row ${esc(p.state || '')}"><button class="download-art" data-detail="${esc(id)}">${artTag(g)}</button><div class="download-main"><div class="download-title"><strong>${esc(g.name)}</strong><span class="pill ${p.provider === 'steam' ? 'blue' : ''}">${names[p.provider] || ''}</span></div><div class="download-state"><span>${esc(PROGRESS_LABELS[p.wait === 'playing' ? 'waitgame' : p.state] || t('Загрузка'))}${Number.isFinite(p.eta) && p.state !== 'paused' ? ' · ' + t('осталось') + ' ' + etaText(p.eta) : ''}</span><span>${esc(size)}</span></div><div class="download-bar">${Number.isFinite(p.percent) ? `<i style="width:${p.percent}%"></i>` : '<i class="indeterminate"></i>'}</div></div><div class="download-stats"><div><small>${t('СКОРОСТЬ')}</small><strong>${p.speed > 0 ? bytesText(p.speed) + t('/с') : '—'}</strong></div><div><small>${t('ГОТОВО')}</small><strong>${Number.isFinite(p.percent) ? p.percent + '%' : '—'}</strong></div></div><div class="download-actions">${
        p.nexus
          ? `${
              p.state === 'scheduled'
                ? `<button class="secondary" data-download-action="now" data-download-id="${esc(id)}">▶ ${t('Загрузить сейчас')}</button>`
                : p.state === 'queued'
                  ? `${p.queue > 1 ? `<button class="secondary" data-download-action="first" data-download-id="${esc(id)}" title="${t('Скачать следующей')}">▲ ${t('Первой')}</button>` : ''}<button class="secondary" data-download-action="pause" data-download-id="${esc(id)}">❚❚ ${t('Пауза')}</button>`
                  : p.state === 'paused' || p.state === 'error'
                    ? `<button class="secondary" data-download-action="resume" data-download-id="${esc(id)}">▶ ${t('Продолжить')}</button>`
                    : `<button class="secondary" data-download-action="pause" data-download-id="${esc(id)}">❚❚ ${t('Пауза')}</button>`
            }<button class="secondary" data-download-action="cancel" data-download-id="${esc(id)}">${t('Отменить')}</button>`
          : p.uninstallFailed
            ? `<button class="secondary" data-uninstall="${esc(p.provider)}" data-game-id="${esc(id)}">${t('Удалить снова')}</button>`
            : p.state === 'uninstalling'
              ? ''
              : p.control
                ? steamDownloadButtons(id, p)
                : `<button class="secondary" data-client-downloads="${esc(p.provider)}" title="${t('Пауза, отмена и очередь — в клиенте {0}', [esc(names[p.provider] || '')])}">❚❚ ${t('Пауза / отмена в {0}', [esc(p.provider === 'epic' ? 'Epic' : 'Steam')])}</button>`
      }</div>${p.error ? `<p class="download-error">${esc(p.error)}</p>` : ''}</article>`;
    })
    .join('');
  return `${notice()}<div class="section-head"><h1>${t('Загрузки')}</h1><span>${list.length ? `${list.length} ${plural(list.length, 'активная', 'активные', 'активных')}` : ''}</span></div><p class="subheading">${t('Игры Epic Nexus скачивает сам — их можно поставить на паузу и продолжить даже после перезапуска. Загрузки Steam выполняет Steam в фоне: пауза — здесь, отмена — в клиенте.')}</p>${speedGraph()}${
    rows
      ? `<div class="download-list">${rows}</div>`
      : `<div class="empty"><h2>${t('Нет активных загрузок')}</h2><p>${t('Когда Steam или Epic Games начнут устанавливать или обновлять игру, она появится здесь.')}</p></div>`
  }${pendingUpdates()}`;
}
// Not downloaded yet: Epic games with a newer build, Steam games Steam marked «Требуется обновление».
function pendingUpdates() {
  const busy = new Set(Object.keys(state.progress || {}));
  const items = [];
  for (const [id, version] of Object.entries(state.updates || {}))
    if (!busy.has(id) && game(id))
      items.push({ g: game(id), provider: 'epic', note: t('Новая версия: {0}', [version]) });
  for (const g of activeGames())
    for (const o of g.offers || [])
      if (
        o.provider === 'steam' &&
        o.updateRequired &&
        !o.progress &&
        !busy.has(g.id) &&
        !busy.has(`steam:${o.appId}`)
      )
        items.push({
          g,
          provider: 'steam',
          note: t('Steam скачает обновление при запуске или в своей очереди'),
        });
  if (!items.length) return '';
  const row = ({ g, provider, note }) =>
    `<article class="download-row update-pending"><button class="download-art" data-detail="${esc(g.id)}">${artTag(g)}</button><div class="download-main"><div class="download-title"><strong>${esc(g.name)}</strong><span class="pill ${provider === 'steam' ? 'blue' : ''}">${names[provider]}</span></div><div class="download-state"><span>${esc(note)}</span></div></div><div class="download-actions">${
      provider === 'epic'
        ? `<button class="secondary" data-download-action="update" data-download-id="${esc(g.id)}">⟳ ${t('Обновить')}</button>`
        : `<button class="secondary" data-client-downloads="steam">${t('Открыть в {0}', ['Steam'])}</button>`
    }</div></article>`;
  return `<div class="section-head downloads-updates"><h2>${t('ДОСТУПНЫ ОБНОВЛЕНИЯ')} <span>(${items.length})</span></h2></div><div class="download-list">${items.map(row).join('')}</div>`;
}
// ---- "Хранилище": drives and the games on them ----------------------------------------
let storageState = { loading: false, data: null, error: '' };
async function loadStorage() {
  if (!api?.storageInfo || demo || storageState.loading) return;
  storageState = { ...storageState, loading: true };
  try {
    storageState = { loading: false, data: await call('storageInfo'), error: '' };
  } catch (e) {
    storageState = { ...storageState, loading: false, error: e.message };
  }
  if (page === 'storage' || propsDlg) render();
}
// «Освободить место»: every installed game in one list, the biggest or the longest not
// played first. null — the usual page by drives.
let storageSort = null; // 'size' | 'old'
function storageFreeUp(drives) {
  const games = drives
    .flatMap(d => d.games)
    .filter(x => x.provider !== 'custom')
    .sort((a, b) =>
      storageSort === 'old' ? (a.lastPlayed || 0) - (b.lastPlayed || 0) || b.size - a.size : b.size - a.size
    );
  const tab = (id, label) =>
    `<button class="secondary ${storageSort === id ? 'active' : ''}" aria-pressed="${storageSort === id}" data-storage-sort="${id}">${label}</button>`;
  return `<div class="storage-sort">${tab('size', t('Сначала большие'))}${tab('old', t('Давно не запускались'))}</div><p class="hint">${t('Сохранения из папки игры Nexus скопирует перед удалением и вернёт, когда вы снова установите и запустите игру. Если скопировать не получится, игра не удалится.')}</p>${
    games.length
      ? `<div class="storage-list">${games.map(x => storageRow(x, true)).join('')}</div>`
      : `<p class="hint">${t('Установленных игр нет')}</p>`
  }`;
}
function storageRow(x, dates = false) {
  const last = x.lastPlayed
    ? t('Последний запуск: {0}', [
        new Date(x.lastPlayed).toLocaleDateString(I18N.locale(), {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        }),
      ])
    : t('Запусков не найдено');
  const busy = x.busy || !!state.progress?.[x.id];
  return `<div class="storage-row"><button class="storage-name" data-detail="${esc(x.id)}"><strong>${esc(x.name)}</strong><small>${dates ? last : esc(x.dir)}</small></button><span class="pill ${x.provider === 'steam' ? 'blue' : ''}">${names[x.provider] || ''}</span><span class="storage-size">${x.size ? bytesText(x.size) : '—'}</span><span class="storage-actions"><button class="secondary" data-open-folder="${esc(x.dir)}" title="${t('Открыть папку')}">📁</button>${x.provider === 'epic' && !busy ? `<button class="secondary" data-move-game="${esc(x.id)}">${t('Переместить')}</button>` : ''}${x.provider !== 'custom' && !busy ? `<button class="secondary" data-uninstall="${esc(x.provider)}" data-game-id="${esc(x.id)}">${t('Удалить')}</button>` : ''}</span></div>`;
}
function storagePage() {
  if (!storageState.data && !storageState.loading && !storageState.error) loadStorage();
  const drives = storageState.data?.drives || [];
  const pct = (n, total) => (total ? Math.max(0, Math.min(100, (n / total) * 100)).toFixed(2) : 0);
  const body = !storageState.data
    ? `<div class="empty"><h2>${storageState.error ? esc(storageState.error) : t('Считаем место на дисках…')}</h2></div>`
    : drives.length
      ? storageSort
        ? storageFreeUp(drives)
        : drives
            .map(
              d =>
                `<section class="drive"><div class="drive-head"><h2>${t('Диск {0}', [esc(d.root)])}</h2><span>${t('Свободно')} <strong>${bytesText(d.free)}</strong> ${t('из {0}', [bytesText(d.total)])}</span></div><div class="drive-bar" title="${t('Игры: {0} · другое: {1} · свободно: {2}', [bytesText(d.gamesSize), bytesText(d.other), bytesText(d.free)])}"><i class="games" style="width:${pct(d.gamesSize, d.total)}%"></i><i class="other" style="width:${pct(d.other, d.total)}%"></i></div><div class="drive-legend"><span><i class="games"></i>${t('Игры {0}', [bytesText(d.gamesSize)])}</span><span><i class="other"></i>${t('Другое {0}', [bytesText(d.other)])}</span><span><i class="free"></i>${t('Свободно {0}', [bytesText(d.free)])}</span></div>${
                  d.games.length
                    ? `<div class="storage-list">${d.games.map(x => storageRow(x)).join('')}</div>`
                    : `<p class="hint">${t('Игр на этом диске нет.')}</p>`
                }</section>`
            )
            .join('')
      : `<div class="empty"><h2>${t('Установленных игр нет')}</h2></div>`;
  return `${notice()}<div class="section-head"><h1>${t('Хранилище')}</h1>${drives.some(d => d.games.length) ? `<button class="secondary" data-storage-sort="${storageSort ? '' : 'size'}">${storageSort ? '← ' + t('По дискам') : t('Освободить место')}</button>` : ''}<button class="secondary" id="storage-refresh" ${storageState.loading ? 'disabled' : ''}>↻ ${t('Обновить')}</button></div><p class="subheading">${t('Сколько места занимают игры на каждом диске. Размеры — из данных Steam и Epic.')}</p>${body}`;
}
// Install / uninstall / verify through the official client.
function clientButtons(o) {
  if (!o || o.provider === 'custom' || demo) return '';
  // Removal stopped half way: the rest of the files go with one more press.
  const left = state.progress?.[librarySelection];
  if (!o.installed && left?.uninstallFailed)
    return `<button class="secondary" id="library-uninstall" data-uninstall="${esc(left.provider || o.provider)}" title="${esc(left.error || '')}">${t('Удалить снова')}</button>`;
  if (!o.installed) return '';
  const sync =
    o.provider === 'epic' && o.executable && state.settings.epicCloudSaves !== false
      ? `<button class="secondary" id="epic-sync" title="${t('Сравнить с облаком Epic и взять более новое сохранение')}">☁ ${t('Сохранения')}</button>`
      : '';
  return (
    sync +
    (o.provider === 'epic' && state.updates?.[librarySelection]
      ? `<button class="secondary" data-download-action="update" title="${t('Новая версия: {0}', [esc(state.updates[librarySelection])])}">⟳ ${t('Обновить')}</button>`
      : '') +
    (o.provider === 'epic' && state.settings.nexusDownloads !== false
      ? `<button class="secondary" data-download-action="repair" title="${t('Проверить файлы и докачать повреждённые')}">${t('Проверить')}</button><button class="secondary" id="library-move" title="${t('Перенести игру в другую папку или на другой диск')}">${t('Переместить')}</button>`
      : `<button class="secondary" data-client-action="verify" title="${t('Проверить файлы в {0}', [names[o.provider]])}">${t('Проверить')}</button>`) +
    `<button class="secondary" id="library-uninstall" data-uninstall="${esc(o.provider)}" title="${t('Удалить файлы игры с компьютера')}">${state.progress?.[librarySelection]?.state === 'uninstalling' ? t('Удаляется…') : t('Удалить')}</button>`
  );
}
// For a manually added game started through a launcher: which process is the game.
function trackProcessBox(g) {
  const o = g.offers.find(x => x.provider === 'custom');
  if (!o || demo) return '';
  return `<h2>${t('ВРЕМЯ В ИГРЕ')}</h2><form id="track-process-form" class="inline-form"><input id="track-process" maxlength="104" placeholder="${state.platform === 'win32' ? 'game.exe' : state.platform === 'darwin' ? 'Game' : 'game.x86_64'}" value="${esc(o.trackProcess || '')}"><button class="secondary" type="submit">${t('Сохранить')}</button></form><p class="hint">${t('Если запускаемый файл — это лаунчер, укажите имя процесса самой игры ({0}). Пусто — время считается до закрытия запущенного файла.', [state.platform === 'win32' ? t('из диспетчера задач') : state.platform === 'darwin' ? t('из «Мониторинга системы»') : t('из системного монитора')])}</p>`;
}
function collectionsBox(g) {
  const list = state.settings.collections || [];
  return `<h2>${t('КОЛЛЕКЦИИ')}</h2><div class="collections-box">${list
    .map(
      c =>
        `<label class="check"><input type="checkbox" data-collection-toggle="${esc(c.id)}" ${c.games.includes(g.id) ? 'checked' : ''} ${demo ? 'disabled' : ''}> ${esc(c.name)}</label>`
    )
    .join(
      ''
    )}${demo ? '' : `<form id="new-collection-form" class="inline-form"><input id="new-collection" maxlength="80" placeholder="${t('Новая коллекция')}"><button class="secondary" type="submit">${t('Создать')}</button></form>`}</div>`;
}
const achievementState = new Map();
function achievementsBox(g) {
  const a = achievementState.get(g.id);
  if (!a)
    return `<h2>${t('ДОСТИЖЕНИЯ')}</h2><div class="library-activity-box"><p class="hint">${g.offers.some(o => o.provider === 'steam') ? t('Загружаем…') : t('Epic Games не даёт сторонним программам доступ к достижениям.')}</p></div>`;
  if (a.error)
    return `<h2>${t('ДОСТИЖЕНИЯ')}</h2><div class="library-activity-box"><p class="watch-error">${esc(a.error)}</p></div>`;
  if (!a.available)
    return `<h2>${t('ДОСТИЖЕНИЯ')}</h2><div class="library-activity-box"><p class="hint">${esc(a.reason)}</p></div>`;
  const list = [...a.list].sort(
    (x, y) => Number(y.unlocked) - Number(x.unlocked) || (y.unlockedAt || 0) - (x.unlockedAt || 0)
  );
  return `<h2>${t('ДОСТИЖЕНИЯ · {0}/{1}', [a.unlocked, a.total])}</h2><div class="achievements"><div class="achievement-bar"><i style="width:${a.percent}%"></i></div><ul>${list
    .slice(0, 60)
    .map(
      x =>
        `<li class="${x.unlocked ? 'done' : ''}">${safeImage(x.icon) ? `<img src="${esc(safeImage(x.icon))}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="achievement-icon"></span>'}<span><strong>${esc(x.name)}</strong><small>${esc(x.description)}${x.unlocked && x.unlockedAt ? ' · ' + new Date(x.unlockedAt * 1000).toLocaleDateString(I18N.locale()) : ''}</small></span></li>`
    )
    .join(
      ''
    )}</ul>${list.length > 60 ? `<p class="hint">${t('Показаны 60 из {0}', [list.length])}</p>` : ''}<p class="hint">${t('Аккаунт: {0}', [esc(a.account)])}</p></div>`;
}
async function requestAchievements(id) {
  if (!api?.achievements || demo || achievementState.has(id)) return;
  achievementState.set(id, null);
  try {
    achievementState.set(id, await call('achievements', id));
  } catch (e) {
    achievementState.set(id, { error: e.message });
  }
  if (librarySelection === id) render();
}
// "Играющие друзья" on a Steam game's page, like the Steam client's game page.
const gameFriendsState = new Map(); // steam app id → { at, data } | { at, error } | { at, loading }
function steamAppOf(g) {
  return String(g.offers?.find(o => o.provider === 'steam')?.appId || g.steam || '');
}
async function requestGameFriends(appId) {
  const had = gameFriendsState.get(appId);
  if (!api?.gameFriends || demo || had?.loading || (had && Date.now() - had.at < 120000)) return;
  gameFriendsState.set(appId, { ...had, at: Date.now(), loading: true });
  let next;
  try {
    next = { at: Date.now(), data: await call('gameFriends', appId) };
  } catch (e) {
    next = { at: Date.now(), error: e.message };
  }
  gameFriendsState.set(appId, next);
  const shown = page === 'library' && activeGames().find(x => x.id === librarySelection);
  if (shown && steamAppOf(shown) === appId) render();
}
function friendAvatar(x, big) {
  const src = safeImage(x.avatar);
  const img = src
    ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
    : '<span>?</span>';
  return `<button class="gf-avatar ${big ? 'big' : ''} ${esc(x.status || '')}" data-friend="${esc(x.id)}" title="${esc(x.name || t('Друг Steam'))}">${img}</button>`;
}
function gameFriendsBox(g) {
  const appId = steamAppOf(g);
  if (!appId || demo || !api?.gameFriends) return '';
  if (!(state.accountList || []).some(a => a.provider === 'steam' && a.status === 'connected')) return '';
  setTimeout(() => requestGameFriends(appId));
  const st = gameFriendsState.get(appId);
  const head = `<h2>${t('ИГРАЮЩИЕ ДРУЗЬЯ')}</h2>`;
  if (!st?.data && !st?.error)
    return (
      head + `<div class="library-activity-box game-friends"><p class="hint">${t('Загружаем…')}</p></div>`
    );
  if (!st.data)
    return (
      head +
      `<div class="library-activity-box game-friends"><p class="watch-error">${esc(st.error)}</p></div>`
    );
  // Missing lists (an older main process, an odd answer) count as empty.
  const d = Object.fromEntries(
    ['inGame', 'recent', 'ever', 'owns', 'wishlist'].map(k => [
      k,
      Array.isArray(st.data?.[k]) ? st.data[k] : [],
    ])
  );
  const h2w = m =>
    (m / 60).toLocaleString(I18N.locale(), { maximumFractionDigits: 1 }) +
    (' ' + t('ч. за последние 2 недели'));
  const row = (x, sub) =>
    `<div class="gf-row">${friendAvatar(x, true)}<button class="gf-name ${esc(x.status || '')}" data-friend="${esc(x.id)}"><strong>${esc(x.name || t('Друг Steam'))}</strong><small>${esc(sub)}</small></button></div>`;
  const part = (title, list, body) =>
    list.length ? `<section><h3>${title}: ${list.length}</h3>${body}</section>` : '';
  const grid = list =>
    `<div class="gf-grid">${list
      .slice(0, 60)
      .map(x => friendAvatar(x))
      .join('')}${list.length > 60 ? `<span class="gf-more">+${list.length - 60}</span>` : ''}</div>`;
  const html = [
    part(
      t('Друзей, играющих прямо сейчас'),
      d.inGame,
      `<div class="gf-rows">${d.inGame.map(x => row(x, x.game ? t('В игре') + ' · ' + x.game : t('В игре'))).join('')}</div>`
    ),
    part(
      t('Друзей, игравших недавно'),
      d.recent,
      `<div class="gf-rows two">${d.recent.map(x => row(x, h2w(x.minutes2w))).join('')}</div>`
    ),
    part(t('Друзей, игравших раньше'), d.ever, grid(d.ever)),
    part(t('Друзей, у которых есть игра'), d.owns, grid(d.owns)),
    part(t('Друзей, добавивших {0} в список желаемого', [esc(g.name)]), d.wishlist, grid(d.wishlist)),
  ].join('');
  return (
    head +
    `<div class="library-activity-box game-friends">${html || `<p class="hint">${t('Никто из друзей пока не играл в эту игру.')}</p>`}</div>`
  );
}
function libraryGamePage() {
  const g = game(librarySelection),
    owned = activeGames().find(x => x.id === librarySelection);
  if (!g || !owned) return library();
  const preferred = selectedLibraryOffer(owned);
  const played = lastPlayedAt(owned);
  return `<div class="library-game-page" data-price-game="${esc(g.id)}">${libraryGameHero(g)}${libraryGameActions(g, owned, preferred, played)}<div class="library-game-links"><button data-library-back>← ${t('Все игры')}</button><button id="library-store">${t('Страница в магазине')}</button><button data-page="tracking">${t('Отслеживание скидок')}</button>${workshopLink(owned)}</div><div class="library-game-columns">${libraryGameAbout(g, owned, preferred)}${libraryGameActivity(g, owned, played)}</div></div>`;
}
// «Мастерская» next to the game's links, for Steam games that have one.
function workshopLink(owned) {
  const w = workshopState.get(owned.id);
  return w?.available && w.appId
    ? `<button data-workshop-app="${esc(w.appId)}">${t('Мастерская')}</button>`
    : '';
}
// The Steam library hero (the store art when it is missing) with the title on it.
function libraryGameHero(g) {
  const cover = artwork(g);
  const hero =
    safeImage(g.hero) ||
    (g.steam && !demo
      ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${g.steam}/library_hero.jpg`
      : cover);
  const img = hero
    ? `<img src="${esc(hero)}" data-fallback="${esc(cover)}" alt="" referrerpolicy="no-referrer">`
    : '';
  return `<div class="library-game-hero">${img}<div class="library-game-hero-shade"></div><h1>${esc(g.name)}</h1></div>`;
}
function libraryGameStatus(g, preferred) {
  if (isRunning(g.id))
    return (
      t('В игре с') +
      ' ' +
      new Date(state.running[g.id].since).toLocaleTimeString(I18N.locale(), {
        hour: '2-digit',
        minute: '2-digit',
      })
    );
  if (preferred?.installed)
    return preferred.provider === 'epic' && preferred.executable && state.settings.epicDirectLaunch !== false
      ? t('Готова · без Epic Launcher')
      : preferred.provider === 'steam' && state.settings.steamSilent !== false
        ? t('Готова · Steam в фоне')
        : t('Готова к запуску');
  return preferred?.owned ? t('В аккаунте · не установлена') : t('Найдена на компьютере');
}
// The text of the big button: play, install, or go on with the download.
function libraryGameAction(g, preferred) {
  if (preferred?.installed) return '▶ ' + t('ИГРАТЬ');
  if ((preferred?.provider || 'steam') !== 'epic') return '↓ ' + t('УСТАНОВИТЬ');
  if (state.progress?.[g.id]?.nexus) return '▶ ' + t('ПРОДОЛЖИТЬ ЗАГРУЗКУ');
  if (!(preferred?.namespace && preferred?.itemId)) return t('ОТКРЫТЬ В EPIC');
  return state.settings.nexusDownloads !== false ? '↓ ' + t('УСТАНОВИТЬ') : '↓ ' + t('УСТАНОВИТЬ В EPIC');
}
// The account the Steam client is in: Steam Cloud gives the game that account's saves.
let steamClient = { at: 0, value: null };
function loadSteamClient() {
  if (!api?.steamClient || demo || Date.now() - steamClient.at < 10000) return;
  steamClient.at = Date.now();
  call('steamClient')
    .then(v => {
      const changed = JSON.stringify(v) !== JSON.stringify(steamClient.value);
      steamClient.value = v;
      if (changed && page === 'library') render();
    })
    .catch(() => {});
}
function steamAccountFact(preferred, fact) {
  if (preferred?.provider !== 'steam' || !preferred.installed) return '';
  loadSteamClient();
  const c = steamClient.value;
  const mine = (state.accountList || []).filter(a => a.provider === 'steam' && a.status === 'connected');
  if (!c || !mine.length) return '';
  const owners = mine.filter(a => preferred.accountIds?.includes(a.id));
  const known = mine.find(a => a.id === c.steamId);
  // Several people here, or Steam is in an account that is not in Nexus.
  if (known && mine.length < 2) return '';
  const name = c.name || known?.name || t('другой аккаунт');
  const wrong = owners.length ? !owners.some(a => a.id === c.steamId) : !known;
  const title = t('Steam запустит игру в этом аккаунте и возьмёт его сохранения.');
  const who = (owners.length ? owners : mine).map(a => a.name || a.id).join(', ');
  return fact(
    t('АККАУНТ STEAM'),
    `<span class="steam-player ${wrong ? 'wrong' : ''}" title="${esc(title)}">${wrong ? '⚠ ' : ''}${esc(name)}</span>${
      wrong
        ? `<small class="steam-player-note">${t('Сохранения будут этого аккаунта, а не «{0}». Сменить: Steam → «Сменить аккаунт».', [esc(who)])}</small>`
        : ''
    }`
  );
}
// The bar under the hero: play or stop, status, last launch, hours, and the buttons.
function libraryGameActions(g, owned, preferred, played) {
  const main = isRunning(g.id)
    ? `<button class="play-main stop" id="library-stop" title="${t('Закрыть игру; сохранения уйдут в облако')}">■ ${t('ЗАКРЫТЬ')}</button>`
    : `<button class="play-main" id="library-play" ${demo ? 'disabled' : ''}>${libraryGameAction(g, preferred)}</button>`;
  const fact = (label, value) => `<div><small>${label}</small><strong>${value}</strong></div>`;
  const facts =
    fact(t('СТАТУС'), esc(libraryGameStatus(g, preferred))) +
    fact(
      t('ПОСЛЕДНИЙ ЗАПУСК'),
      played
        ? new Date(played).toLocaleDateString(I18N.locale(), {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })
        : t('Пока не запускалась')
    ) +
    fact(t('ВЫ ИГРАЛИ'), owned.playtime ? hours(owned.playtime) : '—') +
    (owned.private ? fact(t('ПРИВАТНАЯ'), t('Не видно друзьям')) : '') +
    steamAccountFact(preferred, fact);
  const buttons = `${clientButtons(preferred)}<button class="secondary" id="library-hide" title="${owned.hidden ? t('Показать в библиотеке') : t('Скрыть из библиотеки')}">${owned.hidden ? '👁 ' + t('Показать') : t('Скрыть')}</button><button class="secondary" id="library-favorite" aria-label="${t('Избранное')}">${has('favorites', g.id) ? '★' : '☆'}</button><button class="secondary" id="library-wish" aria-label="${t('Желаемое')}">${has('wishlist', g.id) ? '♥' : '♡'}</button><button class="secondary" data-props-open="${esc(g.id)}" aria-label="${t('Свойства')}" title="${t('Свойства')}">⚙</button>`;
  return `<div class="library-game-actions">${main}<div class="library-game-launch">${facts}</div>${progressLine(owned)}${installSpaceLine(owned)}<div class="library-game-right">${buttons}</div></div>`;
}
// Not installed yet: how much it needs and how much is free, before «Установить».
const installSpace = new Map(); // game id → { loading } | info | null
function installSpaceLine(owned) {
  if (demo || !api?.installSize || owned.offers?.some(o => o.installed) || state.progress?.[owned.id])
    return '';
  if (!installSpace.has(owned.id)) {
    installSpace.set(owned.id, { loading: true });
    call('installSize', owned.id)
      .then(info => installSpace.set(owned.id, info || null))
      .catch(() => installSpace.set(owned.id, null))
      .finally(() => librarySelection === owned.id && render());
    return '';
  }
  const x = installSpace.get(owned.id);
  if (!x || x.loading || !x.need) return '';
  const short = x.free && x.free < x.need;
  const drive = x.where ? x.where.slice(0, 2).toUpperCase() : '';
  return `<div class="install-space ${short ? 'short' : ''}"><small>${t('НУЖНО НА ДИСКЕ')}</small><strong>≈ ${bytesText(x.need)}</strong>${x.download && x.download !== x.need ? `<span>${t('скачать {0}', [bytesText(x.download)])}</span>` : ''}${x.free ? `<span>${t('свободно {0}', [bytesText(x.free)])}${drive ? ' · ' + esc(drive) : ''}</span>` : ''}${short ? `<em>${t('Не хватает места')}</em>` : ''}</div>`;
}
// A game with no description of its own (the Epic library has none): the short text of
// its store page, asked once when its page opens.
function storeDescription(g) {
  const st = storePageState.get(g.id);
  if (!st) {
    setTimeout(() => librarySelection === g.id && loadStorePage(g.id).then(() => render()), 0);
    return '';
  }
  const d = st.data;
  if (!d) return st.loading ? t('Загружаем описание…') : '';
  const plain = s =>
    String(s || '')
      // A heading runs into its text: it ends with a full stop.
      .replace(/([^.!?…:\s])\s*<\/(h\d|li|p)>/g, '$1. ')
      .replace(/<[^>]*>/g, ' ')
      .replace(
        /&(amp|lt|gt|quot|#39);/g,
        (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]
      )
      .replace(/\s+/g, ' ')
      .trim();
  const short = plain(d.short);
  if (short && short.toLowerCase() !== plain(g.name).toLowerCase() && short.length > 40) return short;
  const about = plain(d.about);
  return about.length > 700 ? about.slice(0, 700).replace(/\s+\S*$/, '') + '…' : about;
}
// Left column: description, tags, collections, launch settings, platforms, news.
function libraryGameAbout(g, owned, preferred) {
  const p = preferred?.provider || 'steam';
  const desc =
    (g.desc && t(g.desc)) ||
    g.storeOffers?.find(o => o.description)?.description ||
    storeDescription(g) ||
    t('Описание пока не получено от магазина.');
  const tags = (g.tags || []).map(tag => `<span>${tagText(tag)}</span>`).join('');
  const platform = o =>
    `<button data-library-provider="${esc(o.provider)}" class="${p === o.provider ? 'active' : ''}"><strong>${names[o.provider]}</strong><span>${o.installed ? t('Установлена') : o.owned ? t('Имеется в аккаунте') : t('На диске')}${o.accountIds?.length > 1 ? ' · ' + t('на') + ' ' + o.accountIds.length + (' ' + t('аккаунтах')) : ''}</span></button>`;
  const source = librarySourceLabel(owned);
  const sourceLine = source ? `<p class="library-source source-${source.kind}">${esc(source.text)}</p>` : '';
  return `<section>${sourceLine}<h2>${t('ОБ ИГРЕ')}</h2><p>${esc(desc)}</p><div class="preview-tags">${tags}</div>${collectionsBox(owned)}${trackProcessBox(owned)}${launchOptionsBox(owned)}<h2>${t('ПЛАТФОРМЫ')}</h2><div class="library-game-providers">${(owned.offers || []).map(platform).join('')}</div>${newsBox(owned)}</section>`;
}
// Right column: friends, launches and hours, achievements, DLC, workshop, screenshots.
function libraryGameActivity(g, owned, played) {
  const last = state.settings.recent?.find(r => r.id === g.id)?.time;
  const playtimeRows = (owned.offers || [])
    .filter(o => Number(o.playtime) > 0)
    .map(o => `<p>${names[o.provider]}: ${hours(o.playtime)}</p>`)
    .join('');
  const launches = `<div class="library-activity-box"><strong>${played ? t('Последний запуск') : t('Данных о запусках пока нет')}</strong><p>${played ? new Date(played).toLocaleString(I18N.locale()) : t('Дата появится после запуска через Nexus или из данных платформы.')}${last && last !== played ? `<br>${t('Через Nexus:')} ` + new Date(last).toLocaleString(I18N.locale()) : ''}</p>${playtimeRows ? `<strong>${t('Время в игре')}</strong>` + playtimeRows : ''}</div>`;
  const shots = (g.storeOffers?.find(o => o.screenshots?.length)?.screenshots || [])
    .map(
      src =>
        `<img src="${esc(safeImage(src))}" alt="${t('Скриншот {0}', [esc(g.name)])}" referrerpolicy="no-referrer" loading="lazy">`
    )
    .join('');
  return `<aside class="library-game-activity">${gameFriendsBox(owned)}<h2>${t('АКТИВНОСТЬ')}</h2>${launches}${mergedNote(owned)}${achievementsBox(owned)}${dlcSummary(owned)}${dlcBox(owned)}${workshopBox(owned)}<h2>${t('СКРИНШОТЫ')}</h2><div class="library-gallery">${shots || `<div class="library-activity-box">${artTag(g)}</div>`}</div></aside>`;
}
// A game made of several store entries: how they were joined, and the split button.
function mergedNote(owned) {
  const offers = owned.offers || [];
  if (offers.filter(o => o.provider !== 'custom').length <= 1) return '';
  const by =
    { title: ' · ' + t('по названию'), external: ' · ' + t('по базе игр'), manual: ' · ' + t('вручную') }[
      owned.mergedBy
    ] || '';
  const split = demo ? '' : `<button class="ghost" data-split="${esc(owned.id)}">${t('Разделить')}</button>`;
  return `<div class="merged-note">${t('Объединено: {0}{1} {2}', [offers.map(o => names[o.provider]).join(' + '), by, split])}</div>`;
}
// ---- the left panel, laid out like the Steam client's library ----------------------
// Sections: Избранное, the user's collections, then "Без категории", each folding.
let treeQuery = '';
const TREE_KEY = 'nexus.treeCollapsed';
const treeCollapsed = new Set(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(TREE_KEY) || '[]');
    } catch {
      return [];
    }
  })()
);
// ◷ in the panel: the list by last launch, in groups «Сегодня», «На этой неделе»…
const TREE_RECENT_KEY = 'nexus.treeRecent';
let treeRecent = (() => {
  try {
    return localStorage.getItem(TREE_RECENT_KEY) === '1';
  } catch {
    return false;
  }
})();
function toggleTreeRecent() {
  treeRecent = !treeRecent;
  try {
    localStorage.setItem(TREE_RECENT_KEY, treeRecent ? '1' : '0');
  } catch {}
  treeHtml = null;
  renderLibraryTree();
}
function recentTreeGroups() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const day = 86400000;
  const bounds = [
    ['r:today', t('Сегодня'), today],
    ['r:yesterday', t('Вчера'), today - day],
    ['r:week', t('На этой неделе'), today - 7 * day],
    ['r:month', t('В этом месяце'), today - 30 * day],
    ['r:year', t('В этом году'), today - 365 * day],
    ['r:older', t('Раньше'), 1],
  ];
  const groups = bounds.map(([id, name, from], i) => ({
    id,
    name,
    has: g => {
      const at = lastPlayedAt(g);
      return at >= from && (i === 0 || at < bounds[i - 1][2]);
    },
  }));
  groups.push({ id: 'r:never', name: t('Не запускались'), has: g => !lastPlayedAt(g) });
  return groups;
}
function toggleTreeGroup(id) {
  if (treeCollapsed.has(id)) treeCollapsed.delete(id);
  else treeCollapsed.add(id);
  try {
    localStorage.setItem(TREE_KEY, JSON.stringify([...treeCollapsed]));
  } catch {}
  renderLibraryTree();
}
const SORT_NAMES = {
  name: t('по названию'),
  recent: t('недавно запущенные'),
  playtime: t('больше всего времени'),
  installed: t('сначала установленные'),
  size: t('по размеру на диске'),
};
// Steam app id → how many friends play it now (the green mark next to a game).
function friendsPlaying() {
  const out = new Map();
  const seen = new Set();
  for (const group of friendsState.data?.steam || [])
    for (const f of group.friends || [])
      if (f.status === 'ingame' && f.gameId && !seen.has(f.id)) {
        seen.add(f.id);
        out.set(String(f.gameId), (out.get(String(f.gameId)) || 0) + 1);
      }
  return out;
}
function treeRow(g, playing) {
  const installed = g.offers?.some(o => o.installed);
  const friends = g.steam ? playing.get(String(g.steam)) || 0 : 0;
  const cls = [
    'tree-game',
    librarySelection === g.id ? 'active' : '',
    installed || g.progress ? '' : 'not-installed',
    isRunning(g.id) ? 'running' : '',
  ].join(' ');
  const source = librarySourceLabel(g);
  return `<button class="${cls}" data-detail="${esc(g.id)}" title="${esc(g.name)}${source ? ' · ' + esc(source.text) : ''}${friends ? ` · ${t('играют друзья: {0}', [friends])}` : ''}"><span class="tree-friends">${
    friends
      ? `<svg viewBox="0 0 10 12" aria-label="${t('Играют друзья')}"><circle cx="5" cy="3" r="2.6"/><path d="M0 12c0-3.6 2.2-5.6 5-5.6s5 2 5 5.6z"/></svg>`
      : ''
  }</span><span class="tree-icon">${artTag(g)}</span><span class="tree-name">${esc(g.name)}</span>${
    isRunning(g.id)
      ? `<small>${t('Запущено')}</small>`
      : g.progress
        ? `<small>${t('Загрузка')}</small>`
        : source?.kind === 'family'
          ? `<small class="tree-family" role="img" aria-label="${t('Семейная библиотека')}">👪</small>`
          : ''
  }</button>`;
}
// Pages whose layout hides the library panel (see style.css).
const TREE_HIDDEN = ['store', 'game', 'wishlist', 'accounts', 'settings', 'tracking', 'review', 'community'];
let treeHtml = null;
function renderLibraryTree() {
  const el = $('#library-tree');
  if (!el) return;
  // The panel's own controls follow the library's state.
  const source = $('#side-source');
  if (source && source.value !== filter) source.value = filter;
  const ready = $('#side-ready');
  if (ready) {
    const installedOnly = libraryMode() !== 'owned';
    ready.classList.toggle('active', installedOnly);
    ready.dataset.libraryView = installedOnly ? 'owned' : 'installed';
    ready.title = installedOnly
      ? t('Показаны установленные · показать все игры')
      : t('Показать только установленные');
  }
  const sort = $('#side-sort');
  if (sort) sort.title = t('Порядок:') + ' ' + SORT_NAMES[librarySort];
  const recentButton = $('#side-recent');
  if (recentButton) {
    recentButton.classList.toggle('active', treeRecent);
    recentButton.setAttribute('aria-pressed', String(treeRecent));
    recentButton.title = treeRecent ? t('Недавние сверху · вернуть категории') : t('Недавние сверху');
  }
  // The panel is hidden on these pages: it is built when it is shown again.
  if (TREE_HIDDEN.includes(page)) return;
  const q = treeQuery.trim().toLowerCase();
  let shown = filteredLibrary().filter(g => !q || g.name.toLowerCase().includes(q));
  if (treeRecent) shown = [...shown].sort((a, b) => lastPlayedAt(b) - lastPlayedAt(a));
  // Totals like Steam's "(30/386)": every game of the account, installed or not.
  const everything = activeGames().filter(
    g => !g.hidden && g.offers?.some(o => offerMatchesFilter(o) && inAccountLibrary(o))
  );
  const favorites = new Set(state.settings.favorites || []);
  const collections = state.settings.collections || [];
  const sorted = new Set();
  const groups = [
    { id: 'favorites', name: t('Избранное'), has: g => favorites.has(g.id) },
    ...collections.map(c => ({
      id: 'c:' + c.id,
      name: c.name,
      has: g => c.games.includes(g.id),
      open: c.id,
    })),
  ];
  for (const x of groups) for (const g of everything) if (x.has(g)) sorted.add(g.id);
  groups.push({ id: 'none', name: t('Без категории'), has: g => !sorted.has(g.id), always: true });
  if (treeRecent) groups.splice(0, groups.length, ...recentTreeGroups());
  const playing = friendsPlaying();
  let rows = 0;
  const html = groups
    .map(x => {
      const list = shown.filter(x.has);
      const total = everything.filter(x.has).length;
      if (!list.length && !x.always && !total) return '';
      const open = !treeCollapsed.has(x.id);
      const count = total > list.length ? `${list.length}/${total}` : `${list.length}`;
      const body = open
        ? list
            .slice(0, Math.max(0, 2000 - rows))
            .map(g => (rows++, treeRow(g, playing)))
            .join('')
        : '';
      const grid =
        x.open !== undefined
          ? `<button class="side-icon tree-open" data-collection="${esc(x.open)}" title="${t('Открыть коллекцию сеткой')}" aria-label="${t('Открыть коллекцию сеткой')}">▦</button>`
          : '';
      return `<div class="tree-head"><button class="tree-group" data-tree-group="${esc(x.id)}" aria-expanded="${open}"><b>${open ? '—' : '+'}</b> ${esc(x.name)} <span>(${count})</span></button>${grid}</div>${body}`;
    })
    .join('');
  const next =
    (shown.length ? html : html + `<p class="tree-empty">${t('Нет игр в выбранном списке')}</p>`) +
    (rows >= 2000 ? `<p class="tree-empty">${t('Показаны первые 2000 — используйте поиск')}</p>` : '');
  // Unchanged rows are not rebuilt (keeps hover and scrolling, saves layout).
  if (next === treeHtml && el.childElementCount) return;
  treeHtml = next;
  el.innerHTML = next;
}
document.addEventListener('click', event => {
  const el = event.target.closest('#library-tree [data-tree-group], #side-sort, #side-recent');
  if (!el) return;
  if (el.id === 'side-recent') return toggleTreeRecent();
  if (el.id === 'side-sort') return toggleSortMenu(el);
  toggleTreeGroup(el.dataset.treeGroup);
});
document.addEventListener('change', event => {
  if (event.target.id !== 'side-source') return;
  filter = event.target.value;
  libraryLimit = LIBRARY_PAGE;
  render();
});
document.addEventListener('input', event => {
  if (event.target.id !== 'side-search') return;
  treeQuery = event.target.value;
  renderLibraryTree();
});
const accountStatusText = a =>
  a?.status === 'connected'
    ? a.name
    : a?.status === 'checking'
      ? t('Проверяем вход…')
      : a?.status === 'unavailable'
        ? t('Не удалось проверить вход')
        : t('Не выполнен вход');
function accountRows(provider) {
  const list = (state.accountList || []).filter(
    a => a.provider === provider && (a.status !== 'signedOut' || a.key === 'steam:0')
  );
  if (!list.length) return `<p class="hint">${t('Аккаунт не подключён.')}</p>`;
  return `<ul class="account-list">${list
    .map(
      a =>
        `<li class="${a.status === 'connected' ? 'connected' : ''}"><span class="profile-avatar">${safeImage(a.avatar) ? `<img src="${esc(safeImage(a.avatar))}" alt="" referrerpolicy="no-referrer">` : provider === 'steam' ? 'S' : 'E'}</span><span><strong>${esc(accountStatusText(a))}</strong><small data-account-message="${esc(a.key)}">${esc(a.message || (a.status === 'connected' ? t('Вход подтверждён') : ''))}</small>${a.status === 'connected' && walletLines(a.key).length ? `<small class="account-wallet">${walletLines(a.key).map(esc).join(' · ')}</small>` : ''}</span>${a.status !== 'signedOut' || provider === 'epic' || a.key !== 'steam:0' ? `<button class="ghost" data-forget="${esc(a.key)}">${a.status === 'connected' || a.status === 'unavailable' ? t('Выйти и забыть') : t('Убрать')}</button>` : ''}</li>`
    )
    .join('')}</ul>`;
}
function keyField(name, label, placeholder, enabled, error) {
  return `<label class="field key-field">${label}<span class="key-row"><input type="password" autocomplete="off" data-key-input="${name}" placeholder="${enabled ? t('Сохранён · введите новый, чтобы заменить') : esc(placeholder)}"><button class="secondary" type="button" data-save-key="${name}">${t('Сохранить')}</button>${enabled ? `<button class="ghost" type="button" data-clear-key="${name}">${t('Удалить')}</button>` : ''}</span>${error ? `<small class="watch-error">${esc(error)}</small>` : ''}</label>`;
}
// How a game was started (reply of "play").
function playToast(result) {
  return (
    {
      direct: t('Игра запущена без Epic Games Launcher. Сохранения синхронизируются с облаком Epic.'),
      'steam-silent': t('Steam запущен в фоне, игра стартует без окна Steam.'),
      started: t('Загрузка началась — прогресс на странице «Загрузки».'),
      'steam-download': t('Steam скачивает игру в фоне, без своего окна. Прогресс — на странице «Загрузки».'),
      'client-install': t('Устанавливаем лаунчер. После входа в аккаунт игра откроется в нём.'),
      steam: t('Запуск передан Steam.'),
      canceled: t('Запуск отменён.'),
    }[result?.how] || t('Запрос передан клиенту. Запуск и лицензию проверяет платформа.')
  );
}
// ---- the install window (Epic games downloaded by Nexus) -------------------------
let installDlg = null; // { id, loading, error, opts, root, free, tags: Set, dlcs: Set, busy }
// An Epic game of the account, not installed, downloaded by Nexus: the window opens.
function wantsInstallWindow(g, provider) {
  const o = g?.offers?.find(x => x.provider === provider);
  return (
    !demo &&
    provider === 'epic' &&
    o &&
    !o.installed &&
    o.namespace &&
    o.itemId &&
    state.settings.nexusDownloads !== false &&
    !state.progress?.[g.id]?.nexus
  );
}
async function openInstallDialog(id) {
  installDlg = { id, loading: true };
  renderInstallDialog();
  try {
    const o = await call('installOptions', id);
    installDlg = {
      id,
      opts: o,
      root: o.root,
      free: o.free,
      tags: new Set(o.components.map(c => c.tag)),
      dlcs: new Set(),
    };
  } catch (e) {
    installDlg = { id, error: e.message };
  }
  renderInstallDialog();
}
function installSize() {
  const o = installDlg.opts;
  if (!o.components.length) return o.installSize;
  return o.baseSize + o.components.filter(c => installDlg.tags.has(c.tag)).reduce((n, c) => n + c.size, 0);
}
function renderInstallDialog() {
  let dlg = $('#install-dialog');
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'install-dialog';
    dlg.className = 'install-dialog';
    dlg.addEventListener('close', () => (installDlg = null));
    document.body.append(dlg);
  }
  if (!installDlg) {
    if (dlg.open) dlg.close();
    return;
  }
  const g = game(installDlg.id) || { name: t('Игра') };
  const x = installDlg;
  let body;
  if (x.loading) body = `<p class="hint">${t('Загружаем сведения о файлах игры с серверов Epic…')}</p>`;
  else if (x.error)
    body = `<p class="watch-error">${esc(x.error)}</p><div class="install-buttons"><button class="secondary" data-install-client>${t('Через Epic Games Launcher')}</button><button class="secondary" data-install-cancel>${t('Закрыть')}</button></div>`;
  else {
    const o = x.opts;
    const size = installSize();
    const enough = !x.free || x.free > size + 512 * 1024 ** 2;
    body = `<div class="install-sizes"><div><small>${t('СКАЧАТЬ')}</small><strong>${bytesText(o.components.length ? Math.round((o.downloadSize * size) / Math.max(1, o.installSize)) : o.downloadSize)}</strong></div><div><small>${t('НА ДИСКЕ')}</small><strong>${bytesText(size)}</strong></div><div><small>${t('СВОБОДНО')}</small><strong class="${enough ? '' : 'warn'}">${x.free ? bytesText(x.free) : '—'}</strong></div></div><label class="field install-folder"><small>${t('ПАПКА')}</small><span>${esc(x.root)}\\${esc(o.folderName)}</span><button class="secondary" data-install-root>${t('Изменить…')}</button></label>${
      o.components.length
        ? `<h3>${t('Компоненты')}</h3><p class="hint">${t('Основные файлы игры ставятся всегда ({0}).', [bytesText(o.baseSize)])}</p>${o.components
            .map(
              c =>
                `<label class="check"><input type="checkbox" data-install-tag="${esc(c.tag)}" ${x.tags.has(c.tag) ? 'checked' : ''}> ${esc(c.label)} <small>${bytesText(c.size)}</small></label>`
            )
            .join('')}`
        : ''
    }${
      o.dlcs.length
        ? `<h3>${t('Дополнения из вашей библиотеки')}</h3>${o.dlcs
            .map(
              d =>
                `<label class="check"><input type="checkbox" data-install-dlc="${esc(d.appId)}" ${x.dlcs.has(d.appId) ? 'checked' : ''} ${d.installed ? 'disabled' : ''}> ${esc(d.title)}${d.installed ? ` <small>${t('установлено')}</small>` : ''}</label>`
            )
            .join('')}`
        : ''
    }${o.thirdParty ? `<p class="notice warning">${t('Эта игра работает через лаунчер издателя (EA, Ubisoft и т. п.): для игры понадобится он.')}</p>` : ''}${enough ? '' : `<p class="watch-error">${t('На этом диске может не хватить места.')}</p>`}<div class="install-buttons"><button class="primary" data-install-start ${x.busy ? 'disabled' : ''}>↓ ${t('Установить')}</button><button class="secondary" data-install-client>${t('Через Epic Games Launcher')}</button><button class="secondary" data-install-cancel>${t('Отмена')}</button></div><p class="hint install-import">${t('Игра уже есть на диске (после переустановки системы или с другого ПК)?')} <button class="link" data-install-import>${t('Указать её папку…')}</button></p>`;
  }
  dlg.innerHTML = `<button class="close" data-install-cancel aria-label="${t('Закрыть')}">×</button><h2>${t('Установка «{0}»', [esc(g.name)])}</h2><p class="hint">${t('Nexus скачает игру с серверов Epic сам — без Epic Games Launcher. Пауза и очередь — на странице «Загрузки».')}</p>${body}`;
  if (!dlg.open) dlg.showModal();
}
// The DLC of an installed Epic game (game page).
const ownedDlcState = new Map();
async function requestDlcs(id) {
  if (!api?.gameDlcs || demo || ownedDlcState.has(id)) return;
  ownedDlcState.set(id, null);
  try {
    ownedDlcState.set(id, await call('gameDlcs', id));
  } catch (e) {
    ownedDlcState.set(id, { error: e.message });
  }
  if (librarySelection === id) render();
}
function dlcBox(g) {
  const o = g.offers?.find(x => x.provider === 'epic');
  if (!o?.installed || !o.namespace || demo) return '';
  requestDlcs(g.id);
  const list = ownedDlcState.get(g.id);
  if (!list)
    return `<h2>${t('ДОПОЛНЕНИЯ')}</h2><div class="library-activity-box"><p class="hint">${t('Загружаем…')}</p></div>`;
  if (list.error) return '';
  if (!list.length) return '';
  return `<h2>${t('ДОПОЛНЕНИЯ')}</h2><div class="library-activity-box dlc-list">${list
    .map(
      d =>
        `<div class="dlc-row"><span>${esc(d.title)}</span>${
          d.installed
            ? `<small>${t('Установлено')}</small>`
            : d.downloading || state.progress?.[`${g.id}#${d.appId}`]
              ? `<small>${t('В загрузках')}</small>`
              : `<button class="secondary" data-dlc-install="${esc(d.appId)}">↓ ${t('Установить')}</button>`
        }</div>`
    )
    .join('')}</div>`;
}
// "Запуск игр": Epic without its launcher, cloud saves, Steam hidden in the tray.
function launchCard() {
  const s = state.settings;
  // What this system cannot do (see src/os.cjs) is not offered: macOS and Linux
  // start Epic games through Epic Games Launcher or Heroic / Legendary.
  const f = state.features || { epicDirect: true, epicDownloads: true, steamDownloads: true };
  const available = {
    epicDirectLaunch: f.epicDirect,
    epicCloudSaves: f.epicDirect,
    nexusDownloads: f.epicDownloads,
  };
  const check = (name, label, hint) =>
    available[name] === false
      ? ''
      : `<label class="check"><input type="checkbox" data-launch-setting="${name}" ${s[name] !== false ? 'checked' : ''} ${demo ? 'disabled' : ''}> ${label}</label>${hint ? `<p class="hint">${hint}</p>` : ''}`;
  const other = f.epicDirect
    ? ''
    : `<p class="hint">${state.platform === 'linux' ? t('Epic Games Launcher для Linux не существует: игры Epic устанавливаются и запускаются через Heroic Games Launcher или Legendary, Nexus находит их сам.') : t('На macOS игры Epic устанавливает и запускает Epic Games Launcher.')} ${t('Игры Steam устанавливает сам Steam.')}</p>`;
  return `<section class="settings-card launch-card"><h3>${t('Запуск игр')}</h3><p>${t('Nexus запускает игры сам, не открывая окна сторонних лаунчеров, где это возможно.')}</p>${other}${check(
    'epicDirectLaunch',
    t('Запускать игры Epic без Epic Games Launcher'),
    t(
      'Игра входит в ваш аккаунт Epic сама, как в Legendary и Heroic. Игры EA и Ubisoft, а также любые сбои Nexus передаёт Epic Launcher.'
    )
  )}${check(
    'epicCloudSaves',
    t('Синхронизировать облачные сохранения Epic'),
    t(
      'Перед игрой Nexus берёт более новое сохранение из облака, после выхода — загружает изменённое. Формат тот же, что у Epic Launcher. Перед заменой локальное сохранение копируется в «save-backups».'
    )
  )}${check(
    'steamSilent',
    t('Запускать Steam скрыто, только значок в трее'),
    t('Steam нужен играм для защиты, Steam Cloud и достижений, но его окно не появляется.')
  )}${check('steamCloseAfter', t('Закрывать Steam после игры, если его запустил Nexus'), '')}${check(
    'nexusDownloads',
    t('Устанавливать игры без окон лаунчеров'),
    t(
      'Игры Epic Nexus скачивает сам с серверов Epic (как Legendary): с паузой, докачкой, обновлениями и проверкой файлов. Игры Steam скачивает Steam в фоне, без своего окна.'
    )
  )}${state.platform === 'win32' || !state.platform ? check('shortcutOnInstall', t('Создавать ярлык на рабочем столе после установки'), t('Ярлык с иконкой игры. Когда игра удалена, Nexus убирает и её ярлык, и ярлык Steam или Epic.')) : ''}</section>`;
}
// "Загрузки": speed limit, allowed hours, auto-updates, notifications.
function downloadsCard() {
  const s = state.settings;
  const sch = s.downloadSchedule || { enabled: false, from: '01:00', to: '07:00' };
  const off = demo ? 'disabled' : '';
  const mb = s.downloadLimit ? +(s.downloadLimit / 1024).toFixed(1) : 0;
  const check = (id, on, label) =>
    `<label class="check"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} ${off}> ${label}</label>`;
  const limit = `<label class="field">${t('Ограничение скорости, МБ/с')} <input type="number" id="download-limit" min="0" max="10000" step="0.5" value="${mb}" ${off}><small>${t('0 — без ограничений')}</small></label>`;
  const hours = `${check('schedule-enabled', sch.enabled, t('Скачивать только в эти часы'))}<div class="time-range"><input type="time" id="schedule-from" value="${esc(sch.from)}" ${off}> — <input type="time" id="schedule-to" value="${esc(sch.to)}" ${off}></div><p class="hint">${t('Вне этих часов загрузки ждут; кнопка «Загрузить сейчас» запускает игру без ожидания.')}</p>`;
  const playing = `${check('download-pause-playing', s.downloadPauseWhilePlaying, t('Не скачивать, пока идёт игра'))}<p class="hint">${t('Загрузки ждут, пока открыта любая игра, и продолжаются через пару секунд после её закрытия — игре и стриму достаётся весь интернет. Программы из Steam (OBS, Wallpaper Engine) играми не считаются.')}</p>`;
  const steam = `${check('download-steam', s.downloadSteam, t('Применять и к загрузкам Steam'))}<p class="hint">${t('Ограничение скорости, часы и пауза во время игры передаются в клиент Steam (его «Настройки → Загрузки»), пока он открыт. Если вы сами продолжите загрузку в Steam, Nexus не остановит её до следующей паузы. Выключите — и Nexus вернёт прежний лимит Steam.')}</p>`;
  return `<section class="settings-card downloads-card"><h3>${t('Загрузки')}</h3><p>${t('Для игр, которые скачивает Nexus (Epic Games), а если включено ниже — и для загрузок Steam.')}</p>${limit}${hours}${playing}${steam}${check(
    'epic-auto-update',
    s.epicAutoUpdate !== false,
    t('Обновлять игры Epic автоматически')
  )}${check(
    'download-notify',
    s.downloadNotify !== false,
    t('Уведомлять, когда игра скачалась или обновилась')
  )}<button class="secondary" id="check-game-updates" ${off}>${t('Проверить обновления игр')}</button></section>`;
}
function updatesCard() {
  const u = state.updater || {};
  const text =
    {
      checking: t('Проверяем обновления…'),
      downloading: t('Загружаем версию {0}{1}', [
        esc(u.version || ''),
        u.percent ? ' · ' + u.percent + '%' : '',
      ]),
      ready: t('Версия {0} загружена', [esc(u.version || '')]),
      manual:
        typeof u.progress === 'number'
          ? t('Загружаем установщик версии {0}… {1}%', [esc(u.version || ''), u.progress])
          : t(
              'Вышла версия {0}. Nexus скачает установщик и запустит его: библиотека, аккаунты и настройки сохранятся.{1}',
              [esc(u.version || ''), u.error ? ' ' + esc(u.error) : '']
            ),
      current: t('Установлена последняя версия'),
      error: t('Ошибка обновления:') + ' ' + esc(u.error || ''),
      unsupported:
        state.platform === 'linux'
          ? t('Автообновление работает в версиях AppImage и .deb со страницы релизов.')
          : t('Автообновление работает в установленной версии (установщик Nexus Setup).'),
    }[u.status] || t('Проверка выполняется при запуске и каждые 6 часов.');
  const action =
    u.status === 'ready'
      ? `<button class="primary" id="install-update">${t('Перезапустить и обновить')}</button>`
      : u.status === 'manual'
        ? `<button class="primary" id="open-update" ${typeof u.progress === 'number' ? 'disabled' : ''}>${t('Скачать и установить')}</button>`
        : `<button class="secondary" id="check-update">${t('Проверить')}</button>`;
  const auto = u.manual ? t('Проверять обновления автоматически') : t('Загружать обновления автоматически');
  return `<section class="settings-card"><div class="settings-row"><div><h3>${t('Обновления · Nexus {0}', [esc(state.version || '')])}</h3><p>${text}</p>${
    u.status === 'manual' && Array.isArray(u.notes) && u.notes.length
      ? `<div class="update-notes"><small>${t('Что нового в {0}', [esc(u.version || '')])}</small><ul>${u.notes
          .slice(0, 4)
          .map(n => `<li>${esc(n)}</li>`)
          .join('')}</ul></div>`
      : ''
  }</div><div class="account-actions">${action}</div></div><label class="check"><input type="checkbox" id="auto-update" ${state.settings.autoUpdate !== false ? 'checked' : ''}> ${auto}</label><label class="check" title="${t('Бета-версии выходят раньше обычных и могут содержать ошибки. Вернуться можно, выключив галочку: следующая обычная версия заменит бету.')}"><input type="checkbox" id="beta-updates" ${state.settings.betaUpdates === true ? 'checked' : ''}> ${t('Получать бета-версии')}</label></section>`;
}
function accounts() {
  const list = state.accountList || [];
  const steamConnected = list.some(a => a.provider === 'steam' && a.status === 'connected');
  const epicConnected = list.some(a => a.provider === 'epic' && a.status === 'connected');
  return `${notice()}<div class="section-head"><h1>${t('Твои аккаунты')}</h1><button class="secondary" id="refresh-accounts">↻ ${t('Проверить вход')}</button></div><p class="subheading">${t('Несколько аккаунтов Steam и Epic Games в одной библиотеке.')}</p>${state.storageWarning ? `<div class="notice warning">${esc(state.storageWarning)}</div>` : ''}<div class="account-grid">
${steamAccountCard(steamConnected)}
${epicAccountCard(epicConnected)}</div>
${importCards(steamConnected, epicConnected)}
<section class="settings-card settings-link"><div class="settings-row"><div><h3>${t('Настройки Nexus')}</h3><p>${t('Запуск игр, загрузки, уведомления, обновления, внешние сервисы и резервная копия — на отдельной странице.')}</p></div><button class="secondary" data-page="settings">${t('Открыть настройки')}</button></div></section>`;
}

// «Настройки»: everything that is not an account, in sections with a menu on
// the left and a search over all of them (Ctrl+,). Every section is rendered;
// applySettingsFilter shows the chosen one or the cards matching the search,
// so typing in the search field never rebuilds the page.
// «Язык»: the names of the languages are written in their own language, so that a
// player who cannot read the current one still finds theirs.
function languageCard() {
  const current = state.settings.language || 'system';
  const option = (value, label) =>
    `<option value="${value}" ${current === value ? 'selected' : ''}>${esc(label)}</option>`;
  return `<section class="settings-card"><h3>Язык · Language</h3><p>${t('Язык интерфейса Nexus. Описания игр, метки и новости магазины тоже присылают на этом языке.')}</p><label class="field">${t('ЯЗЫК')}<select id="ui-language">${option('system', t('Как в системе'))}${option('ru', 'Русский')}${option('en', 'English')}</select></label></section>`;
}
const SETTINGS_SECTIONS = [
  { id: 'appearance', title: t('Внешний вид'), cards: () => appearanceCards() },
  { id: 'launch', title: t('Запуск игр'), cards: () => launchCard() },
  { id: 'downloads', title: t('Загрузки и диски'), cards: () => downloadsCard() + diskCard() },
  { id: 'social', title: t('Друзья, статус и оверлей'), cards: () => socialCard() },
  { id: 'updates', title: t('Обновления'), cards: () => updatesCard() },
  { id: 'services', title: t('Внешние сервисы'), cards: () => integrationsCard() + steamApiCard() },
  { id: 'backup', title: t('Резервная копия и диагностика'), cards: () => backupCard() },
  { id: 'keys', title: t('Горячие клавиши'), cards: () => hotkeysCard() },
  { id: 'language', title: t('Язык'), cards: () => languageCard() },
  {
    id: 'about',
    title: t('О Nexus'),
    cards: () =>
      `<section class="settings-card"><h3>Nexus ${esc(state.version || '')}</h3><p>${t('Независимый лаунчер для Windows, macOS и Linux, не связан с Valve и Epic Games. Покупку подтверждаешь на официальном сайте.')}</p><div class="account-actions"><button class="secondary" id="demo">${t('Посмотреть демонстрационную библиотеку')}</button><button class="ghost" id="welcome-again" title="${t('Окно входа появится при следующем запуске, если ни один аккаунт не подключён')}">${t('Показывать окно входа при запуске')}</button></div></section>`,
  },
];
let settingsSection = 'launch',
  settingsQuery = '';
function settingsPage() {
  const nav = SETTINGS_SECTIONS.map(
    s => `<button class="settings-nav-item" data-settings-section="${s.id}">${esc(s.title)}</button>`
  ).join('');
  const body = SETTINGS_SECTIONS.map(
    s => `<div class="settings-section" data-section="${s.id}"><h2>${esc(s.title)}</h2>${s.cards()}</div>`
  ).join('');
  return `${notice()}<div class="section-head"><h1>${t('Настройки')}</h1></div><div class="settings-layout"><nav class="settings-nav" aria-label="${t('Разделы настроек')}"><input id="settings-search" type="search" placeholder="${t('Поиск настроек')}" value="${esc(settingsQuery)}" aria-label="${t('Поиск настроек')}" autocomplete="off">${nav}<button class="settings-nav-item settings-nav-accounts" data-page="accounts">${t('Аккаунты Steam и Epic')} →</button></nav><div class="settings-body">${body}<p class="settings-nothing" hidden>${t('Ничего не найдено. Попробуйте другое слово.')}</p></div></div>`;
}
function applySettingsFilter() {
  const root = $('.settings-layout');
  if (!root) return;
  const q = settingsQuery.trim().toLowerCase();
  let found = 0;
  for (const section of root.querySelectorAll('.settings-section')) {
    let visible = 0;
    const title = section.querySelector('h2')?.textContent.toLowerCase() || '';
    for (const card of section.querySelectorAll('.settings-card')) {
      const show = q ? title.includes(q) || card.textContent.toLowerCase().includes(q) : true;
      card.hidden = !show;
      if (show) visible++;
    }
    section.hidden = q ? !visible : section.dataset.section !== settingsSection;
    if (!section.hidden) found += visible;
  }
  root.querySelector('.settings-nothing').hidden = found > 0;
  for (const b of root.querySelectorAll('[data-settings-section]'))
    b.classList.toggle('active', !q && b.dataset.settingsSection === settingsSection);
}
function openSettings(section) {
  if (section && SETTINGS_SECTIONS.some(s => s.id === section)) settingsSection = section;
  settingsQuery = '';
  if (page !== 'settings') return setPage('settings');
  render();
}
function accountHead(symbol, title, provider) {
  return `<div class="account-head"><span class="account-symbol">${symbol}</span><div><h2>${title}</h2><p>${esc(accountStatusText(state.accounts[provider]))}</p></div></div>${accountRows(provider)}`;
}
function steamAccountCard(connected) {
  const login = connected
    ? `<button class="secondary" data-login-add="steam">＋ ${t('Добавить аккаунт Steam')}</button>`
    : `<button class="primary" data-login="steam">${t('Войти в Steam')}</button>`;
  return `<section class="account-card">${accountHead('S', 'Steam', 'steam')}<p>${t('Вход на официальной странице Steam (Steam Guard работает как обычно). Игры аккаунта, время в игре и даты запуска загружаются автоматически.')}</p><label class="check"><input type="checkbox" data-remember="steam" ${state.settings.remember.steam ? 'checked' : ''}> ${t('Запомнить вход и восстанавливать автоматически')}</label><div class="account-actions">${login}<button class="ghost" data-browser="steam">${t('Открыть в браузере')} ↗</button></div></section>`;
}
function epicAccountCard(connected) {
  const login = connected
    ? `<button class="secondary" data-login-add="epic">＋ ${t('Добавить аккаунт Epic')}</button>`
    : `<button class="primary" data-login="epic">${t('Войти в Epic Games')}</button>`;
  const codeForm = `<form id="epic-code-form" class="form-row compact"><label class="field">${t('КОД ИЗ БРАУЗЕРА')}<input id="epic-code" autocomplete="off" placeholder="${t('authorizationCode или весь JSON со страницы')}"></label><button class="secondary" type="submit">${t('Подключить')}</button></form><div class="hint">${t('Если вход Google/Apple не открывается во встроенном окне: нажмите «Войти через браузер» и войдите. На странице с кодом нажмите Ctrl+A и Ctrl+C — Nexus сам заметит код в буфере обмена в течение 5 минут и подключит аккаунт. Можно и вставить код сюда вручную.')}</div>`;
  return `<section class="account-card">${accountHead('E', 'Epic Games', 'epic')}<p>${t('Вход через официальную страницу Epic. После входа Nexus получает токен библиотеки (как Legendary и Heroic); пароль не сохраняется.')}</p><label class="check"><input type="checkbox" data-remember="epic" ${state.settings.remember.epic ? 'checked' : ''}> ${t('Запомнить вход (токен обновления шифруется системой)')}</label><div class="account-actions">${login}<button class="ghost" data-browser="epic">${t('Войти через браузер')} ↗</button></div>${codeForm}</section>`;
}
// Wishlists and giveaways, then Steam collections.
function importCards(steamConnected, epicConnected) {
  return `<section class="settings-card"><h3>${t('Списки желаемого и раздачи')}</h3><p>${t('Списки желаемого подключённых аккаунтов Steam и Epic попадают в «Желаемое» Nexus сами: после входа и каждые 3 часа. Игра, убранная из списка в магазине, исчезает и из Nexus.')}</p><div class="account-actions"><button class="secondary" id="import-wishlists" ${steamConnected || epicConnected ? '' : 'disabled'}>↻ ${t('Синхронизировать сейчас')}</button></div><label class="check"><input type="checkbox" id="notify-giveaways" ${state.settings.notifyGiveaways !== false ? 'checked' : ''}> ${t('Уведомлять о новых бесплатных играх Epic')}</label><label class="check"><input type="checkbox" id="notify-wish-sales" ${state.settings.notifyWishSales !== false ? 'checked' : ''}> ${t('Уведомлять о скидках на игры из желаемого')}</label></section>
<section class="settings-card"><h3>${t('Коллекции Steam')}</h3><p>${t('Перенести коллекции, скрытые и избранные игры из клиента Steam (для подключённых аккаунтов). Динамические коллекции Steam — это правила фильтрации, они не переносятся.')}</p><div class="account-actions"><button class="secondary" id="import-collections" ${steamConnected ? '' : 'disabled'}>${t('Импортировать коллекции Steam')}</button></div></section>`;
}
function backupCard() {
  return `<section class="settings-card"><h3>${t('Резервная копия и диагностика')}</h3><p>${t('Копия содержит списки, коллекции, склейки, отслеживания цен и сохранённые библиотеки. Входы, токены и ключи в неё не попадают. Диагностика — отчёт для поиска проблем; токены, ключи и имя пользователя в нём скрыты.')}</p><div class="account-actions"><button class="secondary" id="export-backup">${t('Сохранить копию')}</button><button class="secondary" id="import-backup">${t('Восстановить из копии')}</button><button class="secondary" id="save-diagnostics">${t('Сохранить диагностику')}</button><button class="secondary" id="report-problem">${t('Сообщить о проблеме')}</button><button class="ghost" id="open-logs">${t('Открыть папку журналов')}</button><button class="ghost" id="clear-cache" title="${t('Картинки магазина и обложки скачаются заново. Входы и настройки останутся.')}">${t('Очистить кэш')}</button></div></section>`;
}
// Optional keys of outside services (IsThereAnyDeal, IGDB, SteamGridDB).
function integrationsCard() {
  const i = state.integrations || {};
  return `<section class="settings-card"><h3>${t('Внешние сервисы · необязательно')}</h3><p>${t('Бесплатные личные ключи включают дополнительные функции. Ключи шифруются системой и не попадают в интерфейс.')}</p>${i.encryption === false ? `<div class="notice warning">${t('Защищённое хранилище недоступно, ключи сохранить нельзя.')}</div>` : ''}
${keyField('itad', t('ISTHEREANYDEAL API KEY · цены в других магазинах, исторический минимум, склейка игр'), 'isthereanydeal.com → Apps → API key', i.itad?.enabled, i.itad?.error)}
${keyField('igdbId', t('IGDB · TWITCH CLIENT ID · описания, жанры, обложки, склейка игр'), 'dev.twitch.tv → Applications', i.igdb?.enabled, i.igdb?.error)}
${keyField('igdbSecret', 'IGDB · TWITCH CLIENT SECRET', t('секрет того же приложения Twitch'), i.igdb?.enabled, '')}
${keyField('sgdb', t('STEAMGRIDDB API KEY · вертикальные обложки для Epic и сторонних игр'), 'steamgriddb.com → Preferences → API', i.sgdb?.enabled, i.sgdb?.error)}</section>`;
}
function steamApiCard() {
  const saved = state.integrations?.steamWebApi?.enabled;
  return `<section class="settings-card"><h3>${t('Облачная библиотека Steam · импорт по Web API key')}</h3><p>${t('Запасной вариант, если автоматическая синхронизация недоступна. Работает только для подключённого аккаунта.')}</p><form id="steam-form" class="form-row"><label class="field">STEAMID64<input id="steam-id" inputmode="numeric" maxlength="17" autocomplete="off" placeholder="7656119…" value="${esc(state.accounts.steam?.steamId || '')}"></label><label class="field">${t('ЛИЧНЫЙ WEB API KEY')}<input id="api-key" type="password" autocomplete="off" placeholder="${saved ? t('Сохранён') : t('32 символа')}"></label><button class="primary" type="submit">${t('Импортировать')}</button></form></section>`;
}
function diskCard() {
  return `<section class="settings-card"><div class="settings-row"><div><h3>${t('Библиотеки на диске')}</h3><p>${esc(state.settings.steamRoot || (state.platform === 'linux' ? t('Steam определяется автоматически (также Flatpak и Snap), игры Epic — по спискам Heroic и Legendary.') : t('Steam определяется автоматически, Epic — по манифестам и LauncherInstalled.dat.')))}</p></div><button class="secondary" id="steam-root">${t('Указать папку Steam')}</button></div><label class="check"><input type="checkbox" id="auto-start" ${state.settings.autoStart ? 'checked' : ''}> ${t('Запускать Nexus при входе в систему')}</label></section>`;
}
const requestedPrices = new Map();
let priceWorkers = 0;
const priceQueue = [];
function requestVisiblePrices() {
  if (!api?.gamePrices || demo) return;
  const country = state.settings.storeCountry || 'US';
  for (const el of document.querySelectorAll('[data-price-game]')) {
    const rect = el.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > innerHeight + 800) continue;
    // The library shows no prices: only store cards ask for them.
    if (el.classList.contains('library-card') || el.classList.contains('library-game-page')) continue;
    const id = el.dataset.priceGame,
      g = game(id),
      key = id + ':' + country;
    if (!g || !priceOffers(g).length || Date.now() - (requestedPrices.get(key) || 0) < 300000) continue;
    if (
      g.storeOffers?.length &&
      g.storeOffers.every(o => o.country === country && (o.price || o.priceStatus === 'ready'))
    )
      continue;
    requestedPrices.set(key, Date.now());
    priceQueue.push({ id, country });
  }
  pumpPrices();
}
function pumpPrices() {
  while (priceWorkers < 3 && priceQueue.length) {
    const item = priceQueue.shift();
    if (item.country !== (state.settings.storeCountry || 'US')) continue;
    priceWorkers++;
    call('gamePrices', { id: item.id })
      .then(result => {
        if (result.country === (state.settings.storeCountry || 'US')) {
          detailPrices.set(item.id, result);
          refreshCards(new Set([item.id]));
        }
      })
      .catch(() => {})
      .finally(() => {
        priceWorkers--;
        pumpPrices();
      });
  }
}
// Store data (prices section) and download progress are applied to the game
// objects once per received state.
const derived = new WeakSet();
function applyDerived(s) {
  if (!s || derived.has(s)) return;
  derived.add(s);
  const prices = s.prices || {},
    progress = s.progress || {};
  for (const g of s.games || []) {
    const p = prices[g.id];
    if (p) {
      g.storeOffers = p.o;
      if (p.n && /^Steam #/.test(g.name)) g.name = p.n;
    }
    g.progress = progress[g.id] || null;
  }
  for (const g of s.catalog || []) {
    const p = prices[g.id];
    if (!p) continue;
    g.storeOffers = p.o;
    if (p.n) g.name = p.n;
    if (!g.image && p.i) g.image = p.i;
  }
}
// Updates only the cards of the given games (prices, progress, covers)
// instead of re-rendering the page.
function refreshCards(ids) {
  applyDerived(state);
  if (!ids.size) return;
  if (page === 'library' && librarySelection && ids.has(librarySelection)) return render();
  for (const id of ids) {
    const g = game(id);
    if (!g) continue;
    for (const el of document.querySelectorAll(`[data-price-game="${CSS.escape(id)}"]`)) {
      if (el.classList.contains('game-card')) el.outerHTML = card(g);
      else if (el.classList.contains('library-card')) el.outerHTML = libraryCard(g);
      else if (el.classList.contains('store-list-row')) {
        const box = el.querySelector('.list-row-price');
        if (box)
          box.innerHTML = salePrice(priceOffers(g).find(o => o.provider === 'steam') || priceOffers(g)[0]);
      }
    }
  }
  if (detailOpen() && ids.has(detailId)) renderDetail();
}
// The open/closed state of <details> panels survives re-rendering.
function rememberOpenPanels() {
  const panel = document.querySelector('.merge-suggestions');
  if (panel) suggestionsOpen = panel.open;
}
const PAGE_CRUMBS = {
  store: `${t('МАГАЗИН')} <span>${t('/ ОБЗОР')}</span>`,
  library: `${t('БИБЛИОТЕКА')} <span>${t('/ ВСЕ ИГРЫ')}</span>`,
  wishlist: `${t('КОЛЛЕКЦИЯ')} <span>${t('/ ЖЕЛАЕМОЕ')}</span>`,
  favorites: `${t('КОЛЛЕКЦИЯ')} <span>${t('/ ИЗБРАННОЕ')}</span>`,
  recent: `${t('БИБЛИОТЕКА')} <span>${t('/ НЕДАВНИЕ')}</span>`,
  downloads: `${t('БИБЛИОТЕКА')} <span>${t('/ ЗАГРУЗКИ')}</span>`,
  storage: `${t('БИБЛИОТЕКА')} <span>${t('/ ХРАНИЛИЩЕ')}</span>`,
  news: `${t('БИБЛИОТЕКА')} <span>${t('/ НОВОСТИ')}</span>`,
  activity: `${t('СООБЩЕСТВО')} <span>${t('/ АКТИВНОСТЬ ДРУЗЕЙ')}</span>`,
  profile: `${t('СООБЩЕСТВО')} <span>${t('/ ПРОФИЛЬ')}</span>`,
  review: `${t('ПРОФИЛЬ')} <span>${t('/ ИТОГИ NEXUS')}</span>`,
  friend: `${t('СООБЩЕСТВО')} <span>${t('/ ПРОФИЛЬ ДРУГА')}</span>`,
  tracking: `${t('МАГАЗИН')} <span>${t('/ СКИДКИ')}</span>`,
  accounts: `NEXUS <span>${t('/ АККАУНТЫ')}</span>`,
  settings: `NEXUS <span>${t('/ НАСТРОЙКИ')}</span>`,
};
function breadcrumb() {
  if (page === 'library' && librarySelection)
    return `${t('БИБЛИОТЕКА')} <span>/ ` + esc(game(librarySelection)?.name || t('ИГРА')) + '</span>';
  if (page === 'game') return `${t('МАГАЗИН')} <span>/ ` + esc(game(detailId)?.name || t('ИГРА')) + '</span>';
  if (page === 'community') return communityCrumb();
  return PAGE_CRUMBS[page];
}
// The page's own content; pages not listed (wishlist, favorites, recent…) are library views.
const PAGE_CONTENT = {
  store: () => store(),
  game: () => notice() + storeGamePage(),
  downloads: () => downloadsPage(),
  storage: () => storagePage(),
  news: () => newsPage(),
  activity: () => activityPage(),
  profile: () => profilePage(),
  review: () => reviewPage(),
  // Web pages are a webview drawn by renderCommunity.
  community: () => '',
  friend: () => friendPage(),
  accounts: () => accounts() + epicImportPanel(),
  settings: () => settingsPage(),
  tracking: () => dealsPage(),
};
function pageContent() {
  if (page === 'library' && librarySelection) return libraryGamePage();
  return (PAGE_CONTENT[page] || library)();
}
// Top menu items with a drop-down light up for every page of their menu; a web page
// belongs to the menu it was opened from (app-community.js).
function highlightNav() {
  const place = page === 'community' ? communityNav() : page;
  document
    .querySelectorAll('[data-nav-pages]')
    .forEach(el => el.classList.toggle('active', el.dataset.navPages.split(' ').includes(place)));
  document.querySelectorAll('.topbar nav .nav').forEach(el => {
    if (el.classList.contains('active')) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
}
// Window frame, version, counters and the active menu item.
function renderChrome() {
  document.body.dataset.page = page;
  // The window's own buttons lie over the top strip: on the right (Windows, Linux) or the left (macOS).
  document.body.classList.toggle('native-window', state.native === true && state.platform !== 'darwin');
  document.body.classList.toggle('mac-window', state.native === true && state.platform === 'darwin');
  const version = $('#app-version');
  if (version)
    version.textContent = [
      state.version,
      { win32: 'WINDOWS', darwin: 'MACOS', linux: 'LINUX' }[state.platform],
    ]
      .filter(Boolean)
      .join(' · ');
  applyAppearance();
  renderProfiles();
  renderLibraryTree();
  $('#lib-count').textContent = libraryGames().length;
  $('#wish-count').textContent = state.settings.wishlist.length;
  document
    .querySelectorAll('[data-page]')
    .forEach(el => el.classList.toggle('active', el.dataset.page === page));
  highlightNav();
  $('#breadcrumb').innerHTML = breadcrumb();
  renderStoreTools();
  $('#search').disabled = page === 'accounts' || page === 'settings';
  $('#mode-label').textContent = demo
    ? t('Демонстрационная библиотека')
    : api
      ? t('Локальная библиотека')
      : t('Просмотр интерфейса · без подключения');
  $('#mode-label').classList.toggle('demo-badge', demo);
}
function render() {
  // A full render covers every pending change.
  dataChanged = false;
  changedCards.clear();
  applyDerived(state);
  rememberOpenPanels();
  if (librarySelection && !filteredLibrary().some(g => g.id === librarySelection)) librarySelection = null;
  rememberView();
  renderFriends();
  renderChrome();
  const shotStrip = document.querySelector('#store-game .sg-thumbs')?.scrollLeft || 0;
  $('#content').innerHTML = pageContent();
  if (page === 'game') keepShotStrip(shotStrip);
  if (page === 'settings') applySettingsFilter();
  renderCommunity();
  renderPropsDialog();
  $('#footer-status').textContent = state.warnings[0] || '';
  renderDownloads();
  requestVisiblePrices();
  if (page === 'store' && !query.trim()) {
    requestHome();
    requestDlc();
    requestRecommendations();
  }
}
function showDetail(id, fromLibrary = false) {
  closeNews();
  hideHover();
  hideLibraryHover();
  // A game of the library opens its library page from the library, its side panel, storage and downloads.
  if (
    (fromLibrary || ['library', 'favorites', 'recent', 'storage', 'downloads'].includes(page)) &&
    activeGames().some(g => g.id === id)
  ) {
    page = 'library';
    librarySelection = id;
    libraryProvider = null;
    render();
    requestAchievements(id);
    $('#main').scrollTop = 0;
    return;
  }
  // Any other game opens its store page, like the Steam store.
  if (!game(id)) return;
  openGamePage(id);
  $('#main').scrollTop = 0;
}
function pickProvider(id) {
  const g = game(id);
  const available = g?.offers || g?.storeOffers || [{ provider: 'steam' }, { provider: 'epic' }];
  return (
    available.find(o => o.provider === state.settings.preferred[id])?.provider ||
    available.find(o => o.provider === 'steam')?.provider ||
    available[0]?.provider ||
    'steam'
  );
}
function openGamePage(id) {
  if (detailId !== id) {
    gameShot = 0;
    gameAboutOpen = false;
    gameReqOs = 'windows';
  }
  detailId = id;
  selectedProvider = pickProvider(id);
  page = 'game';
  librarySelection = null;
  render();
  refreshDetailPrice();
  requestDeals(id);
  ensurePreview(id);
  loadStorePage(id);
}
// The store page of a game is open (it replaced the old pop-up window).
function detailOpen() {
  return page === 'game' && !!detailId && !!$('#store-game');
}
let gameShot = 0; // the item shown large in the media block (trailers first, then screenshots)
let gameAboutOpen = false; // «Читать дальше» under «Об этой игре»
let gameReqOs = 'windows'; // the tab of «Системные требования»
// The full Steam store page of a game (about, requirements, languages…).
const storePageState = new Map(); // game id → { loading, data, error }
async function loadStorePage(id) {
  const old = storePageState.get(id);
  if (!api?.gameStorePage || demo || old?.loading || (old && !old.error)) return;
  storePageState.set(id, { loading: true, data: null, error: '' });
  try {
    storePageState.set(id, { loading: false, data: await call('gameStorePage', { id }), error: '' });
  } catch (e) {
    storePageState.set(id, { loading: false, data: null, error: e.message });
  }
  if (detailId === id && detailOpen()) renderDetail();
}
// Trailers are HLS streams; they are listed only where this Chromium plays them.
let hlsSupport = null;
function playableMovie(m) {
  if (m.mp4 || m.webm) return m.mp4 || m.webm;
  hlsSupport ??= !!document.createElement('video').canPlayType('application/vnd.apple.mpegurl');
  return hlsSupport ? m.hls : '';
}
// A game's page in the store, laid out like the Steam store page: the title,
// media with the capsule and summary beside them, the purchase blocks and
// «Об этой игре» on the left, details, features and languages on the right.
function storeGamePage() {
  const g = game(detailId);
  if (!g)
    return `<div id="store-game" class="empty"><h2>${t('Игра не найдена')}</h2><button class="secondary" data-page="store">← ${t('В магазин')}</button></div>`;
  const st = storePageState.get(g.id);
  const sp = st?.data || null;
  const appId = sp?.appId || String(g.steam || g.storeOffers?.find(o => o.provider === 'steam')?.appId || '');
  const c = {
    appId,
    steamUrl: /^\d+$/.test(appId) ? `https://store.steampowered.com/app/${appId}/` : '',
    epicUrl: sp?.url || g.storeOffers?.find(o => o.provider === 'epic')?.url || '',
    desc: sp?.short || gameDescription(g),
    release: sgRelease(g, sp),
  };
  const bg = safeImage(sp?.background);
  const crumbs = [t('Все игры'), sp?.genres?.[0], g.name].filter(Boolean).map(esc).join(' &gt; ');
  const hub = appId
    ? `<button class="sg-hub" data-open-link="https://steamcommunity.com/app/${esc(appId)}">${t('Центр сообщества')} ↗</button>`
    : c.epicUrl
      ? `<button class="sg-hub" data-open-link="${esc(c.epicUrl)}">${t('Страница в Epic Games Store')} ↗</button>`
      : '';
  return `<div id="store-game" class="store-game ${bg ? 'has-bg' : ''}" ${bg ? `style="--sg-bg:url('${esc(bg)}')"` : ''}><div class="sg-crumbs">${crumbs}</div><div class="sg-head"><h1>${esc(g.name)}</h1>${hub}</div><div class="sg-top">${sgMedia(g, sp)}${sgSide(g, sp, c)}</div>${sgQueue(g, c)}<div class="sg-columns">${sgLeft(g, sp, st, c)}${sgRight(g, sp, c)}</div></div>`;
}
// The release date: Steam's text, the date from the catalogue, or a store's text.
function sgRelease(g, sp) {
  if (sp?.release?.date) return sp.release.date;
  if (Number(g.released))
    return new Date(Number(g.released)).toLocaleDateString(I18N.locale(), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  return priceOffers(g).find(o => typeof o.releaseDate === 'string' && o.releaseDate)?.releaseDate || '';
}
function sgFact(label, value) {
  return value ? `<dt>${label}:</dt><dd>${value}</dd>` : '';
}
function sgNames(list) {
  return (list || []).map(esc).join(', ');
}
function sgSection(title, body) {
  return `<section class="sg-section"><h2>${title}</h2>${body}</section>`;
}
function sgBox(body) {
  return `<div class="sg-box">${body}</div>`;
}
// Media: trailers, then screenshots; the chosen one big, the strip under it.
function sgMedia(g, sp) {
  const big = u => u.replace(/\.600x338\.jpg/, '.1920x1080.jpg');
  const shots = sp?.screenshots?.length
    ? sp.screenshots.map(s => ({ thumb: s.thumb || s.full, full: s.full || s.thumb }))
    : gameScreens(g, 12).map(u => ({ thumb: u, full: big(u) }));
  const items = [
    ...(sp?.movies || [])
      .map(m => ({ movie: true, thumb: m.thumb, src: playableMovie(m), name: m.name }))
      .filter(m => m.src),
    ...shots.map(s => ({ movie: false, thumb: safeImage(s.thumb), full: safeImage(s.full) })),
  ].filter(x => x.thumb);
  const cur = items[Math.min(gameShot, items.length - 1)];
  const main = !cur
    ? `<div class="sg-shot sg-shot-art">${artTag(g)}</div>`
    : cur.movie
      ? `<div class="sg-shot"><video src="${esc(cur.src)}" poster="${esc(cur.thumb)}" controls autoplay muted playsinline></video></div>`
      : `<div class="sg-shot"><img src="${esc(cur.full)}" data-fallback="${esc(cur.thumb)}" alt="" referrerpolicy="no-referrer"></div>`;
  const thumb = (x, i) =>
    `<button class="sg-thumb ${x.movie ? 'movie' : ''} ${x === cur ? 'active' : ''}" data-game-shot="${i}" aria-label="${x.movie ? t('Трейлер:') + ' ' + esc(x.name) : t('Скриншот') + ' ' + (i + 1)}"><img src="${esc(x.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer"></button>`;
  const strip = items.length > 1 ? `<div class="sg-thumbs">${items.map(thumb).join('')}</div>` : '';
  const index = cur ? items.indexOf(cur) : 0;
  const arrows =
    items.length > 1
      ? `<button class="sg-shot-arrow left" data-game-shot="${(index - 1 + items.length) % items.length}" aria-label="${t('Предыдущее')}">‹</button><button class="sg-shot-arrow right" data-game-shot="${(index + 1) % items.length}" aria-label="${t('Следующее')}">›</button><span class="sg-shot-count">${index + 1} / ${items.length}</span>`
      : '';
  return `<div class="sg-media" data-shots="${items.length}"><div class="sg-shot-wrap">${main}${arrows}</div>${strip}</div>`;
}
// Beside the media: capsule, summary, reviews, release, developer, tags.
function sgSide(g, sp, c) {
  const capsule = safeImage(sp?.header) || safeImage(g.capsule);
  const tags = [...new Set([...(g.tags || []), ...priceOffers(g).flatMap(o => o.tags || [])])]
    .filter(t => t && t !== 'Моя библиотека')
    .slice(0, 12);
  const art = capsule
    ? `<img src="${esc(capsule)}" data-fallback="${esc(artwork(g))}" alt="" referrerpolicy="no-referrer">`
    : artTag(g);
  const release = esc(c.release) + (sp?.release?.soon ? ` <small>${t('(скоро)')}</small>` : '');
  const tagList = tags.length
    ? `<p class="sg-tags-title">${t('Популярные метки для этого продукта:')}</p><div class="sg-tags">${tags.map(tag => `<span>${tagText(tag)}</span>`).join('')}</div>`
    : '';
  return `<div class="sg-side"><div class="sg-capsule">${art}</div>${c.desc ? `<p class="sg-desc">${esc(t(c.desc))}</p>` : ''}<dl class="sg-facts">${sgFact(t('Обзоры'), reviewLine(g))}${sgFact(t('Дата выхода'), release)}</dl><dl class="sg-facts">${sgFact(t('Разработчик'), sgNames(sp?.developers))}${sgFact(t('Издатель'), sgNames(sp?.publishers))}</dl>${tagList}</div>`;
}
// The bar under the media: wishlist, favourites, price watch, the store link.
function sgQueue(g, c) {
  const owned = activeGames().find(x => x.id === g.id);
  const favorite = owned
    ? `<button class="sg-queue-btn" id="favorite">${has('favorites', g.id) ? '★ ' + t('В избранном') : '☆ ' + t('В избранное')}</button>`
    : '';
  const store = c.steamUrl
    ? `<button class="sg-queue-btn" data-open-link="${esc(c.steamUrl)}">${t('Открыть в Steam')} ↗</button>`
    : c.epicUrl
      ? `<button class="sg-queue-btn" data-open-link="${esc(c.epicUrl)}">${t('Открыть в Epic Games')} ↗</button>`
      : '';
  return `<div class="sg-queue"><button class="sg-queue-btn" id="detail-wish">${has('wishlist', g.id) ? '♥ ' + t('В желаемом') : '♡ ' + t('Добавить в желаемое')}</button>${favorite}<button class="sg-queue-btn" id="watch-price" ${demo || selectedProvider === 'custom' ? 'disabled' : ''}>♧ ${t('Следить за ценой · {0}', [names[selectedProvider] || ''])}</button><button class="sg-queue-btn" id="open-tracking">${t('Мои отслеживания')} →</button><span class="sg-queue-gap"></span><button class="sg-queue-btn" id="refresh-detail-price" title="${t('Обновить цену')}">↻</button>${store}</div>`;
}
// Left column: purchase, critics, about, requirements, legal.
function sgLeft(g, sp, st, c) {
  const requirements = sgRequirements(sp);
  return `<div class="sg-left">${demo ? `<div class="notice warning">${t('Демонстрационная карточка. Внешние действия отключены.')}</div>` : ''}${ownershipBadge(g)}${detailPanel(g, sp)}${
    sp?.critics ? sgSection(t('Обзоры'), `<div class="sg-rich sg-critics">${sp.critics}</div>`) : ''
  }${storeDlcSection(g)}${sgSection(t('Об этой игре'), sgAbout(sp, st, c.desc && t(c.desc)))}${
    requirements ? sgSection(t('Системные требования'), requirements) : ''
  }${sp?.legal ? `<p class="sg-legal">${esc(sp.legal)}</p>` : ''}</div>`;
}
// «Об этой игре»: Steam's text folded under «Читать дальше», or the short description.
function sgAbout(sp, st, desc) {
  const loading =
    st?.loading && !sp
      ? `<p class="hint">${t('Загружаем страницу Steam…')}</p>`
      : st?.error
        ? `<p class="hint">${esc(st.error)}</p>`
        : '';
  if (sp?.about)
    return `<div class="sg-about ${gameAboutOpen ? 'open' : ''}"><div class="sg-rich">${sp.about}</div></div>${
      gameAboutOpen ? '' : `<button class="sg-more" data-sg-more>${t('Читать дальше')}</button>`
    }`;
  return desc ? `<p class="sg-rich">${esc(desc)}</p>${loading}` : loading;
}
// System requirements with a tab per system.
function sgRequirements(sp) {
  const reqs = sp?.requirements || {};
  const osNames = { windows: 'Windows', mac: 'macOS', linux: 'SteamOS + Linux' };
  const os = reqs[gameReqOs] ? gameReqOs : Object.keys(reqs)[0];
  if (!os) return '';
  const tabs =
    Object.keys(reqs).length > 1
      ? `<div class="sg-os">${Object.keys(reqs)
          .map(
            k =>
              `<button class="${k === os ? 'active' : ''}" data-sg-os="${k}">${osNames[k] || esc(k)}</button>`
          )
          .join('')}</div>`
      : '';
  return `${tabs}<div class="sg-req"><div class="sg-rich">${reqs[os].minimum || ''}</div><div class="sg-rich">${reqs[os].recommended || ''}</div></div>`;
}
// Right column: details and links, Metacritic, features, languages, achievements.
function sgRight(g, sp, c) {
  return `<div class="sg-right">${sgDetails(g, sp, c)}${sgMetacritic(sp)}${sgFeatures(sp)}${sgLanguages(sp)}${sgAchievements(sp, c.appId)}</div>`;
}
function sgDetails(g, sp, c) {
  const links = [
    sp?.website && [t('Посетить сайт'), sp.website],
    c.steamUrl && [t('Страница в Steam'), c.steamUrl],
    c.epicUrl && [t('Страница в Epic Games Store'), c.epicUrl],
    c.appId && [t('Центр сообщества'), `https://steamcommunity.com/app/${c.appId}`],
    c.appId && [t('Обсуждения'), `https://steamcommunity.com/app/${c.appId}/discussions/`],
    sp?.metacritic?.url && ['Metacritic', sp.metacritic.url],
  ].filter(Boolean);
  const facts =
    sgFact(t('Название'), esc(sp?.name || g.name)) +
    sgFact(t('Жанр'), sgNames(sp?.genres)) +
    sgFact(t('Разработчик'), sgNames(sp?.developers)) +
    sgFact(t('Издатель'), sgNames(sp?.publishers)) +
    sgFact(t('Дата выхода'), esc(c.release));
  const linkList = links.length
    ? `<div class="sg-links">${links.map(([n, u]) => `<button class="sg-link" data-open-link="${esc(u)}">${n} ↗</button>`).join('')}</div>`
    : '';
  return sgBox(`<dl class="sg-details">${facts}</dl>${linkList}`);
}
function sgMetacritic(sp) {
  if (!sp?.metacritic) return '';
  const score = sp.metacritic.score;
  return sgBox(
    `<div class="sg-meta"><b class="${score >= 75 ? 'good' : score >= 50 ? 'mixed' : 'bad'}">${score}</b><span>Metascore</span></div>`
  );
}
function sgFeatures(sp) {
  if (!sp?.features?.length) return '';
  return sgBox(
    `<ul class="sg-features">${sp.features.map(f => `<li data-feature="${f.id}">${esc(f.name)}</li>`).join('')}</ul>`
  );
}
function sgLanguages(sp) {
  if (!sp?.languages?.length) return '';
  const row = l =>
    `<tr><td>${esc(l.name)}</td><td>${l.ui === false ? '' : '✔'}</td><td>${l.audio ? '✔' : ''}</td></tr>`;
  return sgBox(
    `<h3>${t('Языки:')}</h3><table class="sg-langs"><thead><tr><th></th><th>${t('Интерфейс')}</th><th>${t('Озвучка')}</th></tr></thead><tbody>${sp.languages.map(row).join('')}</tbody></table>`
  );
}
function sgAchievements(sp, appId) {
  const a = sp?.achievements;
  if (!a?.total) return '';
  const icons = a.list
    .slice(0, 4)
    .map(
      x =>
        `<img src="${esc(x.icon)}" alt="" title="${esc(x.name)}" loading="lazy" referrerpolicy="no-referrer">`
    )
    .join('');
  const all =
    a.total > 4 && appId
      ? `<button class="sg-ach-all" data-open-link="https://steamcommunity.com/stats/${esc(appId)}/achievements/">${t('Показать все ({0})', [a.total])}</button>`
      : '';
  return sgBox(
    `<h3>${t('Достижения в Steam')} <small>${a.total}</small></h3><div class="sg-ach">${icons}${all}</div>`
  );
}
// Prices in other shops and the historical low (IsThereAnyDeal, optional).
const dealsState = new Map();
function dealsBlock(id) {
  if (!state.integrations?.itad?.enabled)
    return demo
      ? ''
      : `<p class="hint deals-hint">${t('Исторический минимум цены в Steam и Epic появится после добавления ключа IsThereAnyDeal в «Настройках» → «Внешние сервисы».')}</p>`;
  const d = dealsState.get(id + ':' + (state.settings.storeCountry || 'US'));
  if (!d || d.loading)
    return `<div class="deals"><h3>${t('История цен Steam и Epic')}</h3><p class="hint">${t('Загружаем цены IsThereAnyDeal…')}</p></div>`;
  if (d.error)
    return `<div class="deals"><h3>${t('История цен Steam и Epic')}</h3><p class="watch-error">${esc(d.error)}</p></div>`;
  if (!d.found)
    return `<div class="deals"><h3>${t('История цен Steam и Epic')}</h3><p class="hint">${t('IsThereAnyDeal не знает эту игру.')}</p></div>`;
  return `<div class="deals"><h3>${t('История цен Steam и Epic')}</h3>${d.historyLow ? `<p class="history-low">${t('Исторический минимум:')} <b>${esc(money(d.historyLow))}</b></p>` : ''}<ul>${d.deals
    .slice(0, 6)
    .map(
      x =>
        `<li><span>${esc(x.shop)}</span><b>${esc(money(x.price))}</b>${x.cut ? `<em>−${x.cut}%</em>` : ''}${x.storeLow ? `<small>${t('минимум {0}', [esc(money(x.storeLow))])}</small>` : ''}</li>`
    )
    .join(
      ''
    )}</ul><p class="hint">${t('Данные IsThereAnyDeal; учитываются только Steam и Epic Games.')}</p></div>`;
}
async function requestDeals(id) {
  if (!api?.gameDeals || demo || !state.integrations?.itad?.enabled) return;
  const key = id + ':' + (state.settings.storeCountry || 'US'),
    old = dealsState.get(key);
  if (old && (old.loading || Date.now() - (old.checkedAt || 0) < 600000)) return;
  dealsState.set(key, { loading: true });
  try {
    dealsState.set(key, { ...(await call('gameDeals', { id })), checkedAt: Date.now() });
  } catch (e) {
    dealsState.set(key, { error: e.message, checkedAt: Date.now() });
  }
  if (detailId === id && detailOpen()) renderDetail();
}
function renderDetail() {
  const el = $('#store-game');
  if (page !== 'game' || !el) return;
  const strip = el.querySelector('.sg-thumbs')?.scrollLeft || 0;
  el.outerHTML = storeGamePage();
  keepShotStrip(strip);
}
// A redraw of the store page builds the miniature strip anew (scrolled to the first one):
// it keeps its place, and the chosen picture is brought into view.
function keepShotStrip(left = 0) {
  const strip = document.querySelector('#store-game .sg-thumbs');
  if (!strip) return;
  strip.scrollLeft = left;
  const active = strip.querySelector('.sg-thumb.active');
  if (!active) return;
  const a = active.offsetLeft - strip.offsetLeft,
    w = active.offsetWidth;
  if (a < strip.scrollLeft || a + w > strip.scrollLeft + strip.clientWidth)
    strip.scrollLeft = Math.max(0, a - (strip.clientWidth - w) / 2);
}
// The purchase blocks of a game's store page, one per store, as on Steam:
// «Купить …» with the price and a green button, or «Играть» for a game you own.
function detailPanel(g, sp = null) {
  const owned = activeGames().find(x => x.id === g.id);
  const providers = [
    ...new Set([
      ...(g.storeOffers || []).map(x => x.provider),
      ...(owned?.offers || []).map(x => x.provider),
    ]),
  ];
  if (!providers.length) providers.push('steam', 'epic');
  const blocks = providers.map(p => purchaseBlock(g, p, owned, sp)).join('');
  return `<div id="detail-content" class="sg-buy">${blocks}${bestBadge(g)}<p class="hint">${t('Оплата и выбор издания происходят в официальном магазине. Перед покупкой проверь аккаунт, регион и состав издания.')}</p>${dealsBlock(g.id)}</div>`;
}
// One store's block: play or install a game you have, buy one you do not.
function purchaseBlock(g, p, owned, sp) {
  const offer = owned?.offers.find(x => x.provider === p),
    sale = g.storeOffers?.find(x => x.provider === p),
    mine = ownsOffer(sale || offer) || offer?.owned === true;
  const head = `${sgPlatforms(p, sp)}<small class="sg-store">${names[p] || esc(p)}${p === 'steam' ? ' · ' + t('в приоритете') : ''}${mine ? ' · ✓ ' + t('уже есть на аккаунте') : ''}</small>`;
  if (offer) {
    const label = offer.installed
      ? '▶ ' + t('Играть')
      : p === 'epic' && (state.settings.nexusDownloads === false || !offer.namespace)
        ? t('Открыть в Epic')
        : '↓ ' + t('Установить');
    const action = isRunning(g.id)
      ? `<button class="sg-cart stop" data-sg-act="detail-stop" title="${t('Закрыть игру; сохранения уйдут в облако')}">■ ${t('Закрыть')}</button>`
      : `<button class="sg-cart" data-sg-act="play" data-sg-provider="${esc(p)}" ${demo ? 'disabled' : ''}>${label}</button>`;
    const where = offer.installed ? t('Установлена') : mine ? t('В библиотеке') : t('Найдена на диске');
    return `<div class="sg-purchase"><h2>${offer.installed ? t('Играть в') : t('Установить')} ${esc(g.name)}</h2>${head}<div class="sg-action"><div class="sg-price">${where}</div>${action}</div></div>`;
  }
  if (p === 'custom') return '';
  const canBuy = !demo && !mine && !!sale?.url;
  const title = sale?.name && sale.name !== g.name ? sale.name : g.name;
  return `<div class="sg-purchase"><h2>${t('Купить {0}', [esc(title)])}</h2>${head}<div class="sg-action"><div class="sg-price">${salePrice(sale)}</div><button class="sg-cart" data-buy="${esc(p)}" ${canBuy ? '' : 'disabled'}>${mine ? t('В библиотеке') : t('Купить в') + ' ' + (names[p] || p) + ' ↗'}</button></div>${accountSelect(p, 'buy-account-' + p)}</div>`;
}
// The system icons of a purchase block (Steam says which; Epic sells for Windows here).
function sgPlatforms(p, sp) {
  const pl = p === 'steam' && sp?.platforms ? sp.platforms : { windows: true };
  return `<span class="sg-platforms">${pl.windows ? '<i class="win" title="Windows"></i>' : ''}${pl.mac ? '<i class="mac" title="macOS"></i>' : ''}${pl.linux ? '<i class="linux" title="SteamOS + Linux"></i>' : ''}</span>`;
}
// Back / forward like the Steam client: every page and opened game is a step.
const viewHistory = [];
let viewIndex = -1,
  restoringView = false;
// The part of a page that is a step of its own: a section of my profile
// («Загрузки», «Библиотека», значки…) or of a friend's profile, the address of a web page.
function viewSub() {
  if (page === 'community') return webPageSub();
  if (page === 'profile') return JSON.stringify([profileTab, profileView || null]);
  if (page === 'friend') return JSON.stringify([friendState.id, friendState.view || '']);
  return '';
}
function rememberView() {
  const view = {
    page,
    game: page === 'library' ? librarySelection : page === 'game' ? detailId : null,
    sub: viewSub(),
  };
  const current = viewHistory[viewIndex];
  if (
    !restoringView &&
    !(current && current.page === view.page && current.game === view.game && current.sub === view.sub)
  ) {
    viewHistory.splice(viewIndex + 1);
    viewHistory.push(view);
    if (viewHistory.length > 50) viewHistory.shift();
    viewIndex = viewHistory.length - 1;
  }
  restoringView = false;
  $('#nav-back').disabled = viewIndex <= 0;
  $('#nav-forward').disabled = viewIndex >= viewHistory.length - 1;
}
// «←» «→», Alt+←/→, the side buttons: a web page steps through its own history first.
function historyStep(step) {
  if (!communityStep(step)) return goHistory(step);
}
function goHistory(step) {
  const view = viewHistory[viewIndex + step];
  if (!view) return;
  viewIndex += step;
  restoringView = true;
  hideHover();
  hideLibraryHover();
  page = view.page;
  librarySelection =
    view.page === 'library' && view.game && activeGames().some(g => g.id === view.game) ? view.game : null;
  restoreViewSub(view);
  if (view.page === 'game') {
    if (!game(view.game)) page = 'store';
    else return (openGamePage(view.game), ($('#main').scrollTop = 0));
  }
  render();
  $('#main').scrollTop = 0;
}
function restoreViewSub(view) {
  if (!view.sub) return;
  if (view.page === 'community') return restoreWebPage(view.sub);
  try {
    const [a, b] = JSON.parse(view.sub);
    if (view.page === 'profile') {
      profileTab = a || profileTab;
      profileView = b || null;
    } else if (view.page === 'friend' && a) {
      if (friendState.id !== a) {
        friendState = { id: a, loading: false, data: null, error: '' };
        loadFriend();
      }
      friendState = { ...friendState, view: b || '' };
    }
  } catch {}
}
// Bottom bar like the Steam client: "ЗАГРУЗКИ" with the running downloads.
function renderDownloads() {
  recordSpeed();
  const el = $('#footer-downloads'),
    bar = $('#footer-downloads-bar');
  if (!el) return;
  const list = Object.entries(state.progress || {});
  if (bar) bar.style.width = '0';
  // The button's look: at rest, downloading, or waiting (paused, queued, an error).
  const waiting = ['paused', 'queued', 'scheduled', 'error'];
  el.closest('.footer-downloads').dataset.state = !list.length
    ? ''
    : waiting.includes(list[0][1].state)
      ? 'waiting'
      : 'active';
  if (!list.length) {
    el.textContent = t('Нет активных загрузок');
    return;
  }
  const [id, p] = list[0];
  const name = game(id)?.name || t('Игра');
  el.textContent =
    (list.length > 1 ? `${t('{0} загрузки', [list.length])} · ` : '') + `${name} · ${progressText(p)}`;
  if (bar && Number.isFinite(p.percent)) bar.style.width = p.percent + '%';
  // The downloads page follows the progress without a full render.
  if (page === 'downloads' && $('.download-list') && $('.download-list').children.length === list.length) {
    const html = downloadsPage();
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    $('.download-list').replaceWith(tmp.querySelector('.download-list'));
    const graph = tmp.querySelector('.speed-graph');
    if (graph && $('.speed-graph')) $('.speed-graph').replaceWith(graph);
    else if (graph) $('.download-list').before(graph);
    showSpeedAt();
  }
}
// The main tab the window opens with next time: the one used last.
const LAST_PAGE_KEY = 'nexus.lastPage';
// The page to reopen after the window reloads itself (a change of language).
const REOPEN_KEY = 'nexus.reopen';
const RESTORABLE_PAGES = [
  'store',
  'library',
  'wishlist',
  'tracking',
  'activity',
  'news',
  'profile',
  'downloads',
];
function rememberPage(p) {
  if (!RESTORABLE_PAGES.includes(p)) return;
  try {
    localStorage.setItem(LAST_PAGE_KEY, p);
  } catch {}
}
function lastPage() {
  try {
    // «Стартовая страница» in «Внешний вид», or the page used last.
    const start = appearanceStartPage();
    if (start) return start;
    const p = localStorage.getItem(LAST_PAGE_KEY);
    return appearanceAllows(RESTORABLE_PAGES.includes(p) ? p : 'store');
  } catch {
    return 'store';
  }
}
async function setPage(p) {
  closeNews();
  rememberPage(p);
  hideHover();
  hideLibraryHover();
  clearTimeout(searchTimer);
  searchSequence++;
  searchState = { items: [], providers: {}, loading: false, query: '', start: 0 };
  page = p;
  librarySelection = null;
  filter = 'all';
  libraryLimit = LIBRARY_PAGE;
  query = '';
  $('#search').value = '';
  render();
  $('#main').scrollTop = 0;
}
async function buy(p) {
  if (demo) throw Error(t('В демонстрационном режиме покупка отключена'));
  const account = ($('#buy-account-' + p) || $('#buy-account'))?.value || undefined;
  // The purchase dialog inside Nexus; the separate store window only without it.
  if (await checkoutStart(detailId, p, account)) return;
  const r = await call('buy', { id: detailId, provider: p, account });
  if (r?.opened)
    toast(
      t('Открыт официальный магазин{0}. Проверь издание перед оплатой.', [
        r.account ? ' · ' + t('аккаунт') + ' ' + r.account : '',
      ])
    );
}
// A top-menu drop-down closes once a page is picked, even with the mouse still over it.
document.addEventListener('click', event => {
  const group = event.target.closest('.nav-group');
  if (!group || !event.target.closest('[data-page],[data-open-link]')) return;
  group.classList.add('closed');
  document.activeElement?.blur?.();
});
document.addEventListener('mouseout', event => {
  const group = event.target.closest?.('.nav-group.closed');
  if (group && !group.contains(event.relatedTarget)) group.classList.remove('closed');
});

// ---- «Добавить игру»: a file, a folder of games, or a search of this PC ----------
const isWindowsUi = () => /Windows/i.test(navigator.userAgent);
async function addGameFile() {
  state = await call('add');
  demo = false;
  await setPage('library');
}
function addGameMenu() {
  if (!isWindowsUi() || !api?.findOtherGames) return addGameFile();
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'nx-dialog add-game-dialog';
    d.innerHTML = `<form method="dialog"><h2>${t('Добавить игру')}</h2><div class="add-game-choices"><button value="file"><strong>${t('Файл игры (.exe)')}</strong><small>${t('Одна игра: выберите её .exe')}</small></button><button value="folder"><strong>${t('Папка с играми')}</strong><small>${t('Например, D:\\Games: каждая подпапка — игра. Nexus запомнит папку')}</small></button><button value="scan"><strong>${t('Найти игры на компьютере')}</strong><small>${t('GOG, другие лаунчеры и папки Games — всё, что не Steam и не Epic')}</small></button></div><div class="nx-dialog-actions"><button value="cancel" class="secondary">${t('Отмена')}</button></div></form>`;
    document.body.append(d);
    d.addEventListener('click', e => {
      if (e.target === d) d.close('cancel');
    });
    d.addEventListener('close', () => {
      const choice = d.returnValue;
      d.remove();
      resolve(
        run(async () => {
          if (choice === 'file') return addGameFile();
          if (choice === 'folder') {
            const list = await call('addGamesFolder');
            if (list) return otherGamesDialog(list, true);
          }
          if (choice === 'scan') {
            toast(t('Ищем игры на компьютере…'));
            return otherGamesDialog(await call('findOtherGames'), true);
          }
        })
      );
    });
    d.showModal();
    d.querySelector('button[value=file]').focus();
  });
}
// The found games with ticks: the ticked ones are added; unticked ones are not
// offered again. «Не сейчас» changes nothing.
const OTHER_SOURCES = { gog: 'GOG', programs: t('Программы Windows'), folder: t('Папка') };
function otherGamesDialog(list, asked = false) {
  if (!list?.length) {
    if (asked) toast(t('Новых игр вне Steam и Epic не найдено'));
    return Promise.resolve();
  }
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.className = 'nx-dialog other-games-dialog';
    d.innerHTML = `<form method="dialog"><h2>${t('Найдено игр вне Steam и Epic: {0}', [list.length])}</h2><p>${t('Отметьте, какие добавить в «Другие игры». Неотмеченные Nexus больше не предложит.')}</p><div class="other-games-list">${list
      .map(
        (g, i) =>
          `<label class="other-game"><input type="checkbox" data-other="${i}" checked><span><strong>${esc(g.name)}</strong><small>${esc(OTHER_SOURCES[g.source] || '')} · ${esc(g.exe)}</small></span></label>`
      )
      .join(
        ''
      )}</div><div class="nx-dialog-actions"><button value="later" class="secondary">${t('Не сейчас')}</button><button value="ok" class="primary">${t('Добавить отмеченные')}</button></div></form>`;
    document.body.append(d);
    d.addEventListener('close', () => {
      const ok = d.returnValue === 'ok';
      const picked = [...d.querySelectorAll('[data-other]')].map(el => [list[el.dataset.other], el.checked]);
      d.remove();
      resolve(
        run(async () => {
          if (!ok) return;
          const add = picked.filter(([, on]) => on).map(([g]) => ({ name: g.name, exe: g.exe }));
          const skip = picked.filter(([, on]) => !on).map(([g]) => g.dir);
          if (skip.length) await call('ignoreOtherGames', skip);
          if (add.length) {
            state = await call('addOtherGames', add);
            demo = false;
            filter = 'custom';
            await setPage('library');
            toast(t('Добавлено в «Другие игры»: {0}', [add.length]));
          }
        })
      );
    });
    d.showModal();
  });
}

// ☰ in the panel: the list of orders, the current one ticked.
function toggleSortMenu(button) {
  const open = document.getElementById('sort-menu');
  if (open) return open.remove();
  const menu = document.createElement('div');
  menu.id = 'sort-menu';
  menu.className = 'sort-menu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML = `<small>${t('Порядок')}</small>${Object.entries(SORT_NAMES)
    .map(
      ([v, n]) =>
        `<button role="menuitemradio" aria-checked="${librarySort === v}" data-sort="${v}">${librarySort === v ? '✓' : ''}<span>${n[0].toUpperCase() + n.slice(1)}</span></button>`
    )
    .join('')}`;
  const box = button.getBoundingClientRect();
  menu.style.left = `${Math.round(box.left)}px`;
  menu.style.top = `${Math.round(box.bottom + 4)}px`;
  document.body.append(menu);
  const close = e => {
    if (e.type === 'keydown' && e.key !== 'Escape') return;
    if (e.type === 'click' && (menu.contains(e.target) || button.contains(e.target))) return;
    menu.remove();
    document.removeEventListener('click', close, true);
    document.removeEventListener('keydown', close, true);
  };
  setTimeout(() => {
    document.addEventListener('click', close, true);
    document.addEventListener('keydown', close, true);
  });
  menu.addEventListener('click', e => {
    const item = e.target.closest('[data-sort]');
    if (!item) return;
    menu.remove();
    setLibrarySort(item.dataset.sort);
  });
}
