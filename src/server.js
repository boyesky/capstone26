import { pathToFileURL } from 'node:url';
import { createAppServer } from './http/app.js';
import { Router } from './http/router.js';
import { registerApiRoutes } from './http/routes.js';
import { createMockPaymentGateway } from './lib/mockPaymentGateway.js';
import { createSqliteRepository } from './repositories/sqlite.js';
import { registerAuthRoutes } from './routes/auth.js';
import { createAuthService } from './services/authService.js';
import { createBookingService } from './services/bookingService.js';
import { createEventService } from './services/eventService.js';
import { DATABASE_PATH, PORT, TOKEN_SECRET, TOKEN_TTL_SECONDS } from './config.js';

export function createTicketingServer({
  repository = createSqliteRepository(),
  paymentGateway = createMockPaymentGateway(),
  tokenSecret = TOKEN_SECRET,
  tokenTtlSeconds = TOKEN_TTL_SECONDS,
} = {}) {
  const authService = createAuthService({ repository, tokenSecret, tokenTtlSeconds });
  const eventService = createEventService({ repository });
  const bookingService = createBookingService({ repository, paymentGateway });
  const router = new Router();
  registerAuthRoutes(router, { authService, tokenSecret });
  registerApiRoutes(router, { eventService, bookingService, tokenSecret });
  return createAppServer({ router });
}

export function startServer(port = PORT, databasePath = DATABASE_PATH) {
  const repository = createSqliteRepository({ path: databasePath });
  const server = createTicketingServer({ repository });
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
