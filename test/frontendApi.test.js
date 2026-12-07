import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatPrice } from '../public/js/ui.js';
import { createTicketingServer } from '../src/server.js';

function createMemoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

describe('Frontend api.js (connected via fetch) and formatting', () => {
  let server;
  let baseUrl;
  const originalFetch = globalThis.fetch;
  const originalStorage = globalThis.localStorage;

  beforeEach(async () => {
    globalThis.localStorage = createMemoryStorage();
    server = createTicketingServer({ tokenSecret: 'frontend-test-secret' });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    globalThis.fetch = (path, init) => originalFetch(`${baseUrl}${path}`, init);
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    globalThis.localStorage = originalStorage;
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('formats whole cents as Naira with commas', () => {
    assert.equal(formatPrice(250000), '₦2,500');
    assert.equal(formatPrice(0), '₦0');
    assert.equal(formatPrice(150), '₦1.50');
  });

  it('signs up organizer and attendee, publishes, books, and pays using Bearer tokens', async () => {
    const api = await import('../public/js/api.js');
    const session = await import('../public/js/session.js');

    const orgAuth = await api.signup({
      name: 'Org',
      email: 'org-fe@example.com',
      password: 'password123',
      role: 'organizer',
    });
    session.setSession(orgAuth);

    const { event } = await api.createEvent({
      title: 'Lagos Jazz Night',
      city: 'Lagos',
      venue: 'Muson',
      startsAt: '2026-12-05T19:00:00Z',
    });
    const { tier } = await api.addTier(event.id, {
      name: 'General',
      priceCents: 250000,
      capacity: 5,
    });
    await api.publishEvent(event.id);

    const attAuth = await api.signup({
      name: 'Att',
      email: 'att-fe@example.com',
      password: 'password123',
      role: 'attendee',
    });
    session.setSession(attAuth);

    const { events } = await api.listEvents({ city: 'lagos' });
    assert.equal(events.length, 1);

    const { booking } = await api.createBooking({ tierId: tier.id, quantity: 2 });
    assert.equal(booking.status, 'pending');

    await assert.rejects(() => api.pay(booking.reference, { paymentToken: 'tok_decline' }), {
      code: 'PAYMENT_DECLINED',
    });

    const paid = await api.pay(booking.reference, { paymentToken: 'tok_valid' });
    assert.equal(paid.booking.status, 'paid');
  });
});
