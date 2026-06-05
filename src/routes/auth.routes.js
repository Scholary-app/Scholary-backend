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

function hashPasswordResetToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function buildPasswordResetUrl(token) {
  const resetBaseUrl = process.env.PASSWORD_RESET_REDIRECT_URL || 'scholary://reset-password';
  const separator = resetBaseUrl.includes('?') ? '&' : '?';
  return `${resetBaseUrl}${separator}token=${encodeURIComponent(token)}`;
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
