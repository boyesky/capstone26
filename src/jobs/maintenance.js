import { HOLD_DURATION_MS, MAINTENANCE_INTERVAL_MS } from '../config.js';
import { createSeatService } from '../services/seatService.js';
import { createWaitlistService } from '../services/waitlistService.js';
import { nowISO, nowMs, toMs } from '../lib/clock.js';

// Expiry job (S10 + S12): cancel pending bookings whose hold has run out,
// release their seats exactly once (compare-and-set on the status), then
// offer the freed seats to the waitlist. It also expires due waitlist
// offers, passing their seats to the next person in line.
//
// Tests call runMaintenance() directly with a fake clock; the server runs
// the same function on a setInterval (see startMaintenanceJob / server.js).

function normalizeDeps(args) {
  const [first, second] = args;
  // Accept either runMaintenance({ repository, clock, ... }) or, leniently,
  // runMaintenance(repository, clock).
  if (first && typeof first.findTierById === 'function') {
    return { repository: first, clock: second };
  }
  return first ?? {};
}

export function createMaintenanceJob(deps = {}) {
  const {
    repository,
    clock,
    holdDurationMs,
    holdMs,
    waitlistService,
    seatService,
  } = deps;
  const holdMsValue = holdDurationMs ?? holdMs ?? HOLD_DURATION_MS;
  const waitlist =
    waitlistService ?? createWaitlistService({ repository, clock, holdDurationMs: holdMsValue });
  const seats =
    seatService ?? createSeatService({ repository, clock, waitlistService: waitlist });

  async function listPendingBookings() {
    if (typeof repository.listBookingsByStatus === 'function') {
      return repository.listBookingsByStatus('pending');
    }
    if (typeof repository.listAllBookings === 'function') {
      return (await repository.listAllBookings()).filter((b) => b.status === 'pending');
    }
    return [];
  }

  async function casBookingStatus(repo, reference, expectedStatus, patch) {
    if (typeof repo.compareAndSetBookingStatus === 'function') {
      return repo.compareAndSetBookingStatus(reference, expectedStatus, patch);
    }
    const current = await repo.findBookingByReference(reference);
    if (!current || current.status !== expectedStatus) return null;
    const changes = typeof patch === 'string' ? { status: patch } : { ...patch };
    return repo.updateBooking({ ...current, ...changes });
  }

  async function runMaintenance(depsOverride) {
    const repo = depsOverride?.repository ?? repository;
    const activeClock = depsOverride?.clock ?? clock;
    const activeHoldMs = depsOverride?.holdDurationMs ?? depsOverride?.holdMs ?? holdMsValue;
    const activeWaitlist = depsOverride?.waitlistService ?? waitlist;
    const activeSeats = depsOverride?.seatService ?? seats;
    const nowMsValue = nowMs(activeClock);

    // 1. Expire unpaid holds that are older than the hold time.
    const expiredBookings = [];
    const affectedTiers = new Set();
    const pending =
      repo === repository
        ? await listPendingBookings()
        : typeof repo.listBookingsByStatus === 'function'
          ? await repo.listBookingsByStatus('pending')
          : [];

    for (const booking of pending) {
      const expiresAtMs = booking.expiresAt
        ? toMs(booking.expiresAt)
        : toMs(booking.createdAt) + activeHoldMs;
      if (nowMsValue < expiresAtMs) continue; // hold still running

      const cancelled = await casBookingStatus(repo, booking.reference, 'pending', {
        status: 'cancelled',
        cancelledAt: nowISO(activeClock),
        refundCents: 0,
      });
      if (!cancelled) continue; // paid/cancelled meanwhile: release nothing

      await repo.releaseSeats(booking.tierId, booking.quantity);
      expiredBookings.push(cancelled);
      affectedTiers.add(booking.tierId);
    }

    // 2. Expire due waitlist offers (their seats pass to the next person).
    let expiredOffers = [];
    if (typeof activeWaitlist.processExpiredOffers === 'function') {
      expiredOffers = await activeWaitlist.processExpiredOffers();
    }

    // 3. Offer seats freed above to the head of each affected tier's queue.
    const offers = [];
    for (const tierId of affectedTiers) {
      if (typeof activeSeats.handleSeatsFreed === 'function') {
        offers.push(...(await activeSeats.handleSeatsFreed(tierId)));
      } else if (typeof activeWaitlist.offerFreedSeats === 'function') {
        offers.push(...(await activeWaitlist.offerFreedSeats(tierId)));
      }
    }

    return {
      expiredBookings,
      cancelledBookings: expiredBookings,
      expiredOffers,
      offers,
      expiredBookingCount: expiredBookings.length,
      expiredOfferCount: expiredOffers.length,
    };
  }

  let timer = null;

  return {
    run: runMaintenance,
    runMaintenance,

    start(intervalMs = MAINTENANCE_INTERVAL_MS) {
      if (timer) return timer;
      timer = setInterval(() => {
        runMaintenance().catch((error) => {
          console.error('Maintenance job failed:', error);
        });
      }, intervalMs);
      // Never keep a closing process alive just for this timer.
      if (typeof timer.unref === 'function') timer.unref();
      return timer;
    },

    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },

    get running() {
      return timer !== null;
    },
  };
}

export async function runMaintenance(...args) {
  const job = createMaintenanceJob(normalizeDeps(args));
  return job.run();
}

export const expirePendingBookings = runMaintenance;
export const runExpiryJob = runMaintenance;

export function startMaintenanceJob(deps = {}, intervalMs = MAINTENANCE_INTERVAL_MS) {
  const job = createMaintenanceJob(deps);
  job.start(intervalMs);
  return job;
}
