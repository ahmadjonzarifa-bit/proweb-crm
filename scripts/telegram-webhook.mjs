// Registers the Telegram webhook for serverless hosting:
//   TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... node scripts/telegram-webhook.mjs https://proweb-crm.vercel.app
const base = (process.argv[2] || '').replace(/\/$/, '');
const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_WEBHOOK_SECRET: secret } = process.env;
if (!base || !token || !secret || secret.length < 16) { console.error('Usage: TELEGRAM_BOT_TOKEN=… TELEGRAM_WEBHOOK_SECRET=(>=16 chars) node scripts/telegram-webhook.mjs <https://app-url>'); process.exit(2); }
const r = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ url: `${base}/api/telegram/webhook`, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: true }),
}).then((x) => x.json());
console.log(r.ok ? `Webhook set: ${base}/api/telegram/webhook` : `Failed: ${r.description}`);
process.exit(r.ok ? 0 : 1);
