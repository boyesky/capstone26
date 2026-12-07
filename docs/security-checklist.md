# Security checklist

What this app protects, and how. Keep this list honest: anything not ticked
here is a known gap, not a hidden one.

## Secrets — never in Git

- [x] `.env` is git-ignored; only `.env.example` (placeholders) is committed.
      `npm start` loads `.env` when present (`--env-file-if-exists`); hosts
      should inject real env vars instead. See `docs/hosting.md`.
- [x] Two different secrets: `TOKEN_SECRET` signs login tokens,
      `TICKET_TOKEN_SECRET` signs QR ticket codes. Neither is accepted from
      the QR payload or the client.
- [x] **Neither secret has a default value in code.** `TOKEN_SECRET` unset
      ⇒ the server refuses to start; `TICKET_TOKEN_SECRET` unset ⇒
      `npm start` refuses to boot (ticket codes cannot be issued or verified).
- [ ] Rotate both secrets if either is ever pasted into a chat, commit, or log.

## Passwords and login tokens

- [x] Passwords are hashed with scrypt + per-password salt (`src/lib/password.js`);
      hashes are never returned by the API.
- [x] Login tokens are HMAC-SHA256 signed, expire (`exp`), and are verified in
      constant time; `alg` confusion (`none`, other algorithms) is rejected.
- [x] Unknown email and wrong password return the identical error, so accounts
      cannot be enumerated that way.
- [x] Login attempts are rate-limited per IP (10/minute by default).

## QR tickets and check-in

- [x] Ticket payload holds **only** the booking reference and issued-at time —
      no name, email, or other personal data in the QR code.
- [x] Codes are HMAC-SHA256 signed with `TICKET_TOKEN_SECRET` and compared in
      constant time; edited or made-up codes fail verification (`INVALID_TICKET`).
- [x] Admission is a **single atomic UPDATE** `paid -> checked_in`
      (`WHERE status='paid'`), so two simultaneous scans admit exactly one.
- [x] A second scan is `ALREADY_CHECKED_IN` and shows when it was first used.
- [x] Cancelled/refunded (and unpaid) bookings' codes are rejected; an
      optional `eventId` rejects tickets for a different event (`WRONG_EVENT`).
- [x] Check-in is staff-role only (`FORBIDDEN` otherwise) and rate-limited
      per IP (60/minute by default).
- [x] Staff accounts cannot be minted by public signup: with
      `STAFF_CREATION_SECRET` set, staff signup must present it; without it,
      only the first-ever staff signup (bootstrap) succeeds.
- [ ] Not yet: staff are not yet restricted to specific assigned events in the
      data model; `eventId` on the request is the available scoping.

## Access control and data exposure

- [x] Roles are enforced server-side on every route (organizer / attendee / staff).
- [x] Attendees only ever see their **own** bookings (someone else's reference
      answers `NOT_FOUND`, not `FORBIDDEN`, so existence is not leaked).
- [x] Organizers only manage their own events.
- [x] All SQL uses `?` placeholders (no string-built queries).
- [x] Error responses expose a code + message (+ safe details such as a
      first-check-in time), never stack traces.

## Browser-facing protections

- [x] Every response carries `Content-Security-Policy` (`script-src 'self'` —
      no inline scripts, no third-party script origins), 
      `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and
      `Strict-Transport-Security` (honoured by browsers only over HTTPS).
      See `src/http/securityHeaders.js`. Pages contain no inline scripts or
      handlers; behaviour lives in external modules under `/js/`.
- [x] Rate limiting keys on `X-Forwarded-For` only when `TRUST_PROXY=true`
      (behind a proxy that overwrites it); otherwise the socket IP is used,
      so the header can't be spoofed to dodge limits.
- [x] Static file serving rejects paths outside `public/`.
- [x] QR codes are drawn on `<canvas>`; no ticket data is sent to third parties.

## Known gaps / next steps

- [ ] Login tokens live in `localStorage` (readable by any XSS that does get
      through) — moving to secure, httpOnly cookies is the production step.
- [ ] No TLS in-app (terminate HTTPS at the host/reverse proxy — see
      `docs/hosting.md`); HSTS is sent but only bites over HTTPS.
- [ ] Rate limiting is in-memory per process (resets on restart, not shared
      across instances) — a store-backed limiter is the scaled-up version.
- [ ] Organizer self-signup is open (anyone can publish events); staff
      signup is gated, organizer approval is not modelled.
- [ ] Staff→event assignments are not modelled yet (see above).
- [ ] The SQLite file needs persistent storage + backups on a host, and
      exactly one running instance (see `docs/hosting.md`).
