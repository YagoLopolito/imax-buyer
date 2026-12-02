import nodemailer from 'nodemailer';

export interface EmailEnv {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  to: string[];
}

export function emailEnv(env: NodeJS.ProcessEnv = process.env): EmailEnv | null {
  const host = env.SMTP_HOST?.trim();
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS?.trim();
  const to = (env.MAIL_TO ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!host || !user || !pass || to.length === 0) return null;
  return {
    host,
    port: Number(env.SMTP_PORT || 465),
    user,
    pass,
    from: env.MAIL_FROM?.trim() || user,
    to,
  };
}

export async function sendEmail(
  msg: { subject: string; html: string; text: string },
  env: EmailEnv,
): Promise<void> {
  const transport = nodemailer.createTransport({
    host: env.host,
    port: env.port,
    secure: env.port === 465,
    auth: { user: env.user, pass: env.pass },
  });
  await transport.sendMail({ from: env.from, to: env.to, ...msg });
}
