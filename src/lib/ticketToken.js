import { createHmac, timingSafeEqual } from 'node:crypto';
import { DomainError } from '../domain/errors.js';

// Signed ticket tokens for QR codes (S14/S15).
//
// Format: base64url(header) "." base64url(payload) "." base64url(signature)
//   header  = {"alg":"HS256","typ":"TKT"}
//   payload = {"ref": booking reference, "iat": issued-at (seconds)}
//   signature = HMAC-SHA256(signing input, secret)
//
// The payload deliberately carries ONLY the booking reference and the
// issued-at time — never a name, email, or any other personal data, because
// anyone holding the QR code can read the payload. Signing proves the code
// was issued by this server; it does not hide its contents.
//
// The secret is a DIFFERENT secret from the login tokens and must come from
// the caller (in production: the TICKET_TOKEN_SECRET environment variable).
// There is intentionally no default value in this module.

const HEADER = { alg: 'HS256', typ: 'TKT' };
const BASE64URL_SEGMENT = /^[A-Za-z0-9_-]+$/;

function requireSecret(secret) {
  if (typeof secret !== 'string' || !secret) {
    throw new DomainError(
      'TICKET_SECRET_NOT_CONFIGURED',
      'TICKET_TOKEN_SECRET is not configured; ticket codes cannot be issued or verified',
    );
  }
  return secret;
}

function invalidTicket(message = 'Invalid ticket code') {
  return new DomainError('INVALID_TICKET', message);
}

function base64UrlEncode(text) {
  return Buffer.from(text, 'utf8').toString('base64url');
}

function sign(signingInput, secret) {
  return createHmac('sha256', secret).update(signingInput, 'utf8').digest();
}

// Accepts a booking reference string, or an object with ref/reference/
// bookingReference. Options: { secret, iatSeconds|issuedAt|nowSeconds }.
export function signTicketToken(referenceOrPayload, { secret, iatSeconds, issuedAt, nowSeconds } = {}) {
  requireSecret(secret);

  let ref;
  let iat = iatSeconds ?? issuedAt ?? nowSeconds;
  if (typeof referenceOrPayload === 'string') {
    ref = referenceOrPayload;
  } else if (referenceOrPayload && typeof referenceOrPayload === 'object') {
    ref =
      referenceOrPayload.ref ??
      referenceOrPayload.reference ??
      referenceOrPayload.bookingReference;
    iat = iat ?? referenceOrPayload.iat;
  }
  if (typeof ref !== 'string' || !ref.trim()) {
    throw invalidTicket('A booking reference is required to issue a ticket code');
  }
  if (iat === undefined || iat === null) iat = Math.floor(Date.now() / 1000);
  const iatValue = typeof iat === 'number' ? iat : Math.floor(new Date(iat).getTime() / 1000);
  if (!Number.isFinite(iatValue)) throw invalidTicket('Invalid issued-at time for ticket code');

  const headerSegment = base64UrlEncode(JSON.stringify(HEADER));
  const payloadSegment = base64UrlEncode(JSON.stringify({ ref: ref.trim(), iat: Math.floor(iatValue) }));
  const signingInput = `${headerSegment}.${payloadSegment}`;
  const signature = sign(signingInput, secret).toString('base64url');
  return `${signingInput}.${signature}`;
}

export function verifyTicketToken(token, { secret } = {}) {
  requireSecret(secret);
  if (typeof token !== 'string' || !token.trim()) throw invalidTicket();
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts.some((part) => !BASE64URL_SEGMENT.test(part))) {
    throw invalidTicket();
  }
  const [headerSegment, payloadSegment, signatureSegment] = parts;

  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(headerSegment, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf8'));
  } catch {
    throw invalidTicket();
  }
  if (!header || header.alg !== 'HS256' || header.typ !== 'TKT') throw invalidTicket();
  if (
    !payload ||
    typeof payload !== 'object' ||
    typeof payload.ref !== 'string' ||
    !payload.ref ||
    typeof payload.iat !== 'number' ||
    !Number.isFinite(payload.iat)
  ) {
    throw invalidTicket();
  }

  // Constant-time comparison of the raw HMAC bytes.
  const expected = sign(`${headerSegment}.${payloadSegment}`, secret);
  const actual = Buffer.from(signatureSegment, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw invalidTicket();
  }
  // Canonical-encoding check: a 32-byte HMAC encodes to 43 base64url chars
  // whose last char carries 2 unused bits. Without this check, flipping
  // only those padding bits would produce a "different" code that still
  // verifies — the signature must be given in its one canonical encoding.
  if (actual.toString('base64url') !== signatureSegment) {
    throw invalidTicket();
  }

  return {
    ref: payload.ref,
    reference: payload.ref,
    bookingReference: payload.ref,
    iat: payload.iat,
  };
}

export const createTicketToken = signTicketToken;
export const signTicket = signTicketToken;
export const verifyTicket = verifyTicketToken;
