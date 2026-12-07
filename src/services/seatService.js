import { createWaitlistService } from './waitlistService.js';

// Seats are freed in exactly two places: a booking is cancelled/refunded, or
// it expires unpaid. This service is the one "after seats are freed" step
// both paths call: hand the freed seats to the waitlist (which re-reserves
// them as a timed offer for the head of the queue).
export function createSeatService({ repository, waitlistService, clock, holdDurationMs, offerDurationMs, holdMs, offerMs }) {
  const waitlist =
    waitlistService ??
    createWaitlistService({ repository, clock, holdDurationMs, offerDurationMs, holdMs, offerMs });

  async function handleSeatsFreed(tierId) {
    if (!tierId) return [];
    if (typeof waitlist.offerFreedSeats === 'function') return waitlist.offerFreedSeats(tierId);
    if (typeof waitlist.offerNextOnWaitlist === 'function') return waitlist.offerNextOnWaitlist(tierId);
    return [];
  }

  async function releaseSeats(tierId, quantity) {
    const tier = await repository.releaseSeats(tierId, quantity);
    if (tier) await handleSeatsFreed(tierId);
    return tier;
  }

  return {
    handleSeatsFreed,
    offerFreedSeats: handleSeatsFreed,
    onSeatsFreed: handleSeatsFreed,

    releaseSeats,

    async releaseBookingSeats(booking) {
      if (!booking) return null;
      return releaseSeats(booking.tierId, booking.quantity);
    },

    freeSeats: releaseSeats,
    waitlistService: waitlist,
  };
}
