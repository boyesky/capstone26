import { TOKEN_SECRET } from '../config.js';
import { DomainError } from '../domain/errors.js';
import { requireRole, requireUser } from './guards.js';
import { OPENAPI_SPEC } from './openapi.js';

function requireJsonObject(body) {
  if (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new DomainError('VALIDATION', 'Request body must be a JSON object');
  }
  return body;
}

function parseOptionalInt(value) {
  if (value === undefined || value === '') return undefined;
  return Number(value);
}

function optionalUser(request, secret) {
  try {
    return requireUser(request, { secret });
  } catch {
    return null;
  }
}

export function registerApiRoutes(router, { eventService, bookingService, tokenSecret = TOKEN_SECRET }) {
  router.get('/openapi.json', () => ({ status: 200, body: OPENAPI_SPEC }));

  router.post('/api/events', async ({ request, body }) => {
    const user = requireRole(requireUser(request, { secret: tokenSecret }), 'organizer');
    const payload = requireJsonObject(body);
    const event = await eventService.createEvent({
      organizerId: user.id,
      title: payload.title,
      city: payload.city,
      venue: payload.venue,
      startsAt: payload.startsAt,
    });
    return { status: 201, body: { event } };
  });

  router.get('/api/organizer/events', async ({ request }) => {
    const user = requireRole(requireUser(request, { secret: tokenSecret }), 'organizer');
    const events = await eventService.listOrganizerEvents(user.id);
    return { status: 200, body: { events } };
  });

  router.post('/api/events/:id/tiers', async ({ request, params, body }) => {
    const user = requireRole(requireUser(request, { secret: tokenSecret }), 'organizer');
    const payload = requireJsonObject(body);
    const tier = await eventService.addTier({
      organizerId: user.id,
      eventId: params.id,
      name: payload.name,
      priceCents: payload.priceCents,
      capacity: payload.capacity,
    });
    return { status: 201, body: { tier } };
  });

  router.post('/api/events/:id/publish', async ({ request, params }) => {
    const user = requireRole(requireUser(request, { secret: tokenSecret }), 'organizer');
    const event = await eventService.publishEvent({
      organizerId: user.id,
      eventId: params.id,
    });
    return { status: 200, body: { event } };
  });

  router.post('/api/events/:id/unpublish', async ({ request, params }) => {
    const user = requireRole(requireUser(request, { secret: tokenSecret }), 'organizer');
    const event = await eventService.unpublishEvent({
      organizerId: user.id,
      eventId: params.id,
    });
    return { status: 200, body: { event } };
  });

  router.get('/api/events', async ({ query }) => {
    const events = await eventService.searchPublishedEvents({
      q: query.q || undefined,
      city: query.city || undefined,
      from: query.from || undefined,
      to: query.to || undefined,
      maxPriceCents: parseOptionalInt(query.maxPriceCents),
      onlyAvailable: query.onlyAvailable === 'true' || query.onlyAvailable === '1',
      sort: query.sort || 'date',
    });
    return { status: 200, body: { events } };
  });

  router.get('/api/events/:id', async ({ request, params }) => {
    const viewer = optionalUser(request, tokenSecret);
    const event = await eventService.getEvent({
      eventId: params.id,
      viewerId: viewer?.id,
    });
    return { status: 200, body: { event } };
  });

  router.post('/api/bookings', async ({ request, body }) => {
    const user = requireRole(requireUser(request, { secret: tokenSecret }), 'attendee');
    const payload = requireJsonObject(body);
    const booking = await bookingService.bookTickets({
      userId: user.id,
      tierId: payload.tierId,
      quantity: payload.quantity,
    });
    return { status: 201, body: { booking } };
  });

  router.get('/api/bookings', async ({ request }) => {
    const user = requireRole(requireUser(request, { secret: tokenSecret }), 'attendee');
    const bookings = await bookingService.listUserBookings(user.id);
    return { status: 200, body: { bookings } };
  });

  router.get('/api/bookings/:reference', async ({ request, params }) => {
    const user = requireRole(requireUser(request, { secret: tokenSecret }), 'attendee');
    const booking = await bookingService.getBooking({
      userId: user.id,
      reference: params.reference,
    });
    return { status: 200, body: { booking } };
  });

  router.post('/api/bookings/:reference/pay', async ({ request, params, body }) => {
    const user = requireRole(requireUser(request, { secret: tokenSecret }), 'attendee');
    const payload = requireJsonObject(body);
    const booking = await bookingService.payForBooking({
      userId: user.id,
      reference: params.reference,
      paymentToken: payload.paymentToken,
    });
    return { status: 200, body: { booking } };
  });

  router.post('/api/bookings/:reference/cancel', async ({ request, params }) => {
    const user = requireRole(requireUser(request, { secret: tokenSecret }), 'attendee');
    const booking = await bookingService.cancelBooking({
      userId: user.id,
      reference: params.reference,
    });
    return { status: 200, body: { booking } };
  });

  return router;
}
