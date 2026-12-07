import { createBooking, getEvent, pay } from '../api.js';
import { getSession, renderNav } from '../session.js';
import { clear, el, formatDate, formatPrice } from '../ui.js';

const MAX_PER_BOOKING = 10;
const HOLD_DURATION_MS = 10 * 60 * 1000;

const statusEl = document.querySelector('#status');
const detailsEl = document.querySelector('#event-details');
const tiersEl = document.querySelector('#tiers');
const checkoutEl = document.querySelector('#checkout');

const eventId = new URLSearchParams(window.location.search).get('id');
let countdownTimerId = null;

renderNav();

function stopCountdown() {
  if (countdownTimerId !== null) {
    clearInterval(countdownTimerId);
    countdownTimerId = null;
  }
}

function formatCountdown(msRemaining) {
  const totalSeconds = Math.max(0, Math.ceil(msRemaining / 1000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function renderCheckout(booking, tierName) {
  stopCountdown();
  clear(checkoutEl);

  const expiresAtMs = booking.expiresAt
    ? new Date(booking.expiresAt).getTime()
    : new Date(booking.createdAt).getTime() + HOLD_DURATION_MS;

  const countdownEl = el('p', {
    className: 'countdown',
    textContent: `Seats held for ${formatCountdown(expiresAtMs - Date.now())}`,
  });
  const errorEl = el('p', { className: 'error', role: 'alert' });
  const tokenSelect = el('select', { id: 'paymentToken', name: 'paymentToken' }, [
    el('option', { value: 'tok_valid', textContent: 'Mock Visa ···· 4242 (Succeeds)' }),
    el('option', { value: 'tok_decline', textContent: 'Mock Declined Card ···· 0002 (Declines)' }),
  ]);
  const payButton = el('button', { type: 'submit', className: 'primary', textContent: 'Pay now' });

  const updateTimer = () => {
    const remaining = expiresAtMs - Date.now();
    if (remaining <= 0) {
      stopCountdown();
      countdownEl.textContent = 'Seat hold expired (00:00). Please reserve again.';
      payButton.disabled = true;
      return;
    }
    countdownEl.textContent = `Seats held for ${formatCountdown(remaining)}`;
  };
  countdownTimerId = setInterval(updateTimer, 1000);

  const payForm = el(
    'form',
    {
      className: 'pay-form',
      onSubmit: async (submitEvent) => {
        submitEvent.preventDefault();
        errorEl.textContent = '';
        payButton.disabled = true;
        payButton.textContent = 'Processing...';
        try {
          const result = await pay(booking.reference, { paymentToken: tokenSelect.value });
          stopCountdown();
          clear(checkoutEl);
          checkoutEl.appendChild(
            el('div', {}, [
              el('h2', { textContent: 'Booking confirmed' }),
              el('p', {
                textContent: `Reference: ${result.booking.reference} · Paid ${formatPrice(result.booking.amountCents)}`,
              }),
              el('p', {}, [el('a', { href: '/tickets', textContent: 'View my tickets' })]),
            ]),
          );
          await loadEvent();
        } catch (error) {
          errorEl.textContent = error.message;
          payButton.textContent = 'Pay now';
          if (expiresAtMs - Date.now() > 0) {
            payButton.disabled = false;
          }
        }
      },
    },
    [
      el('div', { className: 'field' }, [
        el('label', { htmlFor: 'paymentToken', textContent: 'Mock payment card' }),
        tokenSelect,
      ]),
      payButton,
    ],
  );

  checkoutEl.append(
    el('h2', { textContent: 'Checkout' }),
    el('p', {
      textContent: `Booking ${booking.reference}: ${booking.quantity} × ${tierName} — Total ${formatPrice(booking.amountCents)}`,
    }),
    countdownEl,
    payForm,
    errorEl,
  );
}

function renderEvent(event) {
  document.title = `${event.title} · Event Ticketing`;
  clear(detailsEl);
  detailsEl.append(
    el('h1', { textContent: event.title }),
    el('p', {
      className: 'meta',
      textContent: event.venue ? `${event.city} · ${event.venue}` : event.city,
    }),
    el('p', { className: 'meta', textContent: formatDate(event.startsAt) }),
  );

  const session = getSession();
  clear(tiersEl);

  for (const tier of event.tiers) {
    const seatsLeft = tier.capacity - tier.sold;
    const isSoldOut = seatsLeft <= 0;
    const maxQty = Math.min(MAX_PER_BOOKING, Math.max(seatsLeft, 1));
    const qtyId = `qty-${tier.id}`;

    const errorEl = el('p', { className: 'error', role: 'alert' });
    const qtyInput = el('input', {
      id: qtyId,
      name: 'quantity',
      type: 'number',
      min: 1,
      max: maxQty,
      value: 1,
      disabled: isSoldOut,
    });
    const bookButton = el('button', {
      type: 'submit',
      className: 'primary',
      disabled: isSoldOut,
      textContent: isSoldOut ? 'Sold out' : 'Reserve tickets',
    });

    const form = el(
      'form',
      {
        className: 'tier-form',
        onSubmit: async (submitEvent) => {
          submitEvent.preventDefault();
          errorEl.textContent = '';

          if (!session) {
            errorEl.append(
              document.createTextNode('Please '),
              el('a', { href: '/login', textContent: 'log in as an attendee' }),
              document.createTextNode(' to book tickets.'),
            );
            return;
          }

          const quantity = Number(qtyInput.value);
          if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxQty) {
            errorEl.textContent = `Choose between 1 and ${maxQty} tickets.`;
            return;
          }
          bookButton.disabled = true;
          bookButton.textContent = 'Reserving...';
          try {
            const { booking } = await createBooking({ tierId: tier.id, quantity });
            await loadEvent();
            renderCheckout(booking, tier.name);
          } catch (error) {
            errorEl.textContent = error.message;
            bookButton.disabled = false;
            bookButton.textContent = 'Reserve tickets';
          }
        },
      },
      [el('label', { htmlFor: qtyId, textContent: 'Quantity' }), qtyInput, bookButton],
    );

    const card = el('li', { className: 'tier' }, [
      el('h3', { textContent: tier.name }),
      el('p', { className: 'price', textContent: formatPrice(tier.priceCents) }),
      isSoldOut
        ? el('span', { className: 'badge badge-soldout', textContent: 'Sold out' })
        : el('p', { className: 'meta', textContent: `${seatsLeft} of ${tier.capacity} seats left` }),
      form,
      errorEl,
    ]);

    tiersEl.appendChild(card);
  }
}

async function loadEvent() {
  if (!eventId) {
    statusEl.textContent = 'No event selected.';
    return;
  }
  statusEl.textContent = 'Loading event...';
  try {
    const { event } = await getEvent(eventId);
    statusEl.textContent = '';
    renderEvent(event);
  } catch (error) {
    clear(detailsEl);
    clear(tiersEl);
    statusEl.textContent = error.message;
  }
}

await loadEvent();
