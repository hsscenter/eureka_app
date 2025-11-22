// /public/js/chatApp.js — без Telegram/истории/логов, без автоприветствия;
// безопасная инициализация DOM; только POST на /api/send_message
class ChatApp {
  constructor () {
    // 0) Фиксы вьюпорта
    const isIOS = /iPad|iPhone|iPod/i.test(navigator.userAgent);
    Object.assign(document.documentElement.style, {
      width  : '100%',
      height : '100%',
      overflow: 'hidden'
    });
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

    // 1) DOM
    this.container = document.querySelector('.container');
    this.chatBox   = document.getElementById('chat-box');
    this.input     = document.getElementById('chat-input');
    this.sendBtn   = document.getElementById('send-btn');
    this.chatTitle = document.getElementById('chat-title'); // может отсутствовать — это ок

    // Ускорение для iOS каретки
    if (this.input) this.input.style.transform = 'translateZ(0)';

    // Контейнер на всю высоту
    if (this.container) {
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
    }

    // Прокрутка чата
    if (this.chatBox) {
      Object.assign(this.chatBox.style, {
        flex                  : '1 1 0',
        minHeight             : '0',
        overflowY             : 'auto',
        WebkitOverflowScrolling: 'touch'
      });
    }
    window.scrollTo(0, 0);

    // 2) Состояние
    this.loading   = false;
    this.spinnerEl = null;
    if (this.sendBtn) this.sendBtn.style.cssText = 'position:relative;overflow:hidden';

    // 3) Автоскролл при изменении вьюпорта
    const autoScroll = () => this.scrollToBottom();
    window.addEventListener('resize', autoScroll, { passive:true });
    window.visualViewport?.addEventListener('resize', autoScroll, { passive:true });

    // 4) Инициализация
    this.init();
  }

  init () {
    // НЕ трогаем this.chatTitle.textContent — чтобы не падать, если заголовка нет
    this.whenKaTeXReady().then(() => this.renderMath(this.chatBox));

    // Проверяем критические элементы
    if (!this.chatBox || !this.input || !this.sendBtn) {
      console.error('chatApp: отсутствуют необходимые элементы разметки.');
      return;
    }

    // Обработчики
    this.sendBtn.addEventListener('click', () => this.sendMessage());
    this.input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        if (this.loading) { e.preventDefault(); return; }
        e.preventDefault();
        this.sendMessage();
      }
    });
    this.input.addEventListener('focus', () =>
      this.input.scrollIntoView({ block:'nearest' })
    );
    this.input.focus();
  }

  /* ---------- KaTeX ---------- */
  whenKaTeXReady () {
    return new Promise(res => {
      if (window.renderMathInElement) return res();
      const id = setInterval(() => {
        if (window.renderMathInElement) { clearInterval(id); res(); }
      }, 50);
      // Фолбэк: не блокируем, если KaTeX не подключён
      setTimeout(() => { clearInterval(id); res(); }, 1200);
    });
  }
  renderMath (el) {
    if (!el || !window.renderMathInElement) return;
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

  /* ---------- Прокрутка вниз ---------- */
  scrollToBottom () {
    if (!this.chatBox) return;
    requestAnimationFrame(() => {
      this.chatBox.scrollTop = this.chatBox.scrollHeight;
    });
  }

  /* ---------- Рендеринг сообщений ---------- */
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
      .replace(/(^|\n)(\d+)\.\s+(.*?)(?=\n|$)/g, '$1<span class="list-num">$2.</span> $3');
    return html.split(/\n{2,}/)
               .map(p => p.replace(/\n/g,'<br>'))
               .map(p => `<p>${p}</p>`).join('');
  }

  renderMessage (text, cls) {
    if (!text || !this.chatBox) return;
    const msg = Object.assign(document.createElement('div'), {
      className : cls,
      style     : { textAlign:'left' }
    });
    msg.innerHTML = this.formatMessage(text);
    this.chatBox.appendChild(msg);
    this.renderMath(msg);
    this.scrollToBottom();
  }

  /* ---------- Отправка сообщения (серверная) ---------- */
  async sendMessage () {
    if (this.loading || !this.input || !this.sendBtn) return;
    const text = this.input.value.trim();
    if (!text) return;

    // Сообщение пользователя
    this.renderMessage(text, 'user-msg');
    this.input.value = '';
    this.scrollToBottom();

    // Блокируем кнопку, показываем спиннер
    this.loading = true;
    this.lockSendBtn();

    try {
      const res = await fetch('/api/send_message', {
        method : 'POST',
        headers: { 'Content-Type':'application/json' },
        body   : JSON.stringify({
          chat       : text,
          sessionId  : 0,
          sessionName: '',
          userId     : 0
        })
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }

      const data = await res.json();
      const reply = typeof data?.chatReply === 'string' ? data.chatReply : '';
      this.renderMessage(reply, 'evrika-msg');

    } catch (e) {
      this.renderMessage('Ошибка: ' + (e.message || 'неизвестная ошибка'), 'error-msg');
    } finally {
      this.unlockSendBtn();
      this.loading = false;
      setTimeout(() => {
        if (this.input) this.input.focus();
        this.scrollToBottom();
      }, 50);
    }
  }

  /* ---------- Блокировка кнопки ---------- */
  lockSendBtn () {
    if (!this.sendBtn) return;
    this.sendBtn.disabled = true;
    if (!this.spinnerEl) {
      this.sendBtn.classList.add('loading');
      this.spinnerEl = Object.assign(document.createElement('div'), { className:'spinner' });
      this.sendBtn.appendChild(this.spinnerEl);
    }
  }
  unlockSendBtn () {
    if (!this.sendBtn) return;
    this.sendBtn.disabled = false;
    this.sendBtn.classList.remove('loading');
    if (this.spinnerEl) {
      this.spinnerEl.remove();
      this.spinnerEl = null;
    }
  }
}

document.addEventListener('DOMContentLoaded', () => new ChatApp());

