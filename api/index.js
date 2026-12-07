import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createTicketingServer } from '../src/server.js';

// Vercel serverless entry point.
//
// Vercel does not run `npm start` and does not listen on a port for you:
// it invokes a function with (request, response). This adapter therefore
// builds the same ticketing server once per warm instance and hands each
// request to it. Static files in public/ are served by Vercel directly;
// vercel.json rewrites everything else (all /api/* routes and extensionless
// pages) to this function.
//
// Environment: TOKEN_SECRET and TICKET_TOKEN_SECRET must be set in the
// Vercel project settings (your local .env file is git-ignored and is NOT
// deployed). Without them the server correctly refuses to initialise.
//
// Persistence caveat: the function filesystem is read-only except /tmp, so
// on Vercel the SQLite file lives in /tmp/ticketing.db. That survives while
// the instance is warm, but can vanish on cold starts and can differ
// between concurrent instances. Fine for a demo; for real data use the
// long-running deployment in docs/hosting.md (or an external database).

let cachedServer = null;

function createRepository() {
  try {
    const path = process.env.VERCEL
      ? '/tmp/ticketing.db'
      : process.env.DATABASE_PATH || ':memory:';
    return createSqliteRepository({ path });
  } catch (error) {
    // node:sqlite unavailable in this runtime: degrade to memory rather
    // than failing every invocation (data lasts one warm instance only).
    console.warn('Falling back to the in-memory repository:', error);
    return createMemoryRepository();
  }
}

function getServer() {
  if (!cachedServer) {
    cachedServer = createTicketingServer({ repository: createRepository() });
  }
  return cachedServer;
}

export default function handler(request, response) {
  getServer().emit('request', request, response);
}

// Close the cached server/repository (graceful shutdown and tests).
export function closeTicketingServer() {
  if (cachedServer) {
    cachedServer.repository?.close?.();
    cachedServer = null;
  }
}
