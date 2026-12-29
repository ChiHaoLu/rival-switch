import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, chmod, mkdir, writeFile } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';
import { resolve } from 'node:path';
import { campaigns } from '../campaigns/index.mjs';

const root = resolve(import.meta.dirname, '..');
const envPath = resolve(root, '.env.local');
if (existsSync(envPath)) loadEnvFile(envPath);

let extra = '';
for (const name of ['RIVALSWITCH_WEBHOOK_TOKEN', 'RIVALSWITCH_NULLIFIER_SECRET']) {
  if (!process.env[name]) {
    process.env[name] = randomBytes(32).toString('hex');
    extra += `\n${name}=${process.env[name]}\n`;
  }
}
if (extra) await appendFile(envPath, extra, { mode: 0o600 });
await chmod(envPath, 0o600);

const localDir = resolve(root, '.local');
await mkdir(localDir, { recursive: true, mode: 0o700 });
const configPath = resolve(localDir, 'verifier-config.yaml');
const hosts = [...new Set(campaigns.map(({ request }) => request.host))];
const config = `webhooks:\n${hosts.map((host) => `  "${host}":
    url: "http://host.docker.internal:4174/webhook/tlsn"
    headers:
      Authorization: "Bearer ${process.env.RIVALSWITCH_WEBHOOK_TOKEN}"
`).join('')}`;
await writeFile(configPath, config, { mode: 0o600 });
await chmod(configPath, 0o600);
console.log(`Verifier config ready: ${configPath}`);
console.log('Secrets are stored only in ignored local files.');
