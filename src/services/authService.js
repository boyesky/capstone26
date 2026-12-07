import { TOKEN_SECRET, TOKEN_TTL_SECONDS } from '../config.js';
import { DomainError } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { signToken } from '../lib/token.js';

const ALLOWED_ROLES = new Set(['attendee', 'organizer', 'staff']);
const DUMMY_PASSWORD_HASH =
  '00000000000000000000000000000000:' + '0'.repeat(128);

function requireEmail(email) {
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw new DomainError('VALIDATION', 'A valid email is required');
  }
  return email.trim().toLowerCase();
}

function sanitizeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

export function createAuthService({
  repository,
  tokenSecret = TOKEN_SECRET,
  tokenTtlSeconds = TOKEN_TTL_SECONDS,
}) {
  function issueToken(user) {
    return signToken(
      { sub: user.id, email: user.email, role: user.role },
      { secret: tokenSecret, ttlSeconds: tokenTtlSeconds },
    );
  }

  return {
    async signup({ name = '', email, password, role = 'attendee' }) {
      const normalizedEmail = requireEmail(email);
      if (typeof password !== 'string' || password.length < 8) {
        throw new DomainError('VALIDATION', 'Password must be at least 8 characters');
      }
      if (!ALLOWED_ROLES.has(role)) {
        throw new DomainError('VALIDATION', 'role must be attendee, organizer, or staff');
      }

      const existing = await repository.findUserByEmail(normalizedEmail);
      if (existing) {
        throw new DomainError('EMAIL_TAKEN', 'An account with this email already exists');
      }

      const passwordHash = await hashPassword(password);
      const user = await repository.createUser({
        id: newId(),
        name: typeof name === 'string' ? name.trim() : '',
        email: normalizedEmail,
        passwordHash,
        role,
      });

      return {
        user: sanitizeUser(user),
        token: issueToken(user),
      };
    },

    async login({ email, password }) {
      if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
        throw new DomainError('INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const normalizedEmail = email.trim().toLowerCase();
      const user = await repository.findUserByEmail(normalizedEmail);
      const hashToCheck = user?.passwordHash || DUMMY_PASSWORD_HASH;
      const matches = await verifyPassword(password, hashToCheck);

      if (!user || !user.passwordHash || !matches) {
        throw new DomainError('INVALID_CREDENTIALS', 'Invalid email or password');
      }

      return {
        user: sanitizeUser(user),
        token: issueToken(user),
      };
    },

    async getMe(userId) {
      const user = await repository.findUserById(userId);
      if (!user) {
        throw new DomainError('UNAUTHENTICATED', 'User not found');
      }
      return { user: sanitizeUser(user) };
    },
  };
}
