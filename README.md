# PROWEB CRM

CRM учебного центра: заявки → студенты, группы и расписание без пересечений, посещаемость, начисления и платежи с автоматическим расчётом долга, дашборд руководителя, AI-ассистент по данным CRM с учётом прав роли и публичный AI-консультант по базе знаний с источниками. Бонус: MCP-сервер для Claude Desktop/Claude Code и Telegram-бот для родителей.

Документация проекта: [PRD.md](PRD.md) · [SPEC.md](SPEC.md) · [DESIGN.md](DESIGN.md) · [CLAUDE.md](CLAUDE.md) · [PROMPTS.md](PROMPTS.md) · [PLAN.md](PLAN.md)

## Демо-доступы

| Роль | Логин | Что посмотреть |
|---|---|---|
| Администратор | `admin@proweb.demo` | Дашборд, аналитика, база знаний, пользователи, журнал аудита |
| Менеджер | `manager@proweb.demo` | Лиды → конвертация, оплаты, должники, AI-ассистент |
| Преподаватель | `teacher@proweb.demo` | Сегодняшние занятия, отметка посещаемости, отказ AI по финансам |
| Студент | `student@proweb.demo` | Своё расписание, посещаемость, баланс |

Пароль всех демо-аккаунтов задаётся переменной `DEMO_PASSWORD` на сервере и передаётся комиссии вместе со ссылкой на деплой (в репозитории его нет). Публичный консультант: `/consult` (без входа).

Все демо-данные вымышлены: имена, телефоны, цены курсов и документы базы знаний не являются реальными данными или офертой PROWEB.

## Быстрый старт

Требуется Node.js 24+.

```powershell
npm install
copy .env.example .env   # задайте DEMO_PASSWORD и GEMINI_API_KEY
npm run build
npm run start:local      # http://localhost:3000
```

Разработка с горячей перезагрузкой: `npm run dev` (API на :3000, Vite на :5173).
При первом запуске пустая БД заполняется демо-данными. Пересоздать: `npm run seed`.

### AI
- С `GEMINI_API_KEY` ассистент работает через Google Gemini (function calling с серверной проверкой прав), консультант генерирует ответ по найденным фрагментам со ссылками `[n]`. Модель — `GEMINI_MODEL` (по умолчанию `gemini-flash-lite-latest`, при перегрузке — `gemini-flash-latest`). Альтернатива — `ANTHROPIC_API_KEY` (Claude).
- Без ключа оба работают в **базовом режиме**: ассистент распознаёт типовые вопросы и вызывает те же инструменты с теми же проверками; консультант отвечает выдержками из найденного фрагмента. Это позволяет демонстрировать и тестировать систему без внешних зависимостей.

## Тесты

```powershell
npm test          # 60 тестов: долг, конвертация, конфликты расписания, посещаемость, права API, AI, RAG, Telegram
npm run typecheck
```

Идентификаторы тестов (`TEST-BILL-01` …) соответствуют критериям приёмки PRD §8 и матрице трассировки SPEC §13.

## Деплой

### Vercel (основной)
Сборка — `scripts/build-vercel.mjs` (Build Output API: статика SPA + одна Node-функция для `/api/*`). Данные хранятся в **Turso** (облачный SQLite), подключённом через Vercel Marketplace: все экземпляры функции работают с одной постоянной базой.

Переменные окружения в Vercel → Settings → Environment Variables: `TURSO_DATABASE_URL` и `TURSO_AUTH_TOKEN` (создаёт интеграция Turso), `SESSION_SECRET` (≥ 32 символа), `DEMO_PASSWORD`, `GEMINI_API_KEY`, для бота — `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`.

Первичное наполнение / сброс демо-данных в продакшене:

```powershell
vercel env pull .env.production.local --environment=production
node --env-file=.env.production.local server/seed.ts --reset
```

### Docker / Render (постоянный процесс и диск)
Render → **New → Blueprint** → репозиторий (`render.yaml`). Секреты: `SESSION_SECRET`, `DEMO_PASSWORD`, `GEMINI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`. Для постоянного хранения — Persistent Disk и `DATABASE_PATH`.

После любого деплоя: `$env:DEMO_PASSWORD="…"; npm run smoke -- https://<адрес>`.

## MCP-сервер (бонус)

1. Войдите сотрудником → **Настройки → Токены MCP** → создайте токен.
2. Добавьте в конфиг Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "proweb-crm": {
      "command": "node",
      "args": ["C:/path/to/repo/mcp/server.ts"],
      "env": { "CRM_URL": "https://<ваш-сервис>.onrender.com", "CRM_TOKEN": "pwc_..." }
    }
  }
}
```

Или в Claude Code: `claude mcp add proweb-crm --env CRM_URL=… --env CRM_TOKEN=… -- node mcp/server.ts`.
Инструменты те же, что у AI-ассистента, права = права владельца токена, только чтение. Токен можно отозвать в настройках.

## Telegram-бот для родителей (бонус)

1. Создайте бота у @BotFather, задайте `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` и `TELEGRAM_WEBHOOK_SECRET` (≥ 16 случайных символов). На Vercel зарегистрируйте webhook: `node scripts/telegram-webhook.mjs https://proweb-crm.vercel.app` (с этими переменными в окружении). Локально/в Docker бот работает через long polling автоматически.
2. Профиль студента → **Родители и Telegram** → добавьте родителя → «Код для Telegram».
3. Родитель отправляет боту `/start КОД`. Команды: `/schedule`, `/balance`. При отметке «Не был» родителю приходит уведомление.

## Структура

```text
server/      Express API, бизнес-логика, AI-слой, Telegram-бот
  services/  billing, leads, schedule, attendance, dashboard (правила BR-*)
  ai/        tools (M6), assistant, rag (M7), claude client
mcp/         MCP-сервер (stdio → HTTP API)
web/         React SPA (Vite)
knowledge/   демо-документы базы знаний
tests/       node:test
scripts/     dev, smoke
```

## Сценарий демонстрации (видео до 5 минут)

1. **Консультант** `/consult`: «Сколько стоит курс AI-разработка?» → ответ с источником; «Есть ли скидки?» → честное «нет информации» → заявка.
2. **Менеджер**: лид из консультанта в воронке → «Связались» → «Пробный урок» → «Конвертировать в студента» (группа, первый платёж) → профиль: долг посчитан.
3. **Преподаватель**: «Сегодняшние занятия» → отметка посещаемости; AI-ассистент: «Кто пропускал в AI-1?» — ответ; «Кто не заплатил?» — отказ по правам.
4. **Менеджер**: «Принять оплату» → долг пересчитан; AI-ассистент: «Кто из группы AI-1 не заплатил?».
5. **Админ**: дашборд и аналитика, база знаний (загрузка документа), попытка создать группу в занятую аудиторию → конфликт.
