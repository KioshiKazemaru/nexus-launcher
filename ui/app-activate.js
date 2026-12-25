// Nexus window: «Активировать в Steam…» — the key dialog, as in the Steam client.
// The request itself is in src/steam-key.cjs.
/* global demo, api, call, esc, toast, connectedAccounts, accountSelect */
const STEAM_AGREEMENT = 'https://store.steampowered.com/subscriber_agreement/';

function openActivateKey() {
  if (document.querySelector('.activate-dialog')) return;
  if (demo || !api) return toast(t('В демонстрационном режиме ключи не активируются.'));
  if (!connectedAccounts('steam').length) return toast(t('Сначала войдите в аккаунт Steam'));
  const d = document.createElement('dialog');
  d.className = 'nx-dialog activate-dialog';
  d.innerHTML = `<form><h2>${t('Введите ключ активации')}</h2><p>${t('Введя код, вы зарегистрируете свой продукт в Steam и добавите его в библиотеку. Вы можете ввести ключ активации, указанный на коробке, или другой ключ активации Steam.')}</p>
    <div class="activate-examples"><b>${t('Примеры ключей активации')}</b><span>AAAAA-BBBBB-CCCCC</span><span>AAAAA-BBBBB-CCCCC-DDDDD-EEEEE</span><span>237ABCDGHJLPRST 23</span></div>
    ${accountSelect('steam', 'activate-account')}
    <input id="activate-key" maxlength="100" autocomplete="off" spellcheck="false" aria-label="${t('Ключ активации')}">
    <label class="check"><input type="checkbox" id="activate-agree"> <span>${t('Я принимаю условия соглашения подписчика Steam')} · <a href="#" id="activate-terms">${t('прочитать')}</a></span></label>
    <p class="activate-error" role="alert"></p>
    <div class="nx-dialog-actions"><button type="submit" class="primary" disabled>${t('Подтвердить')}</button><button type="button" class="secondary" data-close>${t('Отмена')}</button></div></form>`;
  document.body.append(d);
  const field = d.querySelector('#activate-key');
  const agree = d.querySelector('#activate-agree');
  const submit = d.querySelector('[type=submit]');
  const error = d.querySelector('.activate-error');
  let busy = false;
  const update = () => (submit.disabled = busy || !field.value.trim() || !agree.checked);
  d.addEventListener('input', () => {
    error.textContent = '';
    update();
  });
  d.querySelector('[data-close]').addEventListener('click', () => d.close());
  d.querySelector('#activate-terms').addEventListener('click', e => {
    e.preventDefault();
    d.close();
    call('openLink', STEAM_AGREEMENT).catch(x => toast(x.message));
  });
  // The answer of a key already sent must be seen: no closing by Esc meanwhile.
  d.addEventListener('cancel', e => busy && e.preventDefault());
  d.addEventListener('close', () => d.remove());
  d.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    if (submit.disabled) return;
    busy = true;
    for (const el of d.querySelectorAll('input, select, button')) el.disabled = true;
    submit.textContent = t('Активация…');
    try {
      const { names } = await call('activateSteamKey', {
        key: field.value,
        account: d.querySelector('#activate-account')?.value,
      });
      d.querySelector('form').innerHTML =
        `<h2>${t('Активация выполнена')}</h2><p>${t('Добавлено в вашу библиотеку Steam:')}</p><ul class="activate-names">${(names.length ? names : [t('Продукт Steam')]).map(n => `<li>${esc(n)}</li>`).join('')}</ul><div class="nx-dialog-actions"><button type="button" class="primary">${t('Готово')}</button></div>`;
      const done = d.querySelector('button');
      done.addEventListener('click', () => d.close());
      done.focus();
      busy = false;
    } catch (x) {
      busy = false;
      for (const el of d.querySelectorAll('input, select, button')) el.disabled = false;
      submit.textContent = t('Подтвердить');
      error.textContent = x.message;
      update();
      field.focus();
    }
  });
  d.showModal();
  field.focus();
}
