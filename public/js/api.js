import { mockBookings, mockEvents, mockTiers } from './mockData.js';

const MAX_TICKETS_PER_BOOKING = 10;
const HOLD_DURATION_MS = 10 * 60 * 1000;

class ApiError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

function clone(value) {
  return structuredClone(value);
}

function summarizeEvent(event) {
  const tiers = mockTiers.filter((t) => t.eventId === event.id);
  return {
    id: event.id,
    title: event.title,
    city: event.city,
    venue: event.venue,
    startsAt: event.startsAt,
    status: event.status,
    tierCount: tiers.length,
    minPriceCents: tiers.length ? Math.min(...tiers.map((t) => t.priceCents)) : null,
    seatsLeft: tiers.reduce((total, t) => total + (t.capacity - t.sold), 0),
  };
}

function makeReference() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let ref = '';
  for (let i = 0; i < 8; i += 1) {
    ref += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return ref;
}

export async function listEvents({ q, city, maxPriceCents, sort = 'date' } = {}) {
  const text = q?.trim().toLowerCase();
  const wantedCity = city?.trim().toLowerCase();

  let summaries = mockEvents
    .filter((event) => event.status === 'published')
    .map(summarizeEvent)
    .filter((event) => {
      if (text && !`${event.title} ${event.venue}`.toLowerCase().includes(text)) return false;
      if (wantedCity && event.city.toLowerCase() !== wantedCity) return false;
      if (maxPriceCents !== undefined && maxPriceCents !== null && maxPriceCents !== '') {
        const limit = Number(maxPriceCents);
        if (!Number.isInteger(limit) || limit < 0) {
          throw new ApiError('VALIDATION', 'maxPriceCents must be a whole number of cents');
        }
        if (event.minPriceCents === null || event.minPriceCents > limit) return false;
      }
      return true;
    });

  const byTitle = (a, b) => a.title.localeCompare(b.title);
  if (sort === 'price') {
    summaries = [...summaries].sort(
      (a, b) => (a.minPriceCents ?? Infinity) - (b.minPriceCents ?? Infinity) || byTitle(a, b),
    );
  } else if (sort === 'availability') {
    summaries = [...summaries].sort((a, b) => b.seatsLeft - a.seatsLeft || byTitle(a, b));
  } else if (sort === 'date') {
    summaries = [...summaries].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || byTitle(a, b));
  } else {
    throw new ApiError('VALIDATION', 'sort must be date, price, or availability');
  }

  return { events: clone(summaries) };
}

export async function getEvent(eventId) {
  const event = mockEvents.find((item) => item.id === eventId && item.status === 'published');
  if (!event) {
    throw new ApiError('NOT_FOUND', 'Event not found');
  }
  const tiers = mockTiers.filter((tier) => tier.eventId === event.id);
  return { event: { ...clone(event), tiers: clone(tiers) } };
}

export async function createBooking({ tierId, quantity }) {
  const tier = mockTiers.find((item) => item.id === tierId);
  if (!tier) {
    throw new ApiError('NOT_FOUND', 'Ticket tier not found');
  }

  const event = mockEvents.find((item) => item.id === tier.eventId);
  if (!event || event.status !== 'published') {
    throw new ApiError('INVALID_STATE', 'Event is not open for booking');
  }

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_TICKETS_PER_BOOKING) {
    throw new ApiError('VALIDATION', `quantity must be between 1 and ${MAX_TICKETS_PER_BOOKING}`);
  }

  const seatsLeft = tier.capacity - tier.sold;
  if (seatsLeft < quantity) {
    const msg = seatsLeft <= 0 ? `${tier.name} is sold out` : `Only ${seatsLeft} ticket(s) left in ${tier.name}`;
    throw new ApiError('SOLD_OUT', msg);
  }

  tier.sold += quantity;
  const now = Date.now();
  const booking = {
    id: `bkg-${mockBookings.length + 1}`,
    reference: makeReference(),
    userId: 'user-1',
    tierId: tier.id,
    quantity,
    amountCents: tier.priceCents * quantity,
    status: 'pending',
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + HOLD_DURATION_MS).toISOString(),
  };
  mockBookings.push(booking);

  return { booking: clone(booking) };
}

export async function pay(reference, { paymentToken }) {
  const booking = mockBookings.find((item) => item.reference === reference);
  if (!booking) {
    throw new ApiError('NOT_FOUND', 'Booking not found');
  }
  if (booking.status !== 'pending') {
    throw new ApiError('INVALID_TRANSITION', `Cannot pay a ${booking.status} booking`);
  }
  if (booking.expiresAt && Date.now() > new Date(booking.expiresAt).getTime()) {
    throw new ApiError('INVALID_STATE', 'Your seat hold has expired');
  }
  if (typeof paymentToken !== 'string' || !paymentToken.trim()) {
    throw new ApiError('VALIDATION', 'Select a mock payment method');
  }
  if (paymentToken === 'tok_decline' || paymentToken.startsWith('tok_decline_')) {
    throw new ApiError('PAYMENT_DECLINED', 'Your mock card was declined. Please try another card.');
  }

  booking.status = 'paid';
  booking.paidAt = new Date().toISOString();
  return { booking: clone(booking) };
}
