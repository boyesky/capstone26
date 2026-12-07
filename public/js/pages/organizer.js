import {
  addTier,
  createEvent,
  listOrganizerEvents,
  publishEvent,
  unpublishEvent,
} from '../api.js';
import { getSession, renderNav } from '../session.js';
import { clear, el, formatDate, formatPrice } from '../ui.js';

const statusEl = document.querySelector('#status');
const errorEl = document.querySelector('#error');
const createSection = document.querySelector('#create-section');
const eventsSection = document.querySelector('#events-section');
const createForm = document.querySelector('#create-event-form');
const createError = document.querySelector('#create-error');
const createSubmit = document.querySelector('#create-submit');
const eventsList = document.querySelector('#organizer-events');

renderNav(undefined, () => {
  window.location.href = '/login';
});

function renderOrganizerEvents(events) {
  clear(eventsList);
  if (events.length === 0) {
    eventsList.appendChild(el('li', { className: 'card', textContent: 'No events created yet.' }));
    return;
  }

  for (const event of events) {
    const itemError = el('p', { className: 'error', role: 'alert' });
    const tierItems = event.tiers.length
      ? event.tiers.map((tier) =>
          el('li', {
            textContent: `${tier.name} — ${formatPrice(tier.priceCents)} (${tier.sold}/${tier.capacity} sold)`,
          }),
        )
      : [el('li', { className: 'meta', textContent: 'No ticket tiers yet.' })];

    const nameId = `tier-name-${event.id}`;
    const priceId = `tier-price-${event.id}`;
    const capId = `tier-cap-${event.id}`;
    const addBtn = el('button', { type: 'submit', textContent: 'Add tier' });

    const tierForm = el(
      'form',
      {
        className: 'filters',
        onSubmit: async (submitEvent) => {
          submitEvent.preventDefault();
          itemError.textContent = '';
          const data = new FormData(tierForm);
          const priceNaira = Number(data.get('priceNaira'));
          const capacity = Number(data.get('capacity'));
          addBtn.disabled = true;
          addBtn.textContent = 'Adding...';
          try {
            await addTier(event.id, {
              name: String(data.get('name') ?? ''),
              priceCents: Math.round(priceNaira * 100),
              capacity,
            });
            await loadDashboard();
          } catch (error) {
            itemError.textContent = error.message;
            addBtn.disabled = false;
            addBtn.textContent = 'Add tier';
          }
        },
      },
      [
        el('div', { className: 'field' }, [
          el('label', { htmlFor: nameId, textContent: 'Tier name' }),
          el('input', { id: nameId, name: 'name', type: 'text', required: true }),
        ]),
        el('div', { className: 'field' }, [
          el('label', { htmlFor: priceId, textContent: 'Price (₦)' }),
          el('input', { id: priceId, name: 'priceNaira', type: 'number', min: 0, step: 1, required: true }),
        ]),
        el('div', { className: 'field' }, [
          el('label', { htmlFor: capId, textContent: 'Capacity' }),
          el('input', { id: capId, name: 'capacity', type: 'number', min: 1, step: 1, required: true }),
        ]),
        addBtn,
      ],
    );

    const isPublished = event.status === 'published';
    const publishBtn = el('button', {
      type: 'button',
      className: isPublished ? '' : 'primary',
      textContent: isPublished ? 'Unpublish' : 'Publish',
      onClick: async () => {
        itemError.textContent = '';
        publishBtn.disabled = true;
        try {
          if (isPublished) {
            await unpublishEvent(event.id);
          } else {
            await publishEvent(event.id);
          }
          await loadDashboard();
        } catch (error) {
          itemError.textContent = error.message;
          publishBtn.disabled = false;
        }
      },
    });

    eventsList.appendChild(
      el('li', { className: 'tier' }, [
        el('h3', { textContent: `${event.title} (${event.status})` }),
        el('p', {
          className: 'meta',
          textContent: `${event.city}${event.venue ? ` · ${event.venue}` : ''} · ${formatDate(event.startsAt)}`,
        }),
        el('ul', {}, tierItems),
        tierForm,
        el('div', { className: 'pay-form' }, [
          publishBtn,
          el('a', { href: `/event?id=${encodeURIComponent(event.id)}`, textContent: 'View public page' }),
        ]),
        itemError,
      ]),
    );
  }
}

async function loadDashboard() {
  errorEl.textContent = '';
  const session = getSession();
  if (!session) {
    createSection.hidden = true;
    eventsSection.hidden = true;
    statusEl.textContent = '';
    statusEl.append(
      document.createTextNode('Please '),
      el('a', { href: '/login', textContent: 'log in as an organizer' }),
      document.createTextNode(' to manage events.'),
    );
    return;
  }

  statusEl.textContent = 'Loading organizer events...';
  try {
    const { events } = await listOrganizerEvents();
    statusEl.textContent = '';
    createSection.hidden = false;
    eventsSection.hidden = false;
    renderOrganizerEvents(events);
  } catch (error) {
    createSection.hidden = true;
    eventsSection.hidden = true;
    statusEl.textContent = '';
    errorEl.textContent = error.message;
  }
}

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  createError.textContent = '';
  createSubmit.disabled = true;
  createSubmit.textContent = 'Creating...';

  try {
    const data = new FormData(createForm);
    const startsAtRaw = String(data.get('startsAt') ?? '');
    const startsAt = startsAtRaw ? new Date(startsAtRaw).toISOString() : '';

    await createEvent({
      title: String(data.get('title') ?? ''),
      city: String(data.get('city') ?? ''),
      venue: String(data.get('venue') ?? ''),
      startsAt,
    });
    createForm.reset();
    await loadDashboard();
  } catch (error) {
    createError.textContent = error.message;
  } finally {
    createSubmit.disabled = false;
    createSubmit.textContent = 'Create draft';
  }
});

await loadDashboard();
