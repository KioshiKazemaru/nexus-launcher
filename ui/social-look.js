'use strict';
// The look of the main window («Внешний вид»: theme, accent, font, background) on the
// friends and chat windows. The main window works it out (ui/app-appearance.js) and hands
// it over through the main process (main/social.cjs), so a change shows here at once.

(() => {
  const T = window.NexusTheme;
  const link = window.nexus;
  if (!T || !link?.look) return;

  function apply(look) {
    if (!look) return;
    const a = T.normalize(look.appearance);
    const bg = String(look.background || '');
    const { body, documentElement: root } = document;
    body.dataset.theme = a.theme;
    body.dataset.themeBase = T.themeOf(a).base;
    body.classList.toggle('has-background', !!bg);
    body.classList.toggle('reduce-motion', a.reduceMotion);
    // Lists, scroll bars and drop-downs drawn by the system.
    root.style.colorScheme = T.themeOf(a).base === 'light' ? 'light' : 'dark';
    root.style.setProperty('--theme-bg', T.preview(a.theme, '', a.custom).bg);
    let sheet = document.getElementById('nexus-theme');
    if (!sheet) {
      sheet = document.createElement('style');
      sheet.id = 'nexus-theme';
      document.head.append(sheet);
    }
    sheet.textContent = T.buildCss(document.styleSheets, T.options(a, { backgroundOn: !!bg }));
    let layer = document.getElementById('app-background');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'app-background';
      layer.setAttribute('aria-hidden', 'true');
      body.prepend(layer);
    }
    const b = a.background;
    layer.hidden = !bg;
    layer.style.backgroundImage = bg ? `url("${bg.replace(/["\\]/g, '')}")` : '';
    // The part of the picture: the friends window may have its own, else as in the main window.
    const place = (body.classList.contains('friends-window') && b.friends) || b;
    layer.style.backgroundPosition = layer.style.transformOrigin = `${place.x}% ${place.y}%`;
    layer.style.transform = place.zoom > 100 ? `scale(${place.zoom / 100})` : '';
    layer.style.setProperty('--bg-blur', b.blur + 'px');
    layer.style.setProperty('--bg-shade', b.shade / 100);
  }
  link.onLook?.(apply);
  link
    .look()
    .then(apply)
    .catch(() => {});
})();
