import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createClock } from '../src/lib/clock.js';
import { DomainError } from '../src/domain/errors.js';
import { createQrMatrix, drawQr } from '../public/js/qr.js';
import { createRateLimiter, createCheckinRateLimiter } from '../src/lib/rateLimit.js';
import { SECURITY_HEADERS, CONTENT_SECURITY_POLICY } from '../src/http/securityHeaders.js';
import { signTicketToken, verifyTicketToken } from '../src/lib/ticketToken.js';
import { createMockPaymentGateway } from '../src/lib/mockPaymentGateway.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createBookingService } from '../src/services/bookingService.js';
import { createCheckinService } from '../src/services/checkinService.js';
import { createEventService } from '../src/services/eventService.js';
import { createTicketingServer } from '../src/server.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const T0 = new Date('2026-01-01T00:00:00Z');
const TICKET_SECRET = 'ticket-test-secret';
const LOGIN_SECRET = 'build9-http-secret';

const throwsCode = (fn, code) =>
  assert.throws(fn, (error) => error instanceof DomainError && error.code === code);
const rejectsCode = (fn, code) =>
  assert.rejects(fn, (error) => error instanceof DomainError && error.code === code);

function decodePayloadSegment(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

// Flip the last signature character to a different base64url character.
function forgeSignature(token) {
  const [a, b, sig] = token.split('.');
  const flipped = sig.slice(0, -1) + (sig.endsWith('A') ? 'B' : 'A');
  return `${a}.${b}.${flipped}`;
}

async function makeStack(repository = createMemoryRepository()) {
  const clock = createClock(T0);
  const eventService = createEventService({ repository });
  const bookingService = createBookingService({
    repository,
    paymentGateway: createMockPaymentGateway(),
    clock,
    ticketTokenSecret: TICKET_SECRET,
  });
  const checkinService = createCheckinService({ repository, clock, ticketTokenSecret: TICKET_SECRET });

  const event = await eventService.createEvent({
    organizerId: 'org-1',
    title: 'Door Show',
    city: 'Lagos',
    venue: 'Hall',
    startsAt: new Date(T0.getTime() + 10 * DAY_MS).toISOString(),
  });
  const tier = await eventService.addTier({
    organizerId: 'org-1',
    eventId: event.id,
    name: 'General',
    priceCents: 5000,
    capacity: 10,
  });
  await eventService.publishEvent({ organizerId: 'org-1', eventId: event.id });

  const bookPaid = async (userId = 'ada') => {
    const booking = await bookingService.bookTickets({ userId, tierId: tier.id, quantity: 1 });
    const paid = await bookingService.payForBooking({
      userId,
      reference: booking.reference,
      paymentToken: 'tok_valid',
    });
    return paid; // carries ticketToken
  };

  return { repository, clock, eventService, bookingService, checkinService, event, tier, bookPaid };
}

describe('ticket tokens (src/lib/ticketToken.js)', () => {
  it('round-trips and the payload holds only ref and iat — no personal data', () => {
    const token = signTicketToken('AB3K9M2P', { secret: TICKET_SECRET, iatSeconds: 1767225600 });
    const payload = decodePayloadSegment(token);
    assert.deepEqual(Object.keys(payload).sort(), ['iat', 'ref']);
    assert.equal(payload.ref, 'AB3K9M2P');
    assert.ok(!token.includes('ada'), 'no name/email anywhere in the token text');
    assert.ok(!JSON.stringify(payload).includes('@'));

    const verified = verifyTicketToken(token, { secret: TICKET_SECRET });
    assert.equal(verified.reference, 'AB3K9M2P');
    assert.equal(verified.iat, 1767225600);
  });

  it('rejects an edited payload, a forged signature, and a made-up code as INVALID_TICKET', () => {
    const token = signTicketToken('AB3K9M2P', { secret: TICKET_SECRET, iatSeconds: 1000 });

    // Attacker edits the payload to point at another booking, keeps the old signature.
    const [header] = token.split('.');
    const editedPayload = Buffer.from(JSON.stringify({ ref: 'ZZZZ9999', iat: 1000 })).toString('base64url');
    const edited = `${header}.${editedPayload}.${token.split('.')[2]}`;
    throwsCode(() => verifyTicketToken(edited, { secret: TICKET_SECRET }), 'INVALID_TICKET');

    throwsCode(() => verifyTicketToken(forgeSignature(token), { secret: TICKET_SECRET }), 'INVALID_TICKET');
    throwsCode(() => verifyTicketToken('totally.made.up', { secret: TICKET_SECRET }), 'INVALID_TICKET');
    throwsCode(() => verifyTicketToken('not-a-token', { secret: TICKET_SECRET }), 'INVALID_TICKET');
    throwsCode(() => verifyTicketToken('', { secret: TICKET_SECRET }), 'INVALID_TICKET');
  });

  it('rejects verification with the wrong (e.g. login) secret', () => {
    const token = signTicketToken('AB3K9M2P', { secret: TICKET_SECRET, iatSeconds: 1000 });
    throwsCode(() => verifyTicketToken(token, { secret: 'some-other-secret' }), 'INVALID_TICKET');
  });

  it('has no default secret: issuing/verifying without one fails loudly', () => {
    throwsCode(() => signTicketToken('AB3K9M2P'), 'TICKET_SECRET_NOT_CONFIGURED');
    throwsCode(() => signTicketToken('AB3K9M2P', { secret: '' }), 'TICKET_SECRET_NOT_CONFIGURED');
    const token = signTicketToken('AB3K9M2P', { secret: TICKET_SECRET });
    throwsCode(() => verifyTicketToken(token), 'TICKET_SECRET_NOT_CONFIGURED');
  });
});

describe('frontend module wiring', () => {
  it('every name a page imports from api.js is actually exported by api.js', async () => {
    // Regression: tickets.js once imported `getMyWaitlist` while api.js
    // exported `listMyWaitlist`, so the whole tickets page module failed
    // to load in the browser — and no Node test noticed, because the page
    // modules need a DOM. Check the imports statically instead.
    const { readFileSync, readdirSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const pagesDir = fileURLToPath(new URL('../public/js/pages/', import.meta.url));
    const apiSource = readFileSync(fileURLToPath(new URL('../public/js/api.js', import.meta.url)), 'utf8');
    const exported = new Set(
      [...apiSource.matchAll(/export\s+(?:async\s+)?function\s+(\w+)|export\s+class\s+(\w+)/g)].map(
        (m) => m[1] ?? m[2],
      ),
    );
    for (const file of readdirSync(pagesDir).filter((f) => f.endsWith('.js'))) {
      const source = readFileSync(`${pagesDir}${file}`, 'utf8');
      const match = source.match(/import\s*\{([^}]+)\}\s*from\s*'\.\.\/api\.js'/);
      if (!match) continue;
      for (const rawName of match[1].split(',')) {
        const name = rawName.trim().split(/\s+as\s+/)[0].trim();
        if (name) assert.ok(exported.has(name), `${file} imports { ${name} } from api.js, but api.js does not export it`);
      }
    }
    assert.ok(exported.has('checkIn') && exported.has('listMyWaitlist'));
  });
});

describe('QR encoder (public/js/qr.js, black box)', () => {
  it('encodes short text as a version-1 symbol with finder patterns', () => {
    const { version, size, modules } = createQrMatrix('HELLO WORLD');
    assert.equal(version, 1);
    assert.equal(size, 21);
    assert.equal(modules.length, 21);
    assert.ok(modules.every((row) => row.length === 21));
    // Top-left finder pattern: dark ring, light ring, dark centre.
    assert.deepEqual(modules[0].slice(0, 7), [true, true, true, true, true, true, true]);
    assert.deepEqual(modules[1].slice(0, 7), [true, false, false, false, false, false, true]);
    assert.deepEqual(modules[3].slice(0, 7), [true, false, true, true, true, false, true]);
    // A larger input needs a larger version.
    assert.ok(createQrMatrix('x'.repeat(120)).version >= 7);
  });

  it('drawQr paints exactly the dark modules onto a canvas-like target', () => {
    const rects = [];
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        fillStyle: '',
        fillRect: (x, y, w, h) => rects.push([x, y, w, h]),
      }),
    };
    const { size, modules } = drawQr(canvas, 'HELLO WORLD', { scale: 6, margin: 2 });
    assert.equal(canvas.width, (size + 4) * 6);
    const darkModules = modules.flat().filter(Boolean).length;
    // One white background fillRect + one per dark module.
    assert.equal(rects.length, darkModules + 1);
  });
});

describe('check-in service (S14/S15)', () => {
  it('admits a paid booking once, records the time, and variants of the token work', async () => {
    const s = await makeStack();
    const paid = await s.bookPaid();
    assert.ok(paid.ticketToken, 'paid bookings are issued a ticket token');

    const result = await s.checkinService.checkIn({
      userId: 'staff-1',
      role: 'staff',
      token: paid.ticketToken,
    });
    assert.equal(result.admitted, true);
    assert.equal(result.booking.status, 'checked_in');
    assert.equal(result.checkedInAt, T0.toISOString());
    assert.equal(result.eventTitle, 'Door Show');
  });

  it('a duplicate scan is ALREADY_CHECKED_IN and shows when it was first used', async () => {
    const s = await makeStack();
    const paid = await s.bookPaid();
    await s.checkinService.checkIn({ userId: 'staff-1', role: 'staff', token: paid.ticketToken });

    s.clock.advance(5 * 60 * 1000);
    await assert.rejects(
      () => s.checkinService.checkIn({ userId: 'staff-2', role: 'staff', token: paid.ticketToken }),
      (error) => {
        assert.equal(error.code, 'ALREADY_CHECKED_IN');
        assert.equal(error.details.firstCheckedInAt, T0.toISOString());
        assert.ok(error.message.includes(T0.toISOString()));
        return true;
      },
    );
  });

  it('a forged code is INVALID_TICKET and admits nobody', async () => {
    const s = await makeStack();
    const paid = await s.bookPaid();
    await rejectsCode(
      () => s.checkinService.checkIn({ userId: 'staff-1', role: 'staff', token: forgeSignature(paid.ticketToken) }),
      'INVALID_TICKET',
    );
    const after = await s.bookingService.getBooking({ userId: 'ada', reference: paid.reference });
    assert.equal(after.status, 'paid');
  });

  it('a cancelled (refunded) booking’s code is rejected, as is an unpaid one', async () => {
    const s = await makeStack();
    const paid = await s.bookPaid();
    await s.bookingService.cancelBooking({ userId: 'ada', reference: paid.reference });
    await rejectsCode(
      () => s.checkinService.checkIn({ userId: 'staff-1', role: 'staff', token: paid.ticketToken }),
      'INVALID_STATE',
    );

    const pending = await s.bookingService.bookTickets({ userId: 'ada', tierId: s.tier.id, quantity: 1 });
    const unpaidToken = signTicketToken(pending.reference, { secret: TICKET_SECRET });
    await rejectsCode(
      () => s.checkinService.checkIn({ userId: 'staff-1', role: 'staff', token: unpaidToken }),
      'INVALID_TRANSITION',
    );
  });

  it('rejects non-staff roles with FORBIDDEN', async () => {
    const s = await makeStack();
    const paid = await s.bookPaid();
    await rejectsCode(
      () => s.checkinService.checkIn({ userId: 'ada', role: 'attendee', token: paid.ticketToken }),
      'FORBIDDEN',
    );
  });

  it('rejects a ticket for a different event when eventId is given (WRONG_EVENT)', async () => {
    const s = await makeStack();
    const paid = await s.bookPaid();
    await rejectsCode(
      () => s.checkinService.checkIn({ userId: 'staff-1', role: 'staff', token: paid.ticketToken, eventId: 'other-event' }),
      'WRONG_EVENT',
    );
    const after = await s.bookingService.getBooking({ userId: 'ada', reference: paid.reference });
    assert.equal(after.status, 'paid', 'a wrong-event scan must not consume the ticket');
  });

  it('two simultaneous scans admit exactly one person (memory repository)', async () => {
    const s = await makeStack();
    const paid = await s.bookPaid();
    const outcomes = await Promise.allSettled([
      s.checkinService.checkIn({ userId: 'staff-1', role: 'staff', token: paid.ticketToken }),
      s.checkinService.checkIn({ userId: 'staff-2', role: 'staff', token: paid.ticketToken }),
    ]);
    assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 1);
    const rejected = outcomes.find((o) => o.status === 'rejected');
    assert.equal(rejected.reason.code, 'ALREADY_CHECKED_IN');
  });

  it('two simultaneous scans admit exactly one person (SQLite, single atomic UPDATE)', async () => {
    const repository = createSqliteRepository();
    try {
      const s = await makeStack(repository);
      const paid = await s.bookPaid();
      const outcomes = await Promise.allSettled([
        s.checkinService.checkIn({ userId: 'staff-1', role: 'staff', token: paid.ticketToken }),
        s.checkinService.checkIn({ userId: 'staff-2', role: 'staff', token: paid.ticketToken }),
        s.checkinService.checkIn({ userId: 'staff-3', role: 'staff', token: paid.ticketToken }),
      ]);
      assert.equal(outcomes.filter((o) => o.status === 'fulfilled').length, 1);
      assert.equal(
        outcomes.filter((o) => o.status === 'rejected' && o.reason.code === 'ALREADY_CHECKED_IN').length,
        2,
      );
      const after = await s.bookingService.getBooking({ userId: 'ada', reference: paid.reference });
      assert.equal(after.status, 'checked_in');
      assert.equal(after.checkedInAt, T0.toISOString(), 'the first scan’s time is the one recorded');
    } finally {
      repository.close();
    }
  });
});

describe('rate limiter (src/lib/rateLimit.js)', () => {
  it('allows up to the limit in a window, then throws RATE_LIMITED, then resets', () => {
    const clock = createClock(T0);
    const limiter = createRateLimiter({ limit: 3, windowMs: 60_000, clock });
    assert.equal(limiter.check('1.2.3.4').allowed, true);
    assert.equal(limiter.check('1.2.3.4').allowed, true);
    assert.equal(limiter.check('1.2.3.4').allowed, true);
    const over = limiter.check('1.2.3.4');
    assert.equal(over.allowed, false);
    assert.ok(over.retryAfterMs > 0);
    throwsCode(() => limiter.assertAllowed('1.2.3.4'), 'RATE_LIMITED');
    // A different IP has its own bucket.
    assert.equal(limiter.check('9.9.9.9').allowed, true);
    // After the window passes, attempts are allowed again.
    clock.advance(60_001);
    assert.equal(limiter.check('1.2.3.4').allowed, true);
  });
});

describe('security headers (src/http/securityHeaders.js)', () => {
  it('declares a CSP with no inline scripts, XCTO, and Referrer-Policy', () => {
    assert.match(CONTENT_SECURITY_POLICY, /script-src 'self'/);
    assert.ok(!CONTENT_SECURITY_POLICY.includes("'unsafe-inline'"));
    assert.ok(!CONTENT_SECURITY_POLICY.includes("'unsafe-eval'"));
    assert.equal(SECURITY_HEADERS['x-content-type-options'], 'nosniff');
    assert.ok(SECURITY_HEADERS['referrer-policy']);
  });
});

describe('Build 9 over HTTP', () => {
  let server;
  let baseUrl;
  afterEach(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    server = null;
  });

  async function start(options = {}) {
    server = createTicketingServer({
      tokenSecret: LOGIN_SECRET,
      ticketTokenSecret: TICKET_SECRET,
      staffSignupSecret: 'staff-test-secret',
      clock: createClock(T0),
      ...options,
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    return server;
  }

  async function requestJson(path, { method = 'GET', token, body } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, headers: response.headers, payload: await response.json().catch(() => null) };
  }

  const signup = (email, role) =>
    requestJson('/api/auth/signup', {
      method: 'POST',
      body: {
        email,
        password: 'password123',
        role,
        ...(role === 'staff' ? { staffSecret: 'staff-test-secret' } : {}),
      },
    }).then((r) => r.payload.token);

  async function publishEvent(orgToken, { capacity = 10 } = {}) {
    const created = await requestJson('/api/events', {
      method: 'POST', token: orgToken,
      body: { title: 'Door Show', city: 'Lagos', venue: 'Hall', startsAt: new Date(T0.getTime() + 10 * DAY_MS).toISOString() },
    });
    const tiered = await requestJson(`/api/events/${created.payload.event.id}/tiers`, {
      method: 'POST', token: orgToken,
      body: { name: 'General', priceCents: 5000, capacity },
    });
    await requestJson(`/api/events/${created.payload.event.id}/publish`, { method: 'POST', token: orgToken });
    return { event: created.payload.event, tier: tiered.payload.tier };
  }

  async function bookPaid(token, tierId) {
    const booked = await requestJson('/api/bookings', { method: 'POST', token, body: { tierId, quantity: 1 } });
    const reference = booked.payload.booking.reference;
    await requestJson(`/api/bookings/${reference}/pay`, {
      method: 'POST', token, body: { paymentToken: 'tok_valid' },
    });
    const mine = await requestJson('/api/bookings', { token });
    return mine.payload.bookings.find((b) => b.reference === reference);
  }

  it('full door flow: paid QR, staff admits once, duplicate + forged + wrong-role rejected', async () => {
    await start();
    const orgToken = await signup('org9@example.com', 'organizer');
    const ownerToken = await signup('owner9@example.com', 'attendee');
    const staffToken = await signup('staff9@example.com', 'staff');
    const { event, tier } = await publishEvent(orgToken);

    const paid = await bookPaid(ownerToken, tier.id);
    assert.ok(paid.ticketToken, 'tickets list carries the signed QR payload');
    const payload = decodePayloadSegment(paid.ticketToken);
    assert.deepEqual(Object.keys(payload).sort(), ['iat', 'ref']);
    assert.equal(payload.ref, paid.reference);

    // Security headers on API and static responses.
    const health = await requestJson('/health');
    assert.match(health.headers.get('content-security-policy'), /script-src 'self'/);
    assert.ok(!health.headers.get('content-security-policy').includes('unsafe-inline'));
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(health.headers.get('referrer-policy'));
    const page = await fetch(`${baseUrl}/tickets`);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);

    // Wrong role: an attendee token cannot check in.
    const wrongRole = await requestJson('/api/checkin', {
      method: 'POST', token: ownerToken, body: { token: paid.ticketToken },
    });
    assert.equal(wrongRole.status, 403);
    assert.equal(wrongRole.payload.error.code, 'FORBIDDEN');

    // Forged code.
    const forged = await requestJson('/api/checkin', {
      method: 'POST', token: staffToken, body: { token: forgeSignature(paid.ticketToken) },
    });
    assert.equal(forged.status, 401);
    assert.equal(forged.payload.error.code, 'INVALID_TICKET');

    // Staff admits the attendee.
    const admitted = await requestJson('/api/checkin', {
      method: 'POST', token: staffToken, body: { token: paid.ticketToken, eventId: event.id },
    });
    assert.equal(admitted.status, 200);
    assert.equal(admitted.payload.booking.status, 'checked_in');
    assert.equal(admitted.payload.checkedInAt, T0.toISOString());

    // Second scan: duplicate, with the first-used time in the error details.
    const duplicate = await requestJson('/api/checkin', {
      method: 'POST', token: staffToken, body: { token: paid.ticketToken },
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.payload.error.code, 'ALREADY_CHECKED_IN');
    assert.equal(duplicate.payload.error.details.firstCheckedInAt, T0.toISOString());
    assert.ok(duplicate.payload.error.message.includes(T0.toISOString()));
  });

  it('two simultaneous staff scans over HTTP admit exactly one', async () => {
    await start();
    const orgToken = await signup('orgsim@example.com', 'organizer');
    const ownerToken = await signup('ownersim@example.com', 'attendee');
    const staff1 = await signup('staffsim1@example.com', 'staff');
    const staff2 = await signup('staffsim2@example.com', 'staff');
    const { tier } = await publishEvent(orgToken);
    const paid = await bookPaid(ownerToken, tier.id);

    const outcomes = await Promise.all([
      requestJson('/api/checkin', { method: 'POST', token: staff1, body: { token: paid.ticketToken } }),
      requestJson('/api/checkin', { method: 'POST', token: staff2, body: { token: paid.ticketToken } }),
    ]);
    assert.deepEqual(outcomes.map((o) => o.status).sort(), [200, 409]);
  });

  it('a refunded booking’s QR code is rejected at the door', async () => {
    await start();
    const orgToken = await signup('orgcan@example.com', 'organizer');
    const ownerToken = await signup('ownercan@example.com', 'attendee');
    const staffToken = await signup('staffcan@example.com', 'staff');
    const { tier } = await publishEvent(orgToken);
    const paid = await bookPaid(ownerToken, tier.id);

    await requestJson(`/api/bookings/${paid.reference}/cancel`, { method: 'POST', token: ownerToken });
    const scan = await requestJson('/api/checkin', {
      method: 'POST', token: staffToken, body: { token: paid.ticketToken },
    });
    assert.equal(scan.status, 409);
    assert.equal(scan.payload.error.code, 'INVALID_STATE');
  });

  it('rate-limits login attempts per IP with 429', async () => {
    await start({ loginRateLimiter: createRateLimiter({ limit: 3, windowMs: 60_000, clock: createClock(T0) }) });
    await signup('limited@example.com', 'attendee');
    for (let i = 0; i < 3; i += 1) {
      const attempt = await requestJson('/api/auth/login', {
        method: 'POST', body: { email: 'limited@example.com', password: 'wrong-password' },
      });
      assert.equal(attempt.status, 401);
    }
    const blocked = await requestJson('/api/auth/login', {
      method: 'POST', body: { email: 'limited@example.com', password: 'password123' },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.payload.error.code, 'RATE_LIMITED');
  });

  it('rate-limits check-in attempts per IP with 429', async () => {
    await start({ checkinRateLimiter: createCheckinRateLimiter({ limit: 2, windowMs: 60_000, clock: createClock(T0) }) });
    const orgToken = await signup('orgrl@example.com', 'organizer');
    const ownerToken = await signup('ownerrl@example.com', 'attendee');
    const staffToken = await signup('staffrl@example.com', 'staff');
    const { tier } = await publishEvent(orgToken);
    const paid = await bookPaid(ownerToken, tier.id);

    for (let i = 0; i < 2; i += 1) {
      const forged = await requestJson('/api/checkin', { method: 'POST', token: staffToken, body: { token: 'bad.code.here' } });
      assert.equal(forged.status, 401);
    }
    const blocked = await requestJson('/api/checkin', {
      method: 'POST', token: staffToken, body: { token: paid.ticketToken },
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.payload.error.code, 'RATE_LIMITED');
  });
});
