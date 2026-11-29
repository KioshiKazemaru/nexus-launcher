'use strict';
// The corner notification: text from the page address (src/main/popups.cjs).
(() => {
  const q = new URLSearchParams(location.search);
  const $ = id => document.getElementById(id);
  const title = q.get('title') || 'Nexus';
  $('title').textContent = title;
  $('body').textContent = q.get('body') || '';
  document.body.dataset.kind = q.get('kind') || 'info';
  const avatar = q.get('avatar') || '';
  if (/^https:\/\//.test(avatar)) {
    $('avatar').src = avatar;
    $('avatar').hidden = false;
    $('avatar').addEventListener('error', () => {
      $('avatar').hidden = true;
      $('letter').textContent = title.slice(0, 1).toUpperCase();
    });
  } else $('letter').textContent = title.slice(0, 1).toUpperCase();
  $('popup').addEventListener('click', e => {
    if (e.target.id === 'x') window.nexusPopup?.close();
    else window.nexusPopup?.click();
  });
  requestAnimationFrame(() => document.body.classList.add('in'));
})();
