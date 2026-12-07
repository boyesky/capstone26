import { pathToFileURL } from 'node:url';
import { createMaintenanceJob } from './jobs/maintenance.js';
import { createAppServer } from './http/app.js';
import { Router } from './http/router.js';
import { registerApiRoutes } from './http/routes.js';
import { createMockPaymentGateway } from './lib/mockPaymentGateway.js';
import { createSqliteRepository } from './repositories/sqlite.js';
import { registerAuthRoutes } from './routes/auth.js';
import { createAuthService } from './services/authService.js';
import { createBookingService } from './services/bookingService.js';
import { createCheckinService } from './services/checkinService.js';
import { createEventService } from './services/eventService.js';
import { createSeatService } from './services/seatService.js';
import { createWaitlistService } from './services/waitlistService.js';
import {
  DATABASE_PATH,
  HOLD_DURATION_MS,
  MAINTENANCE_INTERVAL_MS,
  OFFER_DURATION_MS,
  PORT,
  STAFF_CREATION_SECRET,
  TICKET_TOKEN_SECRET,
  TOKEN_SECRET,
  TOKEN_TTL_SECONDS,
} from './config.js';

function requireTokenSecret(tokenSecret) {
  if (!tokenSecret) {
    throw new Error(
      'TOKEN_SECRET is required: set a long random TOKEN_SECRET environment variable (see .env.example / docs/hosting.md) — there is intentionally no default',
    );
  }
  return tokenSecret;
}

export function createTicketingServer({
  repository = createSqliteRepository(),
  paymentGateway = createMockPaymentGateway(),
  tokenSecret = TOKEN_SECRET,
  tokenTtlSeconds = TOKEN_TTL_SECONDS,
  clock,
  holdDurationMs = HOLD_DURATION_MS,
  offerDurationMs = OFFER_DURATION_MS,
  maintenanceIntervalMs,
  ticketTokenSecret = TICKET_TOKEN_SECRET,
  loginRateLimiter,
  checkinRateLimiter,
  staffSignupSecret = STAFF_CREATION_SECRET,
} = {}) {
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

  if (maintenanceIntervalMs) {
    maintenanceJob.start(maintenanceIntervalMs);
    server.on('close', () => maintenanceJob.stop());
  }

  return server;
}

export function startServer(port = PORT, databasePath = DATABASE_PATH, options = {}) {
  // Production entry point (npm start): refuse to boot on a misconfigured
  // host instead of serving with insecure/missing secrets.
  requireTokenSecret(options.tokenSecret ?? TOKEN_SECRET);
  if (!(options.ticketTokenSecret ?? TICKET_TOKEN_SECRET)) {
    throw new Error(
      'TICKET_TOKEN_SECRET is required: set a long random TICKET_TOKEN_SECRET environment variable (see .env.example / docs/hosting.md) — there is intentionally no default',
    );
  }
  if (databasePath === ':memory:') {
    console.warn(
      'WARNING: DATABASE_PATH is :memory: — all data will be lost when the process exits. Point DATABASE_PATH at a persistent file for hosting.',
    );
  }
  const repository = createSqliteRepository({ path: databasePath });
  const server = createTicketingServer({
    repository,
    maintenanceIntervalMs: options.maintenanceIntervalMs ?? MAINTENANCE_INTERVAL_MS,
    ...options,
  });
  server.on('close', () => repository.close());
  server.listen(port, () => {
    console.log(`Event ticketing server listening on port ${port}`);
    console.log(`Data is stored in ${databasePath}`);
  });

  const shutDown = () => server.close(() => process.exit(0));
  process.once('SIGINT', shutDown);
  process.once('SIGTERM', shutDown);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}
