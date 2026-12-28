import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { EmailJob } from './queue';
import { createLog, errorFields, Log } from '../common/log';

/** The sender side of alerts: takes a ready email and delivers it. Swappable. */
export interface EmailSender {
  /** Returns the provider's message ID, for tracing a delivery. */
  send(job: EmailJob): Promise<string | undefined>;
}

export class SesEmailSender implements EmailSender {
  constructor(private readonly from: string, private readonly ses = new SESv2Client({})) {}

  async send(job: EmailJob): Promise<string | undefined> {
    const result = await this.ses.send(new SendEmailCommand({
      FromEmailAddress: this.from,
      Destination: { ToAddresses: [job.to] },
      ...(job.replyTo ? { ReplyToAddresses: [job.replyTo] } : {}),
      Content: { Simple: { Subject: { Data: job.subject }, Body: { Text: { Data: job.text }, ...(job.html ? { Html: { Data: job.html } } : {}) } } },
    }));
    return result.MessageId;
  }
}

/** Minimal SQS event shapes, to avoid a types package for two fields. */
export interface SqsRecord { messageId: string; body: string }

/**
 * SES errors that retrying can't fix: an address SES refuses (in the sandbox, any unverified
 * recipient) or a malformed request. They're logged and dropped instead of retried into the
 * dead-letter queue, so the alarm stays for real outages.
 */
const PERMANENT = new Set(['MessageRejected', 'BadRequestException']);

/**
 * Sends each record's email; failed records are returned so SQS retries only those.
 * Logs one line per email by notification ID (not the address), and one per batch.
 */
export async function sendEmailRecords(records: SqsRecord[], sender: EmailSender, log: Log = createLog()) {
  const batchItemFailures: Array<{ itemIdentifier: string }> = [];
  let sent = 0, dropped = 0;
  for (const record of records) {
    let notificationId: string | undefined;
    try {
      const job = JSON.parse(record.body) as EmailJob;
      notificationId = job.notificationId;
      const sesMessageId = await sender.send(job);
      sent++;
      log('info', 'Email sent', { notificationId, sqsMessageId: record.messageId, sesMessageId });
    } catch (error) {
      const fields = { notificationId, sqsMessageId: record.messageId, ...errorFields(error) };
      if (error instanceof Error && PERMANENT.has(error.name)) {
        dropped++;
        log('warn', 'Email rejected by SES; not retried', fields);
      } else {
        log('error', 'Email failed; SQS will retry it', fields);
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
  }
  log(batchItemFailures.length ? 'error' : 'info', 'Email batch done',
    { received: records.length, sent, dropped, retrying: batchItemFailures.length });
  return { batchItemFailures };
}
