// public/js/history.js — список диалогов + устойчивый UID              rev.2025-06-28
/* eslint-disable no-console */
(() => {
  'use strict';

  const DEBUG = true;
  const log   = (...a) => DEBUG && console.log('[HistoryApp]', ...a);
  const getTG = () => window.Telegram?.WebApp;

  class HistoryApp {
    constructor () {
      this.historyList = document.getElementById('history-list');
      this.newChatBtn  = document.getElementById('new-chat-btn');

      Object.assign(this.historyList.style, {
        maxHeight : '70vh',
        overflowY : 'auto',
        paddingRight: '4px',
      });

      getTG()?.ready();
      this.initFlow();
    }

    /* ---------- последовательность запуска ---------- */

    async initFlow () {
      await this.ensureUserId();
      this.initUI();
    }

    async ensureUserId () {
      for (let i = 0; i < 40; i++) {       // 10 сек макс
        this.resolveUserId();
        if (this.userId) return;
        await new Promise(r => setTimeout(r, 250));
      }
      log('UID не получен за 10 с');
    }

    resolveUserId () {
      const urlUid   = Number(new URL(location.href).searchParams.get('uid'))      || 0;
      const cached   = Number(sessionStorage.getItem('EurekaUserId'))              || 0;
      const tgUid    = Number(getTG()?.initDataUnsafe?.user?.id)                   || 0;

      this.userId = urlUid || cached || tgUid;
      if (this.userId && !cached) sessionStorage.setItem('EurekaUserId', this.userId);
    }

    /* ---------- UI ---------- */

    initUI () {
      this.clearList();
      if (this.userId) {
        this.newChatBtn.textContent = 'Начать новый диалог';
        this.newChatBtn.disabled    = false;
        this.newChatBtn.onclick     = () => this.startNewChat();
        this.loadHistory();
      } else {
        this.renderGuestView();
      }
    }

    clearList () { this.historyList.innerHTML = ''; }

    renderGuestView () {
      this.historyList.innerHTML = `
        <p style="text-align:center;color:#000;">
          Не удалось авторизоваться в Telegram.<br>
          Перезапустите приложение!
        </p>`;
      this.newChatBtn.textContent = 'Недоступно';
      this.newChatBtn.disabled    = true;
      this.logGuestIssue();
    }

    logGuestIssue () {
      const payload = {
        event     : 'guest_view',
        storedId  : sessionStorage.getItem('EurekaUserId') || null,
        unsafeUser: getTG()?.initDataUnsafe?.user          || null,
        initData  : getTG()?.initData                      || null,
        ua        : navigator.userAgent,
        ts        : new Date().toISOString(),
      };
      console.warn('Guest view →', payload);
      fetch('/api/client_log', {
        method : 'POST',
        headers: { 'Content-Type':'application/json' },
        body   : JSON.stringify(payload),
      }).catch(()=>{});
    }

    /* ---------- история ---------- */

    loadHistory () {
      fetch(`/api/sessions?userId=${this.userId}`)
        .then(r => r.ok ? r.json() : Promise.reject(r.statusText))
        .then(d => {
          this.sessions = Array.isArray(d.sessions) ? d.sessions : [];
          this.sessions.length ? this.renderHistory()
                               : this.historyList.innerHTML =
                                   '<p style="color:#000;">Тут появятся твои вопросы. Пока ничего нет!</p>';
        })
        .catch(err => {
          console.error('Ошибка истории:', err);
          this.historyList.innerHTML = '<p style="color:red">Ошибка загрузки.</p>';
        });
    }

    renderHistory () {
      this.clearList();
      this.sessions.forEach(s => {
        const wrap = Object.assign(document.createElement('div'), {
          className:'session-wrapper',
          style:'display:flex;align-items:center;margin-bottom:8px'
        });

        const btn = Object.assign(document.createElement('button'), {
          className:'session-btn',
          textContent:s.session_name,
          style:'flex:1',
          onclick:() => location.href =
            `chat.html?sessionId=${s.session_id}` +
            `&sessionName=${encodeURIComponent(s.session_name)}` +
            `&userId=${this.userId}` +
            `&uid=${this.userId}`,
        });

        const del = Object.assign(document.createElement('span'), {
          textContent:'✖', className:'delete-btn', title:'Скрыть чат',
          onclick:e=>{
            e.stopPropagation();
            fetch(`/api/sessions/${s.session_id}/hide?userId=${this.userId}`, { method:'POST' })
              .then(r=>{ if(!r.ok) throw new Error(r.statusText); wrap.remove(); })
              .catch(err=>console.error('hide error', err));
          }
        });

        wrap.append(btn, del);
        this.historyList.appendChild(wrap);
      });
    }

    /* ---------- новый чат ---------- */

    startNewChat () {
      const sid = Date.now();
      location.href =
        `chat.html?sessionId=${sid}` +
        `&sessionName=` +
        `&userId=${this.userId}` +
        `&uid=${this.userId}`;
    }
  }

  document.addEventListener('DOMContentLoaded', () => window.historyApp = new HistoryApp());
  window.addEventListener('focus', () => window.historyApp?.userId && window.historyApp.loadHistory());
})();
