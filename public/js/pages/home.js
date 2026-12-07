import { listEvents } from '../api.js';
import { renderNav } from '../session.js';
import { clear, el, formatDate, formatPrice } from '../ui.js';

const form = document.querySelector('#filters');
const citySelect = document.querySelector('#city');
const statusEl = document.querySelector('#status');
const eventsList = document.querySelector('#events');

renderNav();

function renderEvents(events) {
  clear(eventsList);

  if (events.length === 0) {
    statusEl.textContent = 'No events match your filters.';
    return;
  }

  statusEl.textContent = `Showing ${events.length} event${events.length === 1 ? '' : 's'}.`;

  for (const event of events) {
    const availability =
      event.seatsLeft > 0
        ? el('p', { className: 'meta', textContent: `${event.seatsLeft} seats left` })
        : el('span', { className: 'badge badge-soldout', textContent: 'Sold out' });

    const card = el('li', { className: 'card' }, [
      el('h2', {}, [
        el('a', {
          href: `/event?id=${encodeURIComponent(event.id)}`,
          textContent: event.title,
        }),
      ]),
      el('p', {
        className: 'meta',
        textContent: event.venue ? `${event.city} · ${event.venue}` : event.city,
      }),
      el('p', { className: 'meta', textContent: formatDate(event.startsAt) }),
      el('p', {
        className: 'price',
        textContent:
          event.minPriceCents !== null ? `From ${formatPrice(event.minPriceCents)}` : 'No tickets yet',
      }),
      availability,
    ]);

    eventsList.appendChild(card);
  }
}

async function populateCities() {
  try {
    const { events } = await listEvents();
    const cities = [...new Set(events.map((event) => event.city))].sort((a, b) => a.localeCompare(b));
    for (const city of cities) {
      citySelect.appendChild(el('option', { value: city, textContent: city }));
    }
  } catch {
    // Error will be displayed by applyFilters.
  }
}

async function applyFilters() {
  statusEl.textContent = 'Loading events...';
  try {
    const data = new FormData(form);
    const maxPriceInput = String(data.get('maxPrice') ?? '').trim();
    const maxPriceCents = maxPriceInput === '' ? undefined : Math.round(Number(maxPriceInput) * 100);

    const { events } = await listEvents({
      q: String(data.get('q') ?? ''),
      city: String(data.get('city') ?? ''),
      maxPriceCents,
      sort: String(data.get('sort') ?? 'date'),
    });
    renderEvents(events);
  } catch (error) {
    clear(eventsList);
    statusEl.textContent = error.message;
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  applyFilters();
});

citySelect.addEventListener('change', applyFilters);
document.querySelector('#sort').addEventListener('change', applyFilters);

await populateCities();
await applyFilters();
