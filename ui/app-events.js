// Nexus window, part 5 of 6: Clicks, changes, forms and the search field.
// The parts are classic scripts loaded in order by index.html and share one
// global scope (see eslint.config.cjs); app-boot.js starts the window.

// What a click on a button does. A button is found by its data attributes first
// (CLICK_BY_DATA, in order: the first test that passes wins), then by its
// data-sg-act or id (CLICK_BY_ID). app-social.js has its own listener for the
// buttons of the profile pages.
const CLICK_BY_DATA = [
  [
    el => el.dataset.settingsSection,
    async el => {
      settingsSection = el.dataset.settingsSection;
      settingsQuery = '';
      const input = $('#settings-search');
      if (input) input.value = '';
      applySettingsFilter();
      $('#main').scrollTop = 0;
    },
  ],
  [
    el => el.dataset.unwatch,
    async el => {
      state = await call('removeWatch', el.dataset.unwatch);
      render();
    },
  ],
  [
    el => el.dataset.page,
    async el => {
      return setPage(el.dataset.page);
    },
  ],
  [
    el => el.dataset.filter,
    async el => {
      page = 'library';
      filter = el.dataset.filter;
      render();
    },
  ],
  [
    el => el.dataset.libraryView,
    async el => {
      state = api
        ? await call('libraryView', el.dataset.libraryView)
        : { ...state, settings: { ...state.settings, libraryView: el.dataset.libraryView } };
      filter = 'all';
      render();
      if (
        el.dataset.libraryView === 'owned' &&
        api &&
        ['steam', 'epic'].some(
          p =>
            state.accounts[p]?.status === 'connected' &&
            !['loading', 'ready'].includes(state.libraryState?.[p]?.status)
        )
      )
        call('syncLibraries')
          .then(next => {
            state = next;
            render();
          })
          .catch(e => toast(e.message));
    },
  ],
  [
    el => el.dataset.friend,
    async el => {
      showFriend(el.dataset.friend);
    },
  ],
  [
    el => el.dataset.installCancel !== undefined,
    async el => {
      installDlg = null;
      renderInstallDialog();
    },
  ],
  [
    el => el.dataset.installRoot !== undefined && installDlg?.opts,
    async el => {
      const r = await call('chooseInstallRoot', installDlg.root);
      if (r) Object.assign(installDlg, r);
      renderInstallDialog();
    },
  ],
  [
    el => el.dataset.installClient !== undefined && installDlg,
    async el => {
      const gid = installDlg.id;
      installDlg = null;
      renderInstallDialog();
      const r = await call('clientAction', { id: gid, provider: 'epic', action: 'install' });
      state = r.state;
      render();
      toast(
        r.result.viaLibrary
          ? t('Открыта библиотека Epic Games: выберите игру там.')
          : t('Установка передана Epic Games Launcher.')
      );
    },
  ],
  [
    el => el.dataset.installStart !== undefined && installDlg?.opts,
    async el => {
      const x = installDlg;
      x.busy = true;
      renderInstallDialog();
      try {
        const r = await call('startInstall', {
          id: x.id,
          root: x.root,
          tags: x.opts.components.length ? [...x.tags] : null,
          dlcs: [...x.dlcs],
        });
        state = r.state;
        installDlg = null;
        renderInstallDialog();
        render();
        toast(t('Загрузка началась — прогресс на странице «Загрузки».'));
      } catch (e) {
        x.busy = false;
        x.error = '';
        renderInstallDialog();
        throw e;
      }
    },
  ],
  [
    el => el.dataset.installImport !== undefined && installDlg,
    async el => {
      const gid = installDlg.id;
      const r = await call('importGame', gid);
      if (r.result.how === 'canceled') return;
      installDlg = null;
      renderInstallDialog();
      state = r.state;
      render();
      toast(
        r.result.missing
          ? t('Игра найдена. Не хватает или повреждено файлов: {0} — Nexus докачает их.', [r.result.missing])
          : t('Игра найдена и добавлена — можно играть.')
      );
    },
  ],
  [
    el => el.dataset.openFolder,
    async el => {
      await call('openGameFolder', el.dataset.openFolder);
    },
  ],
  [
    el => el.dataset.moveGame,
    async el => {
      el.disabled = true;
      const r = await call('moveGame', el.dataset.moveGame);
      state = r.state;
      storageState.data = null;
      render();
      if (r.result.how === 'moving') toast(t('Переносим игру в {0}…', [r.result.to]));
    },
  ],
  [
    el => el.dataset.storageSort !== undefined,
    async el => {
      storageSort = el.dataset.storageSort || null;
      render();
    },
  ],
  [
    el => el.id === 'storage-refresh',
    async el => {
      storageState.data = null;
      render();
    },
  ],
  [
    el => el.id === 'library-move',
    async el => {
      el.disabled = true;
      const r = await call('moveGame', librarySelection);
      state = r.state;
      render();
      if (r.result.how === 'moving') toast(t('Переносим игру в {0}…', [r.result.to]));
    },
  ],
  [
    el => el.dataset.dlcInstall,
    async el => {
      el.disabled = true;
      const r = await call('installDlc', { id: librarySelection, appId: el.dataset.dlcInstall });
      state = r.state;
      ownedDlcState.delete(librarySelection);
      render();
      toast(t('Дополнение добавлено в загрузки.'));
    },
  ],
  [
    el => el.dataset.downloadAction,
    async el => {
      el.disabled = true;
      const action = el.dataset.downloadAction;
      const r = await call('downloadControl', { id: el.dataset.downloadId || librarySelection, action });
      state = r.state;
      render();
      if (action === 'update' || action === 'repair')
        toast(
          action === 'update'
            ? t('Обновление началось — прогресс на странице «Загрузки».')
            : t('Проверяем файлы игры…')
        );
    },
  ],
  [
    el => el.dataset.steamDownload,
    async el => {
      el.disabled = true;
      try {
        const r = await call('steamDownload', {
          id: el.dataset.downloadId,
          action: el.dataset.steamDownload,
        });
        state = r.state;
      } finally {
        render();
      }
    },
  ],
  [
    el => el.dataset.clientDownloads,
    async el => {
      await call('openClientDownloads', el.dataset.clientDownloads);
    },
  ],
  [
    el => el.dataset.listStore,
    async el => {
      listStore = el.dataset.listStore;
      listPreviewId = null;
      render();
      requestBrowse(storeList);
    },
  ],
  [
    el => el.dataset.storeList,
    async el => {
      storeList = el.dataset.storeList;
      listPreviewId = null;
      render();
      requestBrowse(storeList);
      document.querySelector('.store-lists')?.scrollIntoView({ block: 'nearest' });
    },
  ],
  [
    el => el.hasAttribute('data-library-back'),
    async el => {
      librarySelection = null;
      render();
    },
  ],
  [
    el => el.dataset.libraryProvider,
    async el => {
      libraryProvider = el.dataset.libraryProvider;
      if (api && !demo) state = await call('preferred', { id: librarySelection, provider: libraryProvider });
      else state.settings.preferred[librarySelection] = libraryProvider;
      render();
    },
  ],
  [
    el => el.dataset.storePlatform,
    async el => {
      storeProvider = el.dataset.storePlatform;
      featuredIndex = 0;
      render();
    },
  ],
  [
    el => el.dataset.featureStep,
    async el => {
      const count = Math.max(1, featuredItems().length);
      featuredIndex = (featuredIndex + Number(el.dataset.featureStep) + count) % count;
      updateShowcase();
    },
  ],
  [
    el => el.dataset.featureIndex !== undefined,
    async el => {
      featuredIndex = Number(el.dataset.featureIndex);
      updateShowcase();
    },
  ],
  [
    el => el.dataset.storeTag !== undefined,
    async el => {
      storeTag = storeTag === el.dataset.storeTag ? null : el.dataset.storeTag;
      render();
      $('#store-catalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
  ],
  [
    el => el.dataset.storeTagClear !== undefined,
    async el => {
      storeTag = null;
      render();
    },
  ],
  [
    el => el.dataset.listFilter,
    async el => {
      filter = el.dataset.listFilter;
      libraryLimit = LIBRARY_PAGE;
      render();
    },
  ],
  [
    el => el.dataset.detail,
    async el => {
      return showDetail(el.dataset.detail, !!el.closest('#library-tree'));
    },
  ],
  [
    el => el.dataset.wish,
    async el => {
      return toggleWish(el.dataset.wish);
    },
  ],
  [
    el => el.dataset.epicStoreSignin,
    async el => {
      await call('epicStoreSignIn', el.dataset.epicStoreSignin);
    },
  ],
  [
    el => el.dataset.wishFilter,
    async el => {
      wishFilter = el.dataset.wishFilter;
      render();
    },
  ],
  [
    el => el.dataset.dealsProvider,
    async el => {
      dealsProvider = el.dataset.dealsProvider;
      render();
    },
  ],
  [
    el => el.dataset.login || el.dataset.loginAdd,
    async el => {
      const provider = el.dataset.login || el.dataset.loginAdd;
      await call('login', { provider, add: !!el.dataset.loginAdd });
      toast(t('Вход выполняется на официальной странице магазина.'));
    },
  ],
  [
    el => el.dataset.claim,
    async el => {
      toast(t('Открываем магазин…'));
      checkoutShow(
        await call('checkoutClaim', {
          appId: el.dataset.claim,
          account: $('#claim-account')?.value || undefined,
        })
      );
    },
  ],
  [
    el => el.dataset.collection !== undefined,
    async el => {
      collectionFilter = el.dataset.collection || null;
      page = 'library';
      librarySelection = null;
      libraryLimit = LIBRARY_PAGE;
      render();
    },
  ],
  [
    el => el.dataset.deleteCollection,
    async el => {
      state = await call('deleteCollection', el.dataset.deleteCollection);
      collectionFilter = null;
      render();
      toast(t('Коллекция удалена. Игры остались в библиотеке.'));
    },
  ],
  [
    el => el.dataset.uninstall,
    async el => {
      const r = await call('uninstallGame', {
        id: el.dataset.gameId || librarySelection,
        provider: el.dataset.uninstall,
      });
      storageState.data = null;
      state = r.state;
      render();
      const res = r.result;
      if (res.how === 'started') toast(t('Удаление началось — прогресс на странице «Загрузки».'));
      else if (res.how === 'running') toast(t('Игра уже удаляется — прогресс на странице «Загрузки».'));
      else if (res.how === 'client')
        toast(
          res.result?.how === 'canceled'
            ? t('Действие отменено.')
            : res.result?.viaLibrary
              ? t('Открыта библиотека Epic Games: удалите игру там.')
              : el.dataset.uninstall === 'steam'
                ? t('Steam удалит игру сам — подтвердите удаление в окне Steam.')
                : t('Запрос на удаление передан клиенту — подтвердите его там.')
        );
    },
  ],
  [
    el => el.dataset.clientAction,
    async el => {
      const g = activeGames().find(x => x.id === librarySelection);
      const provider = selectedLibraryOffer(g)?.provider;
      const r = await call('clientAction', {
        id: librarySelection,
        provider,
        action: el.dataset.clientAction,
      });
      state = r.state;
      render();
      toast(
        r.result.how === 'client-install'
          ? t('Устанавливаем лаунчер. После входа в аккаунт игра откроется в нём.')
          : r.result.how === 'canceled'
            ? t('Действие отменено.')
            : r.result.viaLibrary
              ? t('Открыта библиотека Epic Games: выберите игру там.')
              : {
                  verify: t('Проверка файлов запущена в клиенте.'),
                  uninstall: t('Запрос на удаление передан клиенту — подтвердите его там.'),
                  install: t('Установка передана клиенту.'),
                }[el.dataset.clientAction]
      );
    },
  ],
  [
    el => el.dataset.fullHistory,
    async el => {
      const list = await call('watchHistory', el.dataset.fullHistory);
      const box = el.closest('details')?.querySelector('ul');
      if (box)
        box.innerHTML = list
          .slice()
          .reverse()
          .map(h => `<li>${new Date(h.at).toLocaleString(I18N.locale())} · ${esc(money(h))}</li>`)
          .join('');
      el.remove();
    },
  ],
  [
    el => el.dataset.linkA,
    async el => {
      state = await call('linkGames', { a: el.dataset.linkA, b: el.dataset.linkB });
      render();
      toast(t('Игры объединены'));
    },
  ],
  [
    el => el.dataset.split,
    async el => {
      state = await call('splitGame', el.dataset.split);
      librarySelection = null;
      render();
      toast(t('Игра разделена по магазинам'));
    },
  ],
  [
    el => el.dataset.saveKey || el.dataset.clearKey,
    async el => {
      const name = el.dataset.saveKey || el.dataset.clearKey;
      const input = document.querySelector(`[data-key-input="${name}"]`);
      const value = el.dataset.clearKey ? '' : input?.value.trim() || '';
      if (el.dataset.saveKey && !value) throw Error(t('Введите ключ'));
      state = await call('setKey', { name, value });
      render();
      toast(value ? t('Ключ сохранён') : t('Ключ удалён'));
    },
  ],
  [
    el => el.dataset.browser,
    async el => {
      await call('browser', el.dataset.browser);
      toast(
        el.dataset.browser === 'epic'
          ? t(
              'Войдите в браузере, затем скопируйте authorizationCode со страницы и вставьте его в поле «Код из браузера».'
            )
          : t('Открыт системный браузер. Его сессия хранится отдельно от Nexus.')
      );
    },
  ],
  [
    el => el.dataset.forget,
    async el => {
      state = await call('forget', el.dataset.forget);
      render();
      toast(t('Сессия Nexus удалена. Официальный клиент остаётся в своём аккаунте.'));
    },
  ],
  [
    el => el.dataset.buy,
    async el => {
      return buy(el.dataset.buy);
    },
  ],
  [
    el => el.dataset.sgMore !== undefined,
    async el => {
      gameAboutOpen = true;
      renderDetail();
    },
  ],
  [
    el => el.dataset.sgOs,
    async el => {
      gameReqOs = el.dataset.sgOs;
      renderDetail();
    },
  ],
  [
    el => el.dataset.gameShot !== undefined,
    async el => {
      gameShot = Number(el.dataset.gameShot) || 0;
      renderDetail();
    },
  ],
];
// ← / → on the store page of a game: the previous / next picture.
document.addEventListener('keydown', e => {
  if (page !== 'game' || e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (e.target.closest?.('input, textarea, select, [contenteditable="true"], video')) return;
  const total = Number(document.querySelector('.sg-media')?.dataset.shots) || 0;
  if (total < 2) return;
  e.preventDefault();
  gameShot = (Math.min(gameShot, total - 1) + (e.key === 'ArrowRight' ? 1 : total - 1)) % total;
  renderDetail();
});
// No prototype: an id such as "constructor" finds nothing.
const CLICK_BY_ID = Object.create(null);
CLICK_BY_ID['library-store'] = async el => {
  const id = librarySelection;
  await setPage('store');
  showDetail(id);
};
CLICK_BY_ID['library-play'] = async el => {
  {
    const lg = activeGames().find(g => g.id === librarySelection);
    if (wantsInstallWindow(lg, selectedLibraryOffer(lg)?.provider))
      return openInstallDialog(librarySelection);
  }
  el.disabled = true;
  try {
    const r = await call('play', {
      id: librarySelection,
      provider: selectedLibraryOffer(activeGames().find(g => g.id === librarySelection))?.provider,
    });
    state = r.state || r;
    toast(playToast(r.result));
  } finally {
    render();
  }
};
CLICK_BY_ID['epic-sync'] = async el => {
  el.disabled = true;
  try {
    const r = await call('epicSyncSaves', librarySelection);
    state = r.state;
    toast(
      r.result?.supported
        ? t('Сохранения синхронизированы с облаком Epic.')
        : t('Эта игра не использует облачные сохранения Epic.')
    );
  } finally {
    el.disabled = false;
  }
};
CLICK_BY_ID['library-hide'] = async el => {
  const g = activeGames().find(x => x.id === librarySelection);
  state = await call('setHidden', { id: librarySelection, hidden: !g?.hidden });
  toast(
    g?.hidden
      ? t('Игра снова видна в библиотеке')
      : t('Игра скрыта. Её можно показать флажком «Показать скрытые».')
  );
  if (!g?.hidden && !showHidden) librarySelection = null;
  render();
};
CLICK_BY_ID['import-collections'] = async el => {
  el.disabled = true;
  try {
    const r = await call('importSteamCollections');
    state = r.state;
    render();
    toast(
      `${t('Коллекций: {0}{1}, скрытых: +{2}, избранных: +{3}{4}', [r.report.collections, r.report.dynamic ? ` ${t('(динамических: {0})', [r.report.dynamic])}` : '', r.report.hidden, r.report.favorites, r.report.errors.length ? '. ' + r.report.errors.join('; ') : ''])}`
    );
  } finally {
    el.disabled = false;
  }
};
CLICK_BY_ID['export-backup'] = async el => {
  const r = await call('exportBackup');
  if (r) toast(t('Резервная копия сохранена:') + ' ' + r.file);
};
CLICK_BY_ID['import-backup'] = async el => {
  const r = await call('importBackup');
  if (r?.result) {
    state = r.state;
    render();
    toast(t('Настройки восстановлены'));
  }
};
CLICK_BY_ID['save-diagnostics'] = async el => {
  const r = await call('saveDiagnostics');
  if (r) toast(t('Диагностика сохранена:') + ' ' + r.file + t('. Токены и ключи в ней скрыты.'));
};
// The report is saved by the user, then GitHub's form opens: nothing leaves the computer by itself.
CLICK_BY_ID['report-problem'] = async el => {
  const r = await call('reportProblem');
  if (r)
    toast(
      t(
        'Отчёт {0} сохранён в папку «{1}». Форма GitHub открыта в браузере Nexus — прикрепите к ней этот файл.',
        [r.file, r.folder]
      )
    );
};
CLICK_BY_ID['welcome-again'] = async () => {
  await call('welcomeAgain');
  toast(t('Окно входа появится при следующем запуске, если ни один аккаунт не будет подключён.'));
};
CLICK_BY_ID['open-logs'] = async el => {
  await call('openLogs');
};
CLICK_BY_ID['clear-cache'] = async el => {
  el.disabled = true;
  const r = await call('clearCache');
  el.disabled = false;
  if (r) toast(r.freedMB ? t('Кэш очищен: освобождено {0} МБ.', [r.freedMB]) : t('Кэш уже пуст.'));
};
CLICK_BY_ID['library-favorite'] = async el => {
  await toggle('favorites', librarySelection);
};
CLICK_BY_ID['library-wish'] = async el => {
  await toggleWish(librarySelection);
};
CLICK_BY_ID['sync-libraries'] = async el => {
  el.disabled = true;
  try {
    state = await call('syncLibraries');
    render();
  } finally {
    el.disabled = false;
  }
};
CLICK_BY_ID['import-legendary'] = async el => {
  el.disabled = true;
  try {
    state = await call('importLegendary');
    render();
    toast(t('Список Epic импортирован для подключённого аккаунта.'));
  } finally {
    el.disabled = false;
  }
};
CLICK_BY_ID['library-more'] = async el => {
  libraryLimit += LIBRARY_PAGE;
  render();
};
// «↻ Синхронизировать» in «Желаемое» and in «Аккаунтах».
async function syncWishlists(el) {
  el.disabled = true;
  try {
    const r = await call('syncWishlists');
    state = r.state;
    render();
    const { steam, epic, removed, errors } = r.report;
    toast(
      `${t('Желаемое синхронизировано: новых из Steam {0}, из Epic {1}{2}{3}', [steam, epic, removed ? t(', убрано {0}', [removed]) : '', errors.length ? '. ' + errors.join('; ') : ''])}`
    );
  } finally {
    el.disabled = false;
  }
}
CLICK_BY_ID['import-wishlists'] = syncWishlists;
CLICK_BY_ID['sync-wishlists'] = syncWishlists;
CLICK_BY_ID['deals-more'] = async el => {
  await requestSaleList(true);
};
CLICK_BY_ID['check-update'] = async el => {
  state = await call('checkUpdate');
  render();
};
CLICK_BY_ID['install-update'] = async el => {
  await call('installUpdate');
};
CLICK_BY_ID['open-update'] = async el => {
  await call('downloadUpdate');
};
CLICK_BY_ID['show-sales'] = async el => {
  priceFilter.sale = true;
  render();
  document.querySelector('.price-controls')?.scrollIntoView({ behavior: 'smooth' });
};
CLICK_BY_ID['refresh-home'] = async el => {
  await requestHome(true);
};
CLICK_BY_ID['refresh-detail-price'] = async el => {
  el.disabled = true;
  await refreshDetailPrice(true);
};
CLICK_BY_ID['watch-price'] = async el => {
  state = await call('watchPrice', { id: detailId, provider: selectedProvider });
  toast(t('Отслеживание включено. Цены будут проверяться каждый час, пока Nexus открыт.'));
};
CLICK_BY_ID['open-tracking'] = async el => {
  await setPage('tracking');
};
CLICK_BY_ID['check-prices'] = async el => {
  el.disabled = true;
  el.textContent = t('Проверяем…');
  try {
    state = await call('checkPrices');
    render();
  } finally {
    el.disabled = false;
  }
};
CLICK_BY_ID['retry-search'] = async el => {
  await searchCatalog();
};
CLICK_BY_ID['more-results'] = async el => {
  await searchCatalog(true);
};
CLICK_BY_ID['refresh-accounts'] = async el => {
  el.disabled = true;
  try {
    state = await call('refreshAccounts');
    render();
    // The balances too; the new ones come with the next state.
    call('wallets').catch(() => {});
  } finally {
    el.disabled = false;
  }
};
CLICK_BY_ID['refresh-recs'] = async el => {
  return requestRecommendations(true);
};
for (const id of ['library-stop', 'detail-stop'])
  CLICK_BY_ID[id] = async el => {
    el.disabled = true;
    el.textContent = t('Закрываем…');
    const id = el.id === 'library-stop' ? librarySelection : detailId;
    const r = await call('closeGame', id);
    state = r.state || state;
    if (r.result === 'kept') toast(t('Игра продолжает работать.'));
    render();
    renderDetail();
    return;
  };
CLICK_BY_ID['friends-toggle'] = async el => {
  return call('openFriendsWindow');
};
CLICK_BY_ID['check-game-updates'] = async el => {
  el.disabled = true;
  const r = await call('checkUpdates');
  state = r.state;
  render();
  const n = Object.keys(r.result || {}).length;
  toast(
    n
      ? t('Обновления есть у {0} {1}', [n, plural(n, 'игры', 'игр', 'игр')])
      : t('Все установленные игры Epic обновлены')
  );
  return;
};
for (const id of ['nav-back', 'nav-forward'])
  CLICK_BY_ID[id] = async el => {
    return historyStep(el.id === 'nav-back' ? -1 : 1);
  };
for (const id of ['scan', 'empty-scan'])
  CLICK_BY_ID[id] = async el => {
    el.disabled = true;
    try {
      state = await call('scan');
      demo = false;
      render();
      toast(t('Найдено игр: {0}', [state.games.length]));
      // Games outside Steam and Epic that are not in Nexus yet: the user picks.
      if (api?.findOtherGames) {
        const others = await call('findOtherGames').catch(() => []);
        if (others?.length) await otherGamesDialog(others);
      }
    } finally {
      el.disabled = false;
    }
  };
for (const id of ['add-game', 'footer-add']) CLICK_BY_ID[id] = () => addGameMenu();
CLICK_BY_ID['demo'] = async el => {
  demo = true;
  page = 'library';
  filter = 'all';
  query = '';
  $('#search').value = '';
  render();
};
CLICK_BY_ID['exit-demo'] = async el => {
  demo = false;
  if (api) state = await call('state');
  render();
};
CLICK_BY_ID['steam-root'] = async el => {
  state = await call('steamRoot');
  render();
};
CLICK_BY_ID['buy-selected'] = async el => {
  await buy(selectedProvider);
};
CLICK_BY_ID['detail-wish'] = async el => {
  await toggleWish(detailId);
  renderDetail();
};
CLICK_BY_ID['favorite'] = async el => {
  await toggle('favorites', detailId);
  renderDetail();
};
CLICK_BY_ID['play'] = async el => {
  if (wantsInstallWindow(game(detailId), selectedProvider)) {
    return openInstallDialog(detailId);
  }
  el.disabled = true;
  try {
    const r = await call('play', { id: detailId, provider: selectedProvider });
    state = r.state || r;
    render();
    toast(playToast(r.result));
  } finally {
    renderDetail();
  }
};
document.addEventListener('click', event =>
  run(async () => {
    const el = event.target.closest('button');
    if (!el || el.disabled) return;
    for (const [test, act] of CLICK_BY_DATA) if (test(el)) return act(el);
    if (el.dataset.sgProvider) selectedProvider = el.dataset.sgProvider;
    return CLICK_BY_ID[el.dataset.sgAct || el.id]?.(el);
  })
);
// A switch whose change failed goes back to where it was.
async function revertOnError(el, fn) {
  try {
    await fn();
  } catch (e) {
    el.checked = !el.checked;
    throw e;
  }
}
async function changeStoreCountry(country) {
  detailPrices.clear();
  priceFilter.min = '';
  priceFilter.max = '';
  state = api
    ? await call('country', country)
    : { ...state, settings: { ...state.settings, storeCountry: country } };
  if (query.trim()) await searchCatalog();
  else {
    render();
    requestBrowse(storeList);
  }
}
const PRICE_FILTER = { 'price-min': 'min', 'price-max': 'max', 'sale-only': 'sale', 'price-sort': 'sort' };
const setAndRender = (fn, resetLibrary) => el => {
  fn(el);
  if (resetLibrary) libraryLimit = LIBRARY_PAGE;
  render();
};
const saveSchedule = async () => {
  state = await call('downloadSettings', {
    schedule: {
      enabled: $('#schedule-enabled').checked,
      from: $('#schedule-from').value,
      to: $('#schedule-to').value,
    },
  });
  render();
};
// Changes by data attribute: the first match handles the element.
const CHANGE_BY_DATA = [
  [
    el => el.dataset.target,
    async el => {
      const value = el.value.trim();
      if (!el.checkValidity()) throw Error(t('Введите неотрицательную цену'));
      state = await call('priceTarget', {
        key: el.dataset.target,
        target: value === '' ? null : Number(value),
      });
      toast(t('Желаемая цена сохранена'));
    },
  ],
  [
    el => el.dataset.remember,
    el =>
      revertOnError(el, async () => {
        state = await call('remember', { provider: el.dataset.remember, enabled: el.checked });
        render();
      }),
  ],
  [
    el => el.dataset.collectionToggle,
    async el => {
      state = await call('setInCollection', {
        collection: el.dataset.collectionToggle,
        id: librarySelection,
        include: el.checked,
      });
      render();
    },
  ],
  [
    el => el.dataset.installTag && installDlg?.opts,
    el => {
      installDlg.tags[el.checked ? 'add' : 'delete'](el.dataset.installTag);
      renderInstallDialog();
    },
  ],
  [
    el => el.dataset.installDlc && installDlg?.opts,
    el => installDlg.dlcs[el.checked ? 'add' : 'delete'](el.dataset.installDlc),
  ],
  [
    el => el.dataset.launchSetting,
    async el => (state = await call('launchSetting', { name: el.dataset.launchSetting, value: el.checked })),
  ],
  [
    el => el.name === 'provider',
    async el => {
      selectedProvider = el.value;
      if (!demo && api) state = await call('preferred', { id: detailId, provider: selectedProvider });
      else state.settings.preferred[detailId] = selectedProvider;
      renderDetail();
    },
  ],
];
const CHANGE_BY_ID = {
  ...Object.fromEntries(
    Object.entries(PRICE_FILTER).map(([id, key]) => [
      id,
      el => {
        if (!el.checkValidity()) return;
        priceFilter[key] = el.type === 'checkbox' ? el.checked : el.value;
        render();
      },
    ])
  ),
  'store-currency': el => changeStoreCountry(currencyCountries[el.value]),
  'store-country': el => changeStoreCountry(el.value),
  'show-hidden': setAndRender(el => (showHidden = el.checked), true),
  'wish-sort': setAndRender(el => (wishSort = el.value)),
  'deals-sort': setAndRender(el => (dealsSort = el.value)),
  'library-sort': el => setLibrarySort(el.value),
  'notify-giveaways': async el => (state = await call('notifyGiveaways', el.checked)),
  'notify-wish-sales': async el => (state = await call('notifyWishSales', el.checked)),
  'auto-update': async el => (state = await call('autoUpdate', el.checked)),
  // The windows of Nexus reload in the new language (main.cjs setLanguage).
  'ui-language': async el => {
    // The window reloads in the new language: it comes back to this settings section.
    try {
      sessionStorage.setItem(REOPEN_KEY, JSON.stringify({ page: 'settings', section: 'language' }));
    } catch {}
    state = await call('language', el.value);
  },
  'beta-updates': async el => {
    state = await call('betaUpdates', el.checked);
    toast(el.checked ? t('Nexus будет предлагать и бета-версии') : t('Только обычные версии Nexus'));
  },
  'download-limit': async el => {
    if (!el.checkValidity()) throw Error(t('Укажите скорость от 0 до 10000 МБ/с'));
    state = await call('downloadSettings', { downloadLimit: Math.round(Number(el.value || 0) * 1024) });
    toast(
      Number(el.value)
        ? t('Загрузки Nexus ограничены {0} МБ/с', [el.value])
        : t('Скорость загрузок не ограничена')
    );
  },
  'schedule-enabled': saveSchedule,
  'schedule-from': saveSchedule,
  'schedule-to': saveSchedule,
  'epic-auto-update': async el => (state = await call('downloadSettings', { epicAutoUpdate: el.checked })),
  'download-notify': async el => (state = await call('downloadSettings', { downloadNotify: el.checked })),
  'download-pause-playing': async el =>
    (state = await call('downloadSettings', { downloadPauseWhilePlaying: el.checked })),
  'download-steam': async el => {
    state = await call('downloadSettings', { downloadSteam: el.checked });
    toast(
      el.checked
        ? t('Ограничения загрузок применяются и к Steam, пока он открыт')
        : t('Nexus больше не ограничивает загрузки Steam')
    );
  },
  'auto-start': el => revertOnError(el, async () => (state = await call('autoStart', el.checked))),
};
document.addEventListener('change', event =>
  run(async () => {
    const el = event.target;
    for (const [test, act] of CHANGE_BY_DATA) if (test(el)) return act(el);
    return CHANGE_BY_ID[el.id]?.(el);
  })
);
document.addEventListener('submit', event => {
  if (event.target.id === 'track-process-form') {
    event.preventDefault();
    run(async () => {
      state = await call('setTrackProcess', {
        id: librarySelection,
        process: event.target.querySelector('input').value,
      });
      render();
      toast(t('Сохранено'));
    });
    return;
  }
  if (event.target.id === 'new-collection-form') {
    event.preventDefault();
    run(async () => {
      const name = event.target.querySelector('input').value.trim();
      if (!name) throw Error(t('Введите название коллекции'));
      state = await call('createCollection', name);
      const c = state.settings.collections.find(x => x.name === name);
      if (c && librarySelection)
        state = await call('setInCollection', { collection: c.id, id: librarySelection, include: true });
      render();
      toast(t('Коллекция создана'));
    });
    return;
  }
  if (event.target.id === 'epic-code-form') {
    event.preventDefault();
    run(async () => {
      const input = $('#epic-code');
      state = await call('epicCode', input.value);
      input.value = '';
      render();
      toast(t('Аккаунт Epic Games подключён'));
    });
    return;
  }
  if (event.target.id !== 'steam-form') return;
  event.preventDefault();
  run(async () => {
    const b = event.target.querySelector('button');
    b.disabled = true;
    b.textContent = t('Загрузка…');
    try {
      state = await call('steamImport', {
        steamId: $('#steam-id').value.trim(),
        key: $('#api-key').value.trim(),
      });
      $('#api-key').value = '';
      render();
      toast(t('Библиотека Steam импортирована.'));
    } finally {
      b.disabled = false;
      b.textContent = t('Импортировать');
    }
  });
});
// «Настройки»: the search filters the cards without rebuilding the page.
document.addEventListener('input', e => {
  if (e.target.id !== 'settings-search') return;
  settingsQuery = e.target.value;
  applySettingsFilter();
});
$('#search').addEventListener('input', e => {
  query = e.target.value;
  clearTimeout(searchTimer);
  searchSequence++;
  if (page === 'game' && query.trim()) page = 'store';
  if (page === 'store') {
    searchState = { items: [], providers: {}, loading: !!query.trim(), query: query.trim(), start: 0 };
    render();
    if (query.trim()) searchTimer = setTimeout(() => searchCatalog(), 450);
  } else render();
});

// ---- the top menus, like the Steam client ------------------------------------------
// «Nexus», «Вид», «Друзья», «Игры», «Справка» and the drop-downs of МАГАЗИН, БИБЛИОТЕКА,
// СООБЩЕСТВО and the account name. Links (data-open-link) open in this window.
const MENU_STATUS_TEXT = {
  online: t('В сети'),
  away: t('Нет на месте'),
  invisible: t('Невидимка'),
  off: t('Не в сети'),
};
// Brings a part of a page into view once the page is drawn.
function scrollToPart(selector) {
  requestAnimationFrame(() => $(selector)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}
const MENU_ACTIONS = {
  'check-update': async () => {
    state = await call('checkUpdate');
    render();
    const u = state.updater || {};
    toast(
      u.status === 'manual' || u.status === 'downloading' || u.status === 'ready'
        ? t('Вышла новая версия Nexus {0}', [u.version || '']).trim()
        : u.status === 'error'
          ? t('Не удалось проверить обновления:') + ' ' + (u.error || t('нет связи с GitHub'))
          : t('У вас последняя версия Nexus {0}', [state.version || '']).trim()
    );
  },
  'export-backup': el => CLICK_BY_ID['export-backup'](el),
  'import-backup': el => CLICK_BY_ID['import-backup'](el),
  diagnostics: el => CLICK_BY_ID['save-diagnostics'](el),
  report: el => CLICK_BY_ID['report-problem'](el),
  logs: el => CLICK_BY_ID['open-logs'](el),
  hotkeys: () => showHotkeys(),
  settings: () => openSettings(),
  quit: () => call('quitApp'),
  friends: () => call('openFriendsWindow'),
  // «Значки»: the badges of my Steam profile inside Nexus; the site when no account is known.
  'my-badges': () => {
    const id =
      profileState.data?.steamProfile?.id ||
      (state.accountList || []).find(a => a.provider === 'steam' && a.status === 'connected')?.id;
    if (!id) return call('openLink', 'https://steamcommunity.com/my/badges/');
    profileTab = 'steam';
    profileView = { kind: 'badges', id };
    setPage('profile');
    $('#main').scrollTop = 0;
  },
  // Обсуждения, Мастерская, Торговая площадка: in this window, signed in to Steam.
  community: el => openCommunity(el.dataset.section),
  'big-picture': () => globalThis.bigPicture?.enter(),
  'add-game': () => addGameMenu(),
  'activate-steam': () => openActivateKey(),
  'hidden-games': async () => {
    // Hidden games are among «Имеющиеся» (owned), not only the installed ones.
    showHidden = true;
    state = demo
      ? { ...state, settings: { ...state.settings, libraryView: 'owned' } }
      : await call('libraryView', 'owned');
    await setPage('library');
    if (!hiddenCount())
      toast(t('Скрытых игр нет. Скрыть игру можно кнопкой «Скрыть» на её странице в библиотеке.'));
  },
  recommendations: async () => {
    await setPage('store');
    scrollToPart('#recommendations');
  },
  charts: async () => {
    storeList = 'top';
    await setPage('store');
    scrollToPart('.store-lists');
  },
  collections: async () => {
    await setPage('library');
    requestAnimationFrame(() => $('aside .collection-title')?.scrollIntoView({ block: 'start' }));
  },
  about: () =>
    toast(
      t(
        'Nexus {0} — открытый лаунчер для Steam и Epic Games. Лицензия MIT. Nexus не связан с Valve и Epic Games.',
        [state.version || '']
      )
    ),
};
// Check marks on the status, the number of friends online, the account name on the tab.
function renderClientMenu() {
  const status = state?.settings?.myStatus || 'online';
  for (const el of document.querySelectorAll('[data-set-status]')) {
    const on = el.dataset.setStatus === status;
    el.classList.toggle('checked', on);
    el.setAttribute('aria-checked', String(on));
    el.setAttribute('role', 'menuitemradio');
  }
  const list = $('#menu-friends-list');
  if (list) {
    const steamAll = [
      ...new Map((friendsState.data?.steam || []).flatMap(x => x.friends).map(f => [f.id, f])).values(),
    ];
    const online = steamAll.filter(f => f.status !== 'offline').length;
    list.textContent = friendsState.data ? t('Список друзей ({0} в сети)', [online]) : t('Список друзей');
  }
  const persona = $('#nav-persona');
  if (persona) {
    const accounts = (state?.accountList || []).filter(a => a.status === 'connected' && a.name);
    const name = (accounts.find(a => a.provider === 'steam') || accounts[0])?.name;
    persona.textContent = (name || t('Профиль')).toUpperCase();
    persona.title = name ? t('Профиль {0}', [name]) : t('Профиль');
  }
}
document.addEventListener('click', event =>
  run(async () => {
    const el = event.target.closest('[data-menu-action],[data-set-status]');
    if (!el || el.disabled) return;
    event.preventDefault();
    // The drop-down closes once something is picked.
    el.closest('.nav-group')?.classList.add('closed');
    document.activeElement?.blur?.();
    if (el.dataset.setStatus) {
      if (demo) throw Error(t('В демонстрационном режиме статус не меняется'));
      await call('setStatus', el.dataset.setStatus);
      state.settings.myStatus = el.dataset.setStatus;
      renderClientMenu();
      toast(t('Ваш статус:') + ' ' + MENU_STATUS_TEXT[el.dataset.setStatus]);
      return;
    }
    await MENU_ACTIONS[el.dataset.menuAction]?.(el);
  })
);

// The top strip («Nexus», «Вид», «Друзья», «Игры», «Справка») opens on a click, like the
// Steam client: with one menu open, moving to another switches to it; a pick, a click
// elsewhere or Esc closes it. The big tabs below keep opening on hover.
function setClientMenu(group) {
  for (const g of document.querySelectorAll('.client-menu .nav-group')) {
    const on = g === group;
    g.classList.toggle('open', on);
    g.querySelector(':scope > button')?.setAttribute('aria-expanded', String(on));
  }
}
document.addEventListener('click', event => {
  const top = event.target.closest('.client-menu .nav-group > button');
  if (top) {
    const group = top.parentElement;
    setClientMenu(group.classList.contains('open') ? null : group);
    return;
  }
  // An item was picked, or the click was outside: close.
  if (document.querySelector('.client-menu .nav-group.open')) setClientMenu(null);
});
document.addEventListener('mouseover', event => {
  const top = event.target.closest?.('.client-menu .nav-group > button');
  const open = document.querySelector('.client-menu .nav-group.open');
  if (top && open && top.parentElement !== open) setClientMenu(top.parentElement);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.querySelector('.client-menu .nav-group.open')) setClientMenu(null);
});
