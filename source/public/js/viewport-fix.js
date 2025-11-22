// public/js/viewport-fix.js — актуализирует --app-vh и расширяет WebApp
(() => {
  const tg = window.Telegram?.WebApp;

  /* пересчитываем 1% видимой высоты */
  function setVH() {
    const h = tg?.viewportHeight || window.innerHeight;
    document.documentElement.style.setProperty('--app-vh', `${h / 100}px`);
  }

  /* старт + системные события */
  setVH();
  window.addEventListener('resize', setVH);
  tg?.onEvent?.('viewportChanged', ({ isStateStable }) => {
    setVH();
    if (isStateStable && typeof tg.expand === 'function') tg.expand();
  });
})();
