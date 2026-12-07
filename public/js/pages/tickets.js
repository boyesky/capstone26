import { acceptWaitlistOffer, cancelBooking, getRefundPreview, listBookings, listMyWaitlist, pay } from '../api.js';
import { drawQr } from '../qr.js';
import { getSession, renderNav } from '../session.js';
import { clear, el, formatDate, formatPrice } from '../ui.js';

const statusEl = document.querySelector('#status');
const errorEl = document.querySelector('#error');
const bookingsEl = document.querySelector('#bookings');
const offersEl = document.querySelector('#waitlist-offers');

let offerTimerIds = [];

function stopOfferCountdowns() {
  for (const id of offerTimerIds) clearInterval(id);
  offerTimerIds = [];
}

function formatCountdown(msRemaining) {
  const totalSeconds = Math.max(0, Math.ceil(msRemaining / 1000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function renderOffers(entries) {
  if (!offersEl) return;
  stopOfferCountdowns();
  clear(offersEl);

  const offered = entries.filter((entry) => entry.status === 'offered');
  const waiting = entries.filter((entry) => entry.status === 'waiting');
  if (offered.length === 0 && waiting.length === 0) return;

  offersEl.appendChild(el('h2', { textContent: 'Waitlist' }));

  for (const offer of offered) {
    const offerError = el('p', { className: 'error', role: 'alert' });
    const expiresAtMs = new Date(offer.expiresAt).getTime();
    const countdownEl = el('p', {
      className: 'countdown offer-countdown',
      textContent: `Offer expires in ${formatCountdown(expiresAtMs - Date.now())}`,
    });
    const acceptButton = el('button', {
      type: 'button',
      className: 'primary',
      textContent: 'Accept offer',
      onClick: async () => {
        offerError.textContent = '';
        acceptButton.disabled = true;
        acceptButton.textContent = 'Accepting...';
        try {
          await acceptWaitlistOffer({ tierId: offer.tierId, offerId: offer.id });
          await loadBookings();
        } catch (error) {
          offerError.textContent = error.message;
          acceptButton.disabled = false;
          acceptButton.textContent = 'Accept offer';
        }
      },
    });
    const updateTimer = () => {
      const remaining = expiresAtMs - Date.now();
      if (remaining <= 0) {
        countdownEl.textContent = 'This offer has expired (00:00).';
        acceptButton.disabled = true;
        return;
      }
      countdownEl.textContent = `Offer expires in ${formatCountdown(remaining)}`;
    };
    offerTimerIds.push(setInterval(updateTimer, 1000));

    offersEl.appendChild(
      el('div', { className: 'tier waitlist-offer' }, [
        el('p', {
          textContent: `A waitlist offer is being held for you: ${offer.quantity} ticket${offer.quantity === 1 ? '' : 's'}.`,
        }),
        countdownEl,
        acceptButton,
        offerError,
      ]),
    );
  }

  for (const entry of waiting) {
    offersEl.appendChild(
      el('p', {
        className: 'meta',
        textContent: `Waiting for ${entry.quantity} ticket${entry.quantity === 1 ? '' : 's'} to free up.`,
      }),
    );
  }
}

renderNav(undefined, () => {
  window.location.href = '/login';
});

function renderBookings(bookings) {
  clear(bookingsEl);

  if (bookings.length === 0) {
    statusEl.textContent = 'You have no bookings yet.';
    return;
  }

  statusEl.textContent = `Showing ${bookings.length} booking${bookings.length === 1 ? '' : 's'}.`;

  for (const booking of bookings) {
    const cardError = el('p', { className: 'error', role: 'alert' });
    const actions = [];

    if (booking.status === 'pending') {
      const tokenId = `pay-token-${booking.reference}`;
      const tokenSelect = el('select', { id: tokenId, name: 'paymentToken' }, [
        el('option', { value: 'tok_valid', textContent: 'Mock Visa ···· 4242 (Succeeds)' }),
        el('option', { value: 'tok_decline', textContent: 'Mock Declined Card ···· 0002 (Declines)' }),
      ]);
      const payButton = el('button', { type: 'submit', className: 'primary', textContent: 'Pay now' });

      actions.push(
        el(
          'form',
          {
            className: 'pay-form',
            onSubmit: async (event) => {
              event.preventDefault();
              cardError.textContent = '';
              payButton.disabled = true;
              payButton.textContent = 'Paying...';
              try {
                await pay(booking.reference, { paymentToken: tokenSelect.value });
                await loadBookings();
              } catch (error) {
                cardError.textContent = error.message;
                payButton.disabled = false;
                payButton.textContent = 'Pay now';
              }
            },
          },
          [
            el('div', { className: 'field' }, [
              el('label', { htmlFor: tokenId, textContent: 'Mock payment card' }),
              tokenSelect,
            ]),
            payButton,
          ],
        ),
      );

    }

    // Cancel (pending or paid): first SHOW the refund, then let the user
    // confirm — the money figure is on screen before anything is cancelled.
    if (booking.status === 'pending' || booking.status === 'paid') {
      const cancelConfirmEl = el('div', { className: 'cancel-confirm' });
      const cancelButton = el('button', {
        type: 'button',
        textContent: 'Cancel booking',
        onClick: async () => {
          cardError.textContent = '';
          cancelButton.disabled = true;
          cancelButton.textContent = 'Checking refund...';
          try {
            const { preview } = await getRefundPreview(booking.reference);
            const refundText =
              booking.status === 'paid'
                ? `Cancel this booking? You will be refunded ${formatPrice(preview.refundCents)} of ${formatPrice(booking.amountCents)} (${preview.percentage}%). Your seats will be released.`
                : `Cancel this unpaid booking? No payment was taken, so the refund is ${formatPrice(0)} and your seats will be released.`;

            const confirmButton = el('button', {
              type: 'button',
              className: 'primary',
              textContent: 'Confirm cancel',
              onClick: async () => {
                cardError.textContent = '';
                confirmButton.disabled = true;
                confirmButton.textContent = 'Cancelling...';
                try {
                  await cancelBooking(booking.reference);
                  await loadBookings();
                } catch (error) {
                  cardError.textContent = error.message;
                  confirmButton.disabled = false;
                  confirmButton.textContent = 'Confirm cancel';
                }
              },
            });
            const keepButton = el('button', {
              type: 'button',
              textContent: 'Keep booking',
              onClick: () => {
                clear(cancelConfirmEl);
                cancelButton.disabled = false;
                cancelButton.textContent = 'Cancel booking';
              },
            });

            clear(cancelConfirmEl);
            cancelConfirmEl.append(
              el('p', { className: 'refund-preview-text', textContent: refundText }),
              el('div', { className: 'tier-form' }, [confirmButton, keepButton]),
            );
            cancelButton.textContent = 'Cancel booking';
          } catch (error) {
            cardError.textContent = error.message;
            cancelButton.disabled = false;
            cancelButton.textContent = 'Cancel booking';
          }
        },
      });
      actions.push(cancelButton, cancelConfirmEl);
    }

    const title = booking.eventTitle
      ? `${booking.eventTitle} — ${booking.tierName ?? ''}`
      : `Booking ${booking.reference}`;

    // Build 9: every PAID booking shows its signed QR code for the door.
    // The code carries only the booking reference + issued-at time.
    let qrArea = null;
    if (booking.status === 'paid' && booking.ticketToken) {
      let canvas = el('canvas', { className: 'ticket-qr' });
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `QR code for booking ${booking.reference}`);
      try {
        drawQr(canvas, booking.ticketToken, { scale: 6, margin: 2 });
      } catch {
        canvas = null;
      }
      qrArea = canvas
        ? el('div', { className: 'ticket-qr-wrap' }, [
            el('p', { className: 'meta', textContent: 'Show this QR code at the door' }),
            canvas,
          ])
        : el('p', { className: 'meta', textContent: 'QR code unavailable for this booking' });
    } else if (booking.status === 'checked_in') {
      qrArea = el('p', {
        className: 'meta',
        textContent: booking.checkedInAt ? `Checked in at ${formatDate(booking.checkedInAt)}` : 'Checked in',
      });
    }

    bookingsEl.appendChild(
      el('li', { className: 'tier' }, [
        el('h2', { textContent: title }),
        el('p', {
          className: 'meta',
          textContent: `Reference: ${booking.reference} · Status: ${booking.status}`,
        }),
        booking.eventStartsAt
          ? el('p', {
              className: 'meta',
              textContent: `${booking.eventCity ?? ''} · ${formatDate(booking.eventStartsAt)}`,
            })
          : null,
        el('p', {
          className: 'price',
          textContent: `${booking.quantity} ticket(s) · ${formatPrice(booking.amountCents)}`,
        }),
        booking.status === 'refunded'
          ? el('p', {
              className: 'meta',
              textContent: `Refunded: ${formatPrice(booking.refundCents ?? 0)}`,
            })
          : null,
        qrArea,
        ...actions,
        cardError,
      ]),
    );
  }
}

async function loadBookings() {
  errorEl.textContent = '';
  const session = getSession();
  if (!session) {
    clear(bookingsEl);
    if (offersEl) clear(offersEl);
    statusEl.textContent = '';
    statusEl.append(
      document.createTextNode('Please '),
      el('a', { href: '/login', textContent: 'log in' }),
      document.createTextNode(' to view your tickets.'),
    );
    return;
  }

  statusEl.textContent = 'Loading your tickets...';
  try {
    const { bookings } = await listBookings();
    renderBookings(bookings);
    let entries = [];
    try {
      ({ entries } = await listMyWaitlist());
    } catch {
      entries = [];
    }
    renderOffers(entries);
  } catch (error) {
    clear(bookingsEl);
    if (offersEl) clear(offersEl);
    statusEl.textContent = '';
    errorEl.textContent = error.message;
  }
}

await loadBookings();
