import { Inject, Injectable, Logger } from '@nestjs/common';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createTransport, Transporter } from 'nodemailer';
import { APP_ENV, AppEnv } from '../config/env';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Structured payload for dev/test outbox inspection (e.g. verification token). */
  meta?: Record<string, string>;
}

/**
 * Mail delivery abstraction.
 * - With SMTP_URL configured: sends through nodemailer.
 * - Otherwise: writes the message to a local outbox directory (never logged to stdout,
 *   because messages contain single-use tokens) and logs only the recipient + subject.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');
  private transporter: Transporter | null = null;

  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {
    if (env.smtpUrl) this.transporter = createTransport(env.smtpUrl);
  }

  async send(message: MailMessage): Promise<void> {
    try {
      if (this.transporter) {
        await this.transporter.sendMail({ from: this.env.mailFrom, to: message.to, subject: message.subject, text: message.text });
      } else {
        await mkdir(this.env.mailOutboxDir, { recursive: true });
        const file = join(this.env.mailOutboxDir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
        await writeFile(file, JSON.stringify({ from: this.env.mailFrom, to: message.to, subject: message.subject, text: message.text, ...(message.meta ? { meta: message.meta } : {}), sentAt: new Date().toISOString() }, null, 2), 'utf8');
      }
      this.logger.log(`Mail queued: "${message.subject}"`);
    } catch (err) {
      // Never include message body (may hold tokens) in the log.
      this.logger.error(`Mail delivery failed: ${(err as Error).name}`);
    }
  }
}
