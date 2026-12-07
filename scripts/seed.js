import { DATABASE_PATH } from '../src/config.js';
import { createSqliteRepository } from '../src/repositories/sqlite.js';
import { createAuthService } from '../src/services/authService.js';
import { createEventService } from '../src/services/eventService.js';

const repository = createSqliteRepository({ path: DATABASE_PATH });

try {
  const existing = await repository.listEvents();
  if (existing.length > 0) {
    console.log(`Database already has ${existing.length} event(s); skipping seed.`);
  } else {
    const authService = createAuthService({ repository });
    const eventService = createEventService({ repository });

    const { user: organizer } = await authService.signup({
      name: 'Demo Organizer',
      email: 'org@example.com',
      password: 'password123',
      role: 'organizer',
    });

    const jazz = await eventService.createEvent({
      organizerId: organizer.id,
      title: 'Lagos Jazz Night',
      city: 'Lagos',
      venue: 'Muson Centre',
      startsAt: '2026-12-05T19:00:00Z',
    });
    await eventService.addTier({
      organizerId: organizer.id,
      eventId: jazz.id,
      name: 'General',
      priceCents: 250000,
      capacity: 100,
    });
    await eventService.addTier({
      organizerId: organizer.id,
      eventId: jazz.id,
      name: 'VIP',
      priceCents: 1500000,
      capacity: 20,
    });
    await eventService.publishEvent({ organizerId: organizer.id, eventId: jazz.id });

    const tech = await eventService.createEvent({
      organizerId: organizer.id,
      title: 'Abuja Tech Summit',
      city: 'Abuja',
      venue: 'Transcorp Hilton',
      startsAt: '2026-12-12T09:00:00Z',
    });
    await eventService.addTier({
      organizerId: organizer.id,
      eventId: tech.id,
      name: 'Standard',
      priceCents: 500000,
      capacity: 150,
    });
    await eventService.publishEvent({ organizerId: organizer.id, eventId: tech.id });

    console.log(`Seeded 2 published events and organizer org@example.com into ${DATABASE_PATH}`);
  }
} finally {
  repository.close();
}
