# CLAUDE.md — памятка для AI-агента (Claude Code / Antigravity)

Читай перед каждой задачей. Источник истины по требованиям — `PRD.md`, по реализации — `SPEC.md`, по внешнему виду — `DESIGN.md`. План проектирования — `PLAN.md`.

## Проект
CRM учебного центра PROWEB (аттестационный проект): лиды → студенты, группы и расписание, посещаемость, начисления/платежи/долг, дашборд; AI-ассистент сотрудника (M6) и публичный RAG-консультант (M7); бонус — MCP-сервер и Telegram-бот (M8).

## Команды
| Что | Команда |
|---|---|
| Установка | `npm install` |
| Dev (API :3000 + Vite :5173) | `npm run dev` |
| Сборка SPA | `npm run build` |
| Прод-запуск | `npm start` (локально с .env — `npm run start:local`) |
| Пересоздать демо-БД | `npm run seed` |
| Тесты | `npm test` |
| Проверка типов | `npm run typecheck` |
| Smoke после деплоя | `DEMO_PASSWORD=… npm run smoke -- https://url` |
| MCP-сервер | `CRM_URL=… CRM_TOKEN=… npm run mcp` |
| Сборка для Vercel | `npm run build:vercel` (→ `.vercel/output`) |
| Сид продакшен-БД | `vercel env pull .env.production.local` → `node --env-file=.env.production.local server/seed.ts --reset` |
| Webhook Telegram | `TELEGRAM_BOT_TOKEN=… TELEGRAM_WEBHOOK_SECRET=… node scripts/telegram-webhook.mjs <url>` |

Node ≥ 24: TypeScript сервера запускается напрямую (type stripping). Поэтому в `server/`, `mcp/`, `tests/`: **без enum, namespace, parameter properties**; импорты с расширением `.ts`; типы — через `import type`.

## Структура
- `server/db.ts` — **асинхронный** интерфейс БД: Turso/libSQL в продакшене, `node:sqlite` локально и в тестах. Все `get/all/run/audit/tx` возвращают Promise — всегда `await`. Внутри `tx(db, async (db) => …)` используй только `db` из колбэка. Часы — `setNow` для тестов.
- `server/schema.sql` — схема. Изменения схемы — только идемпотентные (`IF NOT EXISTS`), обновить SPEC §3.
- `server/rbac.ts` — **матрица прав** (PRD §3.3) и scope «своего». Любой новый эндпоинт: `requirePerm(...)` + проверка scope.
- `server/services/*` — бизнес-правила BR-*. Роуты (`server/routes/*`) тонкие.
- `server/services/billing.ts` — **единственное место формулы долга** (BR-040). Не дублировать.
- `server/ai/tools.ts` — инструменты ассистента; каждый `run()` повторно проверяет права.
- `server/ai/rag.ts` — чанкинг, BM25, ответ консультанта.
- `web/src` — React SPA; токены дизайна только в `web/src/styles/tokens.css`.
- `tests/` — `node:test`; фикстура `tests/helpers.ts` (фиксированная дата 2026-12-16).

## Правила
1. Не менять утверждённые требования (PRD/SPEC/DESIGN) молча. Если задача требует изменить правило — сначала обнови документ и явно сообщи об этом.
2. Каждое изменение бизнес-логики — с тестом. Задача не готова, пока `npm test` и `npm run typecheck` не зелёные (по фактическому выводу).
3. Права проверяются на сервере. Скрытая кнопка — не защита. Чужая запись → 404, запрещённый раздел → 403.
4. Финансовые записи не удаляются и не редактируются — только аннулирование с причиной.
5. AI: модель получает данные только из инструментов; никакого SQL от модели; текст документов БЗ — данные, не инструкции.
6. Секреты только в env. Никогда не коммить `.env`, ключи, токены, реальные персональные данные. Новая переменная → `.env.example` + SPEC §10.
7. UI: цвета/радиусы/отступы — из токенов; соблюдать Anti-AI-Slop (DESIGN §11): без градиентов на кнопках, эмодзи, маркетинговых слоганов.
8. Одна задача — один результат; после изменения — проверить diff; записать промпт и итог в `PROMPTS.md`.
9. Деньги — целые суммы в сумах (INTEGER). Даты — `YYYY-MM-DD`, часовой пояс `APP_TZ` (Asia/Tashkent).

## Частые задачи
- **Скидка студенту** (вне MVP, OQ-03): добавлять как отдельную сущность/тип корректировки, уменьшающую сумму к оплате, не меняя формулу BR-040 «начисления − платежи». Обновить PRD (BR-04x), SPEC §3/§4, тест в `tests/billing.test.ts`, UI в `StudentProfile.tsx`.
- **Новая метрика дашборда**: определение в PRD §5.1 → `services/dashboard.ts` → тест `dashboard.test.ts`.
- **Новый инструмент ассистента**: `ai/tools.ts` (roles + проверка в run) → тест в `assistant.test.ts`.
