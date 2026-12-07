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
  return booking;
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
      'INSERT INTO bookings (id, reference, user_id, tier_id, quantity, amount_cents, status, created_at, paid_at, cancelled_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ),
    selectBookingByReference: db.prepare('SELECT * FROM bookings WHERE reference = ?'),
    selectBookingsByUser: db.prepare('SELECT * FROM bookings WHERE user_id = ? ORDER BY created_at DESC'),
    updateBooking: db.prepare(
      'UPDATE bookings SET status = ?, paid_at = ?, cancelled_at = ? WHERE reference = ?',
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
      );
      return mapBooking(statements.selectBookingByReference.get(booking.reference));
    },

    async findBookingByReference(reference) {
      return mapBooking(statements.selectBookingByReference.get(reference));
    },

    async listBookingsByUser(userId) {
      return statements.selectBookingsByUser.all(userId).map(mapBooking);
    },

    async updateBooking(booking) {
      const result = statements.updateBooking.run(
        booking.status,
        booking.paidAt ?? null,
        booking.cancelledAt ?? null,
        booking.reference,
      );
      if (result.changes === 0) return null;
      return mapBooking(statements.selectBookingByReference.get(booking.reference));
    },
  };
}
