// Invoked once a day by a plain OS crontab entry on the VPS, e.g.:
//   0 3 * * * cd /opt/zero && node apps/api/dist/recurring-cron.js >> /var/log/zero-recurring.log 2>&1
// Not an always-on scheduler — see `recurring.ts` for why this is safe to
// run more than once for the same day (idempotent per group/template/month).
import { createDatabase } from './db/client.js';
import { PostgresEventStore } from './event-store.postgres.js';
import { generateDueRecurringExpenses } from './recurring.js';

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) throw new Error('DATABASE_URL is required');

const db = createDatabase(databaseUrl);
const eventStore = new PostgresEventStore(db);

const generated = await generateDueRecurringExpenses(eventStore);
console.log(`Generated ${generated.length} recurring expense(s).`, generated);
