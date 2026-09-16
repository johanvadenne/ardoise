// Invoked once a day by a plain OS crontab entry on the VPS, e.g.:
//   0 9 * * * cd /opt/zero && node apps/api/dist/entry-reminder-cron.js >> /var/log/zero-nudge.log 2>&1
// Safe to run daily: `sendEntryReminders` only ever acts on one weekday, so
// nobody is nudged more than once a week — see that file for why.
import { createDatabase } from './db/client.js';
import { PostgresEventStore } from './event-store.postgres.js';
import { ResendEmailProvider } from './email-provider.resend.js';
import { sendEntryReminders } from './entry-reminder.js';
import { PostgresMemberEmailStore } from './member-email-store.postgres.js';

const databaseUrl = process.env['DATABASE_URL'];
const resendApiKey = process.env['RESEND_API_KEY'];
const resendFromAddress = process.env['RESEND_FROM_ADDRESS'];
const publicAppUrl = process.env['PUBLIC_APP_URL'] ?? '';

if (!databaseUrl) throw new Error('DATABASE_URL is required');
if (!resendApiKey || !resendFromAddress) {
  console.log('Resend is not configured yet — nothing to send. Skipping.');
  process.exit(0);
}

const db = createDatabase(databaseUrl);
const sent = await sendEntryReminders({
  eventStore: new PostgresEventStore(db),
  memberEmailStore: new PostgresMemberEmailStore(db),
  emailProvider: new ResendEmailProvider({ apiKey: resendApiKey, fromAddress: resendFromAddress }),
  publicAppUrl,
});
console.log(`Sent ${sent.length} entry reminder(s).`, sent);
