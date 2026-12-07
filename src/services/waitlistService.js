import { HOLD_DURATION_MS, OFFER_DURATION_MS } from '../config.js';
import { DomainError } from '../domain/errors.js';
import { newId, referenceCode } from '../domain/ids.js';
import { requireQuantity } from '../domain/validation.js';
import { nowISO, nowMs, toMs } from '../lib/clock.js';

function requireUserId(userId) {
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new DomainError('UNAUTHENTICATED', 'Authentication required');
  }
  return userId.trim();
}

const ACTIVE_STATUSES = new Set(['waiting', 'offered']);

// Waitlist + timed offers (S11, S12).
//
// Seat accounting: tier.sold counts every seat that is not on general sale —
// pending/paid bookings AND seats held for a live waitlist offer. So when a
// booking is cancelled, freeing its seats and immediately offering them
// re-reserves them for the person at the head of the queue: nobody else can
// book them while the offer is live ("a waitlist offer really holds the
// seats"). If the offer expires, its seats are released and re-offered to
// the next person in line.
export function createWaitlistService({
  repository,
  clock,
  holdDurationMs,
  offerDurationMs,
  holdMs,
  offerMs,
}) {
  const holdMsValue = holdDurationMs ?? holdMs ?? HOLD_DURATION_MS;
  const offerMsValue = offerDurationMs ?? offerMs ?? OFFER_DURATION_MS;

  const now = () => nowMs(clock);
  const nowIso = () => nowISO(clock);

  async function casWaitlistStatus(id, expectedStatus, patch) {
    if (typeof repository.compareAndSetWaitlistStatus === 'function') {
      return repository.compareAndSetWaitlistStatus(id, expectedStatus, patch);
    }
    // Fallback for repositories without CAS (kept for simple test doubles).
    const current = await repository.findWaitlistEntryById(id);
    if (!current || current.status !== expectedStatus) return null;
    const changes = typeof patch === 'string' ? { status: patch } : { ...patch };
    return repository.updateWaitlistEntry({ ...current, ...changes });
  }

  async function listEntries(tierId) {
    if (typeof repository.listWaitlistEntries !== 'function') return [];
    return repository.listWaitlistEntries(tierId);
  }

  async function expireEntryIfDue(entry) {
    if (entry.status !== 'offered' || !entry.expiresAt) return null;
    if (now() < toMs(entry.expiresAt)) return null;
    const expired = await casWaitlistStatus(entry.id, 'offered', { status: 'expired' });
    if (!expired) return null; // someone else already handled this offer
    await repository.releaseSeats(entry.tierId, entry.quantity);
    return expired;
  }

  // Expire every due offer for one tier, WITHOUT offering yet (the caller
  // offers once, after all releases, via refreshTier/offerFreedSeats).
  async function expireDueOffers(tierId) {
    const expired = [];
    for (const entry of await listEntries(tierId)) {
      const done = await expireEntryIfDue(entry);
      if (done) expired.push(done);
    }
    return expired;
  }

  // Offer currently-free seats to the head of the queue, repeatedly while
  // seats and waiting people remain. Strict FIFO: if the head wants more
  // seats than are free, nobody is skipped (Build 1 rule).
  async function offerFreedSeats(tierId) {
    const offers = [];
    if (typeof repository.listWaitlistEntries !== 'function') return offers;

    for (;;) {
      const tier = await repository.findTierById(tierId);
      if (!tier) break;
      const head = (await listEntries(tierId)).find((entry) => entry.status === 'waiting');
      if (!head) break;
      if (tier.capacity - tier.sold < head.quantity) break;

      const reserved = await repository.reserveSeats(tierId, head.quantity);
      if (!reserved) break;

      const offered = await casWaitlistStatus(head.id, 'waiting', {
        status: 'offered',
        offeredAt: nowIso(),
        expiresAt: new Date(now() + offerMsValue).toISOString(),
      });
      if (!offered) {
        // Lost a race for this entry: give the seats back and stop, rather
        // than looping on the same head forever.
        await repository.releaseSeats(tierId, head.quantity);
        break;
      }
      offers.push(offered);
    }
    return offers;
  }

  async function refreshTier(tierId) {
    const expired = await expireDueOffers(tierId);
    const offers = await offerFreedSeats(tierId);
    return { expired, offers };
  }

  async function getTierOrThrow(tierId) {
    const tier = await repository.findTierById(tierId);
    if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found');
    return tier;
  }

  const service = {
    async joinWaitlist({ userId, tierId, quantity = 1 }) {
      const actor = requireUserId(userId);
      const validQuantity = requireQuantity(quantity);
      const tier = await getTierOrThrow(tierId);

      const event = await repository.findEventById(tier.eventId);
      if (!event || event.status !== 'published') {
        throw new DomainError('INVALID_STATE', 'Event is not open for booking');
      }

      // Bring offers up to date first: an expired offer may have just passed
      // its seats to the next person, so "seats remain" is judged after that.
      await refreshTier(tierId);

      const currentTier = await repository.findTierById(tierId);
      const seatsLeft = currentTier.capacity - currentTier.sold;
      if (seatsLeft >= validQuantity) {
        throw new DomainError('NOT_SOLD_OUT', 'Seats are still available for this tier, so book them instead');
      }

      const entries = await listEntries(tierId);
      if (entries.some((entry) => entry.userId === actor && ACTIVE_STATUSES.has(entry.status))) {
        throw new DomainError('ALREADY_ON_WAITLIST', 'You are already on the waitlist for this tier');
      }

      const entry = await repository.createWaitlistEntry({
        id: newId(),
        tierId,
        userId: actor,
        quantity: validQuantity,
        status: 'waiting',
        createdAt: nowIso(),
        offeredAt: null,
        expiresAt: null,
        bookingReference: null,
      });

      const active = (await listEntries(tierId)).filter((e) => ACTIVE_STATUSES.has(e.status));
      const position = active.findIndex((e) => e.id === entry.id) + 1;
      return { ...entry, position: position >= 1 ? position : active.length };
    },

    async listWaitlist(tierId) {
      await getTierOrThrow(tierId);
      await refreshTier(tierId);
      return listEntries(tierId);
    },

    // My active entries (waiting + offered), after expiring stale offers.
    async listMyWaitlist(userId) {
      const actor = requireUserId(userId);
      if (typeof repository.listWaitlistEntriesByUser !== 'function') return [];
      const mine = await repository.listWaitlistEntriesByUser(actor);
      for (const tierId of new Set(mine.map((entry) => entry.tierId))) {
        await refreshTier(tierId);
      }
      const refreshed = await repository.listWaitlistEntriesByUser(actor);
      return refreshed.filter((entry) => ACTIVE_STATUSES.has(entry.status));
    },

    async getMyOffer({ userId, tierId }) {
      const actor = requireUserId(userId);
      await getTierOrThrow(tierId);
      await refreshTier(tierId);
      const entries = await listEntries(tierId);
      return entries.find((e) => e.userId === actor && e.status === 'offered') ?? null;
    },

    // Expire every due offer (all tiers, or one tier) and pass each freed
    // seat to the next person waiting. Used by the maintenance job and
    // lazily by the methods above.
    async processExpiredOffers(tierId) {
      if (tierId) {
        const { expired } = await refreshTier(tierId);
        return expired;
      }
      if (typeof repository.listWaitlistEntriesByStatus !== 'function') return [];
      const offered = await repository.listWaitlistEntriesByStatus('offered');
      const expired = [];
      const affectedTiers = new Set();
      for (const entry of offered) {
        const done = await expireEntryIfDue(entry);
        if (done) {
          expired.push(done);
          affectedTiers.add(entry.tierId);
        }
      }
      for (const affectedTierId of affectedTiers) {
        await offerFreedSeats(affectedTierId);
      }
      return expired;
    },

    async acceptOffer({ userId, tierId, offerId, id }) {
      const actor = requireUserId(userId);
      const wantedId = offerId ?? id;

      let entry = null;
      if (wantedId) {
        entry = await repository.findWaitlistEntryById(wantedId);
        if (entry && entry.userId !== actor) entry = null; // not yours: pretend it does not exist
        if (!entry && !tierId) {
          // The route's :id may be a tier id rather than an offer id.
          entry = (await listEntries(wantedId)).find(
            (e) => e.userId === actor && e.status === 'offered',
          );
          if (entry) tierId = wantedId;
        }
      }
      if (!entry && tierId) {
        const entries = await listEntries(tierId);
        entry = entries.find((e) => e.userId === actor && e.status === 'offered') ?? null;
        if (!entry) {
          const expiredMine = entries.find((e) => e.userId === actor && e.status === 'expired');
          if (expiredMine) {
            throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
          }
        }
      }
      if (!entry) {
        throw new DomainError('NOT_FOUND', 'No waitlist offer found for you');
      }
      if (entry.status === 'expired') {
        throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
      }
      if (entry.status !== 'offered') {
        throw new DomainError('INVALID_STATE', 'You have not been offered seats yet');
      }

      // The deadline is the deadline, even if no job has run yet: expire this
      // offer (passing the seats to the next person) and reject the accept.
      if (entry.expiresAt && now() >= toMs(entry.expiresAt)) {
        await expireEntryIfDue(entry);
        await offerFreedSeats(entry.tierId);
        throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
      }

      const claimed = await casWaitlistStatus(entry.id, 'offered', { status: 'accepted' });
      if (!claimed) {
        const fresh = await repository.findWaitlistEntryById(entry.id);
        if (fresh?.status === 'expired' || (fresh?.expiresAt && now() >= toMs(fresh.expiresAt))) {
          throw new DomainError('OFFER_EXPIRED', 'This waitlist offer has expired');
        }
        throw new DomainError('INVALID_STATE', 'This waitlist offer is no longer available');
      }

      const tier = await getTierOrThrow(entry.tierId);
      // The seats are already counted in tier.sold (reserved when the offer
      // was made), so accepting must NOT reserve them again — it converts
      // the held seats into a normal pending booking the user then pays for.
      let reference;
      do {
        reference = referenceCode();
      } while (await repository.findBookingByReference(reference));

      const booking = await repository.createBooking({
        id: newId(),
        reference,
        userId: actor,
        tierId: entry.tierId,
        quantity: entry.quantity,
        amountCents: tier.priceCents * entry.quantity,
        status: 'pending',
        createdAt: nowIso(),
        expiresAt: new Date(now() + holdMsValue).toISOString(),
        refundCents: 0,
      });

      const updated =
        (await repository.updateWaitlistEntry({ ...claimed, bookingReference: booking.reference })) ??
        claimed;
      return { booking, offer: updated, entry: updated };
    },

    // Aliases with the names other parts of the app (and readers) may expect.
    offerNextOnWaitlist(tierId) {
      return offerFreedSeats(tierId);
    },
    offerNext(tierId) {
      return offerFreedSeats(tierId);
    },
    offerFreedSeats,
    refreshTier,
    expireDueOffers,
    accept(tierIdOrInput, maybeUserId) {
      const input =
        tierIdOrInput && typeof tierIdOrInput === 'object'
          ? tierIdOrInput
          : { tierId: tierIdOrInput, userId: maybeUserId };
      return service.acceptOffer(input);
    },
  };

  return service;
}
