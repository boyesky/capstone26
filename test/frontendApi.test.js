import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createBooking, getEvent, listEvents, pay } from '../public/js/api.js';
import { formatPrice } from '../public/js/ui.js';

describe('Build 6 frontend mock API and formatting', () => {
  it('formats whole cents as Naira with commas', () => {
    assert.equal(formatPrice(250000), '₦2,500');
    assert.equal(formatPrice(0), '₦0');
    assert.equal(formatPrice(150), '₦1.50');
  });

  it('lists published events and supports search, city, maxPriceCents, and sort', async () => {
    const all = await listEvents();
    assert.ok(all.events.every((event) => event.status === 'published'));

    const filtered = await listEvents({ q: 'jazz', city: 'lagos', maxPriceCents: 300000, sort: 'price' });
    assert.equal(filtered.events.length, 1);
    assert.equal(filtered.events[0].title, 'Lagos Jazz Night');
  });

  it('rejects booking a sold-out tier and allows retry after a declined mock card', async () => {
    const { event } = await getEvent('evt-lagos-jazz');
    const vip = event.tiers.find((t) => t.name === 'VIP Table');
    const general = event.tiers.find((t) => t.name === 'General Admission');

    await assert.rejects(() => createBooking({ tierId: vip.id, quantity: 1 }), { code: 'SOLD_OUT' });

    const { booking } = await createBooking({ tierId: general.id, quantity: 2 });
    assert.equal(booking.status, 'pending');
    assert.equal(booking.amountCents, 500000);
    assert.ok(booking.expiresAt);

    await assert.rejects(() => pay(booking.reference, { paymentToken: 'tok_decline' }), {
      code: 'PAYMENT_DECLINED',
    });

    const confirmed = await pay(booking.reference, { paymentToken: 'tok_valid' });
    assert.equal(confirmed.booking.status, 'paid');
  });
});
