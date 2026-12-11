import { Injectable, Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  private transporter() {
    if (!process.env.SMTP_HOST) return null;
    return nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined,
    });
  }

  async send(to: string, subject: string, text: string) {
    const transport = this.transporter();
    if (!transport) {
      this.logger.log(`Письмо для ${to}: ${subject}\n${text}`);
      return;
    }
    try {
      await transport.sendMail({ from: process.env.SMTP_FROM || 'Pharma Agent <noreply@localhost>', to, subject, text });
    } catch (error) {
      if (process.env.NODE_ENV === 'production') throw error;
      this.logger.warn(`SMTP недоступен. Ссылка сохранена в журнале: ${text}`);
    }
  }
}
