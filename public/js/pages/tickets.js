import { cancelBooking, listBookings, pay } from '../api.js';
import { getSession, renderNav } from '../session.js';
import { clear, el, formatDate, formatPrice } from '../ui.js';

const statusEl = document.querySelector('#status');
const errorEl = document.querySelector('#error');
const bookingsEl = document.querySelector('#bookings');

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

      const cancelButton = el('button', {
        type: 'button',
        textContent: 'Cancel booking',
        onClick: async () => {
          cardError.textContent = '';
          cancelButton.disabled = true;
          cancelButton.textContent = 'Cancelling...';
          try {
            await cancelBooking(booking.reference);
            await loadBookings();
          } catch (error) {
            cardError.textContent = error.message;
            cancelButton.disabled = false;
            cancelButton.textContent = 'Cancel booking';
          }
        },
      });
      actions.push(cancelButton);
    }

    const title = booking.eventTitle
      ? `${booking.eventTitle} — ${booking.tierName ?? ''}`
      : `Booking ${booking.reference}`;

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
  } catch (error) {
    clear(bookingsEl);
    statusEl.textContent = '';
    errorEl.textContent = error.message;
  }
}

await loadBookings();
