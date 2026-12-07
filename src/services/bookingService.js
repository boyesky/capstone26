import { HOLD_DURATION_MS, TICKET_TOKEN_SECRET } from '../config.js';
import { assertTransition } from '../domain/bookingStateMachine.js';
import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { calculateRefund, calculateRefundDetails } from '../domain/refundPolicy.js';
import { requireQuantity, requireText, soldOutError } from '../domain/validation.js';
import { nowDate, nowISO, nowMs, toMs } from '../lib/clock.js';
import { signTicketToken } from '../lib/ticketToken.js';
import { createSeatService } from './seatService.js';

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

// Compare-and-set on the booking status: only the single caller that changes
// the status (e.g. paid -> refunded) may go on to refund and release seats.
// Everyone else gets null and must do neither — that is what makes
// "cancel twice" release the seats exactly once, even under concurrency.
async function casBookingStatus(repository, reference, expectedStatus, patch) {
  if (typeof repository.compareAndSetBookingStatus === 'function') {
    return repository.compareAndSetBookingStatus(reference, expectedStatus, patch);
  }
  // Fallback for repositories without CAS (kept for simple test doubles).
  const current = await repository.findBookingByReference(reference);
  if (!current || current.status !== expectedStatus) return null;
  const changes = typeof patch === 'string' ? { status: patch } : { ...patch };
  return repository.updateBooking({ ...current, ...changes });
}

export function createBookingService({
  repository,
  paymentGateway,
  clock,
  seatService,
  waitlistService,
  holdDurationMs,
  holdMs,
  ticketTokenSecret = TICKET_TOKEN_SECRET,
  ticketSecret,
}) {
  const holdMsValue = holdDurationMs ?? holdMs ?? HOLD_DURATION_MS;
  const ticketSecretValue = ticketSecret ?? ticketTokenSecret;

  // Signed QR payload for a paid booking: only { ref, iat } inside the token,
  // issued at the paid-at time so re-fetching "My tickets" yields the same code.
  function issueTicketToken(booking) {
    if (!ticketSecretValue) return null;
    if (booking.status !== 'paid' && booking.status !== 'checked_in') return null;
    try {
      const issuedAtMs = toMs(booking.paidAt ?? booking.createdAt);
      return signTicketToken(booking.reference, {
        secret: ticketSecretValue,
        iatSeconds: Math.floor(issuedAtMs / 1000),
      });
    } catch {
      return null;
    }
  }
  // The seat service offers freed seats to the waitlist. It is stateless
  // (all state lives in the repository), so building a default one here is
  // safe for callers that still construct this service the Build 4 way.
  const seats =
    seatService ?? createSeatService({ repository, clock, waitlistService, holdDurationMs: holdMsValue });

  const now = () => nowMs(clock);
  const nowIso = () => nowISO(clock);

  function bookingExpiresAtMs(booking) {
    if (booking.expiresAt) return toMs(booking.expiresAt);
    return toMs(booking.createdAt) + holdMsValue;
  }

  async function offerFreedSeats(tierId) {
    if (typeof seats.handleSeatsFreed === 'function') return seats.handleSeatsFreed(tierId);
    if (typeof seats.offerFreedSeats === 'function') return seats.offerFreedSeats(tierId);
    if (typeof waitlistService?.offerFreedSeats === 'function') return waitlistService.offerFreedSeats(tierId);
    return [];
  }

  async function eventForBooking(booking) {
    const tier = await repository.findTierById(booking.tierId);
    if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
    const event = await repository.findEventById(tier.eventId);
    if (!event) throw new DomainError('NOT_FOUND', 'Event not found');
    return { tier, event };
  }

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

        const createdMs = now();
        const booking = {
          id: newId(),
          reference,
          userId: actor,
          tierId: tier.id,
          quantity: validQuantity,
          amountCents: reservedTier.priceCents * validQuantity,
          status: 'pending',
          createdAt: new Date(createdMs).toISOString(),
          expiresAt: new Date(createdMs + holdMsValue).toISOString(),
          refundCents: 0,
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

      // An expired hold can never be paid (S10) — whether the maintenance
      // job has already cancelled it or the deadline has only just passed.
      // Paid/refunded bookings keep the normal state-machine answer.
      if (
        (booking.status === 'pending' || booking.status === 'cancelled') &&
        now() >= bookingExpiresAtMs(booking)
      ) {
        throw new DomainError('BOOKING_EXPIRED', 'This booking hold has expired');
      }

      assertTransition(booking.status, 'paid');

      const charge = await paymentGateway.charge({
        amountCents: booking.amountCents,
        reference: booking.reference,
        paymentToken: token,
      });

      if (!charge.approved) {
        throw new DomainError('PAYMENT_DECLINED', charge.reason ?? 'Payment was declined');
      }

      // CAS pending -> paid: if the expiry job cancelled this hold while the
      // charge was in flight, the CAS fails instead of resurrecting it.
      const paid = await casBookingStatus(repository, booking.reference, 'pending', {
        status: 'paid',
        paidAt: nowIso(),
      });
      if (!paid) {
        throw new DomainError('BOOKING_EXPIRED', 'This booking hold has expired');
      }
      return { ...paid, ticketToken: issueTicketToken(paid) };
    },

    // What cancelling would refund, shown to the user BEFORE they confirm.
    async getRefundPreview({ userId, reference }) {
      const booking = await getOwnedBooking(repository, reference, userId);

      if (booking.status === 'pending') {
        return {
          reference: booking.reference,
          status: booking.status,
          amountCents: booking.amountCents,
          refundCents: 0,
          percentage: 0,
        };
      }
      if (booking.status !== 'paid') {
        // Throws INVALID_TRANSITION for cancelled/refunded/checked_in.
        assertTransition(booking.status, 'cancelled');
      }

      const { event } = await eventForBooking(booking);
      const details = calculateRefundDetails({
        amountCents: booking.amountCents,
        startsAt: event.startsAt,
        now: nowDate(clock),
      });
      return {
        reference: booking.reference,
        status: booking.status,
        amountCents: booking.amountCents,
        refundCents: details.refundCents,
        percentage: details.percentage,
        eventStartsAt: event.startsAt,
      };
    },

    async cancelBooking({ userId, reference }) {
      const booking = await getOwnedBooking(repository, reference, userId);
      const cancelledAt = nowIso();

      if (booking.status === 'pending') {
        assertTransition(booking.status, 'cancelled');
        // CAS first: only the winner releases the seats (below).
        const updated = await casBookingStatus(repository, booking.reference, 'pending', {
          status: 'cancelled',
          cancelledAt,
          refundCents: 0,
        });
        if (!updated) {
          throw new DomainError('INVALID_TRANSITION', 'Cannot transition booking from cancelled to cancelled');
        }
        await repository.releaseSeats(booking.tierId, booking.quantity);
        await offerFreedSeats(booking.tierId);
        return updated;
      }

      if (booking.status === 'paid') {
        const { event } = await eventForBooking(booking);
        // Throws EVENT_STARTED once the event has begun: nothing changes then.
        const refundCents = calculateRefund({
          amountCents: booking.amountCents,
          startsAt: event.startsAt,
          now: nowDate(clock),
        });
        const targetStatus = refundCents > 0 ? 'refunded' : 'cancelled';
        assertTransition(booking.status, targetStatus);

        // Compare-and-set BEFORE refunding/releasing: a second (even
        // simultaneous) cancel loses the CAS, so the gateway is called and
        // the seats are released exactly once.
        const updated = await casBookingStatus(repository, booking.reference, 'paid', {
          status: targetStatus,
          cancelledAt,
          refundCents,
        });
        if (!updated) {
          throw new DomainError(
            'INVALID_TRANSITION',
            `Cannot transition booking from ${targetStatus} to ${targetStatus}`,
          );
        }

        if (paymentGateway && typeof paymentGateway.refund === 'function') {
          const refund = await paymentGateway.refund({
            amountCents: refundCents,
            reference: booking.reference,
          });
          if (refund && refund.approved === false) {
            throw new DomainError('REFUND_FAILED', refund.reason ?? 'Refund was declined');
          }
        }

        await repository.releaseSeats(booking.tierId, booking.quantity);
        await offerFreedSeats(booking.tierId);
        return updated;
      }

      // cancelled / refunded / checked_in: the state machine rejects it, and
      // because we never reach the release above, seats are not freed twice.
      assertTransition(booking.status, 'cancelled');
      return booking; // unreachable: assertTransition always throws here
    },

    async getBooking({ userId, reference }) {
      const booking = await getOwnedBooking(repository, reference, userId);
      return { ...booking, ticketToken: issueTicketToken(booking) };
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
            ticketToken: issueTicketToken(booking),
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
