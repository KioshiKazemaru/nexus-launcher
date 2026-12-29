// «Свойства…» of a library game (right-click menu, the ⚙ button on the game page):
// a window like Steam's game properties — Общие, Установленные файлы, Дополнения.
// The boxes are the ones of the game page; their handlers act on librarySelection,
// which the window sets to its game.
/* global state, demo, api, esc, $, names, activeGames, has, bytesText, storageState, loadStorage,
   launchOptionsBox, trackProcessBox, collectionsBox, selectedLibraryOffer, gameMenuSelect, gameMenuDir,
   GAME_MENU_ACTIONS, run, call, render, dlcBox */
let propsDlg = null; // { id, tab }

const PROPS_TABS = { general: t('Общие'), files: t('Установленные файлы'), dlc: t('Дополнения') };

function propsGeneral(g) {
  return `<label class="check"><input type="checkbox" data-props-toggle="favorite" ${has('favorites', g.id) ? 'checked' : ''}> ${t('В избранном')}</label><label class="check"><input type="checkbox" data-props-toggle="hide" ${g.hidden ? 'checked' : ''}> ${t('Скрыть игру в библиотеке')}</label><label class="check"><input type="checkbox" data-props-toggle="private" ${g.private ? 'checked' : ''} ${demo ? 'disabled' : ''}> ${t('Приватная: друзья не видят, что вы в неё играете')}</label><p class="hint">${g.offers?.some(o => o.provider === 'steam') ? t('Steam скроет от других саму игру, статус «В игре» и время в ней. Если пригласить друга в игру, он увидит, что вы в ней.') : t('Nexus не сообщит об этой игре друзьям.')} ${t('Discord может заметить игру сам — это выключается в его настройках.')}</p>${launchOptionsBox(g)}${trackProcessBox(g)}${collectionsBox(g)}`;
}
function propsFiles(g) {
  const sizes = new Map(
    (storageState.data?.drives || []).flatMap(d => d.games || []).map(x => [`${x.id}|${x.provider}`, x.size])
  );
  const offers = (g.offers || []).filter(o => o.installed);
  if (!offers.length)
    return `<p class="hint">${t('Игра не установлена на этом компьютере.')}</p><button class="primary" data-props-act="play" ${demo ? 'disabled' : ''}>↓ ${t('Установить')}</button>`;
  return offers
    .map(o => {
      const dir = gameMenuDir(o);
      const size = sizes.get(`${g.id}|${o.provider}`);
      const busy = !!state.progress?.[g.id];
      return `<section class="props-install"><h3>${esc(names[o.provider] || o.provider)}</h3><p class="props-path">${dir ? esc(dir) : t('Папка неизвестна')}</p><p class="hint">${t('Размер на диске: {0}', [size ? bytesText(size) : storageState.loading ? t('считаем…') : '—'])}</p><div class="props-buttons">${dir ? `<button class="secondary" data-open-folder="${esc(dir)}">${t('Обзор…')}</button>` : ''}${o.provider !== 'custom' && !busy ? `<button class="secondary" data-props-act="verify" data-provider="${esc(o.provider)}">${t('Проверить целостность файлов')}</button>` : ''}${state.platform !== 'darwin' && !demo ? `<button class="secondary" data-props-act="shortcut">${state.settings.shortcuts?.[g.id] ? t('Удалить ярлык с рабочего стола') : t('Ярлык на рабочий стол')}</button>` : ''}${o.provider === 'epic' && !busy ? `<button class="secondary" data-move-game="${esc(g.id)}">${t('Переместить…')}</button>` : ''}${o.provider !== 'custom' && !busy ? `<button class="secondary danger" data-uninstall="${esc(o.provider)}" data-game-id="${esc(g.id)}">${t('Удалить с устройства')}</button>` : ''}</div></section>`;
    })
    .join('');
}
function renderPropsDialog() {
  let dlg = $('#props-dialog');
  if (!propsDlg) {
    if (dlg?.open) dlg.close();
    return;
  }
  const g = activeGames().find(x => x.id === propsDlg.id);
  if (!g) {
    propsDlg = null;
    if (dlg?.open) dlg.close();
    return;
  }
  if (!dlg) {
    dlg = document.createElement('dialog');
    dlg.id = 'props-dialog';
    dlg.className = 'install-dialog props-dialog';
    dlg.addEventListener('close', () => (propsDlg = null));
    document.body.append(dlg);
  }
  // Typing in a field of the window: a redraw would take the text away.
  if (
    dlg.open &&
    dlg.contains(document.activeElement) &&
    document.activeElement.matches('input[type=text], input:not([type])')
  )
    return;
  if (propsDlg.tab === 'files' && !storageState.data && !storageState.loading) loadStorage();
  const tab = propsDlg.tab;
  const body = tab === 'files' ? propsFiles(g) : tab === 'dlc' ? gameDlcSection(g) : propsGeneral(g);
  dlg.innerHTML = `<button class="close" data-props-close aria-label="${t('Закрыть')}">×</button><h2>${esc(g.name)}</h2><div class="props-layout"><nav class="props-tabs" role="tablist">${Object.entries(
    PROPS_TABS
  )
    .map(
      ([k, v]) =>
        `<button role="tab" data-props-tab="${k}" aria-selected="${k === tab}" class="${k === tab ? 'active' : ''}">${v}</button>`
    )
    .join('')}</nav><div class="props-body" role="tabpanel">${body}</div></div>`;
  if (!dlg.open) dlg.showModal();
}
function openProps(id, tab = 'general') {
  if (!activeGames().some(x => x.id === id)) return;
  gameMenuSelect(id);
  propsDlg = { id, tab };
  renderPropsDialog();
}

// A DLC row: its store page in Nexus (the «Свойства» window closes first).
document.addEventListener('click', event => {
  const row = event.target.closest('[data-dlc-page]');
  if (!row || !/^\d+$/.test(row.dataset.dlcPage)) return;
  $('#props-dialog')?.open && $('#props-dialog').close();
  const name = row.querySelector('.dlc-name')?.textContent || '';
  run(() =>
    showDetail(
      game('steam:' + row.dataset.dlcPage)
        ? 'steam:' + row.dataset.dlcPage
        : stubSteamApp(row.dataset.dlcPage, name)
    )
  );
});
document.addEventListener('click', event => {
  const open = event.target.closest('[data-props-open]');
  if (open) return openProps(open.dataset.propsOpen, open.dataset.propsTabOpen || 'general');
  const dlg = event.target.closest('#props-dialog');
  if (!dlg || !propsDlg) return;
  const el = event.target.closest('button');
  if (event.target === dlg) return dlg.close(); // a click on the backdrop
  if (!el) return;
  if (el.dataset.propsClose !== undefined) return dlg.close();
  if (el.dataset.propsTab) {
    propsDlg.tab = el.dataset.propsTab;
    return renderPropsDialog();
  }
  if (el.dataset.propsAct) {
    const id = propsDlg.id;
    if (el.dataset.propsAct === 'play') dlg.close();
    run(() => GAME_MENU_ACTIONS[el.dataset.propsAct]?.(id, el));
  }
});
document.addEventListener('change', event => {
  const el = event.target.closest('#props-dialog [data-props-toggle]');
  if (!el || !propsDlg) return;
  const id = propsDlg.id;
  run(() => GAME_MENU_ACTIONS[el.dataset.propsToggle](id));
});

// ---- DLC of a Steam game: the library page, «Свойства» → «Дополнения», the store page ----
const steamDlcState = new Map(); // app id → null (loading) | { items, total, known } | { error }
function dlcAppOf(g) {
  const id = String(
    g?.offers?.find(o => o.provider === 'steam')?.appId ||
      g?.steam ||
      g?.storeOffers?.find(o => o.provider === 'steam')?.appId ||
      ''
  );
  return /^\d{1,10}$/.test(id) ? id : '';
}
async function requestSteamDlc(appId) {
  if (!api?.gameDlc || demo || !appId || steamDlcState.has(appId)) return;
  steamDlcState.set(appId, null);
  try {
    steamDlcState.set(appId, await call('gameDlc', { appId }));
  } catch (e) {
    steamDlcState.set(appId, { error: e.message });
  }
  render();
}
function dlcPrice(d) {
  if (d.owned) return `<span class="dlc-owned">✓ ${t('Есть')}</span>`;
  if (d.comingSoon) return `<span class="hint">${t('Скоро')}</span>`;
  if (d.free) return `<span>${t('Бесплатно')}</span>`;
  if (!d.price) return '';
  return `${d.discount ? `<b class="dlc-discount">−${d.discount}%</b> <s>${esc(d.originalPrice)}</s> ` : ''}<span>${esc(d.price)}</span>`;
}
function dlcRows(list) {
  return list
    .map(
      d =>
        `<div class="dlc-row ${d.owned ? 'owned' : ''}"><button class="dlc-open" data-dlc-page="${esc(d.appId)}" title="${t('Открыть страницу дополнения')}"><span class="dlc-name">${esc(d.name)}</span><span class="dlc-price">${dlcPrice(d)}</span></button><button class="link" data-open-link="https://store.steampowered.com/app/${esc(d.appId)}/" title="${t('Страница в Steam')}">↗</button></div>`
    )
    .join('');
}
// → { appId, data } or the html to show while loading or after an error ('' = nothing).
function steamDlcData(g) {
  const appId = dlcAppOf(g);
  if (!appId || demo || !api?.gameDlc) return { html: '' };
  requestSteamDlc(appId);
  const data = steamDlcState.get(appId);
  if (!data) return { html: `<p class="hint">${t('Загружаем дополнения…')}</p>` };
  if (data.error) return { html: `<p class="hint">${esc(data.error)}</p>` };
  return { appId, data };
}
function dlcCountLine(data) {
  const owned = data.items.filter(d => d.owned).length;
  return data.known ? t('есть {0} из {1}', [owned, data.total]) : `${data.total}`;
}
// Library page, right column: a few DLC and the way to all of them.
function dlcSummary(g) {
  const r = steamDlcData(g);
  if (!r.data)
    return r.html ? `<h2>${t('ДОПОЛНЕНИЯ')}</h2><div class="library-activity-box">${r.html}</div>` : '';
  if (!r.data.total) return '';
  const list = [...r.data.items].sort((a, b) => b.owned - a.owned).slice(0, 5);
  return `<h2>${t('ДОПОЛНЕНИЯ · {0}', [dlcCountLine(r.data)])}</h2><div class="library-activity-box dlc-list">${dlcRows(list)}<button class="link" data-props-open="${esc(g.id)}" data-props-tab-open="dlc">${t('Все дополнения ({0})', [r.data.total])} →</button></div>`;
}
// «Свойства» → «Дополнения»: every DLC of the game, and the Epic ones of an installed Epic game.
function gameDlcSection(g) {
  const r = steamDlcData(g);
  const epic = typeof dlcBox === 'function' ? dlcBox(g) : '';
  const steam = r.data
    ? r.data.total
      ? `<p class="hint">Steam · ${dlcCountLine(r.data)}${r.data.known ? '' : ' ' + t('(войдите в Steam, чтобы видеть купленные)')}</p><div class="dlc-list props-dlc">${dlcRows(r.data.items)}</div>`
      : `<p class="hint">${t('У этой игры нет дополнений в Steam.')}</p>`
    : r.html;
  return steam || epic
    ? steam + epic
    : `<p class="hint">${t('Дополнения показываются у игр Steam и у установленных игр Epic Games.')}</p>`;
}
// The store page of a game: «Дополнительный контент для этой игры», like Steam.
function storeDlcSection(g) {
  const r = steamDlcData(g);
  if (!r.data || !r.data.total) return '';
  const more = r.data.total > 10;
  return `<section class="sg-section"><h2>${t('Дополнительный контент для этой игры')}</h2><div class="dlc-list sg-dlc">${dlcRows(r.data.items.slice(0, 10))}</div>${more ? `<button class="link" data-open-link="https://store.steampowered.com/dlc/${esc(r.appId)}/">${t('Все дополнения в Steam ({0})', [r.data.total])} ↗</button>` : ''}</section>`;
}
