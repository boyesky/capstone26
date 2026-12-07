import { createHash, timingSafeEqual } from 'node:crypto';
import { STAFF_CREATION_SECRET, TOKEN_SECRET, TOKEN_TTL_SECONDS } from '../config.js';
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

function secretMatches(candidate, configured) {
  if (typeof candidate !== 'string' || typeof configured !== 'string' || !configured) return false;
  const a = createHash('sha256').update(candidate).digest();
  const b = createHash('sha256').update(configured).digest();
  return timingSafeEqual(a, b);
}

export function createAuthService({
  repository,
  tokenSecret = TOKEN_SECRET,
  tokenTtlSeconds = TOKEN_TTL_SECONDS,
  staffSignupSecret = STAFF_CREATION_SECRET,
}) {
  // Staff accounts are privileged (door check-in), so public signup must not
  // be able to mint them freely:
  //   - STAFF_CREATION_SECRET configured  -> signup as staff must present it
  //     (timing-safe compare), even for the very first staff account.
  //   - Not configured                    -> exactly one bootstrap staff
  //     account may be created while none exists (local/demo flow), then
  //     staff signup closes.
  async function assertStaffSignupAllowed(staffSecret) {
    if (staffSignupSecret) {
      if (!secretMatches(staffSecret, staffSignupSecret)) {
        throw new DomainError(
          'FORBIDDEN',
          'Staff accounts can only be created with the staff creation secret',
        );
      }
      return;
    }
    const hasStaff =
      typeof repository.hasUserWithRole === 'function'
        ? await repository.hasUserWithRole('staff')
        : true; // unknown repository: fail closed
    if (hasStaff) {
      throw new DomainError(
        'FORBIDDEN',
        'A staff account already exists. Set STAFF_CREATION_SECRET to create more staff accounts',
      );
    }
  }
  function issueToken(user) {
    return signToken(
      { sub: user.id, email: user.email, role: user.role },
      { secret: tokenSecret, ttlSeconds: tokenTtlSeconds },
    );
  }

  return {
    async signup({ name = '', email, password, role = 'attendee', staffSecret }) {
      const normalizedEmail = requireEmail(email);
      if (typeof password !== 'string' || password.length < 8) {
        throw new DomainError('VALIDATION', 'Password must be at least 8 characters');
      }
      if (!ALLOWED_ROLES.has(role)) {
        throw new DomainError('VALIDATION', 'role must be attendee, organizer, or staff');
      }
      if (role === 'staff') {
        await assertStaffSignupAllowed(staffSecret);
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
