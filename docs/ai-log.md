# AI log

Every time you give an AI tool a significant prompt, add an entry. Three lines each.
"Nothing was wrong" is allowed, but it is rarely true. Your instructor will read this.

## Build 1

### Prompt : Build 1 prompt (docs/build-1.md)

- **What I asked:** Create the domain core in the terminal: `src/domain/errors.js`, `src/domain/ids.js`, `src/domain/waitlistQueue.js`, `src/domain/inventory.js`, `scripts/demo.js`, and `scripts/benchmark-lookup.js`. Set `"type": "module"` in `package.json`. Rules: money as whole cents, validate every input with a `DomainError`, a failed booking must change nothing, O(1) waitlist queue with no `array.shift()`, O(1) reference lookup with a `Map`.
- **What came back:** All six files plus `src/domain/validation.js` (input rules) and `src/domain/eventSearch.js` (event filtering, used by Build 2). `ids.js` exported `referenceCode()` instead of `newReference()` as the prompt specified. The Queue used private fields (`#head`, `#tail`, `#size`) and a linked list. `inventory.js` guarded the SOLD_OUT path with `assertSeatsAvailable` before mutating `tier.sold`, so a failed booking leaves no trace. `cancelBooking` used a `HOLDS_SEATS` set so cancelling twice throws `INVALID_STATE`. The benchmark showed Map ~1500× faster than `Array.find` over 100,000 bookings.
- **What was wrong (or "nothing"):** The exported function name was `referenceCode()` instead of `newReference()` as the prompt asked; added `export const newReference = referenceCode` as an alias so both names work.

## Build 2

### Prompt : Build 2 prompt (docs/build-2.md)

- **What I asked:** Implement Build 2: `src/domain/sorting.js` (`mergeSort`), `publishEvent` and `listEventSummaries` in `src/domain/inventory.js`, `src/domain/eventSearch.js` (`filterEvents`, `sortEvents`, `searchEvents`), `node:test` acceptance tests for S02–S06 in `test/`, and the `npm test` script in `package.json`.
- **What came back:** Verified the existing `sorting.js`, `eventSearch.js`, `publishEvent`, `listEventSummaries`, and `package.json` `"test"` script. Added `unpublishEvent(store, eventId)` to `src/domain/inventory.js` and created `test/build2.test.js` with 52 acceptance tests covering S02, S03, S04 (publish & unpublish), S05, and S06, including immutability, sort stability, empty lists, and all error codes (`VALIDATION`, `NOT_FOUND`, `INVALID_STATE`, `SOLD_OUT`).
- **What was wrong (or "nothing"):** `unpublishEvent` was missing from `src/domain/inventory.js`, and the existing domain tests (`sorting.test.js`, `eventSearch.test.js`, `inventory.test.js`) missed several `docs/build-2.md` criteria (S04 unpublish/republish/idempotent publish, S03 `NOT_FOUND`, S02 no-save on failure). `unpublishEvent` sets status back to `'draft'` because the domain only defines `'draft'` and `'published'`. Also, `test/build2.test.js` simulates editing an unpublished event by mutating `event.title` directly because there is no `editEvent` function in `inventory.js`.

## Build 3

### Prompt : Build 3 prompt (docs/build-3.md)

- **What I asked:** Add the architecture diagrams (`docs/architecture.md`), booking state machine (`src/domain/bookingStateMachine.js`), Node HTTP router/server (`src/http/router.js`, `src/http/app.js`), configuration (`src/config.js`, `src/server.js`), `"start"` script in `package.json`, and `node:test` tests.
- **What came back:** A layered architecture document, explicit booking transitions, static-file HTTP server, `/health` route, startup configuration, and `node:test` coverage.
- **What was wrong (or "nothing"):** The first server draft relied on an implicit response/request property for HEAD handling and had redundant error-status logic; both were simplified. Added a regression test proving static requests cannot escape `public/`.

## Build 4

### Prompt : Build 4 prompt (docs/build-4.md)

- **What I asked:** Build the in-memory REST API: `src/repositories/memory.js`, `src/services/eventService.js`, `src/services/bookingService.js` (reusing `src/domain/` rules), `src/lib/mockPaymentGateway.js`, API routes in `src/http/routes.js`, wiring in `src/server.js`, `docs/api-examples.md`, and `node:test` API tests on a free port (`test/api.test.js`).
- **What came back:** All requested files plus convenience endpoints (`POST /api/events/:id/unpublish`, `GET /api/events/:id`, and `GET /api/bookings/:reference`) and 10 end-to-end API tests in `test/api.test.js`. `npm test` ran and all 106 tests across 25 suites passed.
- **What was wrong (or "nothing"):** Nothing in the test run; rules decided explicitly: missing `x-user-id` returns `401 UNAUTHENTICATED`, accessing another user's event/booking returns `403 FORBIDDEN`, `venue` stays optional (defaulting to `''`), and `cancelBooking` rejects `paid` bookings with `409 INVALID_STATE` while already-cancelled bookings fail `assertTransition` with `409 INVALID_TRANSITION`. Known gap left for Build 5: concurrent `bookTickets` calls can read the same `tier.sold` before updating.

## Build 5

### Prompt 1: move to SQLite and reproduce the problem (docs/build-5.md)

- **What I asked:** Create `src/db/schema.sql` and `src/db/connection.js` on `node:sqlite`, `src/repositories/sqlite.js` with the same methods as `memory.js` using `?` placeholders, `scripts/seed.js`, `scripts/oversell-demo.js` firing 50 concurrent bookings at the last seat with `Promise.all`, and `"seed"`/`"oversell"` in `package.json`, without fixing overselling yet.
- **What came back:** Implemented `schema.sql`, `connection.js`, `sqlite.js`, `config.js` (`DATABASE_PATH`), `server.js` (SQLite persistence across restarts), `seed.js`, `oversell-demo.js`, and `test/sqliteRepository.test.js`. `npm test` passed (112/112) and `npm run oversell` reproduced the race: 50 of 50 rush bookings succeeded for 1 remaining seat (`ticket_tiers.sold` showed `10 / 10`, while `bookings` had 59 rows).
- **What was wrong (or "nothing"):** The `CHECK (sold >= 0 AND sold <= capacity)` constraint did not prevent overselling because every concurrent request read `sold = 9` before any wrote `10`, so every `UPDATE` satisfied the check while creating 50 bookings. Also, `PRAGMA foreign_keys = ON` had to be enabled on every connection and `INSERT OR IGNORE INTO users (id)` was needed until Build 7 signup exists.

### Prompt 2: fix it (docs/build-5.md)

- **What I asked:** Fix the overselling race in the database (not in JavaScript) using one atomic `UPDATE ticket_tiers SET sold = sold + ? WHERE id = ? AND sold + ? <= capacity`, checking `changes` and throwing `SOLD_OUT` when 0 rows change, add `test/oversell.test.js`, explain why lock variables and double-checking fail, and compare `npm run oversell` before and after.
- **What came back:** Added `reserveSeats` and `releaseSeats` to `src/repositories/sqlite.js` and `src/repositories/memory.js`, updated `bookingService.bookTickets` and `cancelBooking` to use them (with `releaseSeats` cleanup in `catch`), and added `test/oversell.test.js` plus repository tests in `test/sqliteRepository.test.js`. `npm test` passed (117/117) and `npm run oversell` changed from `50` successes / `59` booking rows before the fix to `1` success, `49` `SOLD_OUT`, and `10` booking rows after.
- **What was wrong (or "nothing"):** Nothing in the fix itself; added `releaseSeats` rollback in `bookTickets` if `createBooking` throws after reserving seats so seats cannot leak, and noted that concurrent cancellations will need atomic status guards in Build 8.

## Build 6

### Prompt 1: Build 6 prompt (docs/build-6.md)

- **What I asked:** Build the plain HTML, CSS, and browser ES module website on mock data: `public/index.html`, `public/event.html`, `public/js/ui.js` (`el` helper with `textContent` only, single `formatPrice` helper formatting `250000` as `₦2,500`), `public/js/mockData.js`, `public/js/api.js` (`listEvents`, `getEvent`, `createBooking`, `pay` matching the API shape, no `fetch` in pages), `public/js/pages/home.js`, and `public/js/pages/event.js` (quantity capped at `min(10, seatsLeft)`, sold-out badge/disabled button, checkout countdown, declined-card retry, labelled controls).
- **What came back:** Created/updated all frontend HTML and JS modules (reusing existing `public/css/styles.css`) plus `test/frontendApi.test.js`. `npm test` passed (`120/120` tests across `30` suites) and confirmed zero `innerHTML` or `fetch(` usage under `public/`.
- **What was wrong (or "nothing"):** Nothing in the implementation or tests; added a client-side `expiresAt` (10-minute seat hold) in `mockData`/`api.js` for the checkout countdown since expiry is not implemented on the backend until Build 8, and used `/event?id=...` links relying on `app.js` resolving extensionless `.html` paths.

## Build 7

### Prompt 1: Build 7 prompt (docs/build-7.md)

- **What I asked:** Implement authentication, roles, ownership checks, and connected frontend pages: `src/lib/password.js` (`scrypt` + random salt + `timingSafeEqual`), `src/lib/token.js` (`HS256` tokens with expiry and `alg` check), `src/services/authService.js` and `src/routes/auth.js` (`signup`, `login`, `me`), `src/http/guards.js` (`requireUser`, `requireRole`) replacing `x-user-id` everywhere, connected `public/js/api.js` using `fetch` + Bearer token, `public/js/session.js`, `login.html`, `tickets.html`, `organizer.html`, and `node:test` coverage.
- **What came back:** Implemented all backend auth/guard modules, updated repositories/services/routes/OpenAPI/seed scripts, built the connected frontend pages with loading/error states, removed `public/js/mockData.js`, and added `test/auth.test.js` plus updated `test/api.test.js`, `test/openapi.test.js`, and `test/frontendApi.test.js`. `npm test` passed (`124/124` tests across `32` suites) with zero `x-user-id` references left in `src/` or `public/`.
- **What was wrong (or "nothing"):** `docs/build-7.md` S13 listed `FORBIDDEN` for another attendee reading a booking while the prompt specified `NOT_FOUND`; followed the prompt (`NOT_FOUND` on reading/paying/cancelling another attendee's booking) and kept `FORBIDDEN` for organizer ownership and wrong-role calls. Added `ALTER TABLE users ADD COLUMN password_hash` migration in `src/db/connection.js` so existing Build 5 SQLite files still open cleanly.
