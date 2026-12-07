import { DomainError } from './errors.js';
import { toMs } from '../lib/clock.js';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const FULL_REFUND_WINDOW_MS = 7 * DAY_MS;
export const HALF_REFUND_WINDOW_MS = 2 * DAY_MS;

// Pure refund policy (S09):
//   7 days or more before the start -> 100% of amountCents
//   2 days or more before the start -> 50%  (Math.floor, whole cents)
//   under 2 days                    -> 0%
// An exact boundary belongs to the better tier (>=, not >).
// An event that has already started throws EVENT_STARTED.
export function calculateRefundDetails({ amountCents, startsAt, now } = {}) {
  if (!Number.isInteger(amountCents) || amountCents < 0) {
    throw new DomainError('VALIDATION', 'amountCents must be a whole number of cents (at least 0)');
  }
  const startsAtMs = toMs(startsAt);
  const nowMsValue = now === undefined ? Date.now() : toMs(now);

  if (nowMsValue >= startsAtMs) {
    throw new DomainError('EVENT_STARTED', 'This event has already started, so it can no longer be cancelled');
  }

  const untilStartMs = startsAtMs - nowMsValue;
  let percentage = 0;
  if (untilStartMs >= FULL_REFUND_WINDOW_MS) percentage = 100;
  else if (untilStartMs >= HALF_REFUND_WINDOW_MS) percentage = 50;

  return {
    refundCents: Math.floor((amountCents * percentage) / 100),
    percentage,
    amountCents,
  };
}

// The prompt's entry point: returns the refund as whole cents (a number).
export function calculateRefund(input) {
  return calculateRefundDetails(input).refundCents;
}

export const calculateRefundCents = calculateRefund;
