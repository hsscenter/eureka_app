// public/js/app.js — anti-cache + гарантированная аутентификация     rev.2025-06-28-fix
// ───────────────────────────────────────────────────────────────────────────────
(async () => {
  'use strict';

  /****************************************************************
   * Константы и логирование
   ****************************************************************/
  const DEBUG   = true;
  const VER_KEY = 'eureka_app_version';
  const VER_URL = '/version.json';
  const POLL_MS = 300_000;               // 5 минут
  const log     = (...a) => DEBUG && console.log('[Eureka]', ...a);

  /** Возвращает Telegram.WebApp (или undefined) */
  const getTG = () => window.Telegram?.WebApp;

  /****************************************************************
   * 🔹 Парсер UID из tgWebAppData — срабатывает раньше WebApp.ready()
   ****************************************************************/
  const uidFromTgParam = (() => {
    try {
      const raw = new URL(location.href).searchParams.get('tgWebAppData');
      if (!raw) return 0;                              // параметра нет
      const qs  = decodeURIComponent(raw);             // 1-е decode
      const params = new URLSearchParams(qs);
      const userStr = params.get('user');              // строка JSON
      if (!userStr) return 0;
      const userObj = JSON.parse(decodeURIComponent(userStr)); // 2-е decode
      return Number(userObj.id) || 0;
    } catch { return 0; }
  })();

  /****************************************************************
   * F. Безусловный cache-busting + прокидка UID
   ****************************************************************/
  async function forceFreshLoad () {
    try {
      /* 1. Получаем UID (раньше всех) и кэшируем */
      const tgUid = Number(getTG()?.initDataUnsafe?.user?.id)
                 || uidFromTgParam;
      if (tgUid) sessionStorage.setItem('EurekaUserId', tgUid);

      /* 2. Актуальный build-номер */
      let latestVer = localStorage.getItem(VER_KEY);
      if (!latestVer) {
        const res = await fetch(`${VER_URL}?t=${Date.now()}`, { cache:'no-store' });
        if (res.ok) {
          const { version='' } = await res.json();
          latestVer = version.trim();
          if (latestVer) localStorage.setItem(VER_KEY, latestVer);
        }
      }

      /* 3. Если ?v= отсутствует или устарел — «холодный» redirect */
      if (latestVer) {
        const url    = new URL(location.href);
        const curV   = url.searchParams.get('v');
        const curUid = url.searchParams.get('uid');

        if (curV !== latestVer) {
          url.searchParams.set('v', latestVer);
          if (tgUid && !curUid) url.searchParams.set('uid', tgUid);
          location.replace(url.toString());
          return false;                          // дальнейший JS не нужен
        }
      }
    } catch (e) { log('forceFreshLoad failed', e); }
    return true;                                 // можно продолжать
  }

  /****************************************************************
   * G. Метатеги no-cache
   ****************************************************************/
  const injectNoCacheMeta = () => {
    document.head.insertAdjacentHTML('afterbegin', [
      '<meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate">',
      '<meta http-equiv="Pragma"        content="no-cache">',
      '<meta http-equiv="Expires"       content="0">'
    ].join(''));
  };

  /****************************************************************
   * H. Защита от BFCache
   ****************************************************************/
  const initBFCacheGuard = () => {
    window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); }, true);
  };

  /****************************************************************
   * A. Раскрытие Mini-App
   ****************************************************************/
  const forceExpand = () => { const tg=getTG(); if (tg && !tg.isExpanded) tg.expand?.(); };
  const initExpand  = () => {
    getTG()?.ready();
    forceExpand();
    window.addEventListener('click', forceExpand, { once:true, passive:true });
    getTG()?.onEvent('viewportChanged', forceExpand);
    setTimeout(forceExpand,  400);
    setTimeout(forceExpand, 1200);
  };

  /****************************************************************
   * B. Корректная единица высоты (--vh)
   ****************************************************************/
  const updateVhVar = () => {
    const vh = (window.visualViewport?.height || window.innerHeight) * 0.01;
    document.documentElement.style.setProperty('--vh', `${vh}px`);
  };
  const initViewportHack = () => {
    updateVhVar();
    (visualViewport || window).addEventListener('resize', updateVhVar, { passive:true });
    window.addEventListener('orientationchange', updateVhVar, { passive:true });
  };

  /****************************************************************
   * C. Авто-обновление по /version.json
   ****************************************************************/
  async function checkForUpdate () {
    try {
      const res = await fetch(`${VER_URL}?t=${Date.now()}`, { cache:'no-store' });
      if (!res.ok) return;

      const { version='' } = await res.json();
      const newVer = version.trim();
      const curVer = localStorage.getItem(VER_KEY);

      if (newVer && newVer !== curVer) {
        localStorage.setItem(VER_KEY, newVer);

        if ('caches' in window)
          for (const n of await caches.keys()) await caches.delete(n);

        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          for (const r of regs) await r.unregister();
        }

        const url = new URL(location.href);
        url.searchParams.set('v', newVer);
        location.replace(url.toString());
      }
    } catch (e) { log('update check failed', e); }
  }
  const initUpdater = async () => {
    await checkForUpdate();
    setInterval(checkForUpdate, POLL_MS);
  };

  /****************************************************************
   * D. Старт
   ****************************************************************/
  if (!(await forceFreshLoad())) return;          // уже ушли на новый URL

  injectNoCacheMeta();
  initBFCacheGuard();

  document.addEventListener('DOMContentLoaded', () => {
    initExpand();
    initViewportHack();
    initUpdater();
  });

})();
