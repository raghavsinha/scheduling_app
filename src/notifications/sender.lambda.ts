/**
 * Lambda entry point for the email sender: consumes the alert queue and sends through SES.
 * Needs no database. Handler: sender.lambda.handler. Environment: EMAIL_FROM.
 */
import { SesEmailSender, SqsRecord, sendEmailRecords } from './sender';

const sender = new SesEmailSender(process.env.EMAIL_FROM!);

export async function handler(event: { Records: SqsRecord[] }) {
  return sendEmailRecords(event.Records, sender);
}
