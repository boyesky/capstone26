import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HOLD_DURATION_MS, OFFER_DURATION_MS } from '../src/config.js';
import { calculateRefund } from '../src/domain/refundPolicy.js';
import { DomainError } from '../src/domain/errors.js';
import { createClock, createSystemClock, nowMs, toMs } from '../src/lib/clock.js';
import { runMaintenance } from '../src/jobs/maintenance.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';
import { createSeatService } from '../src/services/seatService.js';
import { createWaitlistService } from '../src/services/waitlistService.js';
import { createTicketingServer } from '../src/server.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const T0 = new Date('2026-01-01T00:00:00Z');

const rejectsCode = (promiseFn, code) =>
  assert.rejects(promiseFn, (error) => error instanceof DomainError && error.code === code);

// A full service stack over the memory repository, with a controllable clock
// and a recording payment gateway (so tests can prove refund was/wasn't called).
async function makeStack({ capacity = 10, priceCents = 10_000, startsInMs = 10 * DAY_MS } = {}) {
  const repository = createMemoryRepository();
  const clock = createClock(T0);
  const gatewayCalls = { charge: [], refund: [] };
  const baseGateway = createMockPaymentGateway();
  const paymentGateway = {
    charge: async (args) => {
      gatewayCalls.charge.push(args);
      return baseGateway.charge(args);
    },
    refund: async (args) => {
      gatewayCalls.refund.push(args);
      return baseGateway.refund(args);
    },
  };

  const waitlistService = createWaitlistService({ repository, clock });
  const seatService = createSeatService({ repository, clock, waitlistService });
  const bookingService = createBookingService({
    repository,
    paymentGateway,
    clock,
    waitlistService,
    seatService,
  });
  const eventService = createEventService({ repository });

  const event = await eventService.createEvent({
    organizerId: 'org-1',
    title: 'Build 8 Show',
    city: 'Lagos',
    venue: 'Hall',
    startsAt: new Date(T0.getTime() + startsInMs).toISOString(),
  });
  const tier = await eventService.addTier({
    organizerId: 'org-1',
    eventId: event.id,
    name: 'General',
    priceCents,
    capacity,
  });
  await eventService.publishEvent({ organizerId: 'org-1', eventId: event.id });

  const sold = async () => (await repository.findTierById(tier.id)).sold;
  const bookAndPay = async (userId, quantity) => {
    const booking = await bookingService.bookTickets({ userId, tierId: tier.id, quantity });
    return bookingService.payForBooking({
      userId,
      reference: booking.reference,
      paymentToken: 'tok_valid',
    });
  };

  return {
    repository,
    clock,
    gatewayCalls,
    waitlistService,
    seatService,
    bookingService,
    eventService,
    event,
    tier,
    sold,
    bookAndPay,
  };
}

describe('clock (src/lib/clock.js)', () => {
  it('a fake clock starts where it is told and advances on demand', () => {
    const clock = createClock(T0);
    assert.equal(clock.now().getTime(), T0.getTime());
    assert.equal(clock.nowISO(), T0.toISOString());
    clock.advance(DAY_MS);
    assert.equal(clock.nowISO(), '2026-01-02T00:00:00.000Z');
    clock.set('2026-02-01T12:00:00Z');
    assert.equal(clock.nowMs(), toMs('2026-02-01T12:00:00Z'));
  });

  it('services can ask a function, a Date, or a clock object for now', () => {
    assert.equal(nowMs(T0), T0.getTime());
    assert.equal(nowMs(() => T0), T0.getTime());
    assert.equal(nowMs(createClock(T0)), T0.getTime());
    const systemMs = createSystemClock().nowMs();
    assert.ok(Math.abs(Date.now() - systemMs) < 5000);
  });
});

describe('refund policy boundaries (S09)', () => {
  const startsAt = T0;
  const at = (msBeforeStart) => calculateRefund({
    amountCents: 10_000,
    startsAt,
    now: new Date(startsAt.getTime() - msBeforeStart),
  });

  it('exactly 7 days before = 100%', () => assert.equal(at(7 * DAY_MS), 10_000));
  it('10 days before = 100%', () => assert.equal(at(10 * DAY_MS), 10_000));
  it('6 days 23 hours before = 50%', () => assert.equal(at(6 * DAY_MS + 23 * HOUR_MS), 5_000));
  it('exactly 2 days before = 50%', () => assert.equal(at(2 * DAY_MS), 5_000));
  it('1 day 23 hours before = 0%', () => assert.equal(at(1 * DAY_MS + 23 * HOUR_MS), 0));
  it('1 hour before = 0%', () => assert.equal(at(HOUR_MS), 0));

  it('50% of an odd cent amount is floored to whole cents', () => {
    assert.equal(
      calculateRefund({ amountCents: 101, startsAt, now: new Date(startsAt.getTime() - 3 * DAY_MS) }),
      50,
    );
  });

  it('throws EVENT_STARTED at and after the start', () => {
    for (const now of [startsAt, new Date(startsAt.getTime() + HOUR_MS)]) {
      assert.throws(
        () => calculateRefund({ amountCents: 100, startsAt, now }),
        (e) => e instanceof DomainError && e.code === 'EVENT_STARTED',
      );
    }
  });

  it('rejects non-whole-cent amounts', () => {
    assert.throws(
      () => calculateRefund({ amountCents: 10.5, startsAt, now: T0 }),
      (e) => e.code === 'VALIDATION',
    );
  });
});

describe('cancelling a paid booking (S09)', () => {
  it('10 days out: 100% refunded via the gateway, seats released once, second cancel rejected', async () => {
    const s = await makeStack({ capacity: 3 });
    const paid = await s.bookAndPay('ada', 2);
    assert.equal(await s.sold(), 2);

    const preview = await s.bookingService.getRefundPreview({ userId: 'ada', reference: paid.reference });
    assert.equal(preview.refundCents, 10_000 * 2);
    assert.equal(preview.percentage, 100);

    const cancelled = await s.bookingService.cancelBooking({ userId: 'ada', reference: paid.reference });
    assert.equal(cancelled.status, 'refunded');
    assert.equal(cancelled.refundCents, 20_000);
    assert.deepEqual(s.gatewayCalls.refund, [{ amountCents: 20_000, reference: paid.reference }]);
    assert.equal(await s.sold(), 0);

    await rejectsCode(
      () => s.bookingService.cancelBooking({ userId: 'ada', reference: paid.reference }),
      'INVALID_TRANSITION',
    );
    assert.equal(await s.sold(), 0, 'seats must not be released a second time');
    assert.equal(s.gatewayCalls.refund.length, 1, 'gateway must not be called twice');
  });

  it('3 days out: 50% refunded', async () => {
    const s = await makeStack({ startsInMs: 3 * DAY_MS });
    const paid = await s.bookAndPay('ada', 1);
    const cancelled = await s.bookingService.cancelBooking({ userId: 'ada', reference: paid.reference });
    assert.equal(cancelled.status, 'refunded');
    assert.equal(cancelled.refundCents, 5_000);
    assert.equal(await s.sold(), 0);
  });

  it('1 day out: nothing refunded, but the seats are still released', async () => {
    const s = await makeStack({ startsInMs: DAY_MS });
    const paid = await s.bookAndPay('ada', 2);
    const cancelled = await s.bookingService.cancelBooking({ userId: 'ada', reference: paid.reference });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.refundCents, 0);
    assert.equal(await s.sold(), 0);
  });

  it('two simultaneous cancels: exactly one refund and one seat release', async () => {
    const s = await makeStack({ capacity: 2 });
    const paid = await s.bookAndPay('ada', 2);

    const outcomes = await Promise.allSettled([
      s.bookingService.cancelBooking({ userId: 'ada', reference: paid.reference }),
      s.bookingService.cancelBooking({ userId: 'ada', reference: paid.reference }),
    ]);

    assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 1);
    assert.equal(outcomes.filter((o) => o.status === 'rejected').length, 1);
    assert.equal(s.gatewayCalls.refund.length, 1);
    assert.equal(await s.sold(), 0, 'released exactly once, never negative');
  });

  it('cancelling a pending booking refunds nothing and never calls the gateway', async () => {
    const s = await makeStack();
    const booking = await s.bookingService.bookTickets({ userId: 'ada', tierId: s.tier.id, quantity: 1 });
    const cancelled = await s.bookingService.cancelBooking({ userId: 'ada', reference: booking.reference });
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.refundCents, 0);
    assert.equal(s.gatewayCalls.refund.length, 0);
    assert.equal(await s.sold(), 0);
  });

  it('cancelling after the event started throws EVENT_STARTED and changes nothing', async () => {
    const s = await makeStack({ startsInMs: 10 * DAY_MS });
    const paid = await s.bookAndPay('ada', 1);
    s.clock.advance(10 * DAY_MS + HOUR_MS);

    await rejectsCode(
      () => s.bookingService.cancelBooking({ userId: 'ada', reference: paid.reference }),
      'EVENT_STARTED',
    );
    const after = await s.bookingService.getBooking({ userId: 'ada', reference: paid.reference });
    assert.equal(after.status, 'paid');
    assert.equal(await s.sold(), 1);
    assert.equal(s.gatewayCalls.refund.length, 0);
  });
});

describe('unpaid holds expire (S10)', () => {
  it('the maintenance job cancels an overdue pending booking and releases its seats once', async () => {
    const s = await makeStack({ capacity: 2 });
    const booking = await s.bookingService.bookTickets({ userId: 'ada', tierId: s.tier.id, quantity: 2 });
    assert.equal(booking.expiresAt, new Date(T0.getTime() + HOLD_DURATION_MS).toISOString());

    // Not yet due: the job leaves it alone.
    s.clock.advance(HOLD_DURATION_MS - 1);
    await runMaintenance({ repository: s.repository, clock: s.clock });
    assert.equal((await s.bookingService.getBooking({ userId: 'ada', reference: booking.reference })).status, 'pending');
    assert.equal(await s.sold(), 2);

    // Past the hold: cancelled, seats back, and paying is BOOKING_EXPIRED.
    s.clock.advance(2);
    const result = await runMaintenance({ repository: s.repository, clock: s.clock });
    assert.equal(result.expiredBookings.length, 1);
    assert.equal(await s.sold(), 0);
    assert.equal((await s.bookingService.getBooking({ userId: 'ada', reference: booking.reference })).status, 'cancelled');

    // Running the job again releases nothing a second time.
    await runMaintenance({ repository: s.repository, clock: s.clock });
    assert.equal(await s.sold(), 0);

    await rejectsCode(
      () => s.bookingService.payForBooking({ userId: 'ada', reference: booking.reference, paymentToken: 'tok_valid' }),
      'BOOKING_EXPIRED',
    );
  });

  it('paying after the hold (job not run yet) is also BOOKING_EXPIRED', async () => {
    const s = await makeStack();
    const booking = await s.bookingService.bookTickets({ userId: 'ada', tierId: s.tier.id, quantity: 1 });
    s.clock.advance(HOLD_DURATION_MS + 1000);
    await rejectsCode(
      () => s.bookingService.payForBooking({ userId: 'ada', reference: booking.reference, paymentToken: 'tok_valid' }),
      'BOOKING_EXPIRED',
    );
    assert.equal(s.gatewayCalls.charge.length, 0, 'an expired hold must not be charged');
  });

  it('a paid booking is untouched by the expiry job', async () => {
    const s = await makeStack();
    const paid = await s.bookAndPay('ada', 1);
    s.clock.advance(DAY_MS);
    await runMaintenance({ repository: s.repository, clock: s.clock });
    assert.equal((await s.bookingService.getBooking({ userId: 'ada', reference: paid.reference })).status, 'paid');
    assert.equal(await s.sold(), 1);
  });

  it('seats freed by expiry are offered to the waitlist', async () => {
    const s = await makeStack({ capacity: 1 });
    await s.bookingService.bookTickets({ userId: 'owner', tierId: s.tier.id, quantity: 1 });
    await s.waitlistService.joinWaitlist({ userId: 'ada', tierId: s.tier.id, quantity: 1 });

    s.clock.advance(HOLD_DURATION_MS + 1);
    await runMaintenance({ repository: s.repository, clock: s.clock });

    const offer = await s.waitlistService.getMyOffer({ userId: 'ada', tierId: s.tier.id });
    assert.ok(offer, 'ada should now hold an offer');
    assert.equal(await s.sold(), 1, 'the offered seat is held, not back on general sale');
  });
});

describe('waitlist joining (S11)', () => {
  it('rejects NOT_SOLD_OUT while seats remain', async () => {
    const s = await makeStack({ capacity: 2 });
    await rejectsCode(
      () => s.waitlistService.joinWaitlist({ userId: 'ada', tierId: s.tier.id, quantity: 1 }),
      'NOT_SOLD_OUT',
    );
  });

  it('adds people at the end of the line and rejects repeats with ALREADY_ON_WAITLIST', async () => {
    const s = await makeStack({ capacity: 1 });
    await s.bookingService.bookTickets({ userId: 'owner', tierId: s.tier.id, quantity: 1 });

    const a = await s.waitlistService.joinWaitlist({ userId: 'ada', tierId: s.tier.id, quantity: 1 });
    const b = await s.waitlistService.joinWaitlist({ userId: 'bayo', tierId: s.tier.id, quantity: 1 });
    const c = await s.waitlistService.joinWaitlist({ userId: 'chidi', tierId: s.tier.id, quantity: 1 });
    assert.deepEqual([a.position, b.position, c.position], [1, 2, 3]);

    await rejectsCode(
      () => s.waitlistService.joinWaitlist({ userId: 'ada', tierId: s.tier.id, quantity: 1 }),
      'ALREADY_ON_WAITLIST',
    );
  });
});

describe('waitlist offers (S12)', () => {
  async function soldOutWithQueue(s, users) {
    const owner = await s.bookAndPay('owner', 1);
    for (const userId of users) {
      await s.waitlistService.joinWaitlist({ userId, tierId: s.tier.id, quantity: 1 });
    }
    return owner;
  }

  it('offers the freed seat to A (not B or C), and the seat really is held for A', async () => {
    const s = await makeStack({ capacity: 1 });
    const owner = await soldOutWithQueue(s, ['ada', 'bayo', 'chidi']);

    await s.bookingService.cancelBooking({ userId: 'owner', reference: owner.reference });

    const offerA = await s.waitlistService.getMyOffer({ userId: 'ada', tierId: s.tier.id });
    assert.ok(offerA, 'A is offered the seat');
    assert.equal(offerA.expiresAt, new Date(T0.getTime() + OFFER_DURATION_MS).toISOString());
    assert.equal(await s.waitlistService.getMyOffer({ userId: 'bayo', tierId: s.tier.id }), null);
    assert.equal(await s.sold(), 1, 'held for A: sold count does not drop');

    // Nobody else can take the held seat, directly or by accepting.
    await rejectsCode(
      () => s.bookingService.bookTickets({ userId: 'bayo', tierId: s.tier.id, quantity: 1 }),
      'SOLD_OUT',
    );
    await rejectsCode(
      () => s.waitlistService.acceptOffer({ userId: 'bayo', tierId: s.tier.id }),
      'NOT_FOUND',
    );

    // A accepts: a normal pending booking for exactly the held seats.
    const { booking, offer } = await s.waitlistService.acceptOffer({ userId: 'ada', tierId: s.tier.id });
    assert.equal(offer.status, 'accepted');
    assert.equal(booking.userId, 'ada');
    assert.equal(booking.status, 'pending');
    assert.equal(booking.amountCents, 10_000);
    assert.equal(await s.sold(), 1, 'accepting must not reserve the seats twice');

    const paid = await s.bookingService.payForBooking({
      userId: 'ada',
      reference: booking.reference,
      paymentToken: 'tok_valid',
    });
    assert.equal(paid.status, 'paid');
  });

  it('an expired offer passes to B; A accepting late gets OFFER_EXPIRED', async () => {
    const s = await makeStack({ capacity: 1 });
    const owner = await soldOutWithQueue(s, ['ada', 'bayo', 'chidi']);
    await s.bookingService.cancelBooking({ userId: 'owner', reference: owner.reference });
    const offerA = await s.waitlistService.getMyOffer({ userId: 'ada', tierId: s.tier.id });
    assert.ok(offerA);

    s.clock.advance(OFFER_DURATION_MS + 1);
    await runMaintenance({ repository: s.repository, clock: s.clock });

    assert.equal(await s.waitlistService.getMyOffer({ userId: 'ada', tierId: s.tier.id }), null);
    const offerB = await s.waitlistService.getMyOffer({ userId: 'bayo', tierId: s.tier.id });
    assert.ok(offerB, 'the seat passes to B');
    assert.equal(await s.sold(), 1, 'still held, now for B');

    await rejectsCode(
      () => s.waitlistService.acceptOffer({ userId: 'ada', tierId: s.tier.id, offerId: offerA.id }),
      'OFFER_EXPIRED',
    );

    const { booking } = await s.waitlistService.acceptOffer({ userId: 'bayo', tierId: s.tier.id });
    assert.equal(booking.userId, 'bayo');
  });

  it('accepting after the deadline (no job run) is OFFER_EXPIRED and passes the seat on', async () => {
    const s = await makeStack({ capacity: 1 });
    const owner = await soldOutWithQueue(s, ['ada', 'bayo']);
    await s.bookingService.cancelBooking({ userId: 'owner', reference: owner.reference });

    s.clock.advance(OFFER_DURATION_MS + 1);
    await rejectsCode(
      () => s.waitlistService.acceptOffer({ userId: 'ada', tierId: s.tier.id }),
      'OFFER_EXPIRED',
    );
    const offerB = await s.waitlistService.getMyOffer({ userId: 'bayo', tierId: s.tier.id });
    assert.ok(offerB, 'the late accept itself passed the seat to B');
  });

  it('offers several freed seats in FIFO order (head quantity honoured)', async () => {
    const s = await makeStack({ capacity: 3 });
    const owner = await s.bookingService.bookTickets({ userId: 'owner', tierId: s.tier.id, quantity: 3 });
    await s.waitlistService.joinWaitlist({ userId: 'ada', tierId: s.tier.id, quantity: 2 });
    await s.waitlistService.joinWaitlist({ userId: 'bayo', tierId: s.tier.id, quantity: 1 });

    await s.bookingService.cancelBooking({ userId: 'owner', reference: owner.reference });

    assert.equal((await s.waitlistService.getMyOffer({ userId: 'ada', tierId: s.tier.id }))?.quantity, 2);
    assert.equal((await s.waitlistService.getMyOffer({ userId: 'bayo', tierId: s.tier.id }))?.quantity, 1);
    assert.equal(await s.sold(), 3);
  });

  it('does not skip the head when their quantity does not fit the freed seats', async () => {
    const s = await makeStack({ capacity: 2 });
    const owner = await s.bookingService.bookTickets({ userId: 'owner', tierId: s.tier.id, quantity: 1 });
    await s.bookingService.bookTickets({ userId: 'other', tierId: s.tier.id, quantity: 1 });
    await s.waitlistService.joinWaitlist({ userId: 'ada', tierId: s.tier.id, quantity: 2 });
    await s.waitlistService.joinWaitlist({ userId: 'bayo', tierId: s.tier.id, quantity: 1 });

    await s.bookingService.cancelBooking({ userId: 'owner', reference: owner.reference });

    assert.equal(await s.waitlistService.getMyOffer({ userId: 'ada', tierId: s.tier.id }), null);
    assert.equal(await s.waitlistService.getMyOffer({ userId: 'bayo', tierId: s.tier.id }), null, 'strict FIFO: B is not offered either');
    assert.equal(await s.sold(), 1, 'the freed seat stays on general sale');
  });
});

describe('repository compare-and-set', () => {
  it('only the expected status can be changed (memory repository)', async () => {
    const repository = createMemoryRepository();
    await repository.createBooking({
      id: 'b1', reference: 'REF00001', userId: 'u1', tierId: 't1', quantity: 1,
      amountCents: 100, status: 'paid', createdAt: T0.toISOString(),
    });
    const won = await repository.compareAndSetBookingStatus('REF00001', 'paid', { status: 'refunded', refundCents: 100 });
    assert.equal(won.status, 'refunded');
    const lost = await repository.compareAndSetBookingStatus('REF00001', 'paid', { status: 'refunded' });
    assert.equal(lost, null);
  });
});

describe('SQLite migration from a pre-Build 8 database', () => {
  it('adds refund/expires columns and the waitlist table to an old database file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ticketing-build8-migrate-'));
    const dbPath = join(dir, 'old.db');
    try {
      const oldDb = new DatabaseSync(dbPath);
      oldDb.exec(`
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', email TEXT UNIQUE, password_hash TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'attendee');
        CREATE TABLE events (id TEXT PRIMARY KEY, organizer_id TEXT NOT NULL, title TEXT NOT NULL, city TEXT NOT NULL, venue TEXT NOT NULL DEFAULT '', starts_at TEXT NOT NULL, status TEXT NOT NULL);
        CREATE TABLE ticket_tiers (id TEXT PRIMARY KEY, event_id TEXT NOT NULL, name TEXT NOT NULL, price_cents INTEGER NOT NULL, capacity INTEGER NOT NULL, sold INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE bookings (id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL, tier_id TEXT NOT NULL, quantity INTEGER NOT NULL, amount_cents INTEGER NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, paid_at TEXT, cancelled_at TEXT);
      `);
      oldDb.close();

      const repo = createSqliteRepository({ path: dbPath });
      try {
        await repo.createEvent({
          id: 'evt-old', organizerId: 'org-1', title: 'Old', city: 'Lagos', venue: '',
          startsAt: '2026-02-01T00:00:00Z', status: 'published',
        });
        await repo.createTier({
          id: 'tier-old', eventId: 'evt-old', name: 'General', priceCents: 1000, capacity: 2, sold: 0,
        });
        const booking = await repo.createBooking({
          id: 'b-old', reference: 'OLDREF01', userId: 'u1', tierId: 'tier-old', quantity: 1,
          amountCents: 1000, status: 'pending', createdAt: '2026-01-01T00:00:00Z',
          expiresAt: '2026-01-01T00:10:00Z', refundCents: 0,
        });
        assert.equal(booking.expiresAt, '2026-01-01T00:10:00Z');

        const refunded = await repo.compareAndSetBookingStatus('OLDREF01', 'pending', {
          status: 'refunded', refundCents: 1000, cancelledAt: '2026-01-01T01:00:00Z',
        });
        assert.equal(refunded.status, 'refunded');
        assert.equal(refunded.refundCents, 1000);

        const entry = await repo.createWaitlistEntry({
          id: 'w-old', tierId: 'tier-old', userId: 'u2', quantity: 1, status: 'waiting',
          createdAt: '2026-01-01T01:00:00Z',
        });
        assert.equal(entry.status, 'waiting');
        assert.equal((await repo.listWaitlistEntries('tier-old')).length, 1);
      } finally {
        repo.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Build 8 over HTTP', () => {
  let server;
  let baseUrl;
  afterEach(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    server = null;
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
    return { status: response.status, payload: await response.json() };
  }

  const signup = (email, role) =>
    requestJson('/api/auth/signup', {
      method: 'POST',
      body: { email, password: 'password123', role },
    }).then((r) => r.payload.token);

  it('refund preview, paid cancel, waitlist join/offer/accept, and OFFER_EXPIRED', async () => {
    const clock = createClock(T0);
    server = createTicketingServer({ tokenSecret: 'build8-http-secret', clock });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;

    const orgToken = await signup('org@example.com', 'organizer');
    const ownerToken = await signup('owner@example.com', 'attendee');
    const adaToken = await signup('ada@example.com', 'attendee');
    const bayoToken = await signup('bayo@example.com', 'attendee');

    const created = await requestJson('/api/events', {
      method: 'POST', token: orgToken,
      body: { title: 'Show', city: 'Lagos', venue: 'Hall', startsAt: new Date(T0.getTime() + 10 * DAY_MS).toISOString() },
    });
    const eventId = created.payload.event.id;
    const tiered = await requestJson(`/api/events/${eventId}/tiers`, {
      method: 'POST', token: orgToken,
      body: { name: 'General', priceCents: 5000, capacity: 1 },
    });
    const tierId = tiered.payload.tier.id;
    await requestJson(`/api/events/${eventId}/publish`, { method: 'POST', token: orgToken });

    // Seats remain: waitlist is NOT_SOLD_OUT.
    const notSoldOut = await requestJson('/api/waitlist', {
      method: 'POST', token: adaToken, body: { tierId, quantity: 1 },
    });
    assert.equal(notSoldOut.status, 409);
    assert.equal(notSoldOut.payload.error.code, 'NOT_SOLD_OUT');

    const booked = await requestJson('/api/bookings', {
      method: 'POST', token: ownerToken, body: { tierId, quantity: 1 },
    });
    const reference = booked.payload.booking.reference;
    await requestJson(`/api/bookings/${reference}/pay`, {
      method: 'POST', token: ownerToken, body: { paymentToken: 'tok_valid' },
    });

    // The refund is visible BEFORE confirming the cancel.
    const preview = await requestJson(`/api/bookings/${reference}/refund-preview`, { token: ownerToken });
    assert.equal(preview.status, 200);
    assert.equal(preview.payload.preview.refundCents, 5000);
    assert.equal(preview.payload.preview.percentage, 100);

    // Ada and Bayo join; Ada joining again is ALREADY_ON_WAITLIST.
    assert.equal((await requestJson('/api/waitlist', { method: 'POST', token: adaToken, body: { tierId, quantity: 1 } })).status, 201);
    const repeat = await requestJson('/api/waitlist', { method: 'POST', token: adaToken, body: { tierId, quantity: 1 } });
    assert.equal(repeat.status, 409);
    assert.equal(repeat.payload.error.code, 'ALREADY_ON_WAITLIST');
    assert.equal((await requestJson('/api/waitlist', { method: 'POST', token: bayoToken, body: { tierId, quantity: 1 } })).status, 201);

    // Owner cancels paid: full refund, seat freed exactly once, offered to Ada.
    const cancelled = await requestJson(`/api/bookings/${reference}/cancel`, { method: 'POST', token: ownerToken });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.payload.booking.status, 'refunded');
    assert.equal(cancelled.payload.refundCents, 5000);

    const again = await requestJson(`/api/bookings/${reference}/cancel`, { method: 'POST', token: ownerToken });
    assert.equal(again.status, 409);

    const adaOffer = await requestJson(`/api/waitlist/offer?tierId=${tierId}`, { token: adaToken });
    assert.ok(adaOffer.payload.offer, 'Ada holds the offer');
    assert.equal(adaOffer.payload.offer.quantity, 1);
    assert.notEqual(adaOffer.payload.offer.userId, booked.payload.booking.userId);

    // Ada lets it expire; the job passes it to Bayo; Ada is now too late.
    clock.advance(OFFER_DURATION_MS + 1);
    await server.maintenanceJob.run();

    const lateAccept = await requestJson('/api/waitlist/accept', {
      method: 'POST', token: adaToken, body: { tierId },
    });
    assert.equal(lateAccept.status, 409);
    assert.equal(lateAccept.payload.error.code, 'OFFER_EXPIRED');

    const accepted = await requestJson('/api/waitlist/accept', {
      method: 'POST', token: bayoToken, body: { tierId },
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.payload.booking.status, 'pending');
  });
});
