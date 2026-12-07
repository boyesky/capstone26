import { TOKEN_SECRET } from '../config.js';
import { DomainError } from '../domain/errors.js';
import { verifyToken } from '../lib/token.js';

export function extractBearerToken(request) {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export function requireUser(request, { secret = TOKEN_SECRET, nowSeconds } = {}) {
  const token = extractBearerToken(request);
  if (!token) {
    throw new DomainError('UNAUTHENTICATED', 'Authentication required');
  }
  const claims = verifyToken(token, { secret, nowSeconds });
  if (!claims.sub || !claims.role) {
    throw new DomainError('UNAUTHENTICATED', 'Invalid authentication token');
  }
  return {
    id: claims.sub,
    email: claims.email,
    role: claims.role,
  };
}

export function requireRole(user, ...allowedRoles) {
  if (!user || !allowedRoles.includes(user.role)) {
    throw new DomainError('FORBIDDEN', 'You do not have permission to perform this action');
  }
  return user;
}
