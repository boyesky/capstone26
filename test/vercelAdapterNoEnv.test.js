import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// Regression: with TOKEN_SECRET / TICKET_TOKEN_SECRET missing (the usual
// cause of Vercel's FUNCTION_INVOCATION_FAILED — a local .env is never
// deployed), the adapter must answer a readable 500 JSON naming the
// problem, not throw and take the whole function down with it.
describe('Vercel adapter without required env vars', () => {
  let server;

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it('returns 500 SERVER_NOT_CONFIGURED instead of crashing the invocation', async () => {
    delete process.env.TOKEN_SECRET;
    delete process.env.TICKET_TOKEN_SECRET;

    const { default: handler } = await import('../api/index.js');
    server = createServer((req, res) => handler(req, res));
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 500);
    const payload = await response.json();
    assert.equal(payload.error.code, 'SERVER_NOT_CONFIGURED');
    assert.match(payload.error.message, /Environment Variables/);
  });
});
