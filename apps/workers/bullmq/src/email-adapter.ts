import { workerLogger } from './logger.js';

export interface EmailMessage {
  to: string;
  from: string;
  subject: string;
  bodyText: string;
  correlationId: string;
}

export interface EmailSendResult {
  provider: string;
  accepted: boolean;
  messageId: string;
}

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<EmailSendResult>;
}

export class DevEmailSinkAdapter implements EmailProvider {
  public readonly name = 'dev-sink';

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const messageId = `devsink-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    workerLogger.info(
      {
        provider: this.name,
        messageId,
        correlationId: message.correlationId,
        subject: message.subject,
        recipientDomain: message.to.split('@')[1] ?? 'unknown',
      },
      'Delivered email via local development sink',
    );
    return {
      provider: this.name,
      accepted: true,
      messageId,
    };
  }
}
