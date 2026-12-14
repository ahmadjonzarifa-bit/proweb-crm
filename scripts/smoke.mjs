// Post-deploy smoke test (SPEC §9): node scripts/smoke.mjs https://your-app.onrender.com
// Reads DEMO_PASSWORD from env. Exits non-zero on any failure.
const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const password = process.env.DEMO_PASSWORD;
if (!password) { console.error('Set DEMO_PASSWORD'); process.exit(2); }
let failed = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? '✔' : '✖'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };
const j = (r) => r.json().catch(() => null);

const health = await fetch(`${base}/api/health`).then(j);
check('health', health?.ok === true);
const page = await fetch(base).then((r) => r.text());
check('SPA served', page.includes('<div id="root">'));
check('anonymous /api/students → 401', (await fetch(`${base}/api/students`)).status === 401);

for (const role of ['admin', 'manager', 'teacher', 'student']) {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'crm' }, body: JSON.stringify({ email: `${role}@proweb.demo`, password }) });
  const cookie = r.headers.get('set-cookie')?.split(';')[0];
  check(`login ${role}`, r.status === 200);
  if (!cookie) continue;
  const me = await fetch(`${base}/api/auth/me`, { headers: { cookie } }).then(j);
  check(`me ${role}`, me?.user?.role === role);
  const pay = await fetch(`${base}/api/payments`, { headers: { cookie } });
  check(`${role} /api/payments`, (role === 'admin' || role === 'manager') ? pay.status === 200 : pay.status === 403, String(pay.status));
}
const consult = await fetch(`${base}/api/public/consult`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'crm' }, body: JSON.stringify({ question: 'Сколько стоит курс AI-разработка?' }) }).then(j);
check('consultant answers with sources', consult?.found === true && consult.sources.length > 0, consult?.mode);
console.log(failed ? `\n${failed} check(s) failed` : '\nAll smoke checks passed');
process.exit(failed ? 1 : 0);
