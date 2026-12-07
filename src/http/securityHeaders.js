// Security headers applied to every response (JSON, errors and static files).
//
// Content-Security-Policy: this app ships only its own scripts/styles, so
// `default-src 'self'` plus an explicit `script-src 'self'` means inline
// scripts and third-party script origins are refused by the browser. There
// must be no <script> blocks or inline event handlers in public/ pages —
// behaviour lives in external ES modules under /js/.

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

export const SECURITY_HEADERS = Object.freeze({
  'content-security-policy': CONTENT_SECURITY_POLICY,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  // Browsers only honour HSTS over HTTPS, so sending it always is safe for
  // local http development and takes effect as soon as TLS is in front.
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
});

export function applySecurityHeaders(response) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    response.setHeader(name, value);
  }
  return response;
}

export function withSecurityHeaders(headers = {}) {
  return { ...SECURITY_HEADERS, ...headers };
}
