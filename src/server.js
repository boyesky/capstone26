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
import { createEventService } from './services/eventService.js';
import { createSeatService } from './services/seatService.js';
import { createWaitlistService } from './services/waitlistService.js';
import {
  DATABASE_PATH,
  HOLD_DURATION_MS,
  MAINTENANCE_INTERVAL_MS,
  OFFER_DURATION_MS,
  PORT,
  TOKEN_SECRET,
  TOKEN_TTL_SECONDS,
} from './config.js';

export function createTicketingServer({
  repository = createSqliteRepository(),
  paymentGateway = createMockPaymentGateway(),
  tokenSecret = TOKEN_SECRET,
  tokenTtlSeconds = TOKEN_TTL_SECONDS,
  clock,
  holdDurationMs = HOLD_DURATION_MS,
  offerDurationMs = OFFER_DURATION_MS,
  maintenanceIntervalMs,
} = {}) {
  const authService = createAuthService({ repository, tokenSecret, tokenTtlSeconds });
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
  });
  const maintenanceJob = createMaintenanceJob({
    repository,
    clock,
    holdDurationMs,
    waitlistService,
    seatService,
  });

  const router = new Router();
  registerAuthRoutes(router, { authService, tokenSecret });
  registerApiRoutes(router, { eventService, bookingService, waitlistService, seatService, tokenSecret });
  const server = createAppServer({ router });

  // Exposed for tests/scripts that want to drive the job or services directly.
  server.bookingService = bookingService;
  server.waitlistService = waitlistService;
  server.seatService = seatService;
  server.maintenanceJob = maintenanceJob;
  server.repository = repository;

  if (maintenanceIntervalMs) {
    maintenanceJob.start(maintenanceIntervalMs);
    server.on('close', () => maintenanceJob.stop());
  }

  return server;
}

export function startServer(port = PORT, databasePath = DATABASE_PATH, options = {}) {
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
