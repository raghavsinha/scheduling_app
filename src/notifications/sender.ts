import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { EmailJob } from './queue';

/** The sender side of alerts: takes a ready email and delivers it. Swappable. */
export interface EmailSender {
  send(job: EmailJob): Promise<void>;
}

export class SesEmailSender implements EmailSender {
  constructor(private readonly from: string, private readonly ses = new SESv2Client({})) {}

  async send(job: EmailJob): Promise<void> {
    await this.ses.send(new SendEmailCommand({
      FromEmailAddress: this.from,
      Destination: { ToAddresses: [job.to] },
      ...(job.replyTo ? { ReplyToAddresses: [job.replyTo] } : {}),
      Content: { Simple: { Subject: { Data: job.subject }, Body: { Text: { Data: job.text } } } },
    }));
  }
}

/** Minimal SQS event shapes, to avoid a types package for two fields. */
export interface SqsRecord { messageId: string; body: string }

/** Sends each record's email; failed records are returned so SQS retries only those. */
export async function sendEmailRecords(records: SqsRecord[], sender: EmailSender, log: (message: string, error: unknown) => void = console.error) {
  const batchItemFailures: Array<{ itemIdentifier: string }> = [];
  for (const record of records) {
    try {
      await sender.send(JSON.parse(record.body) as EmailJob);
    } catch (error) {
      log(`Email for SQS message ${record.messageId} failed`, error);
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
}
