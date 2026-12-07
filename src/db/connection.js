import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const SCHEMA_PATH = fileURLToPath(new URL('./schema.sql', import.meta.url));
const SCHEMA_SQL = readFileSync(SCHEMA_PATH, 'utf8');

export function openDatabase(databasePath = ':memory:') {
  if (databasePath !== ':memory:') {
    mkdirSync(dirname(databasePath), { recursive: true });
  }
  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (databasePath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(SCHEMA_SQL);

  // Migrate pre-Build 7 databases that lack password_hash on users.
  const columns = db.prepare('PRAGMA table_info(users)').all();
  if (!columns.some((col) => col.name === 'password_hash')) {
    db.exec("ALTER TABLE users ADD COLUMN password_hash TEXT NOT NULL DEFAULT '';");
  }

  // Migrate pre-Build 8 databases: bookings gain refund_cents / expires_at.
  // (waitlist_entries itself is created by schema.sql above.)
  const bookingColumns = db.prepare('PRAGMA table_info(bookings)').all();
  if (!bookingColumns.some((col) => col.name === 'refund_cents')) {
    db.exec('ALTER TABLE bookings ADD COLUMN refund_cents INTEGER NOT NULL DEFAULT 0;');
  }
  if (!bookingColumns.some((col) => col.name === 'expires_at')) {
    db.exec('ALTER TABLE bookings ADD COLUMN expires_at TEXT;');
  }
  if (!bookingColumns.some((col) => col.name === 'checked_in_at')) {
    db.exec('ALTER TABLE bookings ADD COLUMN checked_in_at TEXT;');
  }

  return db;
}
