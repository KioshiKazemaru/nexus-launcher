'use strict';
// The sign-in window before the main window (src/main/welcome.cjs).
(() => {
  const api = window.nexusWelcome;
  const $ = s => document.querySelector(s);
  const names = { steam: 'Steam', epic: 'Epic Games' };
  const status = (text, kind = '') => {
    const el = $('#status');
    el.textContent = text;
    el.className = 'status' + (kind ? ' ' + kind : '');
  };
  const busy = on => {
    for (const b of document.querySelectorAll('button')) b.disabled = on;
  };

  api
    .info()
    .then(info => {
      $('#version').textContent = t('Версия') + ' ' + info.version;
      if (!info.canRemember) {
        $('#remember').checked = false;
        $('#remember').disabled = true;
        $('#remember-row').title = t(
          'Хранилище паролей системы недоступно: вход не сохранится после выхода.'
        );
      }
      if (info.platform === 'darwin') document.body.classList.add('mac');
    })
    .catch(() => {});

  for (const button of document.querySelectorAll('[data-login]'))
    button.addEventListener('click', async () => {
      const provider = button.dataset.login;
      busy(true);
      status(`${t('Открываем страницу входа {0}…', [names[provider]])}`);
      try {
        await api.login({ provider, remember: $('#remember').checked });
        status(
          `${t('Войдите в открывшемся окне {0}. Nexus откроется сам, как только вход пройдёт.', [names[provider]])}`,
          'wait'
        );
      } catch (e) {
        status(e.message, 'error');
      } finally {
        busy(false);
      }
    });

  $('#skip').addEventListener('click', async () => {
    busy(true);
    try {
      await api.skip();
    } catch (e) {
      status(e.message, 'error');
      busy(false);
    }
  });

  api.onEvent(ev => {
    if (ev?.type === 'error') status(ev.message, 'error');
    // The login window was closed without signing in.
    if (ev?.type === 'loginClosed' && $('#status').classList.contains('wait')) status('');
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') api.quit().catch(() => {});
  });
})();
