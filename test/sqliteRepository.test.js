import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSqliteRepository } from '../src/repositories/sqlite.js';

describe('SQLite repository', () => {
  it('keeps its data after closing and reopening (a server restart)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ticketing-sqlite-'));
    const dbPath = join(dir, 'test.db');

    try {
      const repo1 = createSqliteRepository({ path: dbPath });
      await repo1.createEvent({
        id: 'evt-1',
        organizerId: 'org-1',
        title: 'Lagos Jazz',
        city: 'Lagos',
        venue: 'Muson',
        startsAt: '2026-12-05T19:00:00Z',
        status: 'draft',
      });
      await repo1.createTier({
        id: 'tier-1',
        eventId: 'evt-1',
        name: 'General',
        priceCents: 500000,
        capacity: 50,
        sold: 0,
      });
      repo1.close();

      const repo2 = createSqliteRepository({ path: dbPath });
      const event = await repo2.findEventById('evt-1');
      const tiers = await repo2.listTiersByEvent('evt-1');
      assert.equal(event.title, 'Lagos Jazz');
      assert.equal(tiers.length, 1);
      assert.equal(tiers[0].priceCents, 500000);
      repo2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('treats SQL-like input as plain text using placeholders', async () => {
    const repo = createSqliteRepository();
    try {
      const maliciousTitle = "Show'); DROP TABLE events; --";
      const created = await repo.createEvent({
        id: 'evt-sqli',
        organizerId: 'org-1',
        title: maliciousTitle,
        city: 'Lagos',
        venue: '',
        startsAt: '2026-12-05T19:00:00Z',
        status: 'draft',
      });
      assert.equal(created.title, maliciousTitle);
      assert.equal((await repo.listEvents()).length, 1);
    } finally {
      repo.close();
    }
  });

  it('enforces CHECK, FOREIGN KEY, and UNIQUE constraints', async () => {
    const repo = createSqliteRepository();
    try {
      await repo.createEvent({
        id: 'evt-1',
        organizerId: 'org-1',
        title: 'Show',
        city: 'Lagos',
        venue: '',
        startsAt: '2026-12-05T19:00:00Z',
        status: 'published',
      });
      await repo.createTier({
        id: 'tier-1',
        eventId: 'evt-1',
        name: 'General',
        priceCents: 1000,
        capacity: 2,
        sold: 0,
      });

      assert.throws(() =>
        repo.db.prepare('UPDATE ticket_tiers SET sold = 3 WHERE id = ?').run('tier-1'),
      );
      assert.throws(() =>
        repo.db
          .prepare(
            "INSERT INTO bookings (id, reference, user_id, tier_id, quantity, amount_cents, status, created_at) VALUES ('b1', 'REF1', 'u1', 'missing-tier', 1, 1000, 'pending', '2026-01-01T00:00:00Z')",
          )
          .run(),
      );
      await repo.createBooking({
        id: 'b1',
        reference: 'DUPREF01',
        userId: 'u1',
        tierId: 'tier-1',
        quantity: 1,
        amountCents: 1000,
        status: 'pending',
        createdAt: '2026-01-01T00:00:00Z',
      });
      await assert.rejects(() =>
        repo.createBooking({
          id: 'b2',
          reference: 'DUPREF01',
          userId: 'u2',
          tierId: 'tier-1',
          quantity: 1,
          amountCents: 1000,
          status: 'pending',
          createdAt: '2026-01-01T00:00:00Z',
        }),
      );
    } finally {
      repo.close();
    }
  });

  it('reserveSeats takes seats only while room exists, and releaseSeats gives them back', async () => {
    const repo = createSqliteRepository();
    try {
      await repo.createEvent({
        id: 'evt-1',
        organizerId: 'org-1',
        title: 'Show',
        city: 'Lagos',
        venue: '',
        startsAt: '2026-12-05T19:00:00Z',
        status: 'published',
      });
      await repo.createTier({
        id: 'tier-1',
        eventId: 'evt-1',
        name: 'General',
        priceCents: 1000,
        capacity: 2,
        sold: 0,
      });

      const first = await repo.reserveSeats('tier-1', 2);
      assert.equal(first.sold, 2);

      const second = await repo.reserveSeats('tier-1', 1);
      assert.equal(second, null);

      const released = await repo.releaseSeats('tier-1', 1);
      assert.equal(released.sold, 1);
    } finally {
      repo.close();
    }
  });
});
