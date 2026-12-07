import { createHmac, timingSafeEqual } from 'node:crypto';
import { TOKEN_SECRET, TOKEN_TTL_SECONDS } from '../config.js';
import { DomainError } from '../domain/errors.js';

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecodeJson(segment) {
  try {
    const text = Buffer.from(segment, 'base64url').toString('utf8');
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function signInput(signingInput, secret) {
  return createHmac('sha256', secret).update(signingInput).digest('base64url');
}

export function signToken(
  payload,
  {
    secret = TOKEN_SECRET,
    ttlSeconds = TOKEN_TTL_SECONDS,
    nowSeconds = Math.floor(Date.now() / 1000),
  } = {},
) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: nowSeconds,
      exp: nowSeconds + ttlSeconds,
    }),
  );
  const signingInput = `${header}.${body}`;
  const signature = signInput(signingInput, secret);
  return `${signingInput}.${signature}`;
}

export function verifyToken(
  token,
  { secret = TOKEN_SECRET, nowSeconds = Math.floor(Date.now() / 1000) } = {},
) {
  if (typeof token !== 'string') {
    throw new DomainError('UNAUTHENTICATED', 'Authentication token is required');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new DomainError('UNAUTHENTICATED', 'Invalid authentication token');
  }

  const [headerSegment, payloadSegment, signatureSegment] = parts;
  const header = base64UrlDecodeJson(headerSegment);
  if (!header || header.alg !== 'HS256') {
    throw new DomainError('UNAUTHENTICATED', 'Invalid authentication token');
  }

  const expectedSig = Buffer.from(signInput(`${headerSegment}.${payloadSegment}`, secret), 'utf8');
  const actualSig = Buffer.from(signatureSegment, 'utf8');
  if (expectedSig.length !== actualSig.length || !timingSafeEqual(expectedSig, actualSig)) {
    throw new DomainError('UNAUTHENTICATED', 'Invalid authentication token');
  }

  const payload = base64UrlDecodeJson(payloadSegment);
  if (!payload || typeof payload.exp !== 'number') {
    throw new DomainError('UNAUTHENTICATED', 'Invalid authentication token');
  }

  if (nowSeconds >= payload.exp) {
    throw new DomainError('UNAUTHENTICATED', 'Authentication token has expired');
  }

  return payload;
}
