import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';

async function setupTier(repository, { capacity = 10, preBooked = 9 } = {}) {
  const eventService = createEventService({ repository });
  const bookingService = createBookingService({
    repository,
    paymentGateway: createMockPaymentGateway(),
  });

  const event = await eventService.createEvent({
    organizerId: 'org-1',
    title: 'Last Ticket Concert',
    city: 'Lagos',
    venue: 'Eko Hotel',
    startsAt: '2026-12-20T20:00:00Z',
  });
  const tier = await eventService.addTier({
    organizerId: 'org-1',
    eventId: event.id,
    name: 'General',
    priceCents: 500000,
    capacity,
  });
  await eventService.publishEvent({ organizerId: 'org-1', eventId: event.id });

  const initialBookings = [];
  for (let i = 1; i <= preBooked; i += 1) {
    initialBookings.push(
      await bookingService.bookTickets({
        userId: `early-${i}`,
        tierId: tier.id,
        quantity: 1,
      }),
    );
  }

  return { bookingService, tier, initialBookings };
}

describe('S08: the last ticket is sold to only one person (SQLite)', () => {
  it('50 simultaneous bookings for 1 seat give exactly 1 success and 49 SOLD_OUT', async () => {
    const repository = createSqliteRepository();
    try {
      const { bookingService, tier } = await setupTier(repository, { capacity: 10, preBooked: 9 });

      const outcomes = await Promise.all(
        Array.from({ length: 50 }, (_, index) =>
          bookingService
            .bookTickets({
              userId: `racer-${index + 1}`,
              tierId: tier.id,
              quantity: 1,
            })
            .then(
              (booking) => ({ ok: true, booking }),
              (error) => ({ ok: false, code: error.code }),
            ),
        ),
      );

      const successes = outcomes.filter((o) => o.ok);
      const soldOuts = outcomes.filter((o) => !o.ok && o.code === 'SOLD_OUT');
      const finalTier = await repository.findTierById(tier.id);
      const bookingRows = repository.db
        .prepare('SELECT COUNT(*) AS count FROM bookings WHERE tier_id = ?')
        .get(tier.id).count;

      assert.equal(successes.length, 1);
      assert.equal(soldOuts.length, 49);
      assert.equal(finalTier.sold, 10);
      assert.equal(bookingRows, 10);
    } finally {
      repository.close();
    }
  });

  it('never sells more seats than capacity when concurrent buyers ask for multiple tickets', async () => {
    const repository = createSqliteRepository();
    try {
      const { bookingService, tier } = await setupTier(repository, { capacity: 5, preBooked: 0 });

      const outcomes = await Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          bookingService
            .bookTickets({
              userId: `group-${index + 1}`,
              tierId: tier.id,
              quantity: 2,
            })
            .then(
              () => ({ ok: true }),
              (error) => ({ ok: false, code: error.code }),
            ),
        ),
      );

      const successes = outcomes.filter((o) => o.ok).length;
      const soldOuts = outcomes.filter((o) => !o.ok && o.code === 'SOLD_OUT').length;
      const finalTier = await repository.findTierById(tier.id);

      assert.equal(successes, 2);
      assert.equal(soldOuts, 8);
      assert.equal(finalTier.sold, 4);
    } finally {
      repository.close();
    }
  });

  it('a seat freed by a cancellation can be won again by exactly one person', async () => {
    const repository = createSqliteRepository();
    try {
      const { bookingService, tier, initialBookings } = await setupTier(repository, {
        capacity: 5,
        preBooked: 5,
      });

      await bookingService.cancelBooking({
        userId: initialBookings[0].userId,
        reference: initialBookings[0].reference,
      });

      const outcomes = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          bookingService
            .bookTickets({
              userId: `waiter-${index + 1}`,
              tierId: tier.id,
              quantity: 1,
            })
            .then(
              () => ({ ok: true }),
              (error) => ({ ok: false, code: error.code }),
            ),
        ),
      );

      assert.equal(outcomes.filter((o) => o.ok).length, 1);
      assert.equal(outcomes.filter((o) => !o.ok && o.code === 'SOLD_OUT').length, 19);
      assert.equal((await repository.findTierById(tier.id)).sold, 5);
    } finally {
      repository.close();
    }
  });
});

describe('S08: the in-memory repository keeps the same promise', () => {
  it('50 simultaneous bookings for 1 seat give exactly 1 success and 49 SOLD_OUT', async () => {
    const repository = createMemoryRepository();
    const { bookingService, tier } = await setupTier(repository, { capacity: 10, preBooked: 9 });

    const outcomes = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        bookingService
          .bookTickets({
            userId: `racer-${index + 1}`,
            tierId: tier.id,
            quantity: 1,
          })
          .then(
            () => ({ ok: true }),
            (error) => ({ ok: false, code: error.code }),
          ),
      ),
    );

    assert.equal(outcomes.filter((o) => o.ok).length, 1);
    assert.equal(outcomes.filter((o) => !o.ok && o.code === 'SOLD_OUT').length, 49);
    assert.equal((await repository.findTierById(tier.id)).sold, 10);
  });
});
