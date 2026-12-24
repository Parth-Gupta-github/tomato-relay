import { connect, migrate } from './db.js';
import { settings } from './config.js';
const pool = connect(settings());
try {
  await migrate(pool);
  console.log('Schema up to date');
} finally {
  await pool.end();
}
