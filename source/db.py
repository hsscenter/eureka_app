#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
db.py — асинхронная работа с PostgreSQL (asyncpg):
          • users, sessions, messages
          • скрытие сессий
          • голосовые сессии
          • расширенное логирование всех SQL-операций
"""
import os
import uuid
import logging
from datetime import datetime

import asyncpg
from dotenv import load_dotenv

load_dotenv()
logger = logging.getLogger("DB")

DB_HOST     = os.getenv("DB_HOST", "localhost")
DB_PORT     = int(os.getenv("DB_PORT", "5432"))
DB_NAME     = os.getenv("DB_NAME")
DB_USER     = os.getenv("DB_USER")
DB_PASSWORD = os.getenv("DB_PASSWORD")


class Database:
    """
    Использует пул соединений asyncpg.
    Обязателен вызов connect() перед первым использованием
    и close() при завершении работы приложения.
    """
    def __init__(self):
        self.pool: asyncpg.Pool | None = None

    # ---------- connect / close -----------------------------------------
    async def connect(self) -> None:
        self.pool = await asyncpg.create_pool(
            host     = DB_HOST,
            port     = DB_PORT,
            database = DB_NAME,
            user     = DB_USER,
            password = DB_PASSWORD,
            min_size = 2,
            max_size = 10,
            command_timeout = 30,
        )
        logger.info("📡 Подключение к базе %s:%s/%s установлено (asyncpg).",
                    DB_HOST, DB_PORT, DB_NAME)

    async def close(self) -> None:
        if self.pool:
            await self.pool.close()
            logger.info("🔌 Соединение с БД закрыто.")

    # ---------- helpers --------------------------------------------------
    async def _execute(self, sql: str, *args) -> str:
        async with self.pool.acquire() as conn:
            try:
                status: str = await conn.execute(sql, *args)
                logger.debug("SQL EXECUTE: %s | ARGS=%s | STATUS=%s",
                             sql.replace("\n", " "), args, status)
                return status
            except Exception:
                logger.exception("SQL EXECUTE ERROR: %s | ARGS=%s", sql, args)
                raise

    async def _fetch(self, sql: str, *args) -> list[dict]:
        async with self.pool.acquire() as conn:
            try:
                rows = await conn.fetch(sql, *args)
                result = [dict(r) for r in rows]
                logger.debug("SQL FETCH: %s | ARGS=%s | ROWS=%s",
                             sql.replace("\n", " "), args, len(result))
                return result
            except Exception:
                logger.exception("SQL FETCH ERROR: %s | ARGS=%s", sql, args)
                raise

    async def _fetchrow(self, sql: str, *args) -> dict | None:
        async with self.pool.acquire() as conn:
            try:
                row = await conn.fetchrow(sql, *args)
                logger.debug("SQL FETCHROW: %s | ARGS=%s | ROW=%s",
                             sql.replace("\n", " "), args, bool(row))
                return dict(row) if row else None
            except Exception:
                logger.exception("SQL FETCHROW ERROR: %s | ARGS=%s", sql, args)
                raise

    # ---------- users ----------------------------------------------------
    async def create_or_update_user(self, user_id: int,
                                    username: str | None,
                                    first_name: str | None,
                                    last_name: str | None) -> None:
        await self._execute("""
            INSERT INTO users(user_id, username, first_name, last_name)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (user_id) DO UPDATE
              SET username   = EXCLUDED.username,
                  first_name = EXCLUDED.first_name,
                  last_name  = EXCLUDED.last_name;
        """, user_id, username, first_name, last_name)

    # ---------- sessions -------------------------------------------------
    async def create_session(self, session_id: int, session_name: str,
                             user_id: int) -> None:
        await self._execute("""
            INSERT INTO sessions(session_id, session_name, user_id)
            VALUES ($1, $2, $3)
            ON CONFLICT (session_id) DO NOTHING;
        """, session_id, session_name, user_id)

    async def update_session_name(self, session_id: int, new_name: str) -> None:
        """Переименовать сессию (ограничение ≤ 30 символов)."""
        await self._execute("""
            UPDATE sessions
               SET session_name = $2
             WHERE session_id  = $1;
        """, session_id, new_name[:30])

    async def hide_session(self, user_id: int, session_id: int) -> None:
        await self._execute("""
            INSERT INTO hidden_sessions(user_id, session_id)
            VALUES ($1, $2)
            ON CONFLICT (user_id, session_id) DO NOTHING;
        """, user_id, session_id)

    async def get_user_sessions(self, user_id: int) -> list[dict]:
        return await self._fetch("""
            SELECT s.session_id,
                   s.session_name,
                   s.created_at
              FROM sessions s
         LEFT JOIN hidden_sessions h
                ON s.session_id = h.session_id
               AND h.user_id    = $1
             WHERE s.user_id    = $1
               AND h.session_id IS NULL
          ORDER BY s.created_at ASC;
        """, user_id)

    async def get_session(self, session_id: int) -> dict | None:
        return await self._fetchrow(
            "SELECT * FROM sessions WHERE session_id = $1;",
            session_id
        )

    # ---------- messages -------------------------------------------------
    async def add_message(self, session_id: int, role: str, text: str) -> None:
        await self._execute("""
            INSERT INTO messages(session_id, role, text)
            VALUES ($1, $2, $3);
        """, session_id, role, text)

    async def get_messages(self, session_id: int) -> list[dict]:
        return await self._fetch("""
            SELECT role, text, created_at
              FROM messages
             WHERE session_id = $1
          ORDER BY created_at ASC;
        """, session_id)

    async def get_context(self, session_id: int) -> list[dict]:
        return await self._fetch("""
            SELECT role, text
              FROM messages
             WHERE session_id = $1
          ORDER BY created_at ASC;
        """, session_id)

    # ---------- voice sessions ------------------------------------------
    async def create_voice_session(self, user_id: int,
                                   name: str | None = None) -> int:
        session_name = name or f"Voice session {uuid.uuid4()}"
        row = await self._fetchrow("""
            INSERT INTO voice_sessions(user_id, session_name, created_at)
            VALUES ($1, $2, $3)
            RETURNING id;
        """, user_id, session_name, datetime.utcnow())
        return row["id"]

    async def add_voice_message(self, session_id: int, role: str, text: str,
                                audio_url: str | None = None) -> None:
        await self._execute("""
            INSERT INTO voice_messages(session_id, role, text, audio_url, created_at)
            VALUES ($1, $2, $3, $4, $5);
        """, session_id, role, text, audio_url, datetime.utcnow())

    async def get_voice_messages(self, session_id: int) -> list[dict]:
        return await self._fetch("""
            SELECT id, role, text, audio_url, created_at
              FROM voice_messages
             WHERE session_id = $1
          ORDER BY created_at ASC;
        """, session_id)
