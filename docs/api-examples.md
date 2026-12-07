# API Examples (Build 7)

Start the server first:

```bash
npm start
```

On Windows PowerShell, use `curl.exe` instead of `curl`. Save the returned tokens (`ORG_TOKEN`, `ATTENDEE_TOKEN`) and IDs (`EVENT_ID`, `TIER_ID`, `BOOKING_REF`) as you go.

## 1. Sign up as an organizer

```bash
curl.exe -s -X POST http://localhost:3000/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"name":"Ada","email":"org@example.com","password":"password123","role":"organizer"}'
```

## 2. Create an event (Organizer)

```bash
curl.exe -s -X POST http://localhost:3000/api/events \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ORG_TOKEN" \
  -d '{"title":"Lagos Jazz Night","city":"Lagos","venue":"Muson Centre","startsAt":"2026-12-05T19:00:00Z"}'
```

## 3. Add a ticket tier (Organizer)

```bash
curl.exe -s -X POST http://localhost:3000/api/events/EVENT_ID/tiers \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ORG_TOKEN" \
  -d '{"name":"General","priceCents":500000,"capacity":100}'
```

## 4. Publish the event (Organizer)

```bash
curl.exe -s -X POST http://localhost:3000/api/events/EVENT_ID/publish \
  -H "Authorization: Bearer ORG_TOKEN"
```

## 5. Search, filter, and sort published events (Public)

```bash
curl.exe -s "http://localhost:3000/api/events?city=lagos&q=jazz&maxPriceCents=600000&sort=price"
```

## 6. Sign up as an attendee

```bash
curl.exe -s -X POST http://localhost:3000/api/auth/signup \
  -H "Content-Type: application/json" \
  -d '{"name":"Bayo","email":"bayo@example.com","password":"password123","role":"attendee"}'
```

## 7. Book tickets (Attendee)

```bash
curl.exe -s -X POST http://localhost:3000/api/bookings \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ATTENDEE_TOKEN" \
  -d '{"tierId":"TIER_ID","quantity":2}'
```

## 8. List my bookings (Attendee)

```bash
curl.exe -s http://localhost:3000/api/bookings \
  -H "Authorization: Bearer ATTENDEE_TOKEN"
```

## 9. Pay for a booking (Attendee)

```bash
curl.exe -s -X POST http://localhost:3000/api/bookings/BOOKING_REF/pay \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ATTENDEE_TOKEN" \
  -d '{"paymentToken":"tok_valid"}'
```

## 10. Cancel an unpaid booking (Attendee)

```bash
curl.exe -s -X POST http://localhost:3000/api/bookings/BOOKING_REF/cancel \
  -H "Authorization: Bearer ATTENDEE_TOKEN"
```
