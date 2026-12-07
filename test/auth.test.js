import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword } from '../src/lib/password.js';
import { signToken, verifyToken } from '../src/lib/token.js';
import { createTicketingServer } from '../src/server.js';

async function startTestServer(options) {
  const server = createTicketingServer(options);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    server,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
  };
}

async function requestJson(baseUrl, path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, payload: await response.json() };
}

describe('password hashing and token verification', () => {
  it('hashes passwords with unique salts and verifies in constant time', async () => {
    const hash1 = await hashPassword('my-secret-pass');
    const hash2 = await hashPassword('my-secret-pass');
    assert.notEqual(hash1, hash2);
    assert.equal(await verifyPassword('my-secret-pass', hash1), true);
    assert.equal(await verifyPassword('wrong-password', hash1), false);
  });

  it('rejects tokens with alg other than HS256, bad signature, or expiry', () => {
    const token = signToken({ sub: 'u1', role: 'attendee' }, { secret: 'sec', ttlSeconds: 60, nowSeconds: 1000 });
    const claims = verifyToken(token, { secret: 'sec', nowSeconds: 1030 });
    assert.equal(claims.sub, 'u1');

    // Tampered alg ("none")
    const [, payloadB64, sigB64] = token.split('.');
    const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    assert.throws(() => verifyToken(`${noneHeader}.${payloadB64}.${sigB64}`, { secret: 'sec', nowSeconds: 1030 }), {
      code: 'UNAUTHENTICATED',
    });

    // Wrong secret / bad signature
    assert.throws(() => verifyToken(token, { secret: 'other-secret', nowSeconds: 1030 }), {
      code: 'UNAUTHENTICATED',
    });

    // Expired
    assert.throws(() => verifyToken(token, { secret: 'sec', nowSeconds: 1061 }), {
      code: 'UNAUTHENTICATED',
    });
  });
});

describe('Build 7 auth, roles, and ownership', () => {
  let server;
  let baseUrl;

  beforeEach(async () => {
    ({ server, baseUrl } = await startTestServer({ tokenSecret: 'test-secret' }));
  });

  afterEach(async () => {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  });

  it('signs up, hashes password (never returned), rejects duplicate email, and logs in', async () => {
    const signupRes = await requestJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { name: 'Ada', email: 'ada@example.com', password: 'password123', role: 'attendee' },
    });
    assert.equal(signupRes.status, 201);
    assert.equal(signupRes.payload.user.email, 'ada@example.com');
    assert.equal(signupRes.payload.user.role, 'attendee');
    assert.equal('password' in signupRes.payload.user, false);
    assert.equal('passwordHash' in signupRes.payload.user, false);
    assert.ok(signupRes.payload.token);

    const dup = await requestJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'ADA@example.com', password: 'password123' },
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.payload.error.code, 'EMAIL_TAKEN');

    const badPass = await requestJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'ada@example.com', password: 'wrongpassword' },
    });
    const unknownEmail = await requestJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'nobody@example.com', password: 'wrongpassword' },
    });
    assert.equal(badPass.status, 401);
    assert.equal(unknownEmail.status, 401);
    assert.deepEqual(badPass.payload, unknownEmail.payload);
    assert.equal(badPass.payload.error.code, 'INVALID_CREDENTIALS');

    const loginRes = await requestJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'ada@example.com', password: 'password123' },
    });
    assert.equal(loginRes.status, 200);
    assert.ok(loginRes.payload.token);

    const meRes = await requestJson(baseUrl, '/api/auth/me', { token: loginRes.payload.token });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.payload.user.email, 'ada@example.com');
  });

  it('rejects bad, tampered, and expired tokens with UNAUTHENTICATED', async () => {
    const noToken = await requestJson(baseUrl, '/api/auth/me');
    assert.equal(noToken.status, 401);
    assert.equal(noToken.payload.error.code, 'UNAUTHENTICATED');

    const badToken = await requestJson(baseUrl, '/api/auth/me', { token: 'not.a.token' });
    assert.equal(badToken.status, 401);
    assert.equal(badToken.payload.error.code, 'UNAUTHENTICATED');

    const expiredToken = signToken(
      { sub: 'u-1', email: 'a@b.com', role: 'attendee' },
      { secret: 'test-secret', ttlSeconds: -10 },
    );
    const expiredRes = await requestJson(baseUrl, '/api/auth/me', { token: expiredToken });
    assert.equal(expiredRes.status, 401);
    assert.equal(expiredRes.payload.error.code, 'UNAUTHENTICATED');
  });

  it('enforces roles and resource ownership across organizers and attendees', async () => {
    const orgA = await requestJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'orgA@example.com', password: 'password123', role: 'organizer' },
    });
    const orgB = await requestJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'orgB@example.com', password: 'password123', role: 'organizer' },
    });
    const attA = await requestJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'attA@example.com', password: 'password123', role: 'attendee' },
    });
    const attB = await requestJson(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: { email: 'attB@example.com', password: 'password123', role: 'attendee' },
    });

    // Attendee cannot create an event (wrong role -> FORBIDDEN)
    const attCreateEvent = await requestJson(baseUrl, '/api/events', {
      method: 'POST',
      token: attA.payload.token,
      body: { title: 'Forbidden', city: 'Lagos', startsAt: '2026-12-05T19:00:00Z' },
    });
    assert.equal(attCreateEvent.status, 403);
    assert.equal(attCreateEvent.payload.error.code, 'FORBIDDEN');

    // Organizer A creates event, adds tier, publishes
    const created = await requestJson(baseUrl, '/api/events', {
      method: 'POST',
      token: orgA.payload.token,
      body: { title: 'Org A Event', city: 'Lagos', startsAt: '2026-12-05T19:00:00Z' },
    });
    const eventId = created.payload.event.id;

    // Organizer B cannot edit/add tier to Organizer A's event (-> FORBIDDEN)
    const orgBEdit = await requestJson(baseUrl, `/api/events/${eventId}/tiers`, {
      method: 'POST',
      token: orgB.payload.token,
      body: { name: 'General', priceCents: 1000, capacity: 10 },
    });
    assert.equal(orgBEdit.status, 403);
    assert.equal(orgBEdit.payload.error.code, 'FORBIDDEN');

    const tierRes = await requestJson(baseUrl, `/api/events/${eventId}/tiers`, {
      method: 'POST',
      token: orgA.payload.token,
      body: { name: 'General', priceCents: 250000, capacity: 10 },
    });
    await requestJson(baseUrl, `/api/events/${eventId}/publish`, {
      method: 'POST',
      token: orgA.payload.token,
    });

    // Organizer cannot book tickets (wrong role -> FORBIDDEN)
    const orgBook = await requestJson(baseUrl, '/api/bookings', {
      method: 'POST',
      token: orgA.payload.token,
      body: { tierId: tierRes.payload.tier.id, quantity: 1 },
    });
    assert.equal(orgBook.status, 403);
    assert.equal(orgBook.payload.error.code, 'FORBIDDEN');

    // Attendee A books tickets
    const bookA = await requestJson(baseUrl, '/api/bookings', {
      method: 'POST',
      token: attA.payload.token,
      body: { tierId: tierRes.payload.tier.id, quantity: 2 },
    });
    assert.equal(bookA.status, 201);
    const refA = bookA.payload.booking.reference;

    // Attendee B cannot read or cancel Attendee A's booking (-> NOT_FOUND)
    const readOther = await requestJson(baseUrl, `/api/bookings/${refA}`, {
      token: attB.payload.token,
    });
    assert.equal(readOther.status, 404);
    assert.equal(readOther.payload.error.code, 'NOT_FOUND');

    const cancelOther = await requestJson(baseUrl, `/api/bookings/${refA}/cancel`, {
      method: 'POST',
      token: attB.payload.token,
    });
    assert.equal(cancelOther.status, 404);
    assert.equal(cancelOther.payload.error.code, 'NOT_FOUND');

    // Attendee B's list does not include Attendee A's booking
    const listB = await requestJson(baseUrl, '/api/bookings', { token: attB.payload.token });
    assert.equal(listB.status, 200);
    assert.equal(listB.payload.bookings.length, 0);

    const listA = await requestJson(baseUrl, '/api/bookings', { token: attA.payload.token });
    assert.equal(listA.status, 200);
    assert.equal(listA.payload.bookings.length, 1);
    assert.equal(listA.payload.bookings[0].reference, refA);
  });
});
