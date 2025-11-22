-- init_db.sql
-- Безопасная инициализация базы Eureka:
-- роли с минимальными правами и без указания локалей

-- 1) Запускать этот скрипт от суперпользователя:
--    psql -U postgres -f init_db.sql

-- 2) Завершаем все подключения к базе eureka_db, если она существует
DO
$$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_database WHERE datname = 'eureka_db') THEN
    PERFORM pg_terminate_backend(pid)
      FROM pg_stat_activity
     WHERE datname = 'eureka_db'
       AND pid <> pg_backend_pid();
  END IF;
END
$$;

-- 3) Удаляем старую базу и роли
DROP DATABASE IF EXISTS eureka_db;
DROP ROLE    IF EXISTS eureka_app;
DROP ROLE    IF EXISTS eureka_admin;
DROP ROLE    IF EXISTS eureka_founder;

-- 4) Создаём роль основателя с полными правами
CREATE ROLE eureka_founder
  WITH LOGIN
       PASSWORD 'StrongFounderPassword!'
       SUPERUSER
       INHERIT
       CREATEDB
       CREATEROLE;

-- 5) Создаём роль администратора (для миграций, бэкапов и админки)
CREATE ROLE eureka_admin
  WITH LOGIN
       PASSWORD 'StrongAdminPassword!'
       NOINHERIT
       NOCREATEDB
       NOCREATEROLE
       NOSUPERUSER;

-- 6) Создаём роль приложения (минимальные права)
CREATE ROLE eureka_app
  WITH LOGIN
       PASSWORD 'StrongAppPassword!'
       NOINHERIT
       NOCREATEDB
       NOCREATEROLE
       NOSUPERUSER;

-- 7) Создаём базу и назначаем владельцем eureka_founder
CREATE DATABASE eureka_db
  OWNER eureka_founder
  TEMPLATE template0;

-- 8) Даем eureka_admin право подключаться к базе и запрещаем PUBLIC
GRANT CONNECT ON DATABASE eureka_db TO eureka_admin;
REVOKE CONNECT ON DATABASE eureka_db FROM PUBLIC;

-- 9) Переключаемся на базу eureka_db
\connect eureka_db

-- 10) Права на схему public
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO eureka_admin;
GRANT USAGE          ON SCHEMA public TO eureka_app;

-- 11) Создаём основные таблицы
CREATE TABLE users (
    id         SERIAL        PRIMARY KEY,
    user_id    BIGINT        UNIQUE NOT NULL,
    username   TEXT,
    first_name TEXT,
    last_name  TEXT,
    created_at TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TABLE sessions (
    session_id   BIGINT       PRIMARY KEY,
    session_name TEXT         NOT NULL,
    user_id      BIGINT       NOT NULL REFERENCES users(user_id),
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE TABLE messages (
    id          SERIAL        PRIMARY KEY,
    session_id  BIGINT        NOT NULL REFERENCES sessions(session_id),
    role        TEXT          NOT NULL,
    text        TEXT          NOT NULL,
    created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TABLE hidden_sessions (
    id         SERIAL        PRIMARY KEY,
    user_id    BIGINT        NOT NULL REFERENCES users(user_id),
    session_id BIGINT        NOT NULL REFERENCES sessions(session_id),
    hidden_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, session_id)
);

-- 12) Таблицы для голосовых сессий
CREATE TABLE voice_sessions (
    id           SERIAL        PRIMARY KEY,
    user_id      BIGINT        NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    session_name TEXT          NOT NULL,
    created_at   TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

CREATE TABLE voice_messages (
    id          SERIAL        PRIMARY KEY,
    session_id  INTEGER       NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
    role        VARCHAR(16)   NOT NULL,
    text        TEXT,
    audio_url   TEXT,
    created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

-- 13) Гранты для роли приложения (eureka_app)
GRANT CONNECT            ON DATABASE      eureka_db TO eureka_app;
GRANT USAGE              ON SCHEMA        public    TO eureka_app;
GRANT SELECT, INSERT, UPDATE, DELETE
    ON ALL TABLES        IN SCHEMA public    TO eureka_app;
GRANT USAGE, SELECT
    ON ALL SEQUENCES     IN SCHEMA public    TO eureka_app;

-- 14) Полные привилегии для роли администратора (eureka_admin)
GRANT ALL PRIVILEGES
    ON ALL TABLES        IN SCHEMA public    TO eureka_admin;
GRANT ALL PRIVILEGES
    ON ALL SEQUENCES     IN SCHEMA public    TO eureka_admin;

-- 15) Автоматические привилегии на будущие объекты
ALTER DEFAULT PRIVILEGES FOR ROLE eureka_founder IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO eureka_app;
ALTER DEFAULT PRIVILEGES FOR ROLE eureka_founder IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO eureka_app;

ALTER DEFAULT PRIVILEGES FOR ROLE eureka_founder IN SCHEMA public
  GRANT ALL ON TABLES TO eureka_admin;
ALTER DEFAULT PRIVILEGES FOR ROLE eureka_founder IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO eureka_admin;
