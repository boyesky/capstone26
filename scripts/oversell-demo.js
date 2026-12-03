import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createEventService } from '../src/services/eventService.js';

const repository = createSqliteRepository();
const eventService = createEventService({ repository });
const bookingService = createBookingService({
  repository,
  paymentGateway: createMockPaymentGateway(),
});

try {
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
    capacity: 10,
  });
  await eventService.publishEvent({ organizerId: 'org-1', eventId: event.id });

  // Leave exactly 1 seat remaining (9 of 10 sold).
  for (let i = 1; i <= 9; i += 1) {
    await bookingService.bookTickets({
      userId: `early-buyer-${i}`,
      tierId: tier.id,
      quantity: 1,
    });
  }

  console.log('Capacity: 10, Seats left before rush: 1');
  console.log('Firing 50 concurrent booking requests for the last seat...');

  const results = await Promise.all(
    Array.from({ length: 50 }, (_, index) =>
      bookingService
        .bookTickets({
          userId: `racer-${index + 1}`,
          tierId: tier.id,
          quantity: 1,
        })
        .then(
          (booking) => ({ ok: true, reference: booking.reference }),
          (error) => ({ ok: false, code: error.code }),
        ),
    ),
  );

  const succeeded = results.filter((r) => r.ok).length;
  const soldOut = results.filter((r) => !r.ok && r.code === 'SOLD_OUT').length;
  const updatedTier = await repository.findTierById(tier.id);
  const totalBookings = repository.db
    .prepare('SELECT COUNT(*) AS count FROM bookings WHERE tier_id = ?')
    .get(tier.id).count;

  console.log(`Bookings succeeded in rush: ${succeeded}`);
  console.log(`Rejected with SOLD_OUT:     ${soldOut}`);
  console.log(`ticket_tiers.sold column:   ${updatedTier.sold} / ${updatedTier.capacity}`);
  console.log(`Total rows in bookings:     ${totalBookings}`);
} finally {
  repository.close();
}
