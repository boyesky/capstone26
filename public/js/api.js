import { getToken } from './session.js';

export class ApiError extends Error {
  constructor(code, message, status, details) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  const headers = {};
  const token = getToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const code = payload?.error?.code ?? 'REQUEST_FAILED';
    const message = payload?.error?.message ?? `Request failed (${response.status})`;
    throw new ApiError(code, message, response.status, payload?.error?.details);
  }

  return payload;
}

export function signup({ name, email, password, role, staffSecret }) {
  return request('/api/auth/signup', {
    method: 'POST',
    body: { name, email, password, role, staffSecret },
  });
}

export function login({ email, password }) {
  return request('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
}

export function getMe() {
  return request('/api/auth/me');
}

export function listEvents({ q, city, maxPriceCents, sort } = {}) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (city) params.set('city', city);
  if (maxPriceCents !== undefined && maxPriceCents !== null && maxPriceCents !== '') {
    params.set('maxPriceCents', String(maxPriceCents));
  }
  if (sort) params.set('sort', sort);
  const queryString = params.toString();
  return request(queryString ? `/api/events?${queryString}` : '/api/events');
}

export function getEvent(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}`);
}

export function listOrganizerEvents() {
  return request('/api/organizer/events');
}

export function createEvent({ title, city, venue, startsAt }) {
  return request('/api/events', {
    method: 'POST',
    body: { title, city, venue, startsAt },
  });
}

export function addTier(eventId, { name, priceCents, capacity }) {
  return request(`/api/events/${encodeURIComponent(eventId)}/tiers`, {
    method: 'POST',
    body: { name, priceCents, capacity },
  });
}

export function publishEvent(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/publish`, {
    method: 'POST',
  });
}

export function unpublishEvent(eventId) {
  return request(`/api/events/${encodeURIComponent(eventId)}/unpublish`, {
    method: 'POST',
  });
}

export function createBooking({ tierId, quantity }) {
  return request('/api/bookings', {
    method: 'POST',
    body: { tierId, quantity },
  });
}

export function listBookings() {
  return request('/api/bookings');
}

export function getBooking(reference) {
  return request(`/api/bookings/${encodeURIComponent(reference)}`);
}

export function pay(reference, { paymentToken }) {
  return request(`/api/bookings/${encodeURIComponent(reference)}/pay`, {
    method: 'POST',
    body: { paymentToken },
  });
}

export function cancelBooking(reference) {
  return request(`/api/bookings/${encodeURIComponent(reference)}/cancel`, {
    method: 'POST',
  });
}

export function getRefundPreview(reference) {
  return request(`/api/bookings/${encodeURIComponent(reference)}/refund-preview`);
}

export function joinWaitlist({ tierId, quantity }) {
  return request('/api/waitlist', {
    method: 'POST',
    body: { tierId, quantity },
  });
}

export function listMyWaitlist() {
  return request('/api/waitlist');
}

export function getWaitlistOffer(tierId) {
  return request(`/api/waitlist/offer?tierId=${encodeURIComponent(tierId)}`);
}

export function acceptWaitlistOffer({ tierId, offerId } = {}) {
  return request('/api/waitlist/accept', {
    method: 'POST',
    body: { tierId, offerId },
  });
}

export function checkIn({ token, code, eventId } = {}) {
  return request('/api/checkin', {
    method: 'POST',
    body: { token: token ?? code, eventId },
  });
}
