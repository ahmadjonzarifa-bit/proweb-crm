import { openDb, get } from './db.ts';
import { createApp } from './app.ts';
import { seedDemo } from './seed.ts';
import { aiEnabled, AI_MODEL } from './ai/claude.ts';
import { startTelegramBot } from './telegram/bot.ts';

const db = await openDb();
if (!await get(db, 'SELECT id FROM users LIMIT 1')) {
  console.log('[seed] Empty database — loading demo data');
  await seedDemo(db);
}
const port = Number(process.env.PORT || 3000);
createApp(db, { serveStatic: true }).listen(port, () => {
  console.log(`PROWEB CRM listening on http://localhost:${port}`);
  console.log(aiEnabled() ? `[ai] Claude enabled (${AI_MODEL()})` : '[ai] ANTHROPIC_API_KEY not set — assistant/consultant run in offline mode');
});
if (process.env.TELEGRAM_BOT_TOKEN) startTelegramBot(db);
