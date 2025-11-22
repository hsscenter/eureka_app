#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
bot.py — Telegram-бот Eureka + HTTP-API с CORS

• полностью асинхронная БД (asyncpg)
• расширенное логирование (RotatingFileHandler 1 МБ)
• лимит контекста в памяти: 30 сообщений
• сериализация datetime → ISO-8601 без ошибок
"""
import os
import pathlib
import logging
import asyncio
from collections import defaultdict, deque
from datetime import datetime, date
from logging.handlers import RotatingFileHandler

from aiohttp import web
from dotenv import load_dotenv
from aiogram import Bot, Dispatcher, F
from aiogram.types import Message, ReplyKeyboardRemove, FSInputFile

from db import Database
from openai_api import send_message_to_gpt  # async-функция

# ─────────────────────── 1. ENV & logging ──────────────────────────────
load_dotenv()

rotating_handler = RotatingFileHandler(
    "eureka.log",
    encoding="utf-8",
    maxBytes=1_048_576,  # 1 МБ
    backupCount=0,
)
formatter = logging.Formatter(
    "%(levelname)s | %(asctime)s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
rotating_handler.setFormatter(formatter)

console_handler = logging.StreamHandler()
console_handler.setFormatter(formatter)

logging.basicConfig(level=logging.INFO,
                    handlers=[rotating_handler, console_handler])
logger = logging.getLogger("EurekaApp")

# ──────────────── 2. Вспомогательные утилиты ──────────────────────────
def to_jsonable(obj):
    """Рекурсивно конвертирует datetime/date → str ISO-8601."""
    if isinstance(obj, (datetime, date)):
        return obj.isoformat()
    if isinstance(obj, dict):
        return {k: to_jsonable(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [to_jsonable(i) for i in obj]
    return obj


@web.middleware
async def cors_middleware(request: web.Request, handler):
    headers = {
        "Access-Control-Allow-Origin":  "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
    }
    if request.method == "OPTIONS":
        return web.Response(status=204, headers=headers)

    resp = await handler(request)
    resp.headers.update(headers)
    return resp


# ─────────────── 3. Память диалога (30 сообщений) ─────────────────────
text_session_contexts: dict[int, deque] = defaultdict(lambda: deque(maxlen=30))

# ────────────────────── 4. Основной класс ──────────────────────────────
class EurekaApp:
    def __init__(self):
        self.BOT_TOKEN = os.environ["BOT_TOKEN"]
        self.APP_URL   = os.environ.get("APP_URL", "")
        self.PORT      = int(os.getenv("PORT", 8080))

        # Telegram-бот и диспетчер
        self.bot = Bot(self.BOT_TOKEN, parse_mode="HTML")
        self.dp  = Dispatcher()

        # регистрируем хендлеры
        self._register_tg_handlers()

        # База данных
        self.db = Database()

        # HTTP-приложение
        self.app = web.Application(middlewares=[cors_middleware])
        self._register_routes()

        # статика для Web-чата
        public_dir = pathlib.Path(__file__).parent / "public"
        self.app.router.add_static("/", path=public_dir, show_index=False)

        # старт / остановка
        self.app.on_startup.append(self._on_startup)
        self.app.on_shutdown.append(self._on_shutdown)

        logger.info("⚙️  Config: APP_URL=%s | PORT=%s", self.APP_URL, self.PORT)

    # ─────────── 4.1 Старт polling + БД ────────────────────────────────
    async def _on_startup(self, _: web.Application):
        await self.db.connect()

        # удаляем webhook
        info = await self.bot.get_webhook_info()
        logger.info("Webhook before delete: %s", info)
        await self.bot.delete_webhook(drop_pending_updates=True)
        logger.info("Webhook удалён, сняты pending updates")

        # запускаем polling в отдельном loop
        asyncio.create_task(self._start_polling_loop())
        logger.info("🚀 Telegram-polling запущен")

    async def _start_polling_loop(self):
        while True:
            try:
                await self.dp.start_polling(self.bot)
            except Exception:
                logger.exception("Polling упал — рестарт через 5 с")
                await asyncio.sleep(5)

    async def _on_shutdown(self, _: web.Application):
        await self.dp.storage.close()
        await self.dp.storage.wait_closed()
        await self.bot.session.close()
        await self.db.close()
        logger.info("🛑 Shutdown complete")

    # ─────────── 4.2 HTTP-роуты ────────────────────────────────────────
    def _register_routes(self):
        r = self.app.router
        r.add_post("/api/sessions",                   self.create_session_api)
        r.add_get ("/api/sessions",                   self.get_sessions_api)
        r.add_post("/api/sessions/{session_id}/hide", self.hide_session_api)
        r.add_get ("/api/messages",                   self.get_messages_api)
        r.add_post("/api/send_message",               self.send_message_api)
        r.add_post("/api/client_log",                 self.client_log_api)

    # ─────────── 4.3 Telegram-хендлеры ─────────────────────────────────
    def _register_tg_handlers(self):
        @self.dp.message(F.text == "/start")
        async def start_cmd(msg: Message):
            try:
                u = msg.from_user
                await self.db.create_or_update_user(
                    u.id, u.username, u.first_name, u.last_name
                )
                await msg.answer(
                    (
                        "Дорогие пользователи! При нажатии на кнопку «Чат с Эврикой» "
                        "вы принимаете "
                        "<a href=\"https://edpalm.online/usloviya-predostavleniya-servisa\">"
                        "Пользовательское соглашение</a>."
                    ),
                    reply_markup=ReplyKeyboardRemove(),
                    disable_web_page_preview=True,
                )
                img_path = (
                    pathlib.Path(__file__).parent / "public" / "img" / "eureka_welcome.png"
                )
                await msg.answer_photo(photo=FSInputFile(path=str(img_path)))
            except Exception:
                logger.exception("Ошибка в /start")

        @self.dp.message()
        async def echo_all(msg: Message):
            try:
                await msg.reply(
                    "Дорогой пользователь, я готова ответить на любой вопрос в мини-приложении."
                )
            except Exception:
                logger.exception("Ошибка в echo_all")

    # ─────────── 4.4 HTTP-handlers ────────────────────────────────────
    async def client_log_api(self, request: web.Request) -> web.Response:
        try:
            data = await request.json()
        except Exception:
            data = {"error": "invalid json"}

        logger.warning("CLIENT_LOG %s", data)
        return web.json_response({"success": True})

    async def create_session_api(self, request: web.Request) -> web.Response:
        try:
            data       = await request.json()
            user_id    = int(data["userId"])
            session_id = int(data["sessionId"])
            name       = (data.get("sessionName") or "").strip()

            await self.db.create_or_update_user(user_id, None, None, None)

            if name:                                        # ← единственная логика
                await self.db.create_session(session_id, name, user_id)

            return web.json_response({"success": True})
        except Exception as exc:
            logger.exception("create_session_api:")
            return web.json_response({"error": str(exc)}, status=500)

    async def get_sessions_api(self, request: web.Request) -> web.Response:
        try:
            user_id  = int(request.query.get("userId", 0))
            sessions = await self.db.get_user_sessions(user_id)
            return web.json_response({"sessions": to_jsonable(sessions)})
        except Exception as exc:
            logger.exception("get_sessions_api:")
            return web.json_response({"error": str(exc)}, status=500)

    async def hide_session_api(self, request: web.Request) -> web.Response:
        try:
            session_id = int(request.match_info["session_id"])
            user_id    = int(request.query.get("userId", 0))
            await self.db.hide_session(user_id, session_id)
            return web.json_response({"success": True})
        except Exception as exc:
            logger.exception("hide_session_api:")
            return web.json_response({"error": str(exc)}, status=500)

    async def get_messages_api(self, request: web.Request) -> web.Response:
        try:
            session_id = int(request.query.get("sessionId", 0))
            messages   = await self.db.get_messages(session_id)
            return web.json_response({"messages": to_jsonable(messages)})
        except Exception as exc:
            logger.exception("get_messages_api:")
            return web.json_response({"error": str(exc)}, status=500)

    async def send_message_api(self, request: web.Request) -> web.Response:
        try:
            data       = await request.json()
            session_id = int(data.get("sessionId") or 0)
            user_id    = int(data.get("userId")    or 0)
            text       = data.get("chat", "").strip()

            # 1) Подгружаем историю в RAM
            context = text_session_contexts[session_id]
            if not context:
                history = await self.db.get_context(session_id)
                for m in history[-30:]:
                    context.append({"role": m["role"], "text": m["text"]})

            # 2) Регистрируем пользователя
            await self.db.create_or_update_user(user_id, None, None, None)

            # 3) Создаём сессию, если её нет
            if not await self.db.get_session(session_id):
                await self.db.create_session(session_id,
                                             data.get("sessionName", "Чат"),
                                             user_id)

            # 4) Сохраняем сообщение пользователя
            await self.db.add_message(session_id, "user", text)
            context.append({"role": "user", "text": text})

            # ── если это первое сообщение, формируем короткое имя чата
            if len(context) == 1:                          # только что добавили 1-е сообщение
                words = text.split()[:3]                   # первые 3 слова
                short = " ".join(words)[:30]               # ≤ 30 символов
                await self.db.update_session_name(session_id, short or "Чат")

            logger.info("GPT request | session=%s | user=%s | prompt=%s",
                        session_id, user_id, text[:100])

            # 5) Запрашиваем OpenAI
            reply = await send_message_to_gpt(list(context), user_id=user_id)

            # 6) Сохраняем ответ
            await self.db.add_message(session_id, "assistant", reply)
            context.append({"role": "assistant", "text": reply})

            logger.info("GPT reply   | session=%s | tokens=%s",
                        session_id, len(reply.split()))

            return web.json_response({"chatReply": reply})
        except Exception as exc:
            logger.exception("send_message_api:")
            return web.json_response({"error": str(exc)}, status=500)

    # ─────────── 5. RUN ────────────────────────────────────────────────
    def run(self):
        logger.info("🟢 Server running on 0.0.0.0:%s", self.PORT)
        web.run_app(self.app, host="0.0.0.0", port=self.PORT)


if __name__ == "__main__":
    EurekaApp().run()
