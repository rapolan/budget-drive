import nodemailer from 'nodemailer';

export interface EmailConfig {
  host: string;
  port: number;
  secure: boolean;
  auth: {
    user: string;
    pass: string;
  };
  from: {
    name: string;
    email: string;
  };
}

/**
 * SMTP settings straight from the environment. There is deliberately no
 * default host: an unset SMTP_HOST means "email is off", never a silent
 * fallback to some public mail server.
 */
export function getEmailConfig(): EmailConfig {
  return {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT || '587'),
    secure: process.env.SMTP_SECURE === 'true', // true for 465, false for other ports
    auth: {
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || '',
    },
    from: {
      name: process.env.SMTP_FROM_NAME || 'Budget Driving School',
      email: process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER || 'noreply@budgetdrive.com',
    },
  };
}

/**
 * Email is ON only when SMTP_HOST, SMTP_USER and SMTP_PASS are all set.
 * Every sender (notificationProcessor, lessonInviteService) checks this
 * before doing anything; when it is false they send nothing and change
 * nothing (queued rows stay 'pending'). Also drives the startup
 * "Email: ON/OFF" line.
 */
export function isEmailConfigured(config: EmailConfig = getEmailConfig()): boolean {
  return Boolean(config.host && config.auth.user && config.auth.pass);
}

/**
 * Startup warnings about email environment variables. SMTP_PASS is the
 * only password name the app reads; SMTP_PASSWORD is a common mistake, so
 * when it is set without SMTP_PASS we say exactly what to rename.
 */
export function getEmailEnvWarnings(env: NodeJS.ProcessEnv = process.env): string[] {
  const warnings: string[] = [];
  if (env.SMTP_PASSWORD && !env.SMTP_PASS) {
    warnings.push(
      'SMTP_PASSWORD is set but the app reads SMTP_PASS. Rename SMTP_PASSWORD to SMTP_PASS - until then email stays OFF.'
    );
  }
  return warnings;
}

/**
 * Builds the SMTP transporter. Callers must check isEmailConfigured() first;
 * this refuses to build one from an incomplete config rather than trying to
 * send through an unset host.
 */
export function createEmailTransporter() {
  const config = getEmailConfig();

  if (!isEmailConfigured(config)) {
    throw new Error('Email is off: SMTP_HOST, SMTP_USER and SMTP_PASS must all be set.');
  }

  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.auth,
  });
}

export async function verifyEmailConnection(): Promise<boolean> {
  if (!isEmailConfigured()) {
    return false;
  }
  try {
    const transporter = createEmailTransporter();
    await transporter.verify();
    console.log('✅ Email server connection verified successfully');
    return true;
  } catch (error) {
    console.error('❌ Email server connection failed:', error);
    console.error('💡 Check your SMTP credentials in .env file');
    return false;
  }
}
