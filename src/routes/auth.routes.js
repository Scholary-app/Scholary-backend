import express from 'express';
import passport from '../config/passport.js';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import prisma from '../config/prisma.js';
import { authenticateToken } from '../middlewares/auth.middleware.js';
import { sendPasswordResetEmail } from '../services/email.service.js';

const router = express.Router();
const GOOGLE_OAUTH_PASSWORD = 'GOOGLE_OAUTH';
const PASSWORD_RESET_EXPIRES_MINUTES = 30;
const DEFAULT_PASSWORD_RESET_DEEP_LINK = 'scholary:///reset-password';

function hashPasswordResetToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function buildPasswordResetUrl(token) {
  const publicBaseUrl = process.env.PASSWORD_RESET_PUBLIC_URL || process.env.BACKEND_PUBLIC_URL;

  if (publicBaseUrl) {
    const normalizedBaseUrl = publicBaseUrl.replace(/\/$/, '');
    return `${normalizedBaseUrl}/api/auth/reset-password/redirect?token=${encodeURIComponent(token)}`;
  }

  const appDeepLink = normalizePasswordResetDeepLinkBase(process.env.PASSWORD_RESET_REDIRECT_URL);
  const separator = appDeepLink.includes('?') ? '&' : '?';
  return `${appDeepLink}${separator}token=${encodeURIComponent(token)}`;
}

function buildPasswordResetDeepLink(token) {
  const appDeepLink = normalizePasswordResetDeepLinkBase(process.env.PASSWORD_RESET_REDIRECT_URL);
  const separator = appDeepLink.includes('?') ? '&' : '?';
  return `${appDeepLink}${separator}token=${encodeURIComponent(token)}`;
}

function normalizePasswordResetDeepLinkBase(rawDeepLink) {
  const deepLink = rawDeepLink || DEFAULT_PASSWORD_RESET_DEEP_LINK;

  if (deepLink === 'scholary://reset-password') {
    return DEFAULT_PASSWORD_RESET_DEEP_LINK;
  }

  return deepLink;
}

function signAuthToken(user) {
  return jwt.sign(
    { userId: user.id, email: user.email },
    process.env.JWT_SECRET || 'mi_secreto_super_seguro_scholary_2026',
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

function sanitizeUser(user) {
  const hasPassword = Boolean(user.passwordHash && user.passwordHash !== GOOGLE_OAUTH_PASSWORD);
  const classroomConnected = Boolean(user.googleAccessToken);

  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    avatarUrl: user.avatarUrl,
    lateToleranceMinutes: user.lateToleranceMinutes,
    applyThreeStrikesRule: user.applyThreeStrikesRule,
    hasPassword,
    hasGoogle: classroomConnected,
    classroomConnected,
  };
}

function parseOAuthState(rawState) {
  try {
    if (!rawState || typeof rawState !== 'string') {
      return { client: 'web', redirectUri: '', mode: 'login', linkToken: '' };
    }

    const decoded = Buffer.from(rawState, 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded);

    return {
      client: parsed.client === 'mobile' ? 'mobile' : 'web',
      redirectUri: typeof parsed.redirectUri === 'string' ? parsed.redirectUri : '',
      mode: parsed.mode === 'link' ? 'link' : 'login',
      linkToken: typeof parsed.linkToken === 'string' ? parsed.linkToken : '',
    };
  } catch {
    return { client: rawState === 'mobile' ? 'mobile' : 'web', redirectUri: '', mode: 'login', linkToken: '' };
  }
}

router.post('/register', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const fullName = String(req.body.fullName || req.body.name || '').trim();
    const password = String(req.body.password || '');

    if (!email || !fullName || !password) {
      return res.status(400).json({ success: false, error: 'Nombre, correo y contraseña son requeridos' });
    }

    if (password.length < 8) {
      return res.status(400).json({ success: false, error: 'La contraseña debe tener al menos 8 caracteres' });
    }

    const existingUser = await prisma.user.findUnique({ where: { email } });
    const passwordHash = await bcrypt.hash(password, 12);

    if (existingUser) {
      if (existingUser.passwordHash && existingUser.passwordHash !== GOOGLE_OAUTH_PASSWORD) {
        return res.status(409).json({ success: false, error: 'Ya existe una cuenta con este correo' });
      }

      const updatedUser = await prisma.user.update({
        where: { id: existingUser.id },
        data: {
          fullName,
          passwordHash,
          lastLogin: new Date(),
        },
      });

      const token = signAuthToken(updatedUser);
      return res.status(200).json({ success: true, token, user: sanitizeUser(updatedUser) });
    }

    const user = await prisma.user.create({
      data: {
        email,
        fullName,
        passwordHash,
        lastLogin: new Date(),
      },
    });

    const token = signAuthToken(user);
    res.status(201).json({ success: true, token, user: sanitizeUser(user) });
  } catch (error) {
    next(error);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!email || !password) {
      return res.status(400).json({ success: false, error: 'Correo y contraseña son requeridos' });
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.passwordHash || user.passwordHash === GOOGLE_OAUTH_PASSWORD) {
      return res.status(401).json({
        success: false,
        error: 'No existe una contraseña para esta cuenta. Inicia sesión con Google o crea una contraseña.',
      });
    }

    const validPassword = await bcrypt.compare(password, user.passwordHash);
    if (!validPassword) {
      return res.status(401).json({ success: false, error: 'Correo o contraseña incorrectos' });
    }

    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() },
    });

    const token = signAuthToken(updatedUser);
    res.json({ success: true, token, user: sanitizeUser(updatedUser) });
  } catch (error) {
    next(error);
  }
});

router.post('/forgot-password', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();

    if (!email) {
      return res.status(400).json({ success: false, error: 'Correo requerido' });
    }

    const genericResponse = {
      success: true,
      message: 'Si existe una cuenta con ese correo, enviaremos instrucciones para recuperar la contraseña.',
    };

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.passwordHash || user.passwordHash === GOOGLE_OAUTH_PASSWORD) {
      return res.json(genericResponse);
    }

    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashPasswordResetToken(token);
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_EXPIRES_MINUTES * 60 * 1000);

    await prisma.$transaction([
      prisma.passwordResetToken.updateMany({
        where: {
          userId: user.id,
          usedAt: null,
        },
        data: { usedAt: new Date() },
      }),
      prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
      }),
    ]);

    await sendPasswordResetEmail({
      to: user.email,
      fullName: user.fullName,
      resetUrl: buildPasswordResetUrl(token),
    });

    res.json(genericResponse);
  } catch (error) {
    next(error);
  }
});

router.get('/reset-password/redirect', (req, res) => {
  const token = String(req.query.token || '').trim();

  if (!token) {
    return res.status(400).send('Enlace de recuperación inválido.');
  }

  const deepLink = buildPasswordResetDeepLink(token);
  const safeDeepLink = deepLink
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Scholary | Recuperar contraseña</title>
    <style>
      body {
        margin: 0;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        background: #f8f8f8;
        color: #333333;
      }
      main {
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
      }
      section {
        width: 100%;
        max-width: 420px;
        background: #ffffff;
        border-radius: 18px;
        padding: 28px;
        box-shadow: 0 18px 50px rgba(24, 24, 27, 0.08);
        text-align: center;
      }
      .logo {
        width: 72px;
        height: 72px;
        border-radius: 22px;
        margin: 0 auto 16px;
        background: linear-gradient(135deg, #9b5fb7, #c97ba4);
        color: #ffffff;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 34px;
        font-weight: 800;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 24px;
      }
      p {
        margin: 0 0 22px;
        color: #666666;
        line-height: 1.5;
      }
      a {
        display: inline-block;
        background: #9b5fb7;
        color: #ffffff;
        text-decoration: none;
        padding: 13px 18px;
        border-radius: 10px;
        font-weight: 700;
      }
      small {
        display: block;
        margin-top: 18px;
        color: #999999;
        line-height: 1.4;
      }
    </style>
  </head>
  <body>
    <main>
      <section>
        <div class="logo">S</div>
        <h1>Abriendo Scholary</h1>
        <p>Si la app no se abre automáticamente, toca el botón para continuar con la recuperación.</p>
        <a href="${safeDeepLink}">Abrir Scholary</a>
        <small>Este enlace solo funciona si tienes la app instalada.</small>
      </section>
    </main>
    <script>
      window.location.href = "${safeDeepLink}";
    </script>
  </body>
</html>`);
});

router.post('/reset-password', async (req, res, next) => {
  try {
    const token = String(req.body.token || '').trim();
    const password = String(req.body.password || '');

    if (!token || !password) {
      return res.status(400).json({ success: false, error: 'Token y contraseña son requeridos' });
    }

    if (password.length < 8) {
      return res.status(400).json({ success: false, error: 'La contraseña debe tener al menos 8 caracteres' });
    }

    const tokenHash = hashPasswordResetToken(token);
    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!resetToken || resetToken.usedAt || resetToken.expiresAt <= new Date()) {
      return res.status(400).json({
        success: false,
        error: 'El enlace de recuperación es inválido o expiró',
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: resetToken.userId },
        data: {
          passwordHash,
          lastLogin: null,
        },
      }),
      prisma.passwordResetToken.updateMany({
        where: {
          userId: resetToken.userId,
          usedAt: null,
        },
        data: { usedAt: new Date() },
      }),
    ]);

    res.json({
      success: true,
      message: 'Contraseña actualizada correctamente',
    });
  } catch (error) {
    next(error);
  }
});

// Iniciar autenticación con Google
router.get('/google', (req, res, next) => {
  const isMobile = req.query.mobile === 'true';
  const mode = req.query.mode === 'link' ? 'link' : 'login';
  const statePayload = {
    client: isMobile ? 'mobile' : 'web',
    redirectUri: isMobile && typeof req.query.redirect_uri === 'string' ? req.query.redirect_uri : '',
    mode,
    linkToken: mode === 'link' && typeof req.query.token === 'string' ? req.query.token : '',
  };
  const state = Buffer.from(JSON.stringify(statePayload)).toString('base64url');
  
  passport.authenticate('google', { 
    scope: [
      'profile',
      'email',
      'https://www.googleapis.com/auth/classroom.courses.readonly',
      'https://www.googleapis.com/auth/classroom.rosters.readonly',
      'https://www.googleapis.com/auth/classroom.profile.emails',
      'https://www.googleapis.com/auth/classroom.profile.photos',
    ],
    state,
    accessType: 'offline',
    prompt: 'consent',
  })(req, res, next);
});

// Callback de Google
router.get('/google/callback',
  passport.authenticate('google', { 
    failureRedirect: '/login',
    session: false 
  }),
  async (req, res, next) => {
    try {
      const state = parseOAuthState(req.query.state);
      const isMobile = state.client === 'mobile';
      let authUser = req.user;

      if (state.mode === 'link') {
        if (!state.linkToken) {
          throw new Error('No se recibió token para vincular Google Classroom');
        }

        const decoded = jwt.verify(
          state.linkToken,
          process.env.JWT_SECRET || 'mi_secreto_super_seguro_scholary_2026'
        );

        const currentUser = await prisma.user.findUnique({ where: { id: decoded.userId } });
        if (!currentUser) {
          throw new Error('Usuario no encontrado para vincular Google Classroom');
        }

        if (currentUser.email.toLowerCase() !== req.user.email.toLowerCase()) {
          throw new Error('La cuenta de Google debe usar el mismo correo que tu cuenta de Scholary');
        }

        authUser = currentUser;
      }

      const token = signAuthToken(authUser);
      
      if (isMobile) {
        const redirectBase = state.redirectUri || 'scholary://auth-callback';
        const separator = redirectBase.includes('?') ? '&' : '?';
        res.redirect(`${redirectBase}${separator}token=${encodeURIComponent(token)}&mode=${encodeURIComponent(state.mode)}`);
      } else {
        const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:8081';
        res.redirect(`${frontendUrl}/auth-success?token=${token}&mode=${encodeURIComponent(state.mode)}`);
      }
    } catch (error) {
      const state = parseOAuthState(req.query.state);
      if (state.client === 'mobile') {
        const redirectBase = state.redirectUri || 'scholary://auth-callback';
        const separator = redirectBase.includes('?') ? '&' : '?';
        return res.redirect(`${redirectBase}${separator}error=${encodeURIComponent(error.message || 'No se pudo completar Google OAuth')}&mode=${encodeURIComponent(state.mode)}`);
      }
      next(error);
    }
  }
);

// Obtener perfil del usuario actual
router.get('/me', authenticateToken, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        fullName: true,
        avatarUrl: true,
        lateToleranceMinutes: true,
        applyThreeStrikesRule: true,
        googleAccessToken: true,
      }
    });
    
    if (!user) return res.status(404).json({ success: false, error: 'Usuario no encontrado' });
    
    res.json({ success: true, user: sanitizeUser(user) });
  } catch (error) {
    next(error);
  }
});

// 4. Logout
router.post('/logout', (req, res) => {
  res.json({ success: true, message: 'Logout exitoso' });
});

export default router;
