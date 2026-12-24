import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
const secret = () => randomBytes(32).toString('hex');
const password = secret();
const db = 'postgresql://relay:' + password + '@127.0.0.1:55438/relay';
const values = {
  DATABASE_URL: db,
  TEST_DATABASE_URL: db + '_test',
  POSTGRES_PASSWORD: password,
  JWT_SECRET: secret(),
  WEBHOOK_SECRET: secret(),
};
const template = await readFile('.env.example', 'utf8');
const content = template.replace(/^([A-Z_]+)=$/gm, (line, key) =>
  values[key] ? key + '=' + values[key] : line,
);
try {
  await writeFile('.env', content, { flag: 'wx', mode: 0o600 });
  console.log('Generated local credentials in .env. Start with docker compose up --build.');
} catch (e) {
  if (e.code !== 'EEXIST') throw e;
  console.log('Kept the existing .env unchanged.');
}
