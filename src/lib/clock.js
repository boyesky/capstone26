import { DomainError } from '../domain/errors.js';

// The code asks a clock for "now" instead of calling Date.now() directly.
// Production uses the system clock; tests inject a FakeClock (or any
// function/object that answers the time) and move it by hand, so expiry
// and refund boundaries can be tested without waiting real minutes/days.
//
// A clock can be:
//   - undefined            -> the active clock (system clock by default)
//   - a function           -> called for the current time
//   - { now() }            -> now() may return a Date, ms number or ISO string
//   - { nowMs() }          -> milliseconds since the epoch
//   - a Date / number / ISO string -> a fixed point in time

export function toMs(value) {
  if (value instanceof Date) {
    const ms = value.getTime();
    if (!Number.isNaN(ms)) return ms;
  } else if (typeof value === 'number') {
    if (Number.isFinite(value)) return value;
  } else if (typeof value === 'string') {
    const ms = new Date(value).getTime();
    if (!Number.isNaN(ms)) return ms;
  }
  throw new DomainError('VALIDATION', `Invalid date/time value: ${String(value)}`);
}

export class SystemClock {
  now() {
    return new Date();
  }

  nowMs() {
    return Date.now();
  }

  nowISO() {
    return new Date().toISOString();
  }
}

// A clock tests can set and advance. now() returns a Date (like `new Date()`),
// nowMs() the same moment as a number, nowISO() as an ISO string.
export class FakeClock {
  #ms;

  constructor(start = new Date()) {
    this.#ms = toMs(start);
  }

  now() {
    return new Date(this.#ms);
  }

  nowMs() {
    return this.#ms;
  }

  nowISO() {
    return new Date(this.#ms).toISOString();
  }

  set(value) {
    this.#ms = toMs(value);
    return this.now();
  }

  advance(ms) {
    if (!Number.isFinite(ms)) {
      throw new DomainError('VALIDATION', 'advance(ms) requires a finite number of milliseconds');
    }
    this.#ms += ms;
    return this.now();
  }

  advanceBy(ms) {
    return this.advance(ms);
  }
}

export const MutableClock = FakeClock;
export const TestClock = FakeClock;

export function createClock(start = new Date()) {
  return new FakeClock(start);
}

export function createFakeClock(start = new Date()) {
  return new FakeClock(start);
}

export function createSystemClock() {
  return new SystemClock();
}

export const systemClock = new SystemClock();

// The clock used when a service is not given one explicitly. Tests may swap
// it with setActiveClock(); production code normally injects a clock instead.
let activeClock = systemClock;

export function getActiveClock() {
  return activeClock;
}

export function setActiveClock(next) {
  activeClock = next ?? systemClock;
  return activeClock;
}

function readClockMs(clockArg) {
  if (clockArg === undefined || clockArg === null) {
    return readClockMs(activeClock);
  }
  if (typeof clockArg === 'function') return toMs(clockArg());
  if (clockArg instanceof Date || typeof clockArg === 'number' || typeof clockArg === 'string') {
    return toMs(clockArg);
  }
  if (typeof clockArg.nowMs === 'function') return toMs(clockArg.nowMs());
  if (typeof clockArg.nowISO === 'function') return toMs(clockArg.nowISO());
  if (typeof clockArg.now === 'function') return toMs(clockArg.now());
  throw new DomainError('VALIDATION', 'Clock must be a function, a Date, or an object with now()/nowMs()');
}

export function nowMs(clock) {
  return readClockMs(clock);
}

export function nowDate(clock) {
  return new Date(readClockMs(clock));
}

export function nowISO(clock) {
  return new Date(readClockMs(clock)).toISOString();
}
