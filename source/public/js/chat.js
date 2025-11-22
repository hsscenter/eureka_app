// public/js/chat.js — rev 32 (кнопка блокируется, Enter игнорируется, история видна полностью)
class ChatApp {
  constructor () {

    /* -------- 0. Telegram SDK (может отсутствовать локально) ---------- */
    this.tg = window.Telegram?.WebApp || {};

    /* -------- 1. Глобальный fallback на случай утраты стилей ---------- */
    Object.assign(document.documentElement.style, {
      width  : '100%',
      height : '100%',
      overflow: 'hidden'
    });

    /* --- iOS-fix: без position:fixed, иначе «уезжает» каретка --------- */
    const isIOS = /iPad|iPhone|iPod/i.test(navigator.userAgent);
    if (isIOS) {
      Object.assign(document.body.style, {
        margin  : '0',
        width   : '100%',
        height  : '100dvh',
        overflow: 'hidden'
      });
    } else {
      Object.assign(document.body.style, {
        position: 'fixed',
        inset   : '0',
        margin  : '0',
        width   : '100%',
        height  : '100%',
        overflow: 'hidden'
      });
    }

    /* -------- 2. DOM --------------------------------------------------- */
    this.container = document.querySelector('.container');
    this.chatBox   = document.getElementById('chat-box');
    this.input     = document.getElementById('chat-input');
    this.sendBtn   = document.getElementById('send-btn');
    this.chatTitle = document.getElementById('chat-title');

    /* --- promo-layer для iOS caret bug --------------------------------- */
    this.input.style.transform = 'translateZ(0)';

    /* -------- 3. Контейнеры фиксируем на всю высоту ------------------- */
    Object.assign(this.container.style, {
      position      : 'fixed',
      inset         : '0',
      display       : 'flex',
      flexDirection : 'column',
      overflow      : 'hidden',
      width         : '100%',
      height        : '100%',
      paddingBottom : 'calc(env(keyboard-inset-bottom, 0px) + env(safe-area-inset-bottom, 0px))'
    });
    Object.assign(this.chatBox.style, {
      flex                  : '1 1 0',
      minHeight             : '0',
      overflowY             : 'auto',
      WebkitOverflowScrolling: 'touch',
      overflow              : 'auto !important'
    });
    window.scrollTo(0, 0);

    /* -------- 4. Состояния отправки ----------------------------------- */
    this.loading   = false;   // true — ждём ответ бота
    this.spinnerEl = null;

    this.sendBtn.style.cssText = 'position:relative;overflow:hidden';

    /* -------- 5. Автоскролл при ресайзе Web-view ----------------------- */
    const autoScroll = () => this.scrollToBottom();
    window.addEventListener('resize', autoScroll, { passive:true });
    window.visualViewport?.addEventListener('resize', autoScroll, { passive:true });

    /* -------- 6. Авторизация (Eureka + Telegram) ----------------------- */
    this.auth = window.EurekaAuth || {};

    /* -------- 7. Параметры сессии -------------------------------------- */
    const q           = new URLSearchParams(location.search);
    this.sessionId    = Number(q.get('sessionId')) || 0;
    this.sessionName  = q.get('sessionName')       || '';
    this.urlUserId    = Number(q.get('userId'))    || 0;

    /* -------- 8. Инициализация UI ------------------------------------- */
    this._inited = false;
    const initWrapper = () => { if (this._inited) return; this._inited = true; initChat(); };

    const initChat = () => {
      this.tg.expand?.();
      this.chatTitle.textContent = 'Чат';

      this.whenKaTeXReady().then(() => this.renderMath(this.chatBox));

      this.userId = this.auth.user?.user_id
                 ?? this.tg.initDataUnsafe?.user?.id
                 ?? this.urlUserId
                 ?? 0;

      if (this.userId) {
        this.loadHistory();
        this.sendBtn.addEventListener('click', () => this.sendMessage());
        this.input.addEventListener('keydown', e => {
          if (e.key === 'Enter' && !e.shiftKey) {
            if (this.loading) {           // ждём ответ — запрещаем отправку
              e.preventDefault();
              return;
            }
            e.preventDefault();
            this.sendMessage();
          }
        });
        this.input.addEventListener('focus', () =>
          this.input.scrollIntoView({ block:'nearest' })
        );
      } else {
        this.renderGuestOverlay();
      }
    };

    if (typeof this.tg.ready === 'function') {
      this.tg.ready(initWrapper);
    }
    initWrapper();
  }

  /* -------- 9. KaTeX --------------------------------------------------- */
  whenKaTeXReady () {
    return new Promise(res => {
      if (window.renderMathInElement) return res();
      const id = setInterval(() => {
        if (window.renderMathInElement) {
          clearInterval(id);
          res();
        }
      }, 50);
    });
  }
  renderMath (el) {
    if (!window.renderMathInElement) return;
    renderMathInElement(el, {
      delimiters: [
        { left:'$$',  right:'$$',  display:true  },
        { left:'\\[', right:'\\]', display:true  },
        { left:'$',   right:'$',   display:false },
        { left:'\\(', right:'\\)', display:false }
      ],
      throwOnError:false,
      macros:{ '\\f':'\\frac' }
    });
  }

  /* -------- 10. Прокрутка вниз ---------------------------------------- */
  scrollToBottom () {
    requestAnimationFrame(() => {
      this.chatBox.scrollTop = this.chatBox.scrollHeight;
    });
  }

  /* -------- 11. Рендеринг сообщений ----------------------------------- */
  formatMessage (raw) {
    if (!raw) return '';
    let html = raw
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
      .replace(/\$\$\s*\n([\s\S]+?)\n\s*\$\$/g, (_, body) =>
        `$$${body.replace(/\n/g,'<br>')}$$`
      )
      .replace(/\*\*([\s\S]+?)\*\*/g,'<strong>$1</strong>')
      .replace(/^### (.+)$/gm,'<h3>$1</h3>')
      .replace(/^## (.+)$/gm, '<h2>$1</h2>')
      .replace(/^# (.+)$/gm,  '<h1>$1</h1>')
      .replace(/(^|\n)(\d+)\.\s+(.*?)(?=\n|$)/g,
               '$1<span class="list-num">$2.</span> $3');
    return html.split(/\n{2,}/)
               .map(p => p.replace(/\n/g,'<br>'))
               .map(p => `<p>${p}</p>`).join('');
  }
  renderMessage (text, cls) {
    if (!text) return;
    const msg = Object.assign(document.createElement('div'), {
      className : cls,
      style     : { textAlign:'left' }
    });
    msg.innerHTML = this.formatMessage(text);
    this.chatBox.appendChild(msg);
    this.renderMath(msg);
    this.scrollToBottom();
  }

  /* -------- 12. Оверлей для гостей ------------------------------------ */
  renderGuestOverlay () {
    const o = document.createElement('div');
    o.style.cssText = `
      position:absolute;inset:0;
      background:rgba(255,255,255,.9);
      display:flex;flex-direction:column;
      justify-content:center;align-items:center;
      z-index:1000;padding:32px;text-align:center`;
    o.innerHTML = `
      <p style="font-size:18px;line-height:1.4;color:#39a38c">
        Для использования чата войдите через Telegram
      </p>
      <button id="login-btn" style="
        margin-top:24px;padding:12px 20px;
        background:#39a38c;border:none;
        border-radius:8px;color:#fff;
        font-weight:700;font-size:16px;
        cursor:pointer">
        Войти с помощью Telegram
      </button>
    `;
    this.container.appendChild(o);
    document.getElementById('login-btn').onclick =
      () => this.auth.login?.();
    this.input.disabled = this.sendBtn.disabled = true;
  }

  /* -------- 13. Загрузка истории ------------------------------------- */
  async loadHistory () {
    if (!this.sessionId) return;
    try {
      const res  = await fetch(`/api/messages?sessionId=${this.sessionId}`);
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const data = await res.json();
      (data.messages || []).forEach(m =>
        this.renderMessage(m.text,
          m.role === 'user' ? 'user-msg' : 'evrika-msg')
      );
      this.scrollToBottom();
      this.input.focus();
    } catch (e) {
      console.error('loadHistory error:', e);
    }
  }

  /* -------- 14. Отправка сообщения ----------------------------------- */
  async sendMessage () {
    if (this.loading) return;               // двойной клик/Enter
    const text = this.input.value.trim();
    if (!text) return;

    /* --- локальный эхо-рендер пользователя --- */
    this.renderMessage(text, 'user-msg');
    this.input.value = '';
    this.scrollToBottom();

    /* --- блокируем кнопку, запускаем спиннер --- */
    this.loading = true;
    this.lockSendBtn();

    try {
      const res = await fetch('/api/send_message', {
        method : 'POST',
        headers: { 'Content-Type':'application/json' },
        body   : JSON.stringify({
          chat       : text,
          sessionId  : this.sessionId,
          sessionName: this.sessionName,
          userId     : this.userId
        })
      });
      if (!res.ok) {
        const err = await res.json().catch(()=>({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      const { chatReply } = await res.json();
      requestAnimationFrame(() => {
        this.renderMessage(chatReply, 'evrika-msg');
      });

    } catch (e) {
      console.error('⚠️ sendMessage error:', e);
      fetch('/api/client_log', {
        method :'POST',
        headers: { 'Content-Type':'application/json' },
        body   : JSON.stringify({
          event    : 'send_error',
          error    : e.message,
          sessionId: this.sessionId,
          userId   : this.userId
        })
      }).catch(()=>{});
      this.renderMessage('Ошибка при отправке: ' + e.message, 'error-msg');
    } finally {
      this.unlockSendBtn();
      this.loading = false;
      setTimeout(() => {
        this.input.focus();
        this.scrollToBottom();
      }, 50);
    }
  }

  /* -------- 15. Блокировка / разблокировка кнопки --------------------- */
  lockSendBtn () {
    this.sendBtn.disabled = true;
    if (!this.spinnerEl) {
      this.sendBtn.classList.add('loading');
      this.spinnerEl = Object.assign(document.createElement('div'), { className:'spinner' });
      this.sendBtn.appendChild(this.spinnerEl);
    }
  }
  unlockSendBtn () {
    this.sendBtn.disabled = false;
    this.sendBtn.classList.remove('loading');
    if (this.spinnerEl) {
      this.spinnerEl.remove();
      this.spinnerEl = null;
    }
  }
}

document.addEventListener('DOMContentLoaded', () => new ChatApp());

