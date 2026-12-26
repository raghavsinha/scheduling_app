/**
 * Lambda entry point for the email sender: consumes the alert queue and sends through SES.
 * Needs no database. Handler: sender.lambda.handler. Environment: EMAIL_FROM.
 */
import { SesEmailSender, SqsRecord, sendEmailRecords } from './sender';
import { createLog } from '../common/log';

const sender = new SesEmailSender(process.env.EMAIL_FROM!);

export async function handler(event: { Records: SqsRecord[] }, context?: { awsRequestId?: string }) {
  return sendEmailRecords(event.Records, sender, createLog({ awsRequestId: context?.awsRequestId }));
}
