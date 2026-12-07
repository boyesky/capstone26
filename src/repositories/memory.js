import { DomainError } from '../domain/errors.js';

export function createMemoryRepository() {
  const users = new Map();
  const usersByEmail = new Map();
  const events = new Map();
  const tiers = new Map();
  const bookings = new Map();
  const waitlistEntries = new Map(); // id -> entry, insertion order is FIFO order

  function normalizeBooking(booking) {
    return {
      ...booking,
      refundCents: booking.refundCents ?? 0,
      expiresAt: booking.expiresAt ?? null,
      checkedInAt: booking.checkedInAt ?? null,
    };
  }

  // Atomic door claim: synchronous check-and-set paid -> checked_in (with an
  // optional event restriction), mirroring the SQLite single UPDATE.
  function checkInBooking(reference, checkedInAt, eventId) {
    const current = bookings.get(reference);
    if (!current || current.status !== 'paid') return null;
    if (eventId) {
      const tier = tiers.get(current.tierId);
      if (!tier || tier.eventId !== eventId) return null;
    }
    const record = { ...current, status: 'checked_in', checkedInAt };
    bookings.set(reference, record);
    return { ...record };
  }

  function normalizeWaitlistEntry(entry) {
    return {
      offeredAt: null,
      expiresAt: null,
      bookingReference: null,
      ...entry,
    };
  }

  // Compare-and-set: change the status only if it is still `expectedStatus`.
  // This check-and-set runs without an await in between, so two simultaneous
  // cancels cannot both win — the loser sees the new status and gets null.
  function compareAndSetBookingStatus(reference, expectedStatus, patch) {
    const current = bookings.get(reference);
    if (!current || current.status !== expectedStatus) return null;
    const changes = typeof patch === 'string' ? { status: patch } : { ...patch };
    const record = normalizeBooking({ ...current, ...changes });
    bookings.set(reference, record);
    return { ...record };
  }

  function compareAndSetWaitlistStatus(id, expectedStatus, patch) {
    const current = waitlistEntries.get(id);
    if (!current || current.status !== expectedStatus) return null;
    const changes = typeof patch === 'string' ? { status: patch } : { ...patch };
    const record = normalizeWaitlistEntry({ ...current, ...changes });
    waitlistEntries.set(id, record);
    return { ...record };
  }

  return {
    async createUser(user) {
      const email = user.email ? user.email.trim().toLowerCase() : null;
      if (email && usersByEmail.has(email)) {
        throw new DomainError('EMAIL_TAKEN', 'An account with this email already exists');
      }
      const record = { ...user, email };
      users.set(record.id, record);
      if (email) usersByEmail.set(email, record);
      return { ...record };
    },

    async findUserByEmail(email) {
      if (typeof email !== 'string') return null;
      const record = usersByEmail.get(email.trim().toLowerCase());
      return record ? { ...record } : null;
    },

    async findUserById(id) {
      const record = users.get(id);
      return record ? { ...record } : null;
    },

    async hasUserWithRole(role) {
      return [...users.values()].some((user) => user.role === role);
    },

    async createEvent(event) {
      const record = { ...event };
      events.set(record.id, record);
      return { ...record };
    },

    async findEventById(id) {
      const record = events.get(id);
      return record ? { ...record } : null;
    },

    async updateEvent(event) {
      if (!events.has(event.id)) return null;
      const record = { ...event };
      events.set(record.id, record);
      return { ...record };
    },

    async listEvents() {
      return [...events.values()].map((event) => ({ ...event }));
    },

    async listEventsByOrganizer(organizerId) {
      return [...events.values()]
        .filter((event) => event.organizerId === organizerId)
        .map((event) => ({ ...event }));
    },

    async createTier(tier) {
      const record = { ...tier };
      tiers.set(record.id, record);
      return { ...record };
    },

    async findTierById(id) {
      const record = tiers.get(id);
      return record ? { ...record } : null;
    },

    async listTiersByEvent(eventId) {
      return [...tiers.values()]
        .filter((tier) => tier.eventId === eventId)
        .map((tier) => ({ ...tier }));
    },

    async updateTier(tier) {
      if (!tiers.has(tier.id)) return null;
      const record = { ...tier };
      tiers.set(record.id, record);
      return { ...record };
    },

    async reserveSeats(tierId, quantity) {
      const tier = tiers.get(tierId);
      if (!tier || tier.sold + quantity > tier.capacity) return null;
      tier.sold += quantity;
      return { ...tier };
    },

    async releaseSeats(tierId, quantity) {
      const tier = tiers.get(tierId);
      if (!tier || tier.sold < quantity) return null;
      tier.sold -= quantity;
      return { ...tier };
    },

    async createBooking(booking) {
      const record = normalizeBooking(booking);
      bookings.set(record.reference, record);
      return { ...record };
    },

    async findBookingByReference(reference) {
      const record = bookings.get(reference);
      return record ? { ...record } : null;
    },

    async listBookingsByUser(userId) {
      return [...bookings.values()]
        .filter((booking) => booking.userId === userId)
        .map((booking) => ({ ...booking }));
    },

    async listBookingsByStatus(status) {
      return [...bookings.values()]
        .filter((booking) => booking.status === status)
        .map((booking) => ({ ...booking }));
    },

    async listAllBookings() {
      return [...bookings.values()].map((booking) => ({ ...booking }));
    },

    async updateBooking(booking) {
      if (!bookings.has(booking.reference)) return null;
      const record = normalizeBooking(booking);
      bookings.set(record.reference, record);
      return { ...record };
    },

    // The Build 8 exactly-once guard (see compareAndSetBookingStatus above).
    compareAndSetBookingStatus,
    transitionBookingStatus: compareAndSetBookingStatus,
    checkInBooking,
    atomicallyCheckInBooking: checkInBooking,

    async createWaitlistEntry(entry) {
      const record = normalizeWaitlistEntry(entry);
      waitlistEntries.set(record.id, record);
      return { ...record };
    },

    async findWaitlistEntryById(id) {
      const record = waitlistEntries.get(id);
      return record ? { ...record } : null;
    },

    async listWaitlistEntries(tierId) {
      return [...waitlistEntries.values()]
        .filter((entry) => entry.tierId === tierId)
        .map((entry) => ({ ...entry }));
    },

    async listWaitlistEntriesByStatus(status) {
      return [...waitlistEntries.values()]
        .filter((entry) => entry.status === status)
        .map((entry) => ({ ...entry }));
    },

    async listWaitlistEntriesByUser(userId) {
      return [...waitlistEntries.values()]
        .filter((entry) => entry.userId === userId)
        .map((entry) => ({ ...entry }));
    },

    async updateWaitlistEntry(entry) {
      if (!waitlistEntries.has(entry.id)) return null;
      const record = normalizeWaitlistEntry(entry);
      waitlistEntries.set(record.id, record);
      return { ...record };
    },

    compareAndSetWaitlistStatus,
    transitionWaitlistEntry: compareAndSetWaitlistStatus,
  };
}
