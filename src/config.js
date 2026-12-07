import { fileURLToPath } from 'node:url';

const portValue = process.env.PORT;
export const PORT = portValue === undefined || portValue === '' ? 3000 : Number(portValue);

if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  throw new RangeError('PORT must be an integer between 0 and 65535');
}

const DEFAULT_DATABASE_PATH = fileURLToPath(new URL('../data/ticketing.db', import.meta.url));
export const DATABASE_PATH = process.env.DATABASE_PATH || DEFAULT_DATABASE_PATH;

// No default: the server refuses to start without a real TOKEN_SECRET
// (see createTicketingServer/startServer in src/server.js).
export const TOKEN_SECRET = process.env.TOKEN_SECRET || undefined;
export const TOKEN_TTL_SECONDS = 60 * 60 * 24;

// Optional (recommended in production): when set, creating a STAFF account
// at signup requires this secret. When unset, only the FIRST staff account
// may be created via signup (bootstrap), after which staff signup is closed.
// See docs/hosting.md.
export const STAFF_CREATION_SECRET = process.env.STAFF_CREATION_SECRET || undefined;

// Only set TRUST_PROXY=true when the app sits behind a proxy you control
// that strips/sets X-Forwarded-For; otherwise clients can spoof their IP
// to dodge rate limits. See src/lib/rateLimit.js and docs/hosting.md.
export const TRUST_PROXY = ['1', 'true', 'yes'].includes(
  String(process.env.TRUST_PROXY || '').trim().toLowerCase(),
);

// Build 9: the ticket-token (QR) secret is SEPARATE from the login secret and
// intentionally has NO default in code. Production must set
// TICKET_TOKEN_SECRET in the environment (see .env.example); without it,
// ticket codes cannot be issued or verified.
export const TICKET_TOKEN_SECRET = process.env.TICKET_TOKEN_SECRET || undefined;

// Build 8 timing rules. The 10-minute hold matches the checkout countdown
// the UI already showed in Build 6. Both can be overridden per service.
export const HOLD_DURATION_MS = 10 * 60 * 1000;
export const OFFER_DURATION_MS = 10 * 60 * 1000;
export const MAINTENANCE_INTERVAL_MS = 60 * 1000;
