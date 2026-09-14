import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from './client.js';

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) throw new Error('DATABASE_URL is required');

const db = createDatabase(databaseUrl);
const migrationsFolder = fileURLToPath(new URL('../../drizzle', import.meta.url));
await migrate(db, { migrationsFolder });
console.log('Migrations applied.');
