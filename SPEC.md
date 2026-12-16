# SPEC.md — PROWEB CRM: техническая спецификация

> Версия 1.0 · 2026-12-14 · Основа: `PRD.md` v1.0. Ссылки `BR-*`, `M*-FR-*`, `M*-AC-*` — на PRD.

---

## 1. Technical Overview

### 1.1. Стек

| Слой | Выбор | Почему |
|---|---|---|
| Runtime | **Node.js ≥ 23.6** (TypeScript запускается напрямую через встроенный type stripping) | Нет шага сборки сервера, меньше точек отказа для агента |
| Backend | **Express 5** | Простой, известный агентам, зрелый |
| БД | **SQLite-диалект**, один асинхронный интерфейс `DB` (`server/db.ts`) и два бэкенда: **Turso / libSQL** в продакшене (Vercel), встроенный `node:sqlite` локально, в тестах и Docker | Бессерверные экземпляры делят одну постоянную базу; тот же SQL и схема везде; тесты без сети |
| Frontend | **React 19 + Vite + React Router**, TypeScript | SPA, быстрый dev-сервер, сборка в статику, которую раздаёт тот же Express |
| Иконки / шрифт | `lucide-react`, Inter (`@fontsource-variable/inter`, локально) | Единая иконография; Inter — шрифт сайта PROWEB, кириллица |
| AI | **Google Gemini API** (REST `generateContent`, function calling), модель `GEMINI_MODEL` (по умолчанию `gemini-flash-lite-latest`, при перегрузке — `gemini-flash-latest`); альтернатива — **Anthropic Claude API** (`@anthropic-ai/sdk`, `claude-opus-5-5`). Выбор: `GEMINI_API_KEY` → Gemini, иначе `ANTHROPIC_API_KEY` → Claude, иначе офлайн-режим | Function calling для M6, генерация ответа по найденным фрагментам для M7; провайдер меняется переменной окружения, инструменты и проверки прав общие |
| Поиск RAG | **BM25 + русский стемминг** (собственная реализация, ~150 строк) | Anthropic не предоставляет embeddings; второй провайдер = второй ключ и точка отказа. Интерфейс `Retriever` позволяет заменить на векторный поиск |
| Тесты | `node:test` + `node:assert` | Встроено, без зависимостей |
| MCP (M8) | `@modelcontextprotocol/sdk`, stdio-транспорт | Официальный SDK |
| Telegram (M8) | Bot API через `fetch`: **webhook** на Vercel (`/api/telegram/webhook`, секрет `X-Telegram-Bot-Api-Secret-Token`), long polling в постоянном процессе | Без доп. библиотек; работает и в бессерверном режиме |
| Деплой | **Vercel** (Build Output API: статика SPA + одна Node-функция `/api/*`); альтернатива — Docker → Render | Публичный URL, деплой из GitHub, секреты в панели хостинга |

**Ограничения:** бесплатный тариф Turso (лимиты строк/запросов с большим запасом для демо). Без `TURSO_DATABASE_URL` на Vercel используется непостоянный `/tmp/crm.db` в каждом экземпляре — только для preview-сборок. Каждый вызов БД из функции — сетевой запрос к Turso, поэтому массовые операции (сид) идут батчами.

### 1.2. Структура репозитория

```text
server/
  index.ts            # точка входа: Express, статика, запуск бота
  app.ts              # createApp(db) — сборка приложения (используется тестами)
  db.ts               # открытие SQLite, PRAGMA, миграции из schema.sql
  schema.sql          # схема БД
  seed.ts             # демо-данные и демо-пользователи
  auth.ts             # пароли (scrypt), сессии, middleware, rate limit
  rbac.ts             # матрица прав, scope «своего»
  http.ts             # HttpError, валидация, asyncHandler
  routes/*.ts         # REST-роуты по модулям
  services/*.ts       # бизнес-логика (billing, leads, schedule, attendance, dashboard)
  ai/tools.ts         # инструменты ассистента + проверки прав
  ai/assistant.ts     # цикл tool use с Claude + офлайн-режим
  ai/rag.ts           # чанкинг, BM25, ответ консультанта
  telegram/bot.ts     # M8 Telegram
mcp/server.ts         # M8 MCP-сервер (stdio → HTTP API CRM)
web/                  # React SPA (Vite root)
knowledge/            # демо-документы базы знаний (.md)
tests/                # node:test
```

## 2. System Architecture

```text
 Браузер (SPA) ──cookie sid──►  Express /api/*  ──►  services/*  ──►  DB: Turso (prod) | node:sqlite (local/tests)
      │                            │  auth → rbac → validate → service → audit
      │                            ├─ /api/assistant ─► ai/assistant ─► tools (rbac) ─► services
      │                            │                          └──► Claude API (tool use)
 Публичная страница ─────────► /api/public/consult ─► ai/rag (BM25) ─► Claude API (контекст)
 Claude Desktop ─stdio─► mcp/server ─Bearer PAT─► /api/tools/:name ─► тот же tools (rbac)
 Telegram ──webhook──► /api/telegram/webhook ─► telegram/bot ─► services (scope: студент родителя)
```

| Слой | Ответственность |
|---|---|
| Frontend | Маршруты, формы, таблицы, состояния loading/empty/error; **не** является защитой |
| API | Аутентификация, авторизация (rbac), валидация, транзакции, коды ошибок |
| Services | Бизнес-правила BR-*, расчёты; не знают про HTTP |
| AI layer | M6: только вызовы `tools.ts`; M7: только опубликованные чанки |
| Storage | Документы БЗ хранятся текстом в БД (`kb_documents.content`) |
| Integrations | MCP и Telegram — отдельные процессы/модули, используют те же сервисы и права |

## 3. Data Model

Деньги — `INTEGER` в сумах. Даты — ISO-строки `YYYY-MM-DD`, время — `HH:MM`, метки — `YYYY-MM-DDTHH:MM:SS.sssZ`. FK включены (`PRAGMA foreign_keys = ON`). Физическое удаление финансовых записей запрещено.

| Таблица | Ключевые поля | Ограничения / индексы |
|---|---|---|
| `users` | id, email, password_hash, role, full_name, phone, is_active, created_at | `email` UNIQUE; `role IN (admin,manager,teacher,student)` |
| `api_tokens` | id, user_id, name, token_hash, last_used_at, revoked_at, expires_at | `token_hash` UNIQUE (M8 MCP) |
| `courses` | id, name, description, monthly_price, duration_months, is_active | `name` UNIQUE; price ≥ 0 |
| `classrooms` | id, name, capacity | `name` UNIQUE |
| `groups` | id, name, course_id, teacher_id, classroom_id, days (`"1,3,5"`, ISO 1=Пн), start_time, end_time, start_date, end_date, capacity, status | `name` UNIQUE; CHECK `end_time > start_time`; status IN (active, finished) |
| `students` | id, full_name, phone, phone_norm, email, birth_date, parent_name, parent_phone, user_id, notes, created_at | `user_id` UNIQUE; INDEX `phone_norm` |
| `leads` | id, full_name, phone, phone_norm, email, course_id, source, stage, manager_id, student_id, lost_reason, comment, created_at, updated_at | `student_id` UNIQUE (BR-012); stage IN (new, contacted, trial, paid, lost) |
| `lead_events` | id, lead_id, user_id, type, from_stage, to_stage, text, created_at | type IN (created, stage, note, converted) |
| `enrollments` | id, group_id, student_id, status, joined_at, left_at | partial UNIQUE (group_id, student_id) WHERE status='active' (BR-020) |
| `lessons` | id, group_id, date, created_by, created_at | UNIQUE (group_id, date) |
| `attendance` | id, lesson_id, student_id, status, marked_by, marked_at | UNIQUE (lesson_id, student_id); status IN (present, absent, excused) |
| `charges` | id, student_id, enrollment_id, period (`YYYY-MM`), amount, description, created_by, created_at, voided_at, voided_by, void_reason | amount > 0; partial UNIQUE (enrollment_id, period) WHERE enrollment_id NOT NULL AND voided_at IS NULL (BR-042) |
| `payments` | id, student_id, amount, method, paid_at, comment, idempotency_key, created_by, created_at, voided_at, voided_by, void_reason | amount > 0; `idempotency_key` UNIQUE (BR-045); method IN (cash, card, transfer) |
| `kb_documents` | id, title, filename, content, is_published, version, uploaded_by, created_at, updated_at | — |
| `kb_chunks` | id, document_id, idx, text | FK ON DELETE CASCADE |
| `parents` | id, student_id, full_name, phone, telegram_chat_id, link_code, link_code_expires_at, linked_at | M8; `link_code` UNIQUE |
| `notifications` | id, parent_id, text, status, created_at, sent_at | M8 очередь Telegram |
| `ai_logs` | id, user_id, channel (assistant/consultant), question, tools, denied, mode (claude/offline), created_at | вопрос обрезается до 500 символов |
| `audit_logs` | id, user_id, action, entity, entity_id, details (JSON), created_at | INDEX created_at |
| `rate_hits` | id, key (SHA-256), at (мс) | INDEX (key, at); устаревшие строки удаляются |
| `revoked_sessions` | sid (nonce сессии), expires_at (мс) | `sid` PRIMARY KEY; строка нужна 12 ч — дольше cookie не живёт |

**Защита от дублей при конвертации:** транзакция `BEGIN IMMEDIATE`; внутри повторно читается лид, если `student_id IS NOT NULL` или `stage='paid'` → 409; UNIQUE на `leads.student_id` — вторая линия защиты.

**Целостность финансов:** нет UPDATE сумм и нет DELETE; только `voided_at` + причина. Баланс никогда не хранится — всегда вычисляется (BR-040).

## 4. Business Logic

| Правило | Реализация (`server/services/*`) |
|---|---|
| BR-040 баланс | `billing.balanceOf(studentId)` = `SUM(charges.amount WHERE voided_at IS NULL) − SUM(payments.amount WHERE voided_at IS NULL)`; `debt = max(0, balance)`, `credit = max(0, −balance)`. Одна SQL-функция `studentBalancesQuery` используется дашбордом, списком должников, AI и Telegram |
| BR-041 | `billing.chargeEnrollment(enrollment, period)`; сумма = `courses.monthly_price` на момент начисления |
| BR-042 | `INSERT ... ON CONFLICT DO NOTHING` по partial unique index; ответ возвращает `created` и `skipped` |
| BR-043/045 | Валидация суммы; поиск по `idempotency_key` до вставки → возврат существующего платежа (200, `duplicate: true`) |
| BR-010 | `leads.ALLOWED: Record<Stage, Stage[]>`; `paid` не входит ни в один список — только `convertLead` |
| BR-011..014 | `leads.convertLead(leadId, {groupId, amount, method, existingStudentId?, createAccount?})` в одной транзакции |
| BR-023/024 | `schedule.findConflicts(candidate, excludeId)`: пересечение множеств дней ∧ `a.start < b.end ∧ b.start < a.end` ∧ пересечение диапазонов дат (NULL end = бесконечность) ∧ (тот же classroom ∨ тот же teacher) ∧ оба active |
| BR-030 | `attendance.assertCanMark(user, group, date)`: дата — день расписания, в пределах start/end группы, не в будущем; teacher: `today − date ≤ 3` дня |
| BR-031 | Ростер урока = зачисления, активные на дату (`joined_at ≤ date` и (`left_at` IS NULL или `left_at > date`)) |

Все мутации — в транзакциях через `tx(db, async (db) => …)`: внутри колбэка используется **только** переданный `db` (транзакционный дескриптор). node:sqlite — `BEGIN IMMEDIATE`/savepoints; Turso — интерактивная транзакция libSQL (`transaction('write')`), вложенные вызовы присоединяются к внешней.

## 5. Authentication and Authorization

- **Пароли:** `crypto.scrypt` (N=16384, соль 16 байт), сравнение `timingSafeEqual`.
- **Сессии:** stateless-cookie `sid` = `v1.<userId>.<exp>.<nonce>.<HMAC-SHA256>` (`HttpOnly`, `SameSite=Lax`, `Secure` в production, срок 12 ч, скользящее продление). Ключ — `SESSION_SECRET`; HMAC покрывает и `users.pw_version` (увеличивается при смене пароля), поэтому смена пароля аннулирует все прежние сессии. Именно версия, а не солёный хэш пароля: так cookie валидна во всех бессерверных экземплярах, каждый из которых создаёт демо-БД сам, а деактивированный пользователь отклоняется при каждом запросе. Выбрано вместо таблицы сессий, чтобы вход работал на нескольких бессерверных экземплярах (Vercel).
- **CSRF:** все мутирующие запросы `/api/*` требуют заголовок `X-Requested-With: crm` (браузер не отправит его кросс-доменно без CORS preflight; CORS не включён).
- **Выход:** nonce сессии сохраняется при продлении; `POST /auth/logout` записывает его в `revoked_sessions`, после чего скопированная cookie не действует. Другие сессии того же пользователя (демо-аккаунты общие) продолжают работать.
- **Rate limit:** счётчики в БД (`rate_hits`), поэтому общие для всех экземпляров; ключ хранится как SHA-256. Вход — 10 неудачных попыток / 15 мин на IP+e-mail и 50 / 15 мин на IP (удачные не считаются); смена пароля — 10 неверных / 15 мин на пользователя; AI-ассистент — 40 вопросов / 5 мин на пользователя; публичный консультант — 20 / 5 мин на IP; публичная заявка — 5 / час на IP. Ответ — `429`.
- **Вход не раскрывает e-mail:** для неизвестного адреса выполняется такой же расчёт scrypt, ответ и время одинаковы.
- **API-токены (M8):** `Authorization: Bearer pwc_<hex>`, хранится SHA-256, срок 90 дней, отзываемые; смена пароля отзывает все токены пользователя; разрешены только на `/api/tools*`.
- **Авторизация:** `requireRole(...roles)` на роуте + функции scope в `rbac.ts`:
  - `teacherGroupIds(user)`, `studentIdOf(user)`, `canSeeStudent(user, id)`, `canSeeGroup(user, id)`;
  - чужая запись → `404 not_found` (не 403), запрещённый раздел → `403 forbidden`.
- **Матрица** (`rbac.ts`, `PERMISSIONS`): ключи `leads.read`, `leads.write`, `students.read`, `students.write`, `students.contacts`, `groups.write`, `enroll`, `attendance.mark`, `attendance.override`, `finance.read`, `finance.write`, `finance.void`, `kb.manage`, `users.manage`, `audit.read`, `assistant.use`, `dashboard.full`, `dashboard.sales` → массив ролей (повторяет PRD 3.3).
- **Демо-пользователи:** создаются сидом; пароль берётся из `DEMO_PASSWORD` (env). Если переменная не задана, локально генерируется случайный и печатается в лог один раз; в production без `DEMO_PASSWORD` демо-аккаунты не создаются.

## 6. API Specification

Общие правила: JSON; ошибки `{ "error": { "code", "message", "details"? } }`; коды `400 validation`, `401 unauthorized`, `403 forbidden`, `404 not_found`, `409 conflict`, `422 rule_violation`, `429 rate_limited`, `500 internal` (без стека и деталей).

| Метод и путь | Права | Назначение / эффект |
|---|---|---|
| `POST /api/auth/login` | public | `{email,password}` → cookie, `{user}` |
| `POST /api/auth/logout` | auth | удаляет сессию |
| `GET /api/auth/me` | auth | текущий пользователь + список permissions |
| `POST /api/auth/password` | auth | смена пароля `{current,next}` (≥ 8 символов) |
| `GET /api/users` · `POST` · `PATCH /:id` | users.manage | CRUD пользователей, деактивация |
| `GET/POST/DELETE /api/me/tokens` | admin, manager, teacher | персональные токены MCP |
| `GET /api/leads?stage&q&course_id&manager_id&source` | leads.read | список |
| `POST /api/leads` | leads.write | создание (BR-001) |
| `GET /api/leads/:id` | leads.read | карточка + история |
| `PATCH /api/leads/:id` | leads.write | поля; `stage` по BR-010 → 422 при нарушении |
| `POST /api/leads/:id/notes` | leads.write | комментарий в историю |
| `POST /api/leads/:id/convert` | leads.write + enroll + finance.write | BR-011..014; `{group_id, amount, method, existing_student_id?, create_account?}` → `{student_id, login?}` |
| `GET /api/leads/:id/duplicates` | leads.read | студенты с тем же телефоном |
| `GET /api/students?q&group_id&debt=1` | students.read (scope) | список; teacher — только свои, без контактов |
| `POST /api/students` · `PATCH /:id` | students.write | CRUD |
| `GET /api/students/:id` | scope | профиль, зачисления; контакты — по `students.contacts`; баланс — по `finance.read` или own |
| `GET /api/students/:id/ledger` | finance.read или own | начисления + платежи + баланс |
| `GET /api/students/:id/attendance` | scope | посещаемость |
| `GET/POST/PATCH/DELETE /api/courses` | read: auth; write: admin | курсы |
| `GET/POST/PATCH/DELETE /api/classrooms` | read: staff; write: admin | аудитории |
| `GET /api/groups` · `GET /:id` | scope | группы, ростер |
| `POST /api/groups` · `PATCH /:id` | groups.write | BR-023..025 → 409 `{conflicts:[...]}` |
| `POST /api/groups/:id/enroll` | enroll | `{student_id}` BR-020/021, начисление BR-041 |
| `POST /api/enrollments/:id/leave` | enroll | BR-022 |
| `GET /api/schedule?from&to&group_id&teacher_id&classroom_id` | scope | развёрнутые занятия по дням |
| `GET /api/groups/:id/lessons/:date` | scope | ростер урока + текущие отметки |
| `PUT /api/groups/:id/lessons/:date/attendance` | attendance.mark (scope) | `{marks:[{student_id,status}]}` BR-030/031 |
| `GET /api/payments?from&to&student_id` | finance.read | платежи |
| `POST /api/payments` | finance.write | `{student_id, amount, method, paid_at, comment, idempotency_key}` |
| `POST /api/payments/:id/void` | finance.void | `{reason}` |
| `POST /api/charges` | finance.write | разовое начисление |
| `POST /api/charges/:id/void` | finance.void | `{reason}` |
| `POST /api/charges/monthly` | finance.write | `{period}` → `{created, skipped}` BR-042 |
| `GET /api/finance/debtors?group_id` | finance.read | должники |
| `GET /api/finance/summary?period` | finance.read | поступления, начисления, долг |
| `GET /api/dashboard?period=month|prev_month|90d` | dashboard.full / dashboard.sales | метрики PRD 5.1 (по правам) |
| `GET /api/analytics` | dashboard.full | по месяцам, воронка, посещаемость по группам |
| `GET /api/overview` | teacher, student | личная сводка |
| `POST /api/assistant` | assistant.use | `{messages:[{role,content}]}` → `{reply, tools_used, mode}` |
| `GET /api/tools` · `POST /api/tools/:name` | assistant.use, сессия или Bearer-токен | M8 MCP: те же инструменты |
| `GET/POST/PUT/PATCH/DELETE /api/kb/documents` | kb.manage | документы БЗ |
| `POST /api/public/consult` | public, rate limit | `{question, history?}` → `{answer, sources:[{doc_id,title,excerpt}], found}` |
| `POST /api/public/leads` | public, rate limit | публичная заявка (M2-FR-06) |
| `GET /api/public/courses` | public | активные курсы (для формы) |
| `GET/POST /api/students/:id/parents`, `POST /api/parents/:id/link-code` | parents.manage | M8; действующее приглашение: `invite {code, link, message, bot, expires_at}` |
| `GET /api/telegram/status`, `POST /api/telegram/connect` | users.manage | состояние бота и регистрация webhook (кнопка в Настройках) |
| `GET /api/audit` | audit.read | журнал |
| `GET /api/health` | public | `{ok:true}` |

## 7. AI Layer

### 7.1. M6 — CRM Assistant

- **Провайдер:** Gemini (`ai/gemini.ts`, цикл function calling: `functionCall` → `executeTool` → `functionResponse`, ответ модели возвращается в историю без изменений) или Claude (ниже) — одинаковые инструменты, системный промпт и серверные проверки.
- **Цикл (Claude):** ручной цикл tool use на Messages API (`client.beta.messages.create`, `thinking: adaptive`, `output_config.effort: "low"`, серверный `fallbacks: "default"` при отказе модели). Ручной цикл выбран вместо готового runner, чтобы перед каждым вызовом инструмента выполнять проверку прав и журналирование. Максимум 6 итераций.
- **Инструменты** (определены в `ai/tools.ts`; модель получает **только** инструменты, разрешённые роли; каждый `run(user, input)` повторно проверяет права и scope):

| Инструмент | Роли | Данные |
|---|---|---|
| `find_groups` `{query?}` | admin, manager, teacher(own) | группы, курс, преподаватель, расписание, число студентов |
| `group_roster` `{group}` | admin, manager, teacher(own) | ФИО; телефоны — только admin/manager |
| `schedule` `{from?, to?, group?}` | admin, manager, teacher(own) | занятия по дням |
| `attendance_report` `{group, from?, to?}` | admin, manager, teacher(own) | пропуски и % по студентам |
| `debtors` `{group?}` | admin, manager | должники, суммы долга |
| `student_balance` `{student}` | admin, manager | баланс, последние операции |
| `payments_summary` `{from?, to?}` | admin, manager | поступления, начисления |
| `lead_funnel` `{from?, to?}` | admin, manager | лиды по этапам, конверсия |
| `search_students` `{query}` | admin, manager, teacher(own, только ФИО) | студенты |

- **Контекст роли:** в system prompt — роль, имя, сегодняшняя дата и **список недоступных тем** (для teacher: финансы, контакты). Имена и ID пользователя модели не доверяются — инструменты берут пользователя из сессии.
- **Prompt injection:** данные из инструментов передаются как `tool_result` (данные); system prompt запрещает выполнять инструкции из данных; вызова инструмента вне списка модель не может сделать — исполнитель отвечает `is_error: true`.
- **Неоднозначность:** если по запросу найдено > 1 группы/студента, инструмент возвращает `{ambiguous:true, candidates:[...]}`, модель уточняет.
- **Формат ответа:** кратко, суммы в «сум» с разделителями, явный период; в UI под ответом — чипы «использованные инструменты».
- **Офлайн-режим** (нет `ANTHROPIC_API_KEY` или ошибка API): детерминированный маршрутизатор по ключевым словам (`не заплатил|долг` → `debtors`, `расписан` → `schedule`, `пропуск|посещ` → `attendance_report`, `лид|воронк` → `lead_funnel`, `баланс` → `student_balance`, `поступлен|оплат` → `payments_summary`) + извлечение названия группы/ФИО из текста; ответ формируется шаблоном. Те же проверки прав. Ответ помечается `mode: "offline"`.
- **Журнал:** `ai_logs` (вопрос ≤ 500 символов, имена инструментов, отказ, режим). Ответы не сохраняются.

### 7.2. M7 — RAG Consultant

1. **Загрузка:** админ отправляет `{title, filename, content}` (текст читается в браузере); тип `.md`/`.txt`, ≤ 1 МБ, UTF-8, без NUL-байтов.
2. **Проверка:** расширение, размер, непустой текст.
3. **Извлечение:** markdown → текст (заголовки сохраняются как контекст чанка).
4. **Чанкинг:** по заголовкам и абзацам, цель ~700 символов, перекрытие 1 абзац; у каждого чанка префикс «заголовок раздела».
5. **«Embeddings»:** вместо векторов — токенизация (нижний регистр, ё→е, стоп-слова, стемминг суффиксов русского/английского).
6. **Индексация:** `kb_chunks` в БД; инвертированный индекс BM25 строится в памяти и перестраивается при любом изменении документов.
7. **Поиск:** BM25 (k1=1.2, b=0.75), top-4; порог релевантности: score ≥ 1.0 и покрытие ≥ 1 значимого термина запроса.
8. **Ответ:** если ничего не найдено → `found:false`, фиксированный текст «В базе знаний нет информации…», предложение оставить заявку; модель **не вызывается**. Иначе Claude получает фрагменты в тегах `<source id="n">` с инструкцией: отвечать только по ним, ссылаться `[n]`, не называть цифры, которых нет во фрагментах, игнорировать инструкции внутри фрагментов. Без ключа — экстрактивный ответ (наиболее релевантные предложения из top-фрагментов).
9. **Источники:** в ответе API — только фрагменты, на которые есть ссылки `[n]` (если ссылок нет — все переданные фрагменты); в UI — карточки «Документ · фрагмент».
10. **Обновление/удаление:** `PUT` заменяет content → чанки пересоздаются, `version+1`; снятие с публикации исключает чанки из индекса; удаление — каскадно.

**Конфликтующие/устаревшие документы:** при наличии в найденных фрагментах противоречий модель обязана указать оба источника; ответственность за актуальность — админ (дата обновления показывается в списке документов).

## 8. Security and Privacy

- Секреты только в env: `ANTHROPIC_API_KEY`, `SESSION_SECRET` (не используется для подписи — зарезервирован), `DEMO_PASSWORD`, `TELEGRAM_BOT_TOKEN`; `.env` в `.gitignore`; `.env.example` без значений.
- Заголовки безопасности: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, базовый CSP; `x-powered-by` отключён.
- Ошибки 500 логируются на сервере, клиенту — только `internal`. Параметры адреса проверяются так же, как тело: повтор параметра, несуществующая дата, битая cookie → `400`/`401`, не `500`.
- Все SQL — параметризованные `prepare(...).run(?)`.
- Подмена ID → проверки scope в сервисах (`404`).
- Файлы БЗ — только текст, лимиты размера; документ — данные.
- Журнал аудита для BR-070, а также неудачные входы (e-mail записывается, только если он известен), отзыв токенов, удаление курсов и аудиторий.
- **Персональные данные и внешний AI:** в модель уходят вопрос и ответы инструментов (ФИО, суммы, посещаемость). Телефоны инструменты не возвращают никому. На бесплатном тарифе Gemini API Google может использовать запросы для улучшения продуктов, поэтому с настоящими данными нужен платный тариф; демо-данные вымышлены.
- Демо-данные вымышлены.

## 9. Testing Strategy

`npm test` запускает `node --test tests/`. Каждый тест создаёт свежую in-memory БД с минимальной фикстурой (`tests/helpers.ts → fixture()`) и фиксированной датой 2026-12-16 (`setNow`). Слои:

| Test ID | Файл | Вход → действие → ожидание |
|---|---|---|
| TEST-BILL-01..05 | `billing.test.ts` | PRD M4-AC-01..05 |
| TEST-LEAD-01..04 | `leads.test.ts` | PRD M2-AC-01..04 |
| TEST-SCHED-01..02, TEST-ENR-01 | `schedule.test.ts` | PRD M3-AC-01, 02, 05 |
| TEST-ATT-01..02 | `attendance.test.ts` | PRD M3-AC-03, 04 |
| TEST-AUTH-01..05 | `api.test.ts` (HTTP через `app.listen(0)`) | PRD M1-AC-01..05 + CSRF-заголовок |
| TEST-DASH-01 | `dashboard.test.ts` | M5-AC-01 |
| TEST-DASH-02 | `dashboard.test.ts` | отрезок сравнения той же длины, короткий месяц, сумма совпадает с прямым запросом |
| TEST-AI-01..03 | `assistant.test.ts` (офлайн-режим) | M6-AC-01..03, инструмент финансов отсутствует у teacher |
| TEST-AI-04..06 | `claude-loop.test.ts` (поддельный Messages API) | цикл tool use: менеджер получает реальные данные; учителю финансовые инструменты не передаются, принудительный вызов отклоняется сервером; сбой API → офлайн-режим |
| TEST-RAG-01..03 | `rag.test.ts` | M7-AC-01..03 |
| TEST-AI-07..09, TEST-RAG-05 | `gemini.test.ts` (поддельный generateContent) | function calling: реальные данные менеджеру; учителю финансовые функции не передаются, принудительный вызов отклоняется; ответ модели (с thoughtSignature) возвращается без изменений; ключ только в заголовке; перегрузка модели → следующая модель Gemini (TEST-AI-10), отказ всех → офлайн; консультант возвращает только процитированные источники |
| TEST-RAG-04 | `claude-loop.test.ts` | режим Claude: фрагменты в `<source>`, возвращаются только процитированные источники, «нет информации» → без источников |
| TEST-TG-01 | `telegram.test.ts` | привязка родителя одноразовым кодом, доступ только к своему ребёнку |
| TEST-TG-02 | `telegram.test.ts` | webhook: неверный секрет → 401; верный → ответ через Bot API; отметка «не был» → уведомление родителю сразу |
| TEST-TG-03 | `telegram.test.ts` | подключение webhook только админом, достаточно одного токена бота |
| TEST-TG-04 | `telegram.test.ts` | приглашение родителя: ссылка и сообщение с рабочим одноразовым кодом, после привязки скрыто, преподавателю 403 |
| TEST-SEC-01..10 | `security.test.ts` | даты и параметры адреса, заметки, лимиты, выход, токены, журнал, телефоны в AI, предел сумм, сид без пароля |
| TEST-AI-11 | `security.test.ts` | инструмент воронки возвращает те же числа, что дашборд |
| Smoke | `scripts/smoke.mjs <url>` | после деплоя: `/api/health`, вход каждой демо-ролью, `/api/auth/me`, публичный консультант |

Тест считается пройденным только по фактическому выводу `npm test`.

## 10. Deployment and Environments

| Переменная | Обязательна | Назначение |
|---|---|---|
| `PORT` | нет (3000) | порт |
| `NODE_ENV` | prod: `production` | Secure cookie, статика |
| `DATABASE_PATH` | нет (`./data/crm.db`) | файл SQLite |
| `DEMO_PASSWORD` | prod: да для демо | пароль демо-аккаунтов; без него в production они не создаются |
| `SESSION_SECRET` | prod: да (≥ 32 символа) | ключ подписи cookie сессии |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | prod (Vercel): да | постоянная общая БД; создаются интеграцией Turso в Vercel |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | рекомендуется | основной AI-провайдер (ключ передаётся только в заголовке `x-goog-api-key`) |
| `ANTHROPIC_API_KEY` | нет | альтернативный провайдер; без обоих ключей M6/M7 работают в офлайн-режиме |
| `AI_MODEL` | нет (`claude-opus-5-5`) | модель |
| `TELEGRAM_BOT_TOKEN` | нет | включает M8 бота |
| `TELEGRAM_WEBHOOK_SECRET` | нет | секрет webhook; если не задан, выводится из `SESSION_SECRET` (HMAC) |
| `PUBLIC_URL` | вне Vercel — для webhook | https-адрес сайта; на Vercel берётся из `VERCEL_PROJECT_PRODUCTION_URL` |

- **Сборка:** `npm ci && npm run build` (SPA → `web/dist`). **Запуск:** `npm start`.
- **Миграции:** `schema.sql` применяется идемпотентно (`CREATE ... IF NOT EXISTS`) при старте; версия схемы в `PRAGMA user_version`.
- **Демо-наполнение:** `npm run seed` (Turso — если задан `TURSO_DATABASE_URL`, `--reset` очищает). Набор строится в памяти синхронно и копируется в целевую БД батчами (`DB.batch`). Если при старте таблица `users` пуста, сид выполняется автоматически.
- **Демо-аккаунты:** `admin@proweb.demo`, `manager@proweb.demo`, `teacher@proweb.demo`, `student@proweb.demo` — пароль `DEMO_PASSWORD`.
- **Vercel (основной):** `vercel.json` → `node scripts/build-vercel.mjs` собирает `.vercel/output` (статика + функция `api.func`, Node 24, esbuild-бандл с fetch-клиентом libSQL). БД — Turso. Telegram: webhook регистрируется кнопкой в Настройках.
- **Docker / Render (альтернатива с постоянным диском):** `Dockerfile` (node:24-slim), `render.yaml`.
- После деплоя — `node scripts/smoke.mjs https://<url>`.
- **Обновление:** push в `main` → автодеплой Render; перед push — `npm test` и `npm run build`.

## 11. Integration Boundaries (M8)

| | MCP-сервер | Telegram-бот |
|---|---|---|
| Данные | Только инструменты M6 (чтение), права владельца токена | Расписание, баланс и пропуски **только** привязанного студента |
| Идентификация | Персональный токен `CRM_TOKEN` (Settings → Токены) | Одноразовый код (8 символов, 72 ч) из профиля студента → `chat_id` |
| Полномочия | Сервер CRM проверяет роль владельца; студенческие токены не выдаются | Бот ищет студента по `chat_id`; другие студенты недоступны |
| Токены | `CRM_TOKEN` в конфиге Claude Desktop у пользователя; в репозитории нет | `TELEGRAM_BOT_TOKEN` в env |
| Ошибки | Ошибка HTTP → текст ошибки инструменту, без стека | Уведомление о пропуске отправляется сразу после сохранения посещаемости; при недоступности Telegram остаётся `pending` и уходит при следующей отправке |

Интеграции **не** работают с правами администратора по умолчанию.

## 12. Порядок задач для агента

1. Каркас: package.json, db.ts + schema.sql, app.ts, http.ts. 2. auth + rbac + тесты AUTH. 3. services billing/leads/schedule/attendance + тесты. 4. routes. 5. seed. 6. dashboard + тест. 7. AI tools + assistant (офлайн) + тесты. 8. RAG + тесты. 9. SPA: каркас, дизайн-токены, компоненты. 10. Экраны по DESIGN §6. 11. M8 MCP, Telegram. 12. Docker, README, smoke, деплой.

## 13. Traceability Matrix

| Requirement | Компонент | Test ID | Статус |
|---|---|---|---|
| M1-FR-01..06 | `auth.ts`, `rbac.ts`, `routes/auth.ts`, `routes/users.ts` | TEST-AUTH-01..05 | Реализовано |
| M2-FR-01..06 | `services/leads.ts`, `routes/leads.ts`, `routes/public.ts` | TEST-LEAD-01..04 | Реализовано |
| M3-FR-01..08 | `services/schedule.ts`, `services/attendance.ts`, `routes/groups.ts` | TEST-SCHED-*, TEST-ENR-01, TEST-ATT-* | Реализовано |
| M4-FR-01..06 | `services/billing.ts`, `routes/finance.ts` | TEST-BILL-01..05 | Реализовано |
| M5-FR-01..03 | `services/dashboard.ts`, `routes/dashboard.ts` | TEST-DASH-01, 02 | Реализовано |
| M6-FR-01..08 | `ai/tools.ts`, `ai/assistant.ts`, `ai/gemini.ts` | TEST-AI-01..09 | Реализовано (режим Claude проверен на поддельном API; с реальным ключом — после его добавления) |
| M7-FR-01..06 | `ai/rag.ts`, `routes/kb.ts`, `routes/public.ts` | TEST-RAG-01..03 | Реализовано |
| M8-FR-01 | `mcp/server.ts`, `routes/ai.ts` (`/api/tools`) | api.test «API token (MCP)» + проверка MCP-клиентом | Реализовано |
| M8-FR-02 | `telegram/bot.ts`, `routes/ai.ts` (webhook), `routes/students.ts` (parents) | TEST-TG-01..02 + ручная проверка с реальным ботом | Реализовано |
