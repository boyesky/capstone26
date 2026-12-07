import { openDatabase } from '../db/connection.js';
import { DomainError } from '../domain/errors.js';

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
  };
}

function mapEvent(row) {
  if (!row) return null;
  return {
    id: row.id,
    organizerId: row.organizer_id,
    title: row.title,
    city: row.city,
    venue: row.venue,
    startsAt: row.starts_at,
    status: row.status,
  };
}

function mapTier(row) {
  if (!row) return null;
  return {
    id: row.id,
    eventId: row.event_id,
    name: row.name,
    priceCents: row.price_cents,
    capacity: row.capacity,
    sold: row.sold,
  };
}

function mapBooking(row) {
  if (!row) return null;
  const booking = {
    id: row.id,
    reference: row.reference,
    userId: row.user_id,
    tierId: row.tier_id,
    quantity: row.quantity,
    amountCents: row.amount_cents,
    status: row.status,
    createdAt: row.created_at,
  };
  if (row.paid_at !== null) booking.paidAt = row.paid_at;
  if (row.cancelled_at !== null) booking.cancelledAt = row.cancelled_at;
  if (row.checked_in_at !== null && row.checked_in_at !== undefined) booking.checkedInAt = row.checked_in_at;
  booking.refundCents = row.refund_cents ?? 0;
  booking.expiresAt = row.expires_at ?? null;
  return booking;
}

function mapWaitlistEntry(row) {
  if (!row) return null;
  return {
    id: row.id,
    tierId: row.tier_id,
    userId: row.user_id,
    quantity: row.quantity,
    status: row.status,
    createdAt: row.created_at,
    offeredAt: row.offered_at ?? null,
    expiresAt: row.expires_at ?? null,
    bookingReference: row.booking_reference ?? null,
  };
}

export function createSqliteRepository({ path = ':memory:' } = {}) {
  const db = openDatabase(path);

  const statements = {
    ensureUser: db.prepare('INSERT OR IGNORE INTO users (id) VALUES (?)'),
    insertUser: db.prepare(
      'INSERT INTO users (id, name, email, password_hash, role) VALUES (?, ?, ?, ?, ?)',
    ),
    selectUserByEmail: db.prepare('SELECT * FROM users WHERE LOWER(email) = LOWER(?)'),
    selectUserById: db.prepare('SELECT * FROM users WHERE id = ?'),
    selectUserByRole: db.prepare('SELECT * FROM users WHERE role = ? LIMIT 1'),
    insertEvent: db.prepare(
      'INSERT INTO events (id, organizer_id, title, city, venue, starts_at, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ),
    selectEventById: db.prepare('SELECT * FROM events WHERE id = ?'),
    updateEvent: db.prepare(
      'UPDATE events SET title = ?, city = ?, venue = ?, starts_at = ?, status = ? WHERE id = ?',
    ),
    selectAllEvents: db.prepare('SELECT * FROM events'),
    selectEventsByOrganizer: db.prepare('SELECT * FROM events WHERE organizer_id = ?'),
    insertTier: db.prepare(
      'INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, sold) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    selectTierById: db.prepare('SELECT * FROM ticket_tiers WHERE id = ?'),
    selectTiersByEvent: db.prepare('SELECT * FROM ticket_tiers WHERE event_id = ?'),
    updateTier: db.prepare(
      'UPDATE ticket_tiers SET name = ?, price_cents = ?, capacity = ?, sold = ? WHERE id = ?',
    ),
    reserveSeats: db.prepare(
      'UPDATE ticket_tiers SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity',
    ),
    releaseSeats: db.prepare(
      'UPDATE ticket_tiers SET sold = sold - ? WHERE id = ? AND sold >= ?',
    ),
    insertBooking: db.prepare(
      'INSERT INTO bookings (id, reference, user_id, tier_id, quantity, amount_cents, status, created_at, paid_at, cancelled_at, refund_cents, expires_at, checked_in_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ),
    selectBookingByReference: db.prepare('SELECT * FROM bookings WHERE reference = ?'),
    selectBookingsByUser: db.prepare('SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC'),
    selectBookingsByStatus: db.prepare('SELECT * FROM bookings WHERE status = ? ORDER BY created_at'),
    selectAllBookings: db.prepare('SELECT * FROM bookings ORDER BY created_at'),
    updateBooking: db.prepare(
      'UPDATE bookings SET status = ?, paid_at = ?, cancelled_at = ?, refund_cents = ?, expires_at = ?, checked_in_at = ? WHERE reference = ?',
    ),
    // Compare-and-set on status: the row changes only if it is still in the
    // expected status. changes === 0 means another request already moved it.
    compareAndSetBookingStatus: db.prepare(
      'UPDATE bookings SET status = ?, paid_at = ?, cancelled_at = ?, refund_cents = ?, expires_at = ?, checked_in_at = ? WHERE reference = ? AND status = ?',
    ),
    // The door claim (Build 9): ONE atomic UPDATE paid -> checked_in. Two
    // simultaneous scans run this same statement; SQLite serialises them, so
    // exactly one changes a row and is admitted.
    checkInBooking: db.prepare(
      "UPDATE bookings SET status = 'checked_in', checked_in_at = ? WHERE reference = ? AND status = 'paid'",
    ),
    checkInBookingForEvent: db.prepare(
      "UPDATE bookings SET status = 'checked_in', checked_in_at = ? WHERE reference = ? AND status = 'paid' AND tier_id IN (SELECT id FROM ticket_tiers WHERE event_id = ?)",
    ),
    insertWaitlistEntry: db.prepare(
      'INSERT INTO waitlist_entries (id, tier_id, user_id, quantity, status, created_at, offered_at, expires_at, booking_reference) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ),
    selectWaitlistEntryById: db.prepare('SELECT * FROM waitlist_entries WHERE id = ?'),
    selectWaitlistEntriesByTier: db.prepare(
      'SELECT * FROM waitlist_entries WHERE tier_id = ? ORDER BY created_at, rowid',
    ),
    selectWaitlistEntriesByStatus: db.prepare(
      'SELECT * FROM waitlist_entries WHERE status = ? ORDER BY created_at, rowid',
    ),
    selectWaitlistEntriesByUser: db.prepare(
      'SELECT * FROM waitlist_entries WHERE user_id = ? ORDER BY created_at, rowid',
    ),
    updateWaitlistEntry: db.prepare(
      'UPDATE waitlist_entries SET status = ?, offered_at = ?, expires_at = ?, booking_reference = ? WHERE id = ?',
    ),
    compareAndSetWaitlistStatus: db.prepare(
      'UPDATE waitlist_entries SET status = ?, offered_at = ?, expires_at = ?, booking_reference = ? WHERE id = ? AND status = ?',
    ),
  };

  return {
    db,

    close() {
      db.close();
    },

    async createUser(user) {
      const email = user.email ? user.email.trim().toLowerCase() : null;
      try {
        statements.insertUser.run(
          user.id,
          user.name ?? '',
          email,
          user.passwordHash ?? '',
          user.role ?? 'attendee',
        );
      } catch (error) {
        if (String(error?.message).includes('UNIQUE')) {
          throw new DomainError('EMAIL_TAKEN', 'An account with this email already exists');
        }
        throw error;
      }
      return mapUser(statements.selectUserById.get(user.id));
    },

    async findUserByEmail(email) {
      if (typeof email !== 'string') return null;
      return mapUser(statements.selectUserByEmail.get(email.trim().toLowerCase()));
    },

    async findUserById(id) {
      return mapUser(statements.selectUserById.get(id));
    },

    async hasUserWithRole(role) {
      return statements.selectUserByRole.get(role) !== undefined;
    },

    async createEvent(event) {
      statements.ensureUser.run(event.organizerId);
      statements.insertEvent.run(
        event.id,
        event.organizerId,
        event.title,
        event.city,
        event.venue ?? '',
        event.startsAt,
        event.status,
      );
      return mapEvent(statements.selectEventById.get(event.id));
    },

    async findEventById(id) {
      return mapEvent(statements.selectEventById.get(id));
    },

    async updateEvent(event) {
      const result = statements.updateEvent.run(
        event.title,
        event.city,
        event.venue ?? '',
        event.startsAt,
        event.status,
        event.id,
      );
      if (result.changes === 0) return null;
      return mapEvent(statements.selectEventById.get(event.id));
    },

    async listEvents() {
      return statements.selectAllEvents.all().map(mapEvent);
    },

    async listEventsByOrganizer(organizerId) {
      return statements.selectEventsByOrganizer.all(organizerId).map(mapEvent);
    },

    async createTier(tier) {
      statements.insertTier.run(
        tier.id,
        tier.eventId,
        tier.name,
        tier.priceCents,
        tier.capacity,
        tier.sold,
      );
      return mapTier(statements.selectTierById.get(tier.id));
    },

    async findTierById(id) {
      return mapTier(statements.selectTierById.get(id));
    },

    async listTiersByEvent(eventId) {
      return statements.selectTiersByEvent.all(eventId).map(mapTier);
    },

    async updateTier(tier) {
      const result = statements.updateTier.run(
        tier.name,
        tier.priceCents,
        tier.capacity,
        tier.sold,
        tier.id,
      );
      if (result.changes === 0) return null;
      return mapTier(statements.selectTierById.get(tier.id));
    },

    async reserveSeats(tierId, quantity) {
      const result = statements.reserveSeats.run(quantity, tierId, quantity);
      if (result.changes === 0) return null;
      return mapTier(statements.selectTierById.get(tierId));
    },

    async releaseSeats(tierId, quantity) {
      const result = statements.releaseSeats.run(quantity, tierId, quantity);
      if (result.changes === 0) return null;
      return mapTier(statements.selectTierById.get(tierId));
    },

    async createBooking(booking) {
      statements.ensureUser.run(booking.userId);
      statements.insertBooking.run(
        booking.id,
        booking.reference,
        booking.userId,
        booking.tierId,
        booking.quantity,
        booking.amountCents,
        booking.status,
        booking.createdAt,
        booking.paidAt ?? null,
        booking.cancelledAt ?? null,
        booking.refundCents ?? 0,
        booking.expiresAt ?? null,
        booking.checkedInAt ?? null,
      );
      return mapBooking(statements.selectBookingByReference.get(booking.reference));
    },

    async findBookingByReference(reference) {
      return mapBooking(statements.selectBookingByReference.get(reference));
    },

    async listBookingsByUser(userId) {
      return statements.selectBookingsByUser.all(userId).map(mapBooking);
    },

    async listBookingsByStatus(status) {
      return statements.selectBookingsByStatus.all(status).map(mapBooking);
    },

    async listAllBookings() {
      return statements.selectAllBookings.all().map(mapBooking);
    },

    async updateBooking(booking) {
      const result = statements.updateBooking.run(
        booking.status,
        booking.paidAt ?? null,
        booking.cancelledAt ?? null,
        booking.refundCents ?? 0,
        booking.expiresAt ?? null,
        booking.checkedInAt ?? null,
        booking.reference,
      );
      if (result.changes === 0) return null;
      return mapBooking(statements.selectBookingByReference.get(booking.reference));
    },

    // Atomic compare-and-set on booking status: only the caller whose
    // expected status still matches changes the row (and may then refund /
    // release seats). Everyone else gets null and must not touch the seats.
    async compareAndSetBookingStatus(reference, expectedStatus, patch) {
      const current = mapBooking(statements.selectBookingByReference.get(reference));
      if (!current) return null;
      const changes = typeof patch === 'string' ? { status: patch } : { ...patch };
      const next = { ...current, ...changes };
      const result = statements.compareAndSetBookingStatus.run(
        next.status,
        next.paidAt ?? null,
        next.cancelledAt ?? null,
        next.refundCents ?? 0,
        next.expiresAt ?? null,
        next.checkedInAt ?? null,
        reference,
        expectedStatus,
      );
      if (result.changes === 0) return null;
      return mapBooking(statements.selectBookingByReference.get(reference));
    },

    // Single atomic UPDATE paid -> checked_in (optionally restricted to one
    // event via its tier). Returns the checked-in booking, or null when the
    // booking is not currently a paid booking for that event.
    async checkInBooking(reference, checkedInAt, eventId) {
      const result = eventId
        ? statements.checkInBookingForEvent.run(checkedInAt, reference, eventId)
        : statements.checkInBooking.run(checkedInAt, reference);
      if (result.changes === 0) return null;
      return mapBooking(statements.selectBookingByReference.get(reference));
    },

    async createWaitlistEntry(entry) {
      try {
        statements.insertWaitlistEntry.run(
          entry.id,
          entry.tierId,
          entry.userId,
          entry.quantity,
          entry.status,
          entry.createdAt,
          entry.offeredAt ?? null,
          entry.expiresAt ?? null,
          entry.bookingReference ?? null,
        );
      } catch (error) {
        if (String(error?.message).includes('UNIQUE')) {
          throw new DomainError('ALREADY_ON_WAITLIST', 'You are already on the waitlist for this tier');
        }
        throw error;
      }
      return mapWaitlistEntry(statements.selectWaitlistEntryById.get(entry.id));
    },

    async findWaitlistEntryById(id) {
      return mapWaitlistEntry(statements.selectWaitlistEntryById.get(id));
    },

    async listWaitlistEntries(tierId) {
      return statements.selectWaitlistEntriesByTier.all(tierId).map(mapWaitlistEntry);
    },

    async listWaitlistEntriesByStatus(status) {
      return statements.selectWaitlistEntriesByStatus.all(status).map(mapWaitlistEntry);
    },

    async listWaitlistEntriesByUser(userId) {
      return statements.selectWaitlistEntriesByUser.all(userId).map(mapWaitlistEntry);
    },

    async updateWaitlistEntry(entry) {
      const result = statements.updateWaitlistEntry.run(
        entry.status,
        entry.offeredAt ?? null,
        entry.expiresAt ?? null,
        entry.bookingReference ?? null,
        entry.id,
      );
      if (result.changes === 0) return null;
      return mapWaitlistEntry(statements.selectWaitlistEntryById.get(entry.id));
    },

    async compareAndSetWaitlistStatus(id, expectedStatus, patch) {
      const current = mapWaitlistEntry(statements.selectWaitlistEntryById.get(id));
      if (!current) return null;
      const changes = typeof patch === 'string' ? { status: patch } : { ...patch };
      const next = { ...current, ...changes };
      const result = statements.compareAndSetWaitlistStatus.run(
        next.status,
        next.offeredAt ?? null,
        next.expiresAt ?? null,
        next.bookingReference ?? null,
        id,
        expectedStatus,
      );
      if (result.changes === 0) return null;
      return mapWaitlistEntry(statements.selectWaitlistEntryById.get(id));
    },
  };
}
