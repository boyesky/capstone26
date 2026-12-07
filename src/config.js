import { fileURLToPath } from 'node:url';

const portValue = process.env.PORT;
export const PORT = portValue === undefined || portValue === '' ? 3000 : Number(portValue);

if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  throw new RangeError('PORT must be an integer between 0 and 65535');
}

const DEFAULT_DATABASE_PATH = fileURLToPath(new URL('../data/ticketing.db', import.meta.url));
export const DATABASE_PATH = process.env.DATABASE_PATH || DEFAULT_DATABASE_PATH;

export const TOKEN_SECRET = process.env.TOKEN_SECRET || 'dev-insecure-secret-set-TOKEN_SECRET';
export const TOKEN_TTL_SECONDS = 60 * 60 * 24;

// Build 8 timing rules. The 10-minute hold matches the checkout countdown
// the UI already showed in Build 6. Both can be overridden per service.
export const HOLD_DURATION_MS = 10 * 60 * 1000;
export const OFFER_DURATION_MS = 10 * 60 * 1000;
export const MAINTENANCE_INTERVAL_MS = 60 * 1000;
