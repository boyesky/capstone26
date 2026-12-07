import { newId } from '../domain/ids.js';

export function createMockPaymentGateway() {
  return {
    async charge({ amountCents, reference, paymentToken }) {
      if (typeof paymentToken !== 'string' || !paymentToken.trim()) {
        return { approved: false, reason: 'Payment token is required' };
      }
      if (paymentToken === 'tok_decline' || paymentToken.startsWith('tok_decline_')) {
        return { approved: false, reason: 'Mock payment declined' };
      }
      return {
        approved: true,
        transactionId: newId(),
        amountCents,
        reference,
      };
    },

    async refund({ amountCents, reference }) {
      if (!Number.isInteger(amountCents) || amountCents < 0) {
        return { approved: false, reason: 'Refund amount must be a whole number of cents (at least 0)' };
      }
      return {
        approved: true,
        refunded: true,
        transactionId: newId(),
        amountCents,
        reference,
      };
    },
  };
}
