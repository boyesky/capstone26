import { DomainError } from '../domain/errors.js';

export function createMemoryRepository() {
  const users = new Map();
  const usersByEmail = new Map();
  const events = new Map();
  const tiers = new Map();
  const bookings = new Map();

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
      const record = { ...booking };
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

    async updateBooking(booking) {
      if (!bookings.has(booking.reference)) return null;
      const record = { ...booking };
      bookings.set(record.reference, record);
      return { ...record };
    },
  };
}
