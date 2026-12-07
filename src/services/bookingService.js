import { assertTransition } from '../domain/bookingStateMachine.js';
import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { requireQuantity, requireText, soldOutError } from '../domain/validation.js';

function requireUserId(userId) {
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new DomainError('UNAUTHENTICATED', 'Authentication required');
  }
  return userId.trim();
}

async function getOwnedBooking(repository, reference, userId) {
  const actor = requireUserId(userId);
  const booking = await repository.findBookingByReference(reference);
  if (!booking || booking.userId !== actor) {
    throw new DomainError('NOT_FOUND', 'Booking not found');
  }
  return booking;
}

export function createBookingService({ repository, paymentGateway }) {
  return {
    async bookTickets({ userId, tierId, quantity }) {
      const actor = requireUserId(userId);
      const validQuantity = requireQuantity(quantity);

      const tier = await repository.findTierById(tierId);
      if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');

      const event = await repository.findEventById(tier.eventId);
      if (!event || event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'Event is not open for booking');
      }

      const reservedTier = await repository.reserveSeats(tier.id, validQuantity);
      if (!reservedTier) {
        const currentTier = (await repository.findTierById(tier.id)) ?? tier;
        throw soldOutError(currentTier);
      }

      try {
        let reference;
        do {
          reference = referenceCode();
        } while (await repository.findBookingByReference(reference));

        const booking = {
          id: newId(),
          reference,
          userId: actor,
          tierId: tier.id,
          quantity: validQuantity,
          amountCents: reservedTier.priceCents * validQuantity,
          status: 'pending',
          createdAt: new Date().toISOString(),
        };
        return await repository.createBooking(booking);
      } catch (error) {
        await repository.releaseSeats(tier.id, validQuantity);
        throw error;
      }
    },

    async payForBooking({ userId, reference, paymentToken }) {
      const booking = await getOwnedBooking(repository, reference, userId);
      const token = requireText(paymentToken, 'paymentToken');

      assertTransition(booking.status, 'paid');

      const charge = await paymentGateway.charge({
        amountCents: booking.amountCents,
        reference: booking.reference,
        paymentToken: token,
      });

      if (!charge.approved) {
        throw new DomainError('PAYMENT_DECLINED', charge.reason ?? 'Payment was declined');
      }

      booking.status = 'paid';
      booking.paidAt = new Date().toISOString();
      return repository.updateBooking(booking);
    },

    async cancelBooking({ userId, reference }) {
      const booking = await getOwnedBooking(repository, reference, userId);

      assertTransition(booking.status, 'cancelled');
      if (booking.status !== 'pending') {
        throw new DomainError('INVALID_STATE', 'Only pending bookings can be cancelled');
      }

      await repository.releaseSeats(booking.tierId, booking.quantity);

      booking.status = 'cancelled';
      booking.cancelledAt = new Date().toISOString();
      return repository.updateBooking(booking);
    },

    async getBooking({ userId, reference }) {
      return getOwnedBooking(repository, reference, userId);
    },

    async listUserBookings(userId) {
      const actor = requireUserId(userId);
      const bookings = await repository.listBookingsByUser(actor);
      return Promise.all(
        bookings.map(async (booking) => {
          const tier = await repository.findTierById(booking.tierId);
          const event = tier ? await repository.findEventById(tier.eventId) : null;
          return {
            ...booking,
            tierName: tier?.name ?? null,
            eventId: event?.id ?? null,
            eventTitle: event?.title ?? null,
            eventCity: event?.city ?? null,
            eventStartsAt: event?.startsAt ?? null,
          };
        }),
      );
    },
  };
}
