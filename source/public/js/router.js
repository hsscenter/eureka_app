// public/js/router.js — SPA-роутер + «чистый» polyfill Telegram.WebApp
(() => {
  if (!window.Telegram) window.Telegram = {};
  if (!window.Telegram.WebApp) {
    const noop = () => {};
    window.Telegram.WebApp = {
      initDataUnsafe: {},
      ready       : noop,
      expand      : noop,
      close       : noop,
      platform    : 'web',
      MainButton  : { hide: noop, show: noop, setParams: noop },
      BackButton  : { show: noop, hide: noop },
      SettingsButton: { show: noop, hide: noop },
      onEvent     : noop,
      offEvent    : noop
    };
  }
})();

class AppRouter {
  constructor(routes, delayMs = 1500, paramKey = 'next') {
    Object.assign(this, { routes, delayMs, paramKey });
  }

  navigate(key) {
    // всегда подставляем актуальную версию
    const ver = localStorage.getItem('eureka_app_version');
    const params = new URLSearchParams();
    if (ver) params.set('v', ver);
    params.set(this.paramKey, key);
    location.href = `loading.html?${params.toString()}`;
  }

  handleLoading() {
    const params  = new URLSearchParams(location.search);
    const nextKey = params.get(this.paramKey) || 'index';
    const version = params.get('v');
    let target    = this.routes[nextKey] ?? this.routes.index;
    if (version) {
      target += `?v=${version}`;
    }
    setTimeout(() => { location.href = target; }, this.delayMs);
  }
}

window.AppRouter = AppRouter;

const ROUTES = {
  index    : 'index.html',
  history  : 'history.html',
  chat     : 'chat.html',
  voice    : 'voice_chat.html',
  about    : 'about.html',
  contacts : 'contacts.html'
};

const router = new AppRouter(ROUTES, 1500);
window.router = router;

if (/\/loading\.html$/i.test(location.pathname)) {
  router.handleLoading();
}
