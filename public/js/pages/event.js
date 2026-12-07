import { acceptWaitlistOffer, createBooking, getEvent, joinWaitlist, listMyWaitlist, pay } from '../api.js';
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
let offerTimerIds = [];

function stopOfferCountdowns() {
  for (const id of offerTimerIds) clearInterval(id);
  offerTimerIds = [];
}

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

function renderEvent(event, myWaitlistEntries = []) {
  stopOfferCountdowns();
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
    // Sold-out tiers still let you choose how many seats to waitlist for.
    const maxQty = isSoldOut ? MAX_PER_BOOKING : Math.min(MAX_PER_BOOKING, Math.max(seatsLeft, 1));
    const qtyId = `qty-${tier.id}`;
    const myEntry = myWaitlistEntries.find((entry) => entry.tierId === tier.id);
    const myOffer = myEntry?.status === 'offered' ? myEntry : null;

    const errorEl = el('p', { className: 'error', role: 'alert' });
    const qtyInput = el('input', {
      id: qtyId,
      name: 'quantity',
      type: 'number',
      min: 1,
      max: maxQty,
      value: myOffer ? myOffer.quantity : 1,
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

    // Build 8: sold-out tiers offer the waitlist; an offer to ME shows a
    // countdown and an Accept button (the seats are held until it expires).
    let waitlistArea = null;
    if (myOffer) {
      const expiresAtMs = new Date(myOffer.expiresAt).getTime();
      const offerCountdownEl = el('p', {
        className: 'countdown offer-countdown',
        textContent: `Offer expires in ${formatCountdown(expiresAtMs - Date.now())}`,
      });
      const acceptButton = el('button', {
        type: 'button',
        className: 'primary',
        textContent: 'Accept offer',
        onClick: async () => {
          errorEl.textContent = '';
          acceptButton.disabled = true;
          acceptButton.textContent = 'Accepting...';
          try {
            const { booking } = await acceptWaitlistOffer({ tierId: tier.id, offerId: myOffer.id });
            stopOfferCountdowns();
            await loadEvent();
            renderCheckout(booking, tier.name);
          } catch (error) {
            errorEl.textContent = error.message;
            acceptButton.disabled = false;
            acceptButton.textContent = 'Accept offer';
          }
        },
      });
      const updateOfferTimer = () => {
        const remaining = expiresAtMs - Date.now();
        if (remaining <= 0) {
          offerCountdownEl.textContent = 'This offer has expired (00:00).';
          acceptButton.disabled = true;
          return;
        }
        offerCountdownEl.textContent = `Offer expires in ${formatCountdown(remaining)}`;
      };
      offerTimerIds.push(setInterval(updateOfferTimer, 1000));

      waitlistArea = el('div', { className: 'waitlist-offer' }, [
        el('p', {
          textContent: `Good news — ${myOffer.quantity} ticket${myOffer.quantity === 1 ? '' : 's'} in ${tier.name} ha${myOffer.quantity === 1 ? 's' : 've'} been offered to you. The seats are held for you until the offer expires.`,
        }),
        offerCountdownEl,
        acceptButton,
      ]);
    } else if (isSoldOut && myEntry?.status === 'waiting') {
      waitlistArea = el('p', {
        className: 'meta waitlist-waiting',
        textContent: "You're on the waitlist for this tier. We'll offer you a seat if one frees up.",
      });
    } else if (isSoldOut) {
      const joinButton = el('button', {
        type: 'button',
        textContent: 'Join waitlist',
        onClick: async () => {
          errorEl.textContent = '';
          if (!session) {
            errorEl.append(
              document.createTextNode('Please '),
              el('a', { href: '/login', textContent: 'log in as an attendee' }),
              document.createTextNode(' to join the waitlist.'),
            );
            return;
          }
          const quantity = Number(qtyInput.value);
          if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_PER_BOOKING) {
            errorEl.textContent = `Choose between 1 and ${MAX_PER_BOOKING} tickets.`;
            return;
          }
          joinButton.disabled = true;
          joinButton.textContent = 'Joining...';
          try {
            await joinWaitlist({ tierId: tier.id, quantity });
            await loadEvent();
          } catch (error) {
            errorEl.textContent = error.message;
            joinButton.disabled = false;
            joinButton.textContent = 'Join waitlist';
          }
        },
      });
      waitlistArea = el('div', { className: 'waitlist-join' }, [joinButton]);
    }

    const card = el('li', { className: 'tier' }, [
      el('h3', { textContent: tier.name }),
      el('p', { className: 'price', textContent: formatPrice(tier.priceCents) }),
      isSoldOut
        ? el('span', { className: 'badge badge-soldout', textContent: 'Sold out' })
        : el('p', { className: 'meta', textContent: `${seatsLeft} of ${tier.capacity} seats left` }),
      form,
      waitlistArea,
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
    let myWaitlistEntries = [];
    if (getSession()?.user?.role === 'attendee') {
      try {
        ({ entries: myWaitlistEntries } = await listMyWaitlist());
      } catch {
        myWaitlistEntries = [];
      }
    }
    renderEvent(event, myWaitlistEntries);
  } catch (error) {
    clear(detailsEl);
    clear(tiersEl);
    statusEl.textContent = error.message;
  }
}

await loadEvent();
