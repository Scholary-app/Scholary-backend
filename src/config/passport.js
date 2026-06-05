import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import jwt from 'jsonwebtoken';
import prisma from './prisma.js'; // Recuerda siempre el .js al final

function parseOAuthState(rawState) {
  try {
    if (!rawState || typeof rawState !== 'string') {
      return { mode: 'login', linkToken: '' };
    }

    const decoded = Buffer.from(rawState, 'base64url').toString('utf8');
    const parsed = JSON.parse(decoded);

    return {
      mode: parsed.mode === 'link' ? 'link' : 'login',
      linkToken: typeof parsed.linkToken === 'string' ? parsed.linkToken : '',
    };
  } catch {
    return { mode: 'login', linkToken: '' };
  }
}

passport.use(new GoogleStrategy({
    clientID: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackURL: process.env.GOOGLE_CALLBACK_URL,
    passReqToCallback: true
  },
  async (req, accessToken, refreshToken, profile, done) => {
    try {
      const googleEmail = profile.emails[0].value;
      const state = parseOAuthState(req.query.state);

      if (state.mode === 'link') {
        if (!state.linkToken) {
          return done(new Error('No se recibió token para vincular Google Classroom'), null);
        }

        const decoded = jwt.verify(
          state.linkToken,
          process.env.JWT_SECRET || 'mi_secreto_super_seguro_scholary_2026'
        );

        const currentUser = await prisma.user.findUnique({ where: { id: decoded.userId } });
        if (!currentUser) {
          return done(new Error('Usuario no encontrado para vincular Google Classroom'), null);
        }

        if (currentUser.email.toLowerCase() !== googleEmail.toLowerCase()) {
          return done(new Error('La cuenta de Google debe usar el mismo correo que tu cuenta de Scholary'), null);
        }

        const linkedUser = await prisma.user.update({
          where: { id: currentUser.id },
          data: {
            avatarUrl: profile.photos[0]?.value || currentUser.avatarUrl,
            googleAccessToken: accessToken,
            googleRefreshToken: refreshToken || currentUser.googleRefreshToken,
            googleTokenExpiresAt: new Date(Date.now() + 3600 * 1000),
            lastLogin: new Date(),
          },
        });

        return done(null, linkedUser);
      }

      // 1. Buscar si el usuario ya existe por email
      let user = await prisma.user.findUnique({
        where: { email: googleEmail }
      });
      
      // 2. Si no existe, lo creamos
      if (!user) {
        user = await prisma.user.create({
          data: {
            email: googleEmail,
            fullName: profile.displayName,
            avatarUrl: profile.photos[0]?.value,
            passwordHash: 'GOOGLE_OAUTH', // No usa password local
            googleAccessToken: accessToken,
            googleRefreshToken: refreshToken,
            googleTokenExpiresAt: new Date(Date.now() + 3600 * 1000) // Típicamente 1 hora
          }
        });
      } else {
        // Si el usuario ya existe, actualizar tokens
        user = await prisma.user.update({
          where: { id: user.id },
          data: {
            avatarUrl: profile.photos[0]?.value || user.avatarUrl,
            googleAccessToken: accessToken,
            googleRefreshToken: refreshToken || user.googleRefreshToken,
            googleTokenExpiresAt: new Date(Date.now() + 3600 * 1000)
          }
        });
      }
      
      // 3. Actualizamos su último login
      await prisma.user.update({
        where: { id: user.id },
        data: { lastLogin: new Date() }
      });
      
      return done(null, user);
    } catch (error) {
      return done(error, null);
    }
  }
));

// Serialización de la sesión
passport.serializeUser((user, done) => {
  done(null, user.id);
});

passport.deserializeUser(async (id, done) => {
  try {
    const user = await prisma.user.findUnique({ where: { id } });
    done(null, user);
  } catch (error) {
    done(error, null);
  }
});

export default passport;
