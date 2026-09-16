// Invoked once a day by a plain OS crontab entry on the VPS, e.g.:
//   0 9 * * * cd /opt/zero && node apps/api/dist/fund-call-reminder-cron.js >> /var/log/zero-funds.log 2>&1
// Safe to run daily: `sendFundCallReminders` only ever acts on one weekday, so
// nobody is chased more than once a week — see that file for why that matters.
import { createDatabase } from './db/client.js';
import { PostgresEventStore } from './event-store.postgres.js';
import { ResendEmailProvider } from './email-provider.resend.js';
import { sendFundCallReminders } from './fund-call-reminder.js';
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
const sent = await sendFundCallReminders({
  eventStore: new PostgresEventStore(db),
  memberEmailStore: new PostgresMemberEmailStore(db),
  emailProvider: new ResendEmailProvider({ apiKey: resendApiKey, fromAddress: resendFromAddress }),
  publicAppUrl,
});
console.log(`Sent ${sent.length} fund-call reminder(s).`, sent);
