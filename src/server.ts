import { settings } from './config.js';
import { connect, migrateDirect } from './db.js';
import { buildApp } from './app.js';
const config = settings();
await migrateDirect(config);
console.log('Direct Postgres connection ready. Schema up to date.');
const db = connect(config);
const app = await buildApp(config, db);
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, async () => {
    await app.close();
    await db.end();
  });
await app.listen({ port: config.port, host: config.host });
