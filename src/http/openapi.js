const errorRef = { $ref: '#/components/schemas/ErrorResponse' };

function jsonResponse(description, schema) {
  return {
    description,
    content: { 'application/json': { schema } },
  };
}

function errorResponse(description) {
  return jsonResponse(description, errorRef);
}

export const OPENAPI_SPEC = {
  openapi: '3.1.0',
  info: {
    title: 'Event Ticketing API',
    version: '0.2.0',
    description: 'Build 9 REST API with authentication, roles, SQLite persistence, atomic seat reservation, refund-by-policy cancellation, timed waitlist offers, hold expiry, and signed-QR staff check-in.',
  },
  servers: [{ url: 'http://localhost:3000' }],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Bearer token returned by /api/auth/signup or /api/auth/login.',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message'],
            properties: {
              code: { type: 'string', example: 'VALIDATION' },
              message: { type: 'string', example: 'Title is required' },
            },
          },
        },
      },
      User: {
        type: 'object',
        required: ['id', 'name', 'email', 'role'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'Ada' },
          email: { type: 'string', format: 'email', example: 'ada@example.com' },
          role: { type: 'string', enum: ['attendee', 'organizer', 'staff'] },
        },
      },
      AuthResponse: {
        type: 'object',
        required: ['user', 'token'],
        properties: {
          user: { $ref: '#/components/schemas/User' },
          token: { type: 'string' },
        },
      },
      Event: {
        type: 'object',
        required: ['id', 'organizerId', 'title', 'city', 'venue', 'startsAt', 'status'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          organizerId: { type: 'string', format: 'uuid' },
          title: { type: 'string', example: 'Lagos Jazz Night' },
          city: { type: 'string', example: 'Lagos' },
          venue: { type: 'string', example: 'Muson Centre' },
          startsAt: { type: 'string', format: 'date-time' },
          status: { type: 'string', enum: ['draft', 'published'] },
        },
      },
      Tier: {
        type: 'object',
        required: ['id', 'eventId', 'name', 'priceCents', 'capacity', 'sold'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          eventId: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'General' },
          priceCents: { type: 'integer', minimum: 0, example: 500000 },
          capacity: { type: 'integer', minimum: 1, example: 100 },
          sold: { type: 'integer', minimum: 0, example: 0 },
        },
      },
      EventSummary: {
        type: 'object',
        required: ['id', 'title', 'city', 'venue', 'startsAt', 'status', 'tierCount', 'minPriceCents', 'seatsLeft'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          title: { type: 'string' },
          city: { type: 'string' },
          venue: { type: 'string' },
          startsAt: { type: 'string', format: 'date-time' },
          status: { type: 'string', enum: ['published'] },
          tierCount: { type: 'integer' },
          minPriceCents: { type: ['integer', 'null'] },
          seatsLeft: { type: 'integer' },
        },
      },
      EventWithTiers: {
        allOf: [
          { $ref: '#/components/schemas/Event' },
          {
            type: 'object',
            required: ['tiers'],
            properties: {
              tiers: { type: 'array', items: { $ref: '#/components/schemas/Tier' } },
            },
          },
        ],
      },
      Booking: {
        type: 'object',
        required: ['id', 'reference', 'userId', 'tierId', 'quantity', 'amountCents', 'status', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          reference: { type: 'string', example: 'AB3K9M2P' },
          userId: { type: 'string', format: 'uuid' },
          tierId: { type: 'string', format: 'uuid' },
          quantity: { type: 'integer', minimum: 1, maximum: 10 },
          amountCents: { type: 'integer', minimum: 0 },
          status: { type: 'string', enum: ['pending', 'paid', 'cancelled', 'refunded', 'checked_in'] },
          createdAt: { type: 'string', format: 'date-time' },
          paidAt: { type: 'string', format: 'date-time' },
          cancelledAt: { type: 'string', format: 'date-time' },
          refundCents: { type: 'integer', minimum: 0 },
          expiresAt: { type: 'string', format: 'date-time' },
          checkedInAt: { type: 'string', format: 'date-time' },
          ticketToken: { type: ['string', 'null'], description: 'Signed QR ticket payload (reference + issued-at only); present for paid bookings returned to their owner.' },
        },
      },
      WaitlistEntry: {
        type: 'object',
        required: ['id', 'tierId', 'userId', 'quantity', 'status', 'createdAt'],
        properties: {
          id: { type: 'string', format: 'uuid' },
          tierId: { type: 'string', format: 'uuid' },
          userId: { type: 'string', format: 'uuid' },
          quantity: { type: 'integer', minimum: 1, maximum: 10 },
          status: { type: 'string', enum: ['waiting', 'offered', 'accepted', 'expired'] },
          createdAt: { type: 'string', format: 'date-time' },
          offeredAt: { type: ['string', 'null'], format: 'date-time' },
          expiresAt: { type: ['string', 'null'], format: 'date-time' },
          bookingReference: { type: ['string', 'null'] },
          position: { type: 'integer', minimum: 1 },
        },
      },
      RefundPreview: {
        type: 'object',
        required: ['reference', 'status', 'amountCents', 'refundCents', 'percentage'],
        properties: {
          reference: { type: 'string' },
          status: { type: 'string' },
          amountCents: { type: 'integer', minimum: 0 },
          refundCents: { type: 'integer', minimum: 0 },
          percentage: { type: 'integer', enum: [0, 50, 100] },
          eventStartsAt: { type: 'string', format: 'date-time' },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        summary: 'Health check',
        responses: {
          200: jsonResponse('Server is healthy', {
            type: 'object',
            required: ['status'],
            properties: { status: { type: 'string', example: 'ok' } },
          }),
        },
      },
    },
    '/api/auth/signup': {
      post: {
        summary: 'Create a new account and return a bearer token',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  name: { type: 'string', example: 'Ada' },
                  email: { type: 'string', format: 'email', example: 'ada@example.com' },
                  password: { type: 'string', minLength: 8, example: 'secret123' },
                  role: { type: 'string', enum: ['attendee', 'organizer', 'staff'], default: 'attendee' },
                },
              },
            },
          },
        },
        responses: {
          201: jsonResponse('Account created', { $ref: '#/components/schemas/AuthResponse' }),
          400: errorResponse('Validation error'),
          409: errorResponse('Email already taken'),
        },
      },
    },
    '/api/auth/login': {
      post: {
        summary: 'Log in and receive a bearer token',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          200: jsonResponse('Logged in', { $ref: '#/components/schemas/AuthResponse' }),
          401: errorResponse('Invalid credentials'),
        },
      },
    },
    '/api/auth/me': {
      get: {
        summary: 'Return the currently authenticated user',
        security: [{ BearerAuth: [] }],
        responses: {
          200: jsonResponse('Authenticated user', {
            type: 'object',
            required: ['user'],
            properties: { user: { $ref: '#/components/schemas/User' } },
          }),
          401: errorResponse('Missing or invalid token'),
        },
      },
    },
    '/api/events': {
      get: {
        summary: 'Search, filter, and sort published events',
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string' } },
          { name: 'city', in: 'query', schema: { type: 'string' } },
          { name: 'from', in: 'query', schema: { type: 'string' } },
          { name: 'to', in: 'query', schema: { type: 'string' } },
          { name: 'maxPriceCents', in: 'query', schema: { type: 'integer', minimum: 0 } },
          { name: 'onlyAvailable', in: 'query', schema: { type: 'boolean' } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['date', 'price', 'availability'], default: 'date' } },
        ],
        responses: {
          200: jsonResponse('Published event summaries', {
            type: 'object',
            required: ['events'],
            properties: { events: { type: 'array', items: { $ref: '#/components/schemas/EventSummary' } } },
          }),
          400: errorResponse('Invalid filter or sort parameter'),
        },
      },
      post: {
        summary: 'Create a draft event (organizer only)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['title', 'city', 'startsAt'],
                properties: {
                  title: { type: 'string' },
                  city: { type: 'string' },
                  venue: { type: 'string' },
                  startsAt: { type: 'string', format: 'date-time' },
                },
              },
            },
          },
        },
        responses: {
          201: jsonResponse('Draft event created', {
            type: 'object',
            required: ['event'],
            properties: { event: { $ref: '#/components/schemas/Event' } },
          }),
          400: errorResponse('Validation or JSON error'),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Organizer role required'),
        },
      },
    },
    '/api/organizer/events': {
      get: {
        summary: 'List all events owned by the signed-in organizer',
        security: [{ BearerAuth: [] }],
        responses: {
          200: jsonResponse('Organizer events with tiers', {
            type: 'object',
            required: ['events'],
            properties: { events: { type: 'array', items: { $ref: '#/components/schemas/EventWithTiers' } } },
          }),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Organizer role required'),
        },
      },
    },
    '/api/events/{id}': {
      get: {
        summary: 'Get an event and its ticket tiers',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: jsonResponse('Event details with tiers', {
            type: 'object',
            required: ['event'],
            properties: { event: { $ref: '#/components/schemas/EventWithTiers' } },
          }),
          404: errorResponse('Event not found'),
        },
      },
    },
    '/api/events/{id}/tiers': {
      post: {
        summary: 'Add a ticket tier to an event (owning organizer only)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'priceCents', 'capacity'],
                properties: {
                  name: { type: 'string' },
                  priceCents: { type: 'integer', minimum: 0 },
                  capacity: { type: 'integer', minimum: 1 },
                },
              },
            },
          },
        },
        responses: {
          201: jsonResponse('Ticket tier created', {
            type: 'object',
            required: ['tier'],
            properties: { tier: { $ref: '#/components/schemas/Tier' } },
          }),
          400: errorResponse('Validation or JSON error'),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Caller is not the event organizer'),
          404: errorResponse('Event not found'),
        },
      },
    },
    '/api/events/{id}/publish': {
      post: {
        summary: 'Publish an event (owning organizer only)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: jsonResponse('Event published', {
            type: 'object',
            required: ['event'],
            properties: { event: { $ref: '#/components/schemas/Event' } },
          }),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Caller is not the event organizer'),
          404: errorResponse('Event not found'),
          409: errorResponse('Event has no ticket tiers'),
        },
      },
    },
    '/api/events/{id}/unpublish': {
      post: {
        summary: 'Unpublish an event back to draft (owning organizer only)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: jsonResponse('Event unpublished', {
            type: 'object',
            required: ['event'],
            properties: { event: { $ref: '#/components/schemas/Event' } },
          }),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Caller is not the event organizer'),
          404: errorResponse('Event not found'),
          409: errorResponse('Event is not currently published'),
        },
      },
    },
    '/api/bookings': {
      get: {
        summary: 'List bookings belonging to the signed-in attendee',
        security: [{ BearerAuth: [] }],
        responses: {
          200: jsonResponse('Attendee bookings', {
            type: 'object',
            required: ['bookings'],
            properties: { bookings: { type: 'array', items: { $ref: '#/components/schemas/Booking' } } },
          }),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Attendee role required'),
        },
      },
      post: {
        summary: 'Book tickets from a published event tier (attendee only)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['tierId', 'quantity'],
                properties: {
                  tierId: { type: 'string', format: 'uuid' },
                  quantity: { type: 'integer', minimum: 1, maximum: 10 },
                },
              },
            },
          },
        },
        responses: {
          201: jsonResponse('Pending booking created', {
            type: 'object',
            required: ['booking'],
            properties: { booking: { $ref: '#/components/schemas/Booking' } },
          }),
          400: errorResponse('Validation or JSON error'),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Attendee role required'),
          404: errorResponse('Ticket tier not found'),
          409: errorResponse('Sold out or event not published'),
        },
      },
    },
    '/api/bookings/{reference}': {
      get: {
        summary: 'Get a booking by its reference code (owner only)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'reference', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: jsonResponse('Booking details', {
            type: 'object',
            required: ['booking'],
            properties: { booking: { $ref: '#/components/schemas/Booking' } },
          }),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Attendee role required'),
          404: errorResponse('Booking not found'),
        },
      },
    },
    '/api/bookings/{reference}/pay': {
      post: {
        summary: 'Pay for a pending booking via mock payment gateway (owner only)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'reference', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['paymentToken'],
                properties: { paymentToken: { type: 'string', example: 'tok_valid' } },
              },
            },
          },
        },
        responses: {
          200: jsonResponse('Booking paid', {
            type: 'object',
            required: ['booking'],
            properties: { booking: { $ref: '#/components/schemas/Booking' } },
          }),
          400: errorResponse('Validation or JSON error'),
          401: errorResponse('Missing or invalid token'),
          402: errorResponse('Payment declined'),
          403: errorResponse('Attendee role required'),
          404: errorResponse('Booking not found'),
          409: errorResponse('Invalid state transition, or BOOKING_EXPIRED when the unpaid hold has run out'),
        },
      },
    },
    '/api/bookings/{reference}/cancel': {
      post: {
        summary: 'Cancel a booking (owner only): pending cancels free, paid refunds by policy',
        description:
          'Pending bookings cancel with no refund. Paid bookings refund 100% at 7+ days before the event, 50% at 2+ days, otherwise 0 (status refunded when money returns, else cancelled), via the mock gateway. Seats are released exactly once (compare-and-set on status); cancelling again is rejected. Freed seats are offered to the waitlist.',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'reference', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: jsonResponse('Booking cancelled or refunded', {
            type: 'object',
            required: ['booking'],
            properties: {
              booking: { $ref: '#/components/schemas/Booking' },
              refundCents: { type: 'integer', minimum: 0 },
            },
          }),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Attendee role required'),
          404: errorResponse('Booking not found'),
          409: errorResponse('Already cancelled/refunded, or EVENT_STARTED after the event has begun'),
        },
      },
    },
    '/api/bookings/{reference}/refund-preview': {
      get: {
        summary: 'Preview the refund for cancelling this booking (owner only)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'reference', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: jsonResponse('Refund preview', {
            type: 'object',
            required: ['preview'],
            properties: { preview: { $ref: '#/components/schemas/RefundPreview' } },
          }),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Attendee role required'),
          404: errorResponse('Booking not found'),
          409: errorResponse('Booking can no longer be cancelled, or the event has started'),
        },
      },
    },
    '/api/waitlist': {
      get: {
        summary: 'List my active waitlist entries and offers (attendee only)',
        security: [{ BearerAuth: [] }],
        responses: {
          200: jsonResponse('My waitlist entries', {
            type: 'object',
            required: ['entries'],
            properties: { entries: { type: 'array', items: { $ref: '#/components/schemas/WaitlistEntry' } } },
          }),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Attendee role required'),
        },
      },
      post: {
        summary: 'Join the waitlist for a sold-out tier (attendee only)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['tierId'],
                properties: {
                  tierId: { type: 'string', format: 'uuid' },
                  quantity: { type: 'integer', minimum: 1, maximum: 10, default: 1 },
                },
              },
            },
          },
        },
        responses: {
          201: jsonResponse('Added to the waitlist', {
            type: 'object',
            required: ['entry'],
            properties: { entry: { $ref: '#/components/schemas/WaitlistEntry' } },
          }),
          400: errorResponse('Validation error'),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Attendee role required'),
          404: errorResponse('Ticket tier not found'),
          409: errorResponse('NOT_SOLD_OUT when seats remain, or ALREADY_ON_WAITLIST for a repeat join'),
        },
      },
    },
    '/api/waitlist/offer': {
      get: {
        summary: 'Get my current waitlist offer for a tier, if any (attendee only)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'tierId', in: 'query', required: true, schema: { type: 'string' } }],
        responses: {
          200: jsonResponse('My offer (or null)', {
            type: 'object',
            required: ['offer'],
            properties: { offer: { allOf: [{ $ref: '#/components/schemas/WaitlistEntry' }, { type: 'null' }] } },
          }),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Attendee role required'),
          404: errorResponse('Ticket tier not found'),
        },
      },
    },
    '/api/waitlist/accept': {
      post: {
        summary: 'Accept my waitlist offer, creating a pending booking (attendee only)',
        security: [{ BearerAuth: [] }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  tierId: { type: 'string', format: 'uuid' },
                  offerId: { type: 'string', format: 'uuid' },
                },
              },
            },
          },
        },
        responses: {
          200: jsonResponse('Offer accepted; pending booking created (pay it to confirm)', {
            type: 'object',
            required: ['booking'],
            properties: {
              booking: { $ref: '#/components/schemas/Booking' },
              offer: { $ref: '#/components/schemas/WaitlistEntry' },
            },
          }),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Attendee role required'),
          404: errorResponse('No waitlist offer found for you'),
          409: errorResponse('OFFER_EXPIRED after the offer deadline'),
        },
      },
    },
    '/api/waitlist/{id}/accept': {
      post: {
        summary: 'Accept a waitlist offer by offer id (or tier id) (attendee only)',
        security: [{ BearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: jsonResponse('Offer accepted; pending booking created', {
            type: 'object',
            required: ['booking'],
            properties: {
              booking: { $ref: '#/components/schemas/Booking' },
              offer: { $ref: '#/components/schemas/WaitlistEntry' },
            },
          }),
          401: errorResponse('Missing or invalid token'),
          403: errorResponse('Attendee role required'),
          404: errorResponse('No waitlist offer found for you'),
          409: errorResponse('OFFER_EXPIRED after the offer deadline'),
        },
      },
    },
    '/api/checkin': {
      post: {
        summary: 'Check in a ticket by its signed QR code (staff only)',
        description:
          'Verifies the HMAC-signed ticket token (payload: booking reference + issued-at only), then atomically transitions the booking paid -> checked_in in a single UPDATE, so simultaneous scans admit exactly one person. Forged codes are INVALID_TICKET; a repeat scan is ALREADY_CHECKED_IN with the first-used time in error.details. Optionally restrict to one event with eventId (WRONG_EVENT otherwise).',
        security: [{ BearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['token'],
                properties: {
                  token: { type: 'string', description: 'Contents of the ticket QR code (aliases: code, ticketToken, qr)' },
                  eventId: { type: 'string', format: 'uuid', description: 'Optional: only admit tickets for this event' },
                },
              },
            },
          },
        },
        responses: {
          200: jsonResponse('Ticket admitted and checked in', {
            type: 'object',
            required: ['booking', 'checkedInAt'],
            properties: {
              booking: { $ref: '#/components/schemas/Booking' },
              checkedInAt: { type: 'string', format: 'date-time' },
              admitted: { type: 'boolean' },
              eventId: { type: ['string', 'null'] },
              eventTitle: { type: ['string', 'null'] },
            },
          }),
          401: errorResponse('Missing/invalid staff token, or INVALID_TICKET for a forged code'),
          403: errorResponse('Staff role required'),
          404: errorResponse('Ticket booking not recognised'),
          409: errorResponse('ALREADY_CHECKED_IN (duplicate scan), WRONG_EVENT, or booking cancelled/refunded/not paid'),
          429: errorResponse('Too many check-in attempts from this IP'),
        },
      },
    },
  },
};
