'use strict';
const i18n = require('../ui/i18n.js');
const { t } = i18n;
// Errors in words a player understands. Node and network errors arrive as
// "ENOSPC: no space left on device, write 'D:\Games\…'" or "fetch failed";
// the window, toasts and notifications show what happened and what to do.
// Messages Nexus wrote itself (Russian text or its translation) pass unchanged.

const logs = () => t('«Настройки» → «Резервная копия и диагностика» → «Открыть папку журналов»');

const where = e => {
  const p = e?.path || e?.dest || '';
  return p ? ` (${String(p).slice(0, 160)})` : '';
};

const byCode = {
  ENOSPC: e => t('На диске не хватает места{0}. Освободите место или выберите другую папку.', [where(e)]),
  EDQUOT: e => t('На диске не хватает места{0}. Освободите место или выберите другую папку.', [where(e)]),
  EACCES: e =>
    t(
      'Нет доступа к папке или файлу{0}. Выберите другую папку или запустите Nexus от имени пользователя с доступом к ней.',
      [where(e)]
    ),
  EPERM: e =>
    t(
      'Нет доступа к папке или файлу{0}. Возможно, файл открыт другой программой или его блокирует антивирус.',
      [where(e)]
    ),
  EBUSY: e =>
    t('Файл занят другой программой{0}. Закройте игру или программу, которая его использует, и повторите.', [
      where(e),
    ]),
  EROFS: e => t('Диск открыт только для чтения{0}. Выберите другую папку.', [where(e)]),
  ENOENT: e => t('Файл или папка не найдены{0}. Возможно, их переместили или удалили.', [where(e)]),
  EEXIST: e => t('Такой файл уже есть{0}.', [where(e)]),
  EMFILE: () => t('Открыто слишком много файлов. Перезапустите Nexus и повторите.'),
  ENAMETOOLONG: e =>
    `${t('Слишком длинный путь{0}. Выберите папку ближе к корню диска, например D:\\Games.', [where(e)])}`,
  ENOTFOUND: () => t('Нет соединения с интернетом или сервер недоступен. Проверьте подключение и повторите.'),
  EAI_AGAIN: () => t('Нет соединения с интернетом или сервер недоступен. Проверьте подключение и повторите.'),
  ECONNREFUSED: () => t('Сервер не принимает соединение. Повторите через минуту.'),
  ECONNRESET: () => t('Соединение прервалось. Проверьте интернет и повторите.'),
  EPIPE: () => t('Соединение прервалось. Проверьте интернет и повторите.'),
  ETIMEDOUT: () => t('Сервер долго не отвечает. Проверьте интернет и повторите.'),
  UND_ERR_CONNECT_TIMEOUT: () => t('Сервер долго не отвечает. Проверьте интернет и повторите.'),
  UND_ERR_SOCKET: () => t('Соединение прервалось. Проверьте интернет и повторите.'),
  CERT_HAS_EXPIRED: () =>
    t('Не удалось установить защищённое соединение. Проверьте дату и время на компьютере.'),
};

const byStatus = status => {
  if (status === 401) return t('Вход устарел. Войдите в аккаунт заново в «Аккаунтах».');
  if (status === 403) return t('Магазин отклонил запрос. Войдите в аккаунт заново или повторите позже.');
  if (status === 404) return t('Магазин не нашёл эту страницу или игру.');
  if (status === 429) return t('Магазин ограничил число запросов. Подождите минуту и повторите.');
  if (status >= 500 && status < 600) return t('Сервер магазина временно недоступен. Повторите позже.');
  return '';
};

// Text that already explains itself: written by Nexus (in any language of the interface)
// or by the stores in Russian.
const human = text => /[А-Яа-яЁё]/.test(text) || i18n.known(text);

function friendlyError(error) {
  const e = error && typeof error === 'object' ? error : { message: String(error ?? '') };
  const message = String(e.message || '').trim();
  if (message && human(message)) return message;
  const code = e.code || e.cause?.code || (message.match(/^([A-Z][A-Z_]{3,}):/) || [])[1];
  if (code && byCode[code]) return byCode[code](e.path ? e : e.cause?.path ? e.cause : e);
  const status = Number(e.status || e.statusCode || (message.match(/\bHTTP (\d{3})\b/) || [])[1]);
  if (status && byStatus(status)) return byStatus(status);
  if (e.name === 'AbortError' || e.name === 'TimeoutError' || /timed? ?out/i.test(message))
    return t('Сервер долго не отвечает. Проверьте интернет и повторите.');
  if (/fetch failed|socket hang up|network|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED/i.test(message))
    return t('Нет соединения с сервером. Проверьте интернет и повторите.');
  if (!message) return t('Не удалось выполнить действие.');
  // Something unexpected: say so, keep the original for a bug report.
  return t('Не удалось выполнить действие. Подробности — в журнале: {0}. ({1})', [
    logs(),
    message.slice(0, 120),
  ]);
}

module.exports = { friendlyError };
