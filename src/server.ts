import { settings } from './config.js';
import { connect, migrate } from './db.js';
import { buildApp } from './app.js';
const config = settings();
const db = connect(config);
await migrate(db);
const app = await buildApp(config, db);
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, async () => {
    await app.close();
    await db.end();
  });
await app.listen({ port: config.port, host: config.host });
