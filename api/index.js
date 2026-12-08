import { createTicketingApp } from '../src/http/createTicketingApp.js';
import { createMemoryRepository } from '../src/repositories/memory.js';

// Vercel serverless entry point.
//
// Vercel does not run `npm start` and does not listen on a port for you:
// it invokes a function with (request, response). This adapter therefore
// builds the same ticketing app once per warm instance and hands each
// request to it. Static files in public/ are served by Vercel directly;
// vercel.json rewrites everything else (all /api/* routes and extensionless
// pages) to this function.
//
// IMPORTANT: this entry deliberately uses the IN-MEMORY repository and never
// imports node:sqlite (src/server.js / repositories/sqlite.js do). If the
// function's Node runtime lacks node:sqlite — wrong Node version selected
// in the dashboard, or a version needing --experimental-sqlite — a static
// import of it fails at load time and every invocation returns
// FUNCTION_INVOCATION_FAILED, before any try/catch can run. Avoiding the
// import entirely removes that whole failure class. Data therefore lives
// only as long as the warm instance (see docs/hosting.md); for durable
// data use the long-running `npm start` deployment.
//
// Environment: TOKEN_SECRET (required) and TICKET_TOKEN_SECRET must be set
// in the Vercel project settings — a local .env file is git-ignored and is
// NOT deployed. If they are missing, the first request now returns a plain
// 500 JSON naming the missing variable instead of crashing the function.

let cachedServer = null;

function getServer() {
  if (!cachedServer) {
    const app = createTicketingApp({ repository: createMemoryRepository() });
    cachedServer = app.server;
  }
  return cachedServer;
}

export default function handler(request, response) {
  let server;
  try {
    server = getServer();
  } catch (error) {
    console.error('Ticketing function failed to initialise:', error);
    response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
    response.end(
      JSON.stringify({
        error: {
          code: 'SERVER_NOT_CONFIGURED',
          message:
            'The server is missing required environment variables (TOKEN_SECRET / TICKET_TOKEN_SECRET). ' +
            'Set them in Vercel → Settings → Environment Variables, then redeploy. See docs/hosting.md.',
        },
      }),
    );
    return;
  }
  server.emit('request', request, response);
}

// Close the cached server/repository (graceful shutdown and tests).
export function closeTicketingServer() {
  if (cachedServer) {
    cachedServer.repository?.close?.();
    cachedServer = null;
  }
}
