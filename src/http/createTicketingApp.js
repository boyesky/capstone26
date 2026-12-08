import { createMaintenanceJob } from '../jobs/maintenance.js';
import { createMockPaymentGateway } from '../lib/mockPaymentGateway.js';
import { Router } from './router.js';
import { registerApiRoutes } from './routes.js';
import { createAppServer } from './app.js';
import { registerAuthRoutes } from '../routes/auth.js';
import { createAuthService } from '../services/authService.js';
import { createBookingService } from '../services/bookingService.js';
import { createCheckinService } from '../services/checkinService.js';
import { createEventService } from '../services/eventService.js';
import { createSeatService } from '../services/seatService.js';
import { createWaitlistService } from '../services/waitlistService.js';
import {
  HOLD_DURATION_MS,
  OFFER_DURATION_MS,
  STAFF_CREATION_SECRET,
  TICKET_TOKEN_SECRET,
  TOKEN_SECRET,
  TOKEN_TTL_SECONDS,
} from '../config.js';

export function requireTokenSecret(tokenSecret) {
  if (!tokenSecret) {
    throw new Error(
      'TOKEN_SECRET is required: set a long random TOKEN_SECRET environment variable (see .env.example / docs/hosting.md) — there is intentionally no default',
    );
  }
  return tokenSecret;
}

// Shared wiring for both entry points:
//   - src/server.js (long-running `npm start`, SQLite repository)
//   - api/index.js  (Vercel serverless adapter, in-memory repository)
// Keeping repository creation OUT of this module means the Vercel entry
// never imports node:sqlite, so a function runtime without it cannot fail
// at module-load time (see docs/hosting.md "Vercel specifically").
export function createTicketingApp({
  repository,
  paymentGateway = createMockPaymentGateway(),
  tokenSecret = TOKEN_SECRET,
  tokenTtlSeconds = TOKEN_TTL_SECONDS,
  clock,
  holdDurationMs = HOLD_DURATION_MS,
  offerDurationMs = OFFER_DURATION_MS,
  ticketTokenSecret = TICKET_TOKEN_SECRET,
  loginRateLimiter,
  checkinRateLimiter,
  staffSignupSecret = STAFF_CREATION_SECRET,
} = {}) {
  if (!repository) {
    throw new Error('createTicketingApp requires a repository (pass one explicitly)');
  }
  requireTokenSecret(tokenSecret);

  const authService = createAuthService({ repository, tokenSecret, tokenTtlSeconds, staffSignupSecret });
  const eventService = createEventService({ repository });
  const waitlistService = createWaitlistService({
    repository,
    clock,
    holdDurationMs,
    offerDurationMs,
  });
  const seatService = createSeatService({ repository, clock, waitlistService });
  const bookingService = createBookingService({
    repository,
    paymentGateway,
    clock,
    waitlistService,
    seatService,
    holdDurationMs,
    ticketTokenSecret,
  });
  const checkinService = createCheckinService({ repository, clock, ticketTokenSecret });
  const maintenanceJob = createMaintenanceJob({
    repository,
    clock,
    holdDurationMs,
    waitlistService,
    seatService,
  });

  const router = new Router();
  registerAuthRoutes(router, { authService, tokenSecret, loginRateLimiter, clock });
  registerApiRoutes(router, {
    eventService,
    bookingService,
    waitlistService,
    seatService,
    checkinService,
    checkinRateLimiter,
    tokenSecret,
    clock,
  });
  const server = createAppServer({ router });

  // Exposed for tests/scripts that want to drive the job or services directly.
  server.bookingService = bookingService;
  server.waitlistService = waitlistService;
  server.seatService = seatService;
  server.checkinService = checkinService;
  server.maintenanceJob = maintenanceJob;
  server.repository = repository;

  return {
    server,
    repository,
    authService,
    eventService,
    bookingService,
    waitlistService,
    seatService,
    checkinService,
    maintenanceJob,
  };
}
