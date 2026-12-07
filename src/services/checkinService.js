import { TICKET_TOKEN_SECRET } from '../config.js';
import { assertTransition } from '../domain/bookingStateMachine.js';
import { DomainError } from '../domain/errors.js';
import { nowISO } from '../lib/clock.js';
import { verifyTicketToken } from '../lib/ticketToken.js';

// Staff check-in (S14, S15).
//
// Flow: verify the signed ticket token first (a forged or edited code never
// reaches the database), then claim admission with ONE atomic UPDATE
// paid -> checked_in (see repository.checkInBooking). Two staff scanning
// the same code at the same moment therefore admit exactly one person: the
// loser's UPDATE changes no row, and only then do we read the booking to
// explain why (duplicate, wrong event, cancelled/refunded, ...).

export function createCheckinService({
  repository,
  clock,
  ticketTokenSecret = TICKET_TOKEN_SECRET,
  ticketSecret,
  secret,
}) {
  const secretValue = ticketSecret ?? secret ?? ticketTokenSecret;

  async function atomicCheckIn(reference, checkedInAt, eventId) {
    if (typeof repository.checkInBooking === 'function') {
      return repository.checkInBooking(reference, checkedInAt, eventId);
    }
    if (typeof repository.atomicallyCheckInBooking === 'function') {
      return repository.atomicallyCheckInBooking(reference, checkedInAt, eventId);
    }
    // Fallback for simple test doubles without an atomic claim.
    const current = await repository.findBookingByReference(reference);
    if (!current || current.status !== 'paid') return null;
    if (eventId) {
      const tier = await repository.findTierById(current.tierId);
      if (!tier || tier.eventId !== eventId) return null;
    }
    return repository.updateBooking({ ...current, status: 'checked_in', checkedInAt });
  }

  async function explainRejection(reference, eventId) {
    const booking = await repository.findBookingByReference(reference);
    if (!booking) {
      throw new DomainError('INVALID_TICKET', 'This ticket code is not recognised');
    }

    if (booking.status === 'checked_in') {
      const firstUsedAt = booking.checkedInAt ?? null;
      throw new DomainError(
        'ALREADY_CHECKED_IN',
        firstUsedAt
          ? `This ticket was already used at ${firstUsedAt}`
          : 'This ticket has already been used',
        { checkedInAt: firstUsedAt, firstCheckedInAt: firstUsedAt },
      );
    }

    if (eventId && booking.status === 'paid') {
      const tier = await repository.findTierById(booking.tierId);
      if (!tier || tier.eventId !== eventId) {
        throw new DomainError('WRONG_EVENT', 'This ticket is for a different event');
      }
    }

    if (booking.status === 'cancelled' || booking.status === 'refunded') {
      throw new DomainError('INVALID_STATE', 'This booking was cancelled and its ticket is no longer valid');
    }

    // pending (never paid) and anything else the state machine does not allow
    // into checked_in: assertTransition produces the INVALID_TRANSITION error.
    assertTransition(booking.status, 'checked_in');
    throw new DomainError('INVALID_STATE', 'This ticket cannot be checked in');
  }

  const service = {
    async checkIn({ userId, role, token, code, ticketToken, eventId } = {}) {
      // Staff only (the route guard enforces this too; enforcing here keeps
      // the service safe when called directly).
      if (role !== undefined && role !== 'staff') {
        throw new DomainError('FORBIDDEN', 'Only staff can check in tickets');
      }
      if (role === undefined && !userId) {
        throw new DomainError('UNAUTHENTICATED', 'Authentication required');
      }

      const rawCode = token ?? code ?? ticketToken;
      // Throws INVALID_TICKET for edited/made-up codes and
      // TICKET_SECRET_NOT_CONFIGURED when no secret is set.
      const { ref: reference } = verifyTicketToken(rawCode, { secret: secretValue });

      const checkedInAt = nowISO(clock);
      const booking = await atomicCheckIn(reference, checkedInAt, eventId || undefined);
      if (booking) {
        const tier = await repository.findTierById(booking.tierId).catch(() => null);
        const event = tier ? await repository.findEventById(tier.eventId).catch(() => null) : null;
        return {
          admitted: true,
          booking,
          checkedInAt: booking.checkedInAt ?? checkedInAt,
          eventId: event?.id ?? tier?.eventId ?? null,
          eventTitle: event?.title ?? null,
        };
      }

      await explainRejection(reference, eventId);
      // Unreachable: explainRejection always throws.
      throw new DomainError('INVALID_STATE', 'This ticket cannot be checked in');
    },

    // Friendly aliases.
    scanTicket(input) {
      return service.checkIn(input);
    },
    checkin(input) {
      return service.checkIn(input);
    },
  };

  return service;
}
