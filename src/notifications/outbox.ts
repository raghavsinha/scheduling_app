import { DatabaseClient } from '../database/database-client.type';
import { AlertQueue, EmailJob } from './queue';

/**
 * Moves PENDING notifications onto the email queue. Called after each successful change
 * (see app.ts), so emails go out without anything polling the database: a poller would keep
 * Neon awake around the clock.
 *
 * Rows are claimed with SKIP LOCKED, so concurrent requests never queue the same row twice.
 * The queue call happens inside the transaction: if it fails, the rows stay PENDING and the
 * next change retries them. If the queue accepts but the commit fails, an email can go out
 * twice; that's the safer failure.
 *
 * Only notifications from the last day are emailed, so turning emails back on (EMAIL_ALERTS) or a
 * long queue outage doesn't send a burst of stale alerts; older ones stay in the app only.
 */
export async function flushEmails(db: DatabaseClient, queue: AlertQueue, limit = 100): Promise<number> {
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string; title: string; body: string; email: string; store_id: string; store_name: string; reply_to: string | null }>>`
      UPDATE notifications n SET email_status = 'QUEUED'
      FROM users u, stores s
      WHERE n.id IN (SELECT id FROM notifications WHERE email_status = 'PENDING'
                       AND created_at > now() - interval '1 day'
                     ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
        AND u.id = n.recipient_user_id AND s.id = n.store_id
      RETURNING n.id, n.title, n.body, u.email, s.id AS store_id, s.name AS store_name,
        (SELECT su.email FROM messages m JOIN users su ON su.id = m.sender_user_id WHERE m.id = n.message_id) AS reply_to`;
    if (!rows.length) return 0;
    const appUrl = process.env.APP_URL?.replace(/\/$/, '');
    const jobs: EmailJob[] = rows.map((r) => ({
      notificationId: r.id, to: r.email, subject: `${r.title} · ${r.store_name}`,
      text: `${r.body}\n\n--\n${r.store_name}, via the scheduling app. This is also in your notifications in the app${appUrl ? `: ${appUrl}/stores/${r.store_id}/notifications` : '.'}`,
      ...(r.reply_to ? { replyTo: r.reply_to } : {}),
    }));
    await queue.enqueue(jobs);
    return jobs.length;
  });
}
