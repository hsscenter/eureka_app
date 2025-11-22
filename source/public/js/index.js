/* public/js/index.js — identity-safe        rev.2025-07-10-fix */
(function () {
  'use strict';

  /* ---------- 0. Обновление при BFCache ---------- */
  window.addEventListener('pageshow', e => {
    const navType = performance.getEntriesByType?.('navigation')?.[0]?.type;
    if (e.persisted || navType === 'back_forward') location.reload();
  });

  /* ---------- 1. Скрываем контент до готовности ---------- */
  const style = document.createElement('style');
  style.textContent = `
    .container{visibility:hidden;overflow-y:hidden!important;}
    .no-transitions *, .no-transitions *::before, .no-transitions *::after{
      transition:none!important;animation:none!important;
      opacity:initial!important;transform:none!important;
    }
    html.js-ready,body.js-ready,.js-ready .container{
      visibility:visible;overflow-y:auto!important;
    }`;
  document.head.append(style);
  document.documentElement.classList.add('no-transitions');

  /* ---------- 2. Helper: крипто-рандомный fallback ---------- */
  const randomId = () =>
    'anon-' +
    crypto.getRandomValues(new Uint32Array(4)).join('') +
    '-' + Date.now().toString(36);

  /* ---------- 3. Вычисляем identity немедленно ---------- */
  const tg          = window.Telegram?.WebApp;
  const urlParams   = new URL(location.href).searchParams;
  const stored      = JSON.parse(sessionStorage.getItem('EurekaIdentity') || '{}');
  const initUnsafe  = tg?.initDataUnsafe || {};
  const initDataRaw = tg?.initData         || '';

  const identity = (() => {
    const fromUrl   = Number(urlParams.get('uid'))         || 0;
    const fromStore = Number(stored.baseId)                || 0;
    const fromUser  = Number(initUnsafe.user?.id)          || 0;
    const fromChat  = Number(initUnsafe.chat?.id)          || 0;
    const baseId    = fromUrl || fromStore || fromUser || fromChat
                    || randomId();               // гарантированный fallback
    return { baseId, initDataRaw };
  })();

  /* сохраняем, чтобы дочерние страницы могли достать */
  sessionStorage.setItem('EurekaIdentity', JSON.stringify(identity));

  /* ---------- 4. Настройка WebApp SDK ---------- */
  if (tg) {
    tg.ready();
    tg.MainButton.hide();
  }

  /* ---------- 5. Глобальный перехват fetch для подписи ---------- */
  const originalFetch = window.fetch;
  window.fetch = (input, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (identity.initDataRaw) {
      headers.set('Authorization', 'tma ' + identity.initDataRaw);
    }
    return originalFetch(input, { ...init, headers });
  };

  /* ---------- 6. Прелоад изображения ---------- */
  const preload = src => new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(src);
    img.onerror= rej;
    img.src    = src + '?t=' + Date.now();
  });

  /* ---------- 7. Аниматор меню ---------- */
  class MenuAnimator {
    constructor (opts) { Object.assign(this, opts); }

    async init () {
      try { await preload(this.imagePath); }
      catch { await new Promise(r=>setTimeout(r,500)); await preload(this.imagePath); }
      this.insertImage();
      this.setupObserver();
      this.animateHeading();
      this.showPage();
      this.patchLinks();                  // ← вставляем baseId
    }

    /* --- helpers --- */
    get container(){ return document.querySelector(this.containerSelector); }
    get buttons()  { return [...this.container.querySelectorAll(this.buttonFilter)]; }

    showPage () {
      document.documentElement.classList.remove('no-transitions');
      document.documentElement.classList.add   ('js-ready');
      document.body.style.overflowY = 'auto';
    }

    setupObserver () {
      this.observer = new IntersectionObserver(entries => {
        entries.forEach(e=>{
          if (e.isIntersecting){
            e.target.style.opacity='1';
            e.target.style.transform='translateY(0)';
            this.observer.unobserve(e.target);
          }
        });
      }, { threshold:0.1 });
    }

    createImage () {
      const img = document.createElement('img');
      img.src = this.imagePath+'?t='+Date.now();
      img.alt = this.imageAlt;
      Object.assign(img.style,{
        display:'block',margin:'16px auto',maxWidth:'100%',
        opacity:'0',transform:'translateY(20px)',
        transition:'opacity .8s ease-out, transform .8s ease-out'
      });
      return img;
    }

    insertImage () {
      this.img = this.createImage();
      const btns = this.buttons;
      btns.length ? btns.at(-1).after(this.img)
                  : this.container.append(this.img);
      requestAnimationFrame(()=>this.observer.observe(this.img));
    }

    animateHeading () {
      const h1 = this.container.querySelector('h1');
      if (!h1) return;
      Object.assign(h1.style,{
        opacity:'0',transform:'translateY(-20px)',
        transition:'opacity .8s ease-out, transform .8s ease-out'
      });
      requestAnimationFrame(()=>this.observer.observe(h1));
    }

    /* --- прокидываем baseId во все внутренние ссылки --- */
    patchLinks () {
      document.querySelectorAll('a[href]:not([data-skip-uid])').forEach(a => {
        const u = new URL(a.href, location.origin);
        u.searchParams.set('uid', identity.baseId);
        a.href = u.toString();
      });
      this.buttons.forEach(b=>{
        const href = b.getAttribute('data-href');
        if (href){
          const u = new URL(href, location.origin);
          u.searchParams.set('uid', identity.baseId);
          b.onclick = () => location.href = u.toString();
        }
      });
    }
  }

  new MenuAnimator({
    containerSelector: '.container',
    buttonFilter     : 'button:not(.back-btn):not(.session-btn):not(#send-btn)',
    imagePath        : 'img/main.png',
    imageAlt         : 'Главное изображение'
  }).init();
})();
