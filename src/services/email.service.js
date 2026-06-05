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
      'Para crear una nueva contraseña, abre este enlace:',
      resetUrl,
      '',
      'El enlace vence en 30 minutos.',
      'Si no solicitaste este cambio, puedes ignorar este correo.',
    ].join('\n'),
    html: `
      <!doctype html>
      <html lang="es">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="color-scheme" content="light" />
          <title>${safeAppName}: recuperación de contraseña</title>
        </head>
        <body style="margin:0; padding:0; background:#f6f3f8; font-family:Arial, Helvetica, sans-serif; color:#333333;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f6f3f8; margin:0; padding:32px 16px;">
            <tr>
              <td align="center">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px; background:#ffffff; border-radius:20px; overflow:hidden; box-shadow:0 14px 42px rgba(30, 20, 42, 0.08);">
                  <tr>
                    <td style="background:#9B5FB7; background-image:linear-gradient(135deg,#9B5FB7,#C97BA4); padding:30px 28px; text-align:center;">
                      <div style="width:68px; height:68px; border-radius:22px; background:rgba(255,255,255,0.18); color:#ffffff; display:inline-block; line-height:68px; font-size:34px; font-weight:800; margin-bottom:12px;">S</div>
                      <div style="font-size:26px; line-height:32px; font-weight:800; color:#ffffff;">Scholary</div>
                      <div style="font-size:14px; line-height:20px; color:rgba(255,255,255,0.88); margin-top:4px;">Gestión de asistencia docente</div>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:34px 32px 10px;">
                      <h1 style="margin:0 0 12px; font-size:26px; line-height:32px; color:#2f2f33;">Recupera tu contraseña</h1>
                      <p style="margin:0 0 18px; font-size:16px; line-height:24px; color:#55545c;">Hola${safeFullName ? ` ${safeFullName}` : ''},</p>
                      <p style="margin:0 0 24px; font-size:16px; line-height:24px; color:#55545c;">
                        Recibimos una solicitud para restablecer la contraseña de tu cuenta en <strong>${safeAppName}</strong>.
                      </p>
                      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 24px;">
                        <tr>
                          <td bgcolor="#9B5FB7" style="border-radius:12px;">
                            <a href="${safeResetUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:14px 22px; color:#ffffff; font-size:16px; line-height:20px; font-weight:800; text-decoration:none; border-radius:12px;">
                              Crear nueva contraseña
                            </a>
                          </td>
                        </tr>
                      </table>
                      <p style="margin:0 0 18px; font-size:14px; line-height:22px; color:#777580;">
                        El enlace vence en <strong>30 minutos</strong>. Si no solicitaste este cambio, puedes ignorar este correo.
                      </p>
                      <p style="margin:0; font-size:12px; line-height:18px; color:#9a98a3;">
                        Si el botón no funciona, copia y pega este enlace en tu navegador:<br />
                        <a href="${safeResetUrl}" target="_blank" rel="noopener noreferrer" style="color:#9B5FB7; word-break:break-all;">${safeResetUrl}</a>
                      </p>
                    </td>
                  </tr>
                  <tr>
                    <td style="padding:24px 32px 32px;">
                      <div style="border-top:1px solid #eee8f2; padding-top:18px; font-size:12px; line-height:18px; color:#a09ca8;">
                        Este correo fue enviado automáticamente por ${safeAppName}. No respondas a este mensaje.
                      </div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </body>
      </html>
    `,
  });

  return { delivered: true };
};
