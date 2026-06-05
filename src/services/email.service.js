import nodemailer from 'nodemailer';

const requiredSmtpConfig = [
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASS',
  'SMTP_FROM',
];

const hasSmtpConfig = () => requiredSmtpConfig.every((key) => Boolean(process.env[key]));

const escapeHtml = (value) => String(value || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');

const createTransporter = () => nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT),
  secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

export const sendPasswordResetEmail = async ({ to, fullName, resetUrl }) => {
  if (!hasSmtpConfig()) {
    console.warn(
      `[password-reset] SMTP no configurado. Enlace de recuperación para ${to}: ${resetUrl}`
    );
    return { delivered: false, reason: 'smtp_not_configured' };
  }

  const appName = process.env.APP_NAME || 'Scholary';
  const safeAppName = escapeHtml(appName);
  const safeFullName = escapeHtml(fullName);
  const safeResetUrl = escapeHtml(resetUrl);
  const transporter = createTransporter();

  await transporter.sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject: `${appName}: recuperación de contraseña`,
    text: [
      `Hola${fullName ? ` ${fullName}` : ''},`,
      '',
      `Recibimos una solicitud para restablecer tu contraseña de ${appName}.`,
      `Abre este enlace para crear una nueva contraseña: ${resetUrl}`,
      '',
      'Este enlace vence en 30 minutos. Si no solicitaste este cambio, puedes ignorar este correo.',
    ].join('\n'),
    html: `
      <div style="font-family: Arial, sans-serif; color: #2d2d2d; line-height: 1.5;">
        <h2 style="margin-bottom: 8px;">Recupera tu contraseña</h2>
        <p>Hola${safeFullName ? ` ${safeFullName}` : ''},</p>
        <p>Recibimos una solicitud para restablecer tu contraseña de <strong>${safeAppName}</strong>.</p>
        <p>
          <a href="${safeResetUrl}" style="display: inline-block; background: #9B5BB8; color: #ffffff; text-decoration: none; padding: 12px 18px; border-radius: 8px; font-weight: 700;">
            Crear nueva contraseña
          </a>
        </p>
        <p>Este enlace vence en 30 minutos. Si no solicitaste este cambio, puedes ignorar este correo.</p>
      </div>
    `,
  });

  return { delivered: true };
};
