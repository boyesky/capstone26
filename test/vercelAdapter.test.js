import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('Vercel serverless adapter (api/index.js)', () => {
  let server;
  let baseUrl;
  let tmpDir;

  async function startAdapter() {
    tmpDir = mkdtempSync(join(tmpdir(), 'ticketing-vercel-'));
    // Secrets must be in the environment BEFORE the app modules load,
    // exactly as in the Vercel dashboard (a local .env is never deployed).
    process.env.TOKEN_SECRET = 'vercel-adapter-login-secret';
    process.env.TICKET_TOKEN_SECRET = 'vercel-adapter-ticket-secret';
    process.env.DATABASE_PATH = join(tmpDir, 'test.db');
    delete process.env.VERCEL;

    const { default: handler } = await import('../api/index.js');
    server = createServer((req, res) => handler(req, res));
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  }

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    const adapter = await import('../api/index.js').catch(() => null);
    adapter?.closeTicketingServer?.();
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.TOKEN_SECRET;
    delete process.env.TICKET_TOKEN_SECRET;
    delete process.env.DATABASE_PATH;
  });

  async function requestJson(path, { method = 'GET', token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, payload: await response.json().catch(() => null) };
  }

  const signup = (email, role) =>
    requestJson('/api/auth/signup', { method: 'POST', body: { email, password: 'password123', role } });

  it('has routing config that sends non-static routes to the function', () => {
    const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
    assert.equal(config.cleanUrls, true);
    assert.ok(
      config.rewrites.some((r) => r.source === '/(.*)' && r.destination === '/api/index.js'),
      'catch-all rewrite to the serverless entry',
    );
  });

  it('serves the full book → pay → QR → check-in flow through the handler', async () => {
    await startAdapter();

    const health = await requestJson('/health');
    assert.equal(health.status, 200);

    const startsAt = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const org = await signup('adapter-org@example.com', 'organizer');
    const owner = await signup('adapter-owner@example.com', 'attendee');
    const staff = await signup('adapter-staff@example.com', 'staff');
    assert.equal(staff.status, 201, 'first staff signup bootstraps on a fresh database');

    const created = await requestJson('/api/events', {
      method: 'POST', token: org.payload.token,
      body: { title: 'Adapter Show', city: 'Lagos', venue: 'Hall', startsAt },
    });
    const tiered = await requestJson(`/api/events/${created.payload.event.id}/tiers`, {
      method: 'POST', token: org.payload.token,
      body: { name: 'General', priceCents: 5000, capacity: 5 },
    });
    await requestJson(`/api/events/${created.payload.event.id}/publish`, {
      method: 'POST', token: org.payload.token,
    });

    const booked = await requestJson('/api/bookings', {
      method: 'POST', token: owner.payload.token, body: { tierId: tiered.payload.tier.id, quantity: 1 },
    });
    const reference = booked.payload.booking.reference;
    await requestJson(`/api/bookings/${reference}/pay`, {
      method: 'POST', token: owner.payload.token, body: { paymentToken: 'tok_valid' },
    });

    const mine = await requestJson('/api/bookings', { token: owner.payload.token });
    const paid = mine.payload.bookings.find((b) => b.reference === reference);
    assert.ok(paid.ticketToken, 'paid booking carries a signed ticket token');

    const admitted = await requestJson('/api/checkin', {
      method: 'POST', token: staff.payload.token, body: { token: paid.ticketToken },
    });
    assert.equal(admitted.status, 200);
    assert.equal(admitted.payload.booking.status, 'checked_in');

    const duplicate = await requestJson('/api/checkin', {
      method: 'POST', token: staff.payload.token, body: { token: paid.ticketToken },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.payload.error.code, 'ALREADY_CHECKED_IN');
  });
});
