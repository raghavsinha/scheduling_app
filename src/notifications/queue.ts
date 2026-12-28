import { SendMessageBatchCommand, SQSClient } from '@aws-sdk/client-sqs';

/** One email, ready to send. The sender needs nothing else: no database, no templates. */
export interface EmailJob {
  notificationId: string;
  to: string;
  subject: string;
  text: string;
  /** An HTML version, for emails with a button. The text stays for clients that don't show HTML. */
  html?: string;
  replyTo?: string;
}

/** Where the creator hands emails off. Swappable: SQS in AWS, anything else elsewhere. */
export interface AlertQueue {
  enqueue(jobs: EmailJob[]): Promise<void>;
}

export class SqsAlertQueue implements AlertQueue {
  constructor(private readonly queueUrl: string, private readonly sqs = new SQSClient({})) {}

  async enqueue(jobs: EmailJob[]): Promise<void> {
    for (let i = 0; i < jobs.length; i += 10) { // SQS batches hold at most 10 messages
      const batch = jobs.slice(i, i + 10);
      const result = await this.sqs.send(new SendMessageBatchCommand({
        QueueUrl: this.queueUrl,
        Entries: batch.map((job, index) => ({ Id: String(index), MessageBody: JSON.stringify(job) })),
      }));
      if (result.Failed?.length) throw new Error(`SQS rejected ${result.Failed.length} email job(s): ${result.Failed[0].Message}`);
    }
  }
}
