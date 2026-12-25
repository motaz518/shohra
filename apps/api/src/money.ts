import { computeFeeSplit, type FeeSplitResult, type Rail } from '@shohra/shared';
import type { ApiEnv } from './env';
import { postJournal, type AccountCode, type PostEntryInput } from './ledger';
import type { PaymentRecord, Store } from './store';

export function railCashAccount(rail: Rail): AccountCode {
  if (rail === 'crypto') return '1010';
  if (rail === 'wallet') return '2020';
  return '1000';
}

export function splitFor(env: ApiEnv, amountCents: number, rail: Rail): FeeSplitResult {
  return computeFeeSplit({
    amountCents,
    platformFeeBps: env.PLATFORM_FEE_BPS,
    processorFeeBps: env.CARD_PROCESSOR_FEE_BPS,
    processorFeeFixedCents: env.CARD_PROCESSOR_FEE_FIXED_CENTS,
    rail,
  });
}

/**
 * Post the double-entry journal for a succeeded payment.
 *  - card sale:      Dr cash (net of processor fee) | Cr creator payable + Cr platform revenue
 *  - crypto sale:    Dr crypto cash | Cr creator payable + Cr platform revenue
 *  - wallet sale:    Dr user wallet liability | Cr creator payable + Cr platform revenue
 *  - wallet top-up:  Dr cash (net) + Dr processor fees | Cr user wallet liability
 */
export function postPaymentLedger(store: Store, env: ApiEnv, payment: PaymentRecord): void {
  const split = splitFor(env, payment.amountCents, payment.rail);
  const cash = railCashAccount(payment.rail);
  const at = payment.createdAt;
  const memo = `${payment.kind.replace('_', ' ')} payment ${payment.id}`;

  if (payment.kind === 'wallet_topup') {
    const lines: PostEntryInput['lines'] = [];
    if (payment.rail === 'card') {
      lines.push({ account: '1000', debitCents: payment.amountCents - split.processorFeeCents });
      if (split.processorFeeCents > 0) lines.push({ account: '5020', debitCents: split.processorFeeCents });
    } else {
      lines.push({ account: cash, debitCents: payment.amountCents });
    }
    lines.push({ account: '2020', creditCents: payment.amountCents });
    postJournal(store, { refType: 'payment', refId: payment.id, memo, lines, at, createdBy: payment.userId });
    return;
  }

  if (!payment.creatorId) throw new Error('Sale payment requires a creatorId');
  // Card sales: cash arrives net of the processor fee. That fee is already
  // excluded from the creator share and the platform fee, so the entry balances:
  // (gross - fee) = creatorNet + platformFee.
  const lines: PostEntryInput['lines'] = [];
  if (payment.rail === 'card') {
    lines.push({ account: '1000', debitCents: payment.amountCents - split.processorFeeCents });
  } else {
    lines.push({ account: cash, debitCents: payment.amountCents });
  }
  lines.push({ account: '2000', creditCents: split.creatorNetCents });
  lines.push({ account: '4000', creditCents: split.platformFeeCents });
  postJournal(store, { refType: 'payment', refId: payment.id, memo, lines, at, createdBy: payment.userId });
}

/** Ledger-backed refund (full or partial) — reverses creator payable and platform revenue. */
export function postRefundLedger(
  store: Store,
  env: ApiEnv,
  payment: PaymentRecord,
  refundCents: number,
  by: string,
): void {
  const split = splitFor(env, payment.amountCents, payment.rail);
  const ratio = payment.amountCents === 0 ? 0 : refundCents / payment.amountCents;
  const creatorReversal = Math.round(split.creatorNetCents * ratio);
  const platformReversal = Math.round(split.platformFeeCents * ratio);
  if (payment.kind === 'wallet_topup') {
    const cash = railCashAccount(payment.rail);
    postJournal(store, {
      refType: 'refund',
      refId: payment.id,
      memo: `refund wallet top-up ${payment.id}`,
      createdBy: by,
      lines: [
        { account: '2020', debitCents: refundCents },
        { account: cash, creditCents: refundCents },
      ],
    });
    return;
  }
  const cashCredit = refundCents - creatorReversal - platformReversal;
  const lines: PostEntryInput['lines'] = [];
  if (creatorReversal > 0) lines.push({ account: '2000', debitCents: creatorReversal });
  if (platformReversal > 0) lines.push({ account: '4000', debitCents: platformReversal });
  if (cashCredit > 0) lines.push({ account: '5020', debitCents: cashCredit });
  lines.push({ account: railCashAccount(payment.rail), creditCents: refundCents });
  postJournal(store, {
    refType: 'refund',
    refId: payment.id,
    memo: `refund payment ${payment.id}`,
    createdBy: by,
    lines,
  });
}

export function postChargebackLedger(store: Store, payment: PaymentRecord, by: string): void {
  postJournal(store, {
    refType: 'chargeback',
    refId: payment.id,
    memo: `chargeback on payment ${payment.id}`,
    createdBy: by,
    lines: [
      { account: '5010', debitCents: payment.amountCents },
      { account: railCashAccount(payment.rail), creditCents: payment.amountCents },
    ],
  });
}

export function postPayoutLedger(store: Store, payoutId: string, creatorId: string, amountCents: number, by: string): void {
  postJournal(store, {
    refType: 'payout',
    refId: payoutId,
    memo: `creator payout ${payoutId}`,
    createdBy: by,
    lines: [
      { account: '2000', debitCents: amountCents },
      { account: '1020', creditCents: amountCents },
    ],
  });
}
