import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SECURITY_HEADERS } from '../src/http/securityHeaders.js';
import { clientIp } from '../src/lib/rateLimit.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createTicketingServer, startServer } from '../src/server.js';

const LOGIN_SECRET = 'hosting-login-secret';
const TICKET_SECRET = 'hosting-ticket-secret';

describe('hosting hardening', () => {
  let server;
  let baseUrl;
  afterEach(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    server = null;
  });

  async function start(options = {}) {
    server = createTicketingServer({
      repository: createMemoryRepository(),
      tokenSecret: LOGIN_SECRET,
      ticketTokenSecret: TICKET_SECRET,
      ...options,
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    return server;
  }

  async function requestJson(path, { method = 'GET', body } = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, payload: await response.json().catch(() => null) };
  }

  const signup = (email, role, extra = {}) =>
    requestJson('/api/auth/signup', {
      method: 'POST',
      body: { email, password: 'password123', role, ...extra },
    });

  it('refuses to build a server without TOKEN_SECRET (no insecure default)', () => {
    assert.throws(
      () => createTicketingServer({ repository: createMemoryRepository(), tokenSecret: '' }),
      /TOKEN_SECRET is required/,
    );
  });

  it('the production entry point refuses to boot without TICKET_TOKEN_SECRET', () => {
    assert.throws(
      () => startServer(0, ':memory:', { tokenSecret: LOGIN_SECRET, ticketTokenSecret: '' }),
      /TICKET_TOKEN_SECRET is required/,
    );
    assert.throws(
      () => startServer(0, ':memory:', { tokenSecret: '', ticketTokenSecret: TICKET_SECRET }),
      /TOKEN_SECRET is required/,
    );
  });

  it('bootstrap: without a staff secret, only the first staff signup succeeds', async () => {
    await start(); // no staffSignupSecret configured
    const first = await signup('first-staff@example.com', 'staff');
    assert.equal(first.status, 201);
    assert.equal(first.payload.user.role, 'staff');

    const second = await signup('second-staff@example.com', 'staff');
    assert.equal(second.status, 403);
    assert.equal(second.payload.error.code, 'FORBIDDEN');

    const attendee = await signup('person@example.com', 'attendee');
    assert.equal(attendee.status, 201, 'ordinary signup is unaffected');
  });

  it('with STAFF_CREATION_SECRET set, staff signup requires that exact secret', async () => {
    await start({ staffSignupSecret: 'correct-horse-staff-secret' });

    const noSecret = await signup('sneaky@example.com', 'staff');
    assert.equal(noSecret.status, 403);
    assert.equal(noSecret.payload.error.code, 'FORBIDDEN');

    const wrong = await signup('sneaky2@example.com', 'staff', { staffSecret: 'nope' });
    assert.equal(wrong.status, 403);

    const right = await signup('real-staff@example.com', 'staff', { staffSecret: 'correct-horse-staff-secret' });
    assert.equal(right.status, 201);
  });

  it('sends Strict-Transport-Security with the other security headers', () => {
    assert.match(SECURITY_HEADERS['strict-transport-security'], /max-age=\d+/);
  });

  it('clientIp ignores X-Forwarded-For unless proxies are trusted', () => {
    const request = {
      headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
      socket: { remoteAddress: '127.0.0.1' },
    };
    assert.equal(clientIp(request, false), '127.0.0.1');
    assert.equal(clientIp(request, true), '203.0.113.9');
  });

  it('npm start loads .env when present and enables node:sqlite explicitly', () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    );
    assert.match(pkg.scripts.start, /--env-file-if-exists=\.env/);
    assert.match(pkg.scripts.start, /--experimental-sqlite/);
    assert.match(pkg.scripts.test, /--experimental-sqlite/);
  });
});
