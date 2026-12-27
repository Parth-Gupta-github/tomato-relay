import { migrateDirect } from './db.js';
import { settings } from './config.js';
await migrateDirect(settings());
console.log('Schema up to date');
