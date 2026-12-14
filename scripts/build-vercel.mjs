// Builds Vercel Build Output API v3 (.vercel/output): static SPA + one Node function for /api/*.
// Used as the Vercel build command (vercel.json) and works for both Git and CLI deployments.
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import { rmSync, mkdirSync, cpSync, writeFileSync } from 'node:fs';

const out = '.vercel/output';
const fn = `${out}/functions/api.func`;
rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });

execSync('npx vite build', { stdio: 'inherit' });
cpSync('web/dist', `${out}/static`, { recursive: true });

await build({
  entryPoints: ['server/vercel.ts'],
  outfile: `${fn}/index.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  // Serverless: use libSQL's fetch-based client (no native sqlite binary inside the function)
  alias: { '@libsql/client': '@libsql/client/web' },
  // Express & friends are CommonJS: give the ESM bundle a real `require`.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
cpSync('server/schema.sql', `${fn}/schema.sql`);
cpSync('knowledge', `${fn}/knowledge`, { recursive: true });
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({
  runtime: 'nodejs24.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 60,
}, null, 2));

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
};
writeFileSync(`${out}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    { src: '/(.*)', headers: securityHeaders, continue: true },
    { src: '^/assets/(.*)$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '^/api(/.*)?$', dest: '/api' },
    { handle: 'filesystem' },
    { src: '/(.*)', dest: '/index.html' },
  ],
}, null, 2));
console.log('Vercel build output ready:', out);
