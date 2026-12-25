'use strict';
/* global api, $, esc, avatarTag, avatarUrl, statusLine, timeText, PROVIDER_NAMES */
// The friends window: my accounts on top ("В игре: …" in green), then
// friends grouped like Steam. A click opens the chat with the friend.

let data = null,
  tab = 'friends',
  activity = null,
  loading = false,
  error = '',
  query = '';
const closedGroups = new Set(['offline']);
try {
  for (const g of JSON.parse(localStorage.getItem('nexus.friends.closed') || '[]')) closedGroups.add(g);
} catch {}

async function load(force = false) {
  if (loading) return;
  loading = true;
  render();
  try {
    data = await api.friends({ force });
    error = '';
  } catch (e) {
    error = e.message;
  }
  loading = false;
  render();
}
const unique = groups => [...new Map((groups || []).flatMap(g => g.friends).map(f => [f.id, f])).values()];

function row(f, provider) {
  const unread = f.unread ? `<b class="unread" title="${t('Непрочитанные сообщения')}">${f.unread}</b>` : '';
  return `<div class="friend ${esc(f.status)}" role="listitem"><button class="friend-open" ${provider === 'steam' || f.unread ? `data-chat="${esc(f.conv)}" title="${t('Написать: {0}', [esc(f.name)])}"` : `title="${t('Epic Games не даёт писать друзьям из сторонних программ')}" aria-disabled="true"`}>${avatarTag({ ...f, provider })}<span class="friend-text"><strong>${esc(f.name)}</strong><small>${esc(statusLine({ ...f, provider }))}</small></span>${unread}</button>${
    provider === 'steam'
      ? `<button class="icon profile" data-profile="${esc(f.id)}" title="${t('Профиль Steam')}" aria-label="${t('Профиль {0}', [esc(f.name)])}">👤</button>`
      : ''
  }</div>`;
}
function group(id, title, list, provider) {
  if (!list.length) return '';
  const open = query || !closedGroups.has(id);
  return `<section class="group"><button class="group-head" data-group="${esc(id)}" aria-expanded="${open}">${open ? '▾' : '▸'} ${esc(title)} <span>(${list.length})</span></button>${open ? list.map(f => row(f, provider)).join('') : ''}</section>`;
}
// "Активность": who came online and who started which game, newest first.
const ACTIVITY_TEXT = { online: t('теперь в сети'), game: t('играет в'), stop: t('закончил(а) играть в') };
function activityRow(x) {
  const when = new Date(x.at);
  const time =
    Date.now() - x.at < 86400000
      ? timeText(x.at)
      : when.toLocaleDateString(I18N.locale(), { day: 'numeric', month: 'short' }) + ', ' + timeText(x.at);
  const game = x.type === 'online' ? '' : ` <b>${esc(x.game || t('игру'))}</b>`;
  return `<div class="activity-row ${x.type === 'game' ? 'game' : ''}"><button class="friend-open" ${x.provider === 'steam' ? `data-chat="${esc(x.conv)}"` : 'aria-disabled="true"'}>${avatarTag({ name: x.name, avatar: x.avatar, status: x.type === 'game' ? 'ingame' : 'online' })}<span class="friend-text"><strong>${esc(x.name)}</strong><small>${esc(ACTIVITY_TEXT[x.type] || '')}${game}</small></span><time>${esc(time)}</time></button></div>`;
}
async function loadActivity() {
  try {
    activity = await api.activity();
  } catch (e) {
    activity = [];
    error = e.message;
  }
  render();
}
function renderActivity() {
  const list = (activity || []).filter(
    x =>
      !query.trim() ||
      x.name.toLowerCase().includes(query.trim().toLowerCase()) ||
      (x.game || '').toLowerCase().includes(query.trim().toLowerCase())
  );
  const intro = `<p class="activity-intro">${t('Кто из друзей зашёл в сеть, начал или закончил играть — новые сверху.')}</p>`;
  $('#list').innerHTML = !activity
    ? `<p class="empty">${t('Загружаем…')}</p>`
    : list.length
      ? intro + list.map(activityRow).join('')
      : `<p class="empty">${t('Пока ничего не произошло. Nexus записывает, кто из друзей заходит в сеть и во что играет, пока он запущен; записи хранятся неделю.')}</p>`;
  $('#note').innerHTML = '';
}
function render() {
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  const placeholder = tab === 'activity' ? t('Поиск по событиям') : t('Поиск друзей');
  $('#search').placeholder = placeholder;
  $('#search').setAttribute('aria-label', placeholder);
  if (data?.myStatus) $('#my-status').value = data.myStatus;
  if (tab === 'activity') return renderActivity();
  const me = data?.me || [];
  $('#me').innerHTML = me.length
    ? me
        .map(
          a =>
            `<div class="me-row ${a.playing ? 'ingame' : 'online'}">${avatarTag({ name: a.name, avatar: avatarUrl(a.avatar), status: a.playing ? 'ingame' : 'online' })}<span class="friend-text"><strong>${esc(a.name)}</strong><small>${a.playing ? t('В игре:') + ' ' + esc(a.playing) : t('В сети') + ' · ' + PROVIDER_NAMES[a.provider]}</small></span></div>`
        )
        .join('')
    : '';
  const q = query.trim().toLowerCase();
  const match = f => !q || f.name.toLowerCase().includes(q) || (f.game || '').toLowerCase().includes(q);
  const steam = unique(data?.steam).filter(match);
  const epic = unique(data?.epic).filter(match);
  const live = !!data?.epicLive;
  const body = !data
    ? loading
      ? `<p class="empty">${t('Загружаем друзей…')}</p>`
      : `<p class="empty">${esc(error || t('Нет данных'))}</p>`
    : !me.length
      ? `<p class="empty">${t('Войдите в Steam или Epic Games в «Аккаунтах» главного окна, чтобы видеть друзей.')}</p>`
      : group(
          'ingame',
          t('В игре'),
          steam.filter(f => f.status === 'ingame'),
          'steam'
        ) +
        group(
          'online',
          t('В сети'),
          steam.filter(f => f.status === 'online' || f.status === 'away'),
          'steam'
        ) +
        group(
          'offline',
          t('Не в сети'),
          steam.filter(f => f.status === 'offline' || f.status === 'unknown'),
          'steam'
        ) +
        (live
          ? group(
              'epic-online',
              t('Epic Games · в сети'),
              epic.filter(f => f.status !== 'offline' && f.status !== 'unknown'),
              'epic'
            ) +
            group(
              'epic-offline',
              t('Epic Games · не в сети'),
              epic.filter(f => f.status === 'offline' || f.status === 'unknown'),
              'epic'
            )
          : group('epic', 'Epic Games', epic, 'epic')) +
        (q && !steam.length && !epic.length ? `<p class="empty">${t('Никого не найдено')}</p>` : '');
  $('#list').innerHTML = body;
  $('#note').innerHTML = [
    ...(data?.errors || []).map(e => `<p class="warning">${esc(e)}</p>`),
    error && data ? `<p class="warning">${esc(error)}</p>` : '',
    epic.length && !live ? `<p>${t('Статусы друзей Epic появятся, когда подключится чат Epic.')}</p>` : '',
  ].join('');
  // Only the arrow turns, not the button around it.
  $('#refresh svg').classList.toggle('spin', loading);
  $('#refresh').setAttribute('aria-busy', loading);
}

document.addEventListener('click', async e => {
  const el = e.target.closest('button');
  if (!el) return;
  try {
    if (el.dataset.chat) await api.openChat(el.dataset.chat);
    else if (el.dataset.profile) await api.openProfile({ provider: 'steam', id: el.dataset.profile });
    else if (el.dataset.tab) {
      tab = el.dataset.tab;
      if (tab === 'activity') loadActivity();
      render();
    } else if (el.dataset.group) {
      const id = el.dataset.group;
      closedGroups.has(id) ? closedGroups.delete(id) : closedGroups.add(id);
      try {
        localStorage.setItem('nexus.friends.closed', JSON.stringify([...closedGroups]));
      } catch {}
      render();
    } else if (el.id === 'refresh') await load(true);
  } catch (err) {
    error = err.message;
    render();
  }
});
$('#my-status').addEventListener('change', async e => {
  try {
    const s = await api.setStatus(e.target.value);
    if (data) data.myStatus = s;
  } catch (err) {
    error = err.message;
  }
  render();
});
$('#search').addEventListener('input', e => {
  query = e.target.value;
  render();
});
// Live changes: presence of Epic friends and unread messages.
api.onSocialEvent(ev => {
  if (!data) return;
  if (ev.type === 'presence')
    for (const g of data[ev.provider === 'steam' ? 'steam' : 'epic'] || [])
      for (const f of g.friends)
        if (f.id === ev.friendId) Object.assign(f, { status: ev.status, game: ev.game });
  if (ev.type === 'my-status') data.myStatus = ev.status;
  if (ev.type === 'activity' && activity) activity = [ev.entry, ...activity];
  if (ev.type === 'unread') {
    data.unread = ev.unread;
    for (const g of [...(data.steam || []), ...(data.epic || [])])
      for (const f of g.friends) f.unread = ev.unread[f.conv] || 0;
  }
  if (ev.type === 'chat-state' && ev.provider === 'epic' && ev.state === 'online') data.epicLive = true;
  if (['presence', 'unread', 'chat-state', 'my-status', 'activity'].includes(ev.type)) render();
});
load();
setInterval(() => !document.hidden && load(), 60000);
window.addEventListener('focus', () => data && Date.now() - (data.checkedAt || 0) > 30000 && load());
