import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatPrice } from '../public/js/ui.js';
import { createClock } from '../src/lib/clock.js';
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

  async function restartServerWithClock(clock) {
    await new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    server = createTicketingServer({ tokenSecret: 'frontend-test-secret', clock });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  }

  it('Build 8: refund preview, waitlist join/offer/accept through api.js', async () => {
    await restartServerWithClock(createClock(new Date('2026-01-01T00:00:00Z')));
    const api = await import('../public/js/api.js');
    const session = await import('../public/js/session.js');

    const orgAuth = await api.signup({
      name: 'Org8',
      email: 'org8@example.com',
      password: 'password123',
      role: 'organizer',
    });
    session.setSession(orgAuth);
    const { event } = await api.createEvent({
      title: 'Build 8 Night',
      city: 'Lagos',
      venue: 'Hall',
      // The server below uses a clock fixed at 2026-01-01, so this is 10 days out.
      startsAt: '2026-01-11T19:00:00Z',
    });
    const { tier } = await api.addTier(event.id, { name: 'General', priceCents: 5000, capacity: 1 });
    await api.publishEvent(event.id);

    const ownerAuth = await api.signup({
      name: 'Owner',
      email: 'owner8@example.com',
      password: 'password123',
      role: 'attendee',
    });
    session.setSession(ownerAuth);
    const { booking } = await api.createBooking({ tierId: tier.id, quantity: 1 });
    await api.pay(booking.reference, { paymentToken: 'tok_valid' });

    const preview = await api.getRefundPreview(booking.reference);
    assert.equal(preview.preview.refundCents, 5000);
    assert.equal(preview.preview.percentage, 100);

    const adaAuth = await api.signup({
      name: 'Ada',
      email: 'ada8@example.com',
      password: 'password123',
      role: 'attendee',
    });
    session.setSession(adaAuth);
    const joined = await api.joinWaitlist({ tierId: tier.id, quantity: 1 });
    assert.equal(joined.entry.status, 'waiting');
    assert.equal(joined.entry.position, 1);
    await assert.rejects(() => api.joinWaitlist({ tierId: tier.id, quantity: 1 }), {
      code: 'ALREADY_ON_WAITLIST',
    });

    session.setSession(ownerAuth);
    const cancelled = await api.cancelBooking(booking.reference);
    assert.equal(cancelled.booking.status, 'refunded');
    assert.equal(cancelled.booking.refundCents, 5000);

    session.setSession(adaAuth);
    const { offer } = await api.getWaitlistOffer(tier.id);
    assert.ok(offer, 'Ada should hold the offer after the cancellation');
    const mine = await api.listMyWaitlist();
    assert.equal(mine.entries[0].status, 'offered');

    const accepted = await api.acceptWaitlistOffer({ tierId: tier.id, offerId: offer.id });
    assert.equal(accepted.booking.status, 'pending');
    assert.equal(accepted.booking.userId, adaAuth.user.id);
  });

  it('Build 8 server uses an injected clock for booking holds', async () => {
    await restartServerWithClock(createClock(new Date('2026-01-01T00:00:00Z')));

    const api = await import('../public/js/api.js');
    const session = await import('../public/js/session.js');
    session.setSession(
      await api.signup({ name: 'O', email: 'clockorg@example.com', password: 'password123', role: 'organizer' }),
    );
    const { event } = await api.createEvent({
      title: 'Clock Night',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2026-01-11T19:00:00Z',
    });
    const { tier } = await api.addTier(event.id, { name: 'General', priceCents: 1000, capacity: 2 });
    await api.publishEvent(event.id);
    session.setSession(
      await api.signup({ name: 'A', email: 'clockatt@example.com', password: 'password123', role: 'attendee' }),
    );
    const { booking } = await api.createBooking({ tierId: tier.id, quantity: 1 });
    assert.equal(booking.createdAt, '2026-01-01T00:00:00.000Z');
    assert.equal(booking.expiresAt, '2026-01-01T00:10:00.000Z');
  });
});
