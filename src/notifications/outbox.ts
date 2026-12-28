import { DatabaseClient } from '../database/database-client.type';
import { AlertQueue, EmailJob } from './queue';

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** An invite as HTML: the message and one button. Inline styles, since email clients drop stylesheets. */
export function inviteHtml(body: string, button: { label: string; url: string }, footer: string): string {
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2328;max-width:520px">`
    + `<p>${escape(body)}</p>`
    + `<p style="margin:24px 0"><a href="${escape(button.url)}" style="background:#0969da;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;display:inline-block;font-weight:600">${escape(button.label)}</a></p>`
    + `<p style="color:#59636e;font-size:13px">Or open this link: <a href="${escape(button.url)}" style="color:#0969da">${escape(button.url)}</a></p>`
    + `<p style="color:#59636e;font-size:13px">${escape(footer)}</p></div>`;
}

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
    const rows = await tx.$queryRaw<Array<{ id: string; type: string; title: string; body: string; email: string; needs_account: boolean; store_id: string; store_name: string; reply_to: string | null }>>`
      UPDATE notifications n SET email_status = 'QUEUED'
      FROM users u, stores s
      WHERE n.id IN (SELECT id FROM notifications WHERE email_status = 'PENDING'
                       AND created_at > now() - interval '1 day'
                     ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED)
        AND u.id = n.recipient_user_id AND s.id = n.store_id
      RETURNING n.id, n.type::text AS type, n.title, n.body, u.email, (u.cognito_sub IS NULL) AS needs_account, s.id AS store_id, s.name AS store_name,
        (SELECT su.email FROM messages m JOIN users su ON su.id = m.sender_user_id WHERE m.id = n.message_id) AS reply_to`;
    if (!rows.length) return 0;
    const appUrl = process.env.APP_URL?.replace(/\/$/, '');
    const jobs: EmailJob[] = rows.map((r) => {
      if (r.type === 'MEMBER_ADDED' && appUrl) {
        // Someone without an account yet lands on sign-up with their email filled in; anyone else goes straight to the store.
        const button = r.needs_account
          ? { label: 'Accept invite', url: `${appUrl}/stores/${r.store_id}?invite=1&email=${encodeURIComponent(r.email)}` }
          : { label: `Open ${r.store_name}`, url: `${appUrl}/stores/${r.store_id}` };
        const footer = r.needs_account ? `Create your account with this email address (${r.email}) to join.` : `${r.store_name}, via the scheduling app.`;
        return { notificationId: r.id, to: r.email, subject: r.title,
          text: `${r.body}\n\n${button.label}: ${button.url}\n\n--\n${footer}`, html: inviteHtml(r.body, button, footer) };
      }
      return {
        notificationId: r.id, to: r.email, subject: `${r.title} · ${r.store_name}`,
        text: `${r.body}\n\n--\n${r.store_name}, via the scheduling app. This is also in your notifications in the app${appUrl ? `: ${appUrl}/stores/${r.store_id}/notifications` : '.'}`,
        ...(r.reply_to ? { replyTo: r.reply_to } : {}),
      };
    });
    await queue.enqueue(jobs);
    return jobs.length;
  });
}
