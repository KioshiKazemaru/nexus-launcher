'use strict';
/* global state:writable, api, demo, esc, call, toast, activeGames, artwork, isRunning, names, hours, render,
   playToast, wantsInstallWindow, openInstallDialog, PROGRESS_LABELS, $, progressText, lastPlayedAt,
   recentGames, safeImage, game, gameDescription, storeDescription, storePageState, loadStorePage */
/* exported bigPicture */
// Gamepad mode (like Steam's Big Picture): full screen, large covers, controlled
// with a gamepad (D-pad / left stick, A, B, LB/RB, Y) or the keyboard (arrows,
// Enter, Esc). Opened with the 🎮 button or the gamepad's Guide button.

const bigPicture = (() => {
  const TABS = [
    { id: 'installed', label: t('Установленные') },
    { id: 'recent', label: t('Недавние') },
    { id: 'all', label: t('Вся библиотека') },
    { id: 'downloads', label: t('Загрузки') },
  ];
  let open = false,
    tab = 'installed',
    detail = null, // game id shown in detail
    focusKey = null, // data-bp of the focused element
    lastFocusByTab = {},
    pollId = 0,
    pad = false, // the last input came from a gamepad: its buttons in the hints
    busy = false, // an action is on its way: a second press does nothing
    drawn = null; // what is on the screen: { view, top, hints, parts }
  const held = new Map(); // gamepad control → { since, last }

  const root = () => $('#bigpicture');
  const providerOf = g =>
    g.offers.find(o => o.installed && o.provider === state.settings.preferred?.[g.id]) ||
    g.offers.find(o => o.installed) ||
    g.offers.find(o => o.provider === state.settings.preferred?.[g.id]) ||
    g.offers[0];
  const byName = list => [...list].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  function games() {
    const list = (activeGames() || []).filter(g => !g.hidden);
    if (tab === 'installed') return byName(list.filter(g => g.offers.some(o => o.installed)));
    if (tab === 'recent') return recentGames(list).slice(0, 60);
    if (tab === 'downloads') return list.filter(g => state.progress?.[g.id]);
    return byName(list);
  }
  const statusText = p => PROGRESS_LABELS[p.wait === 'playing' ? 'waitgame' : p.state] || t('Загрузка');
  function tile(g) {
    const p = state.progress?.[g.id];
    const src = artwork(g);
    const run = isRunning(g.id);
    return `<button class="bp-tile ${run ? 'running' : ''}" data-bp="game:${esc(g.id)}" data-bp-game="${esc(g.id)}">${src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="bp-noart">${esc(g.name)}</span>`}<span class="bp-tile-name">${esc(g.name)}</span>${run ? `<span class="bp-badge">${t('В игре')}</span>` : p ? `<span class="bp-badge">${esc(statusText(p))}${Number.isFinite(p.percent) ? ' ' + p.percent + '%' : ''}</span>` : ''}${p && Number.isFinite(p.percent) ? `<i class="bp-tile-bar" style="width:${p.percent}%"></i>` : ''}</button>`;
  }
  // Pause or resume, when Nexus can do it: its own Epic downloads and Steam's.
  function transferButton(p) {
    if (!p || p.state === 'uninstalling' || !(p.nexus || p.control)) return '';
    const go = ['paused', 'error', 'scheduled'].includes(p.state) || (p.control && p.state === 'queued');
    return `<button class="bp-action" data-bp="act:transfer" data-bp-act="${go ? 'resume' : 'pause'}">${go ? `▶ ${t('Продолжить')}` : `❚❚ ${t('Пауза')}`}</button>`;
  }
  function mainButton(g, o, p) {
    if (isRunning(g.id))
      return `<button class="bp-action stop" data-bp="act:close" data-bp-act="close">■ ${t('Закрыть игру')}</button>`;
    if (o?.installed)
      return `<button class="bp-action play" data-bp="act:play" data-bp-act="play">▶ ${t('Играть')}</button>`;
    if (p) return '';
    return `<button class="bp-action" data-bp="act:install" data-bp-act="install">↓ ${t('Установить')}</button>`;
  }
  function description(g) {
    const full = game(g.id) || g;
    const text = gameDescription(full) || (storePageState.has(g.id) ? storeDescription(full) : '');
    return text.length > 420 ? text.slice(0, 420).trimEnd() + '…' : text;
  }
  // The page of a game: [the picture, the text and buttons].
  function detailParts(g) {
    const o = providerOf(g);
    const p = state.progress?.[g.id];
    const cover = artwork(g);
    const hero =
      safeImage(game(g.id)?.hero) ||
      (g.steam && !demo
        ? `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${g.steam}/library_hero.jpg`
        : cover);
    const played = lastPlayedAt(g);
    const facts = [
      names[o?.provider] || '',
      isRunning(g.id) ? t('В игре') : o?.installed ? t('Установлена') : '',
      g.playtime ? hours(g.playtime) : '',
      played
        ? t('Последний запуск: {0}', [
            new Date(played).toLocaleDateString(I18N.locale(), {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
            }),
          ])
        : '',
    ].filter(Boolean);
    const progress = p
      ? `<div class="bp-progress ${esc(p.state || '')}"><span>${esc(progressText(p))}</span><div><i style="width:${Number.isFinite(p.percent) ? p.percent : 0}%"></i></div>${p.error ? `<small>${esc(p.error)}</small>` : ''}</div>`
      : '';
    return [
      `<div class="bp-hero">${hero ? `<img src="${esc(hero)}" data-fallback="${esc(cover)}" alt="" referrerpolicy="no-referrer">` : ''}</div>`,
      `<div class="bp-detail-body"><h1>${esc(g.name)}</h1><p class="bp-meta">${facts.map(f => `<span>${esc(f)}</span>`).join('')}</p>${progress}<div class="bp-actions">${mainButton(g, o, p)}${transferButton(p)}<button class="bp-secondary" data-bp="act:back" data-bp-act="back">${t('Назад')}</button></div><p class="bp-desc">${esc(description(g))}</p></div>`,
    ];
  }
  function topBar() {
    const tabs = TABS.map(
      x =>
        `<button class="bp-tab ${x.id === tab ? 'active' : ''}" data-bp="tab:${x.id}" data-bp-tab="${x.id}">${esc(x.label)}</button>`
    ).join('');
    return `<span class="brand-mark">N</span><nav class="bp-tabs">${tabs}</nav><span class="bp-clock">${clock()}</span><button class="bp-exit" data-bp="act:exit" data-bp-act="exit">${t('Выйти')} ✕</button>`;
  }
  const clock = () => new Date().toLocaleTimeString(I18N.locale(), { hour: '2-digit', minute: '2-digit' });
  function hints(list) {
    const keys = pad
      ? [
          ['A', t('Выбрать')],
          ['B', t('Назад')],
          ['LB RB', t('Разделы')],
          ...(list ? [['Y', t('Поиск по букве')]] : []),
          ['Start', t('Выйти')],
        ]
      : [
          ['Enter', t('Выбрать')],
          ['Esc', t('Назад')],
          ['Tab', t('Разделы')],
        ];
    return keys.map(([k, what]) => `<span><b>${k}</b> ${what}</span>`).join('');
  }
  function emptyText() {
    if (tab === 'installed') return t('Установленных игр нет — откройте «Вся библиотека».');
    return tab === 'downloads' ? t('Загрузок нет.') : t('Здесь пока пусто.');
  }
  // Replaces only what changed: the pictures do not blink, the list stays where it was
  // scrolled and the focus stays on its game while a download reports its progress.
  function draw() {
    const el = root();
    if (!el) return;
    if (!open) {
      el.hidden = true;
      el.innerHTML = '';
      drawn = null;
      return;
    }
    el.hidden = false;
    const g = detail && activeGames().find(x => x.id === detail);
    if (!g) detail = null;
    const parts = g ? detailParts(g) : games().map(tile);
    if (!parts.length) parts.push(`<p class="bp-empty">${emptyText()}</p>`);
    const next = { view: g ? 'game:' + g.id : 'tab:' + tab, hints: hints(!g), parts };
    const same = drawn?.view === next.view;
    if (!same)
      el.innerHTML = `<div class="bp-top">${topBar()}</div><div class="bp-main"><div class="${g ? 'bp-detail' : 'bp-grid'}">${parts.join('')}</div></div><div class="bp-hints">${next.hints}</div>`;
    else patch(el, next);
    drawn = next;
    restoreFocus(same);
  }
  function patch(el, next) {
    const box = el.querySelector('.bp-main').firstElementChild;
    if (next.parts.length !== drawn.parts.length) box.innerHTML = next.parts.join('');
    else
      next.parts.forEach((html, i) => {
        if (html !== drawn.parts[i]) box.children[i].outerHTML = html;
      });
    if (next.hints !== drawn.hints) el.querySelector('.bp-hints').innerHTML = next.hints;
  }
  setInterval(() => {
    const el = open && root()?.querySelector('.bp-clock');
    if (el && el.textContent !== clock()) el.textContent = clock();
  }, 5000);
  // ---- focus and spatial navigation -------------------------------------------------
  // A question or the install window on top of the mode: the gamepad works in it.
  const dialog = () => [...document.querySelectorAll('dialog[open]')].pop() || null;
  const scope = () => dialog() || root();
  function focusables() {
    const s = scope();
    if (!s) return [];
    const sel =
      s === root()
        ? '[data-bp]:not([disabled])'
        : 'button:not([disabled]), input:not([disabled]), select:not([disabled])';
    return [...s.querySelectorAll(sel)].filter(e => e.offsetParent !== null);
  }
  function focus(el, scroll = true) {
    if (!el) return;
    el.focus({ preventScroll: true });
    if (scroll) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (el.dataset.bp) focusKey = el.dataset.bp;
  }
  // still: the same screen with new data, so nothing scrolls under the mouse.
  function restoreFocus(still = false) {
    if (dialog() || (still && root().contains(document.activeElement))) return;
    const all = focusables();
    const want = all.find(e => e.dataset.bp === focusKey);
    // The first thing of the page itself (a game, or the game's main button), not the header.
    focus(
      want ||
        all.find(e => e.closest('.bp-main') && e.dataset.bp?.startsWith(detail ? 'act:' : 'game:')) ||
        all.find(e => e.dataset.bpTab === tab) ||
        all[0],
      !still
    );
  }
  // Chromium drops the focus now and then (going full screen, a page loading behind the
  // mode): without it a gamepad has nothing selected, so it comes back.
  document.addEventListener('focusout', () => {
    if (open)
      setTimeout(() => {
        if (open && document.activeElement === document.body) restoreFocus(true);
      }, 0);
  });
  function move(dir) {
    const all = focusables();
    const cur =
      document.activeElement && all.includes(document.activeElement) ? document.activeElement : null;
    if (!cur) return dialog() ? focus(all[0]) : restoreFocus();
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2,
      ay = a.top + a.height / 2;
    let best = null,
      bestScore = Infinity;
    for (const el of all) {
      if (el === cur) continue;
      const b = el.getBoundingClientRect();
      const bx = b.left + b.width / 2,
        by = b.top + b.height / 2;
      const dx = bx - ax,
        dy = by - ay;
      const ok = dir === 'left' ? dx < -4 : dir === 'right' ? dx > 4 : dir === 'up' ? dy < -4 : dy > 4;
      if (!ok) continue;
      // Along the direction counts once, across it counts more (stays in the row/column).
      const along = dir === 'left' || dir === 'right' ? Math.abs(dx) : Math.abs(dy);
      const across = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
      const score = along + across * 3;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    if (best) focus(best);
  }
  function switchTab(step) {
    const i = TABS.findIndex(t => t.id === tab);
    setTab(TABS[(i + step + TABS.length) % TABS.length].id);
  }
  function setTab(id) {
    lastFocusByTab[tab] = detail ? `game:${detail}` : focusKey;
    tab = id;
    detail = null;
    focusKey = lastFocusByTab[tab]?.startsWith('game:') ? lastFocusByTab[tab] : null;
    draw();
  }
  // Y: the next game whose name starts with the next letter (fast in long lists).
  function jumpLetter() {
    const all = focusables().filter(e => e.dataset.bpGame);
    if (!all.length) return;
    const cur = all.indexOf(document.activeElement);
    const name = e => (activeGames().find(g => g.id === e.dataset.bpGame)?.name || '').toUpperCase();
    const letter = name(all[Math.max(0, cur)])[0];
    focus(all.find((e, i) => i > cur && name(e)[0] !== letter) || all[0]);
  }
  // ---- actions --------------------------------------------------------------------
  // The library knows only the name of most games: the text comes from the store page.
  function loadDescription(id) {
    if (!api || demo || storePageState.has(id) || gameDescription(game(id))) return;
    Promise.resolve(loadStorePage(id))
      .catch(() => {})
      .then(() => detail === id && open && draw());
  }
  async function activate(el = document.activeElement) {
    if (!el || !root()?.contains(el)) {
      el?.click?.();
      return;
    }
    if (el.dataset.bpTab) return setTab(el.dataset.bpTab);
    if (el.dataset.bpGame) {
      detail = el.dataset.bpGame;
      focusKey = null;
      loadDescription(detail);
      return draw();
    }
    const act = el.dataset.bpAct;
    if (act === 'exit') return exit();
    if (act === 'back') return back();
    const g = activeGames().find(x => x.id === detail);
    if (!g || busy) return;
    busy = true;
    try {
      if (act === 'play' || act === 'install') {
        const o = providerOf(g);
        if (act === 'install' && wantsInstallWindow(g, o.provider)) return openInstallDialog(g.id);
        const r = await call('play', { id: g.id, provider: o.provider });
        state = r.state || r;
        toast(playToast(r.result));
      } else if (act === 'close') {
        const r = await call('closeGame', g.id);
        state = r.state || state;
      } else if (act === 'pause' || act === 'resume') {
        const p = state.progress?.[g.id];
        const action = act === 'resume' && p?.state === 'scheduled' ? 'now' : act;
        const r = await call(p?.nexus ? 'downloadControl' : 'steamDownload', { id: g.id, action });
        state = r.state || state;
      }
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
    }
    render();
    draw();
  }
  function back() {
    const dlg = dialog();
    // Like Esc: a question answers «Отмена» itself.
    if (dlg) {
      if (dlg.dispatchEvent(new Event('cancel', { cancelable: true }))) dlg.close('cancel');
      return;
    }
    if (detail) {
      focusKey = `game:${detail}`;
      detail = null;
      return draw();
    }
    exit();
  }
  // ---- gamepad polling ------------------------------------------------------------
  const REPEAT_DELAY = 380,
    REPEAT_EVERY = 110;
  // In another window (a game reads the same gamepad) the buttons are not for Nexus. The
  // Guide button also counts on a web page of the window, unless a game runs.
  const listening = guide =>
    document.hasFocus() ||
    (guide && document.activeElement?.tagName === 'WEBVIEW' && !Object.keys(state?.running || {}).length);
  function pressed(key, isDown, action, repeat = false) {
    const now = performance.now();
    const h = held.get(key);
    if (!isDown) return held.delete(key);
    const fire = () => {
      if (!listening(key.endsWith(':guide'))) return;
      if (!pad) {
        pad = true;
        if (open) draw();
      }
      action();
    };
    if (!h) {
      held.set(key, { since: now, last: now });
      fire();
    } else if (repeat && now - h.since > REPEAT_DELAY && now - h.last > REPEAT_EVERY) {
      h.last = now;
      fire();
    }
  }
  function poll() {
    pollId = 0;
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    for (const gp of pads) {
      const b = i => !!gp.buttons[i]?.pressed;
      const ax = gp.axes[0] || 0,
        ay = gp.axes[1] || 0;
      // The Guide button opens the mode from anywhere in Nexus.
      pressed(`${gp.index}:guide`, b(16), () => (open ? exit() : enter()));
      if (!open) continue;
      pressed(`${gp.index}:up`, b(12) || ay < -0.6, () => move('up'), true);
      pressed(`${gp.index}:down`, b(13) || ay > 0.6, () => move('down'), true);
      pressed(`${gp.index}:left`, b(14) || ax < -0.6, () => move('left'), true);
      pressed(`${gp.index}:right`, b(15) || ax > 0.6, () => move('right'), true);
      pressed(`${gp.index}:a`, b(0), () => activate());
      pressed(`${gp.index}:b`, b(1), () => back());
      pressed(`${gp.index}:y`, b(3), () => jumpLetter());
      pressed(`${gp.index}:lb`, b(4), () => switchTab(-1));
      pressed(`${gp.index}:rb`, b(5), () => switchTab(1));
      pressed(`${gp.index}:start`, b(9), () => exit());
    }
    if (pads.length) pollId = requestAnimationFrame(poll);
  }
  function startPolling() {
    if (!pollId) pollId = requestAnimationFrame(poll);
  }
  window.addEventListener('gamepadconnected', () => {
    startPolling();
    if (!open) toast(t('Геймпад подключён — нажмите Guide или 🎮 для режима геймпада'));
  });
  // ---- keyboard -------------------------------------------------------------------
  document.addEventListener(
    'keydown',
    e => {
      if (!open) return;
      if (dialog()) return; // a dialog's own keys, Esc too
      if (pad) {
        pad = false;
        draw();
      }
      const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
      if (map[e.key]) {
        e.preventDefault();
        move(map[e.key]);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        // A held key must not open a game and start it at once.
        if (!e.repeat) activate();
      } else if (e.key === 'Escape' || e.key === 'Backspace') {
        e.preventDefault();
        if (!e.repeat) back();
      } else if (e.key === 'PageDown' || e.key === 'Tab') {
        e.preventDefault();
        switchTab(e.shiftKey ? -1 : 1);
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        switchTab(-1);
      }
    },
    true
  );
  document.addEventListener(
    'click',
    e => {
      if (!open && e.target.closest('#bp-enter')) return enter();
      if (!open) return;
      const el = e.target.closest('[data-bp]');
      if (el && root()?.contains(el)) {
        e.preventDefault();
        e.stopPropagation();
        focus(el);
        activate(el);
      }
    },
    true
  );
  // ---- enter / exit -----------------------------------------------------------------
  function enter() {
    if (open) return;
    open = true;
    detail = null;
    focusKey = null;
    if (!activeGames().some(g => g.offers.some(o => o.installed))) tab = 'all';
    pad = held.size > 0;
    document.body.classList.add('bp-on');
    if (api && !demo) call('bigPicture', true).catch(() => {});
    draw();
    startPolling();
  }
  function exit() {
    if (!open) return;
    open = false;
    document.body.classList.remove('bp-on');
    if (api && !demo) call('bigPicture', false).catch(() => {});
    draw();
  }
  startPolling();
  return {
    enter,
    exit,
    isOpen: () => open,
    // New state (progress, running games): the mode redraws itself.
    refresh: () => open && draw(),
  };
})();

// For app-boot.js (top-level const is not a window property).
window.bigPicture = bigPicture;
