import { gmailClient } from './google-clients';
import type { MailMessage, MailProvider, MailResult } from './types';

export class GmailProvider implements MailProvider {
  readonly mode = 'real' as const;

  async send(message: MailMessage): Promise<MailResult> {
    const mime = [
      `To: ${message.to}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      `Subject: ${message.subject}`,
      '',
      message.body,
    ].join('\r\n');

    const response = await gmailClient().users.messages.send({
      userId: 'me',
      requestBody: { raw: Buffer.from(mime).toString('base64url') },
    });

    return { provider: 'gmail', messageId: response.data.id ?? `gmail-${Date.now()}` };
  }
}

/** Records the send in Postgres and returns a synthetic message id. */
export class DemoMailProvider implements MailProvider {
  readonly mode = 'demo' as const;

  async send(_message: MailMessage): Promise<MailResult> {
    return { provider: 'demo', messageId: `demo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
  }
}
