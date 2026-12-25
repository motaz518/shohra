import type { JournalEntryRecord, LedgerLine, Store } from './store';

export type AccountCode = '1000' | '1010' | '1020' | '2000' | '2020' | '4000' | '5000' | '5010' | '5020';

export interface AccountDef {
  code: AccountCode;
  name: string;
  type: 'asset' | 'liability' | 'revenue' | 'expense' | 'equity';
}

export const ACCOUNTS: Record<AccountCode, AccountDef> = {
  '1000': { code: '1000', name: 'Cash — card processor', type: 'asset' },
  '1010': { code: '1010', name: 'Cash — crypto', type: 'asset' },
  '1020': { code: '1020', name: 'Cash — payouts', type: 'asset' },
  '2000': { code: '2000', name: 'Creator payable', type: 'liability' },
  '2020': { code: '2020', name: 'User wallet balances', type: 'liability' },
  '4000': { code: '4000', name: 'Platform fee revenue', type: 'revenue' },
  '5000': { code: '5000', name: 'Refunds', type: 'expense' },
  '5010': { code: '5010', name: 'Chargebacks', type: 'expense' },
  '5020': { code: '5020', name: 'Processor fees', type: 'expense' },
};

export class LedgerError extends Error {}

export interface PostEntryInput {
  refType: string;
  refId: string;
  memo: string;
  createdBy?: string;
  lines: Array<{ account: AccountCode; debitCents?: number; creditCents?: number }>;
  at?: string;
}

/**
 * Append a balanced double-entry journal. Throws LedgerError when unbalanced
 * or when a line does not have exactly one positive side.
 */
export function postJournal(store: Store, input: PostEntryInput): JournalEntryRecord {
  const lines: LedgerLine[] = [];
  let debit = 0;
  let credit = 0;
  for (const l of input.lines) {
    const d = Math.round(l.debitCents ?? 0);
    const c = Math.round(l.creditCents ?? 0);
    if (d < 0 || c < 0) throw new LedgerError('Negative ledger amounts are not allowed');
    if ((d > 0) === (c > 0)) throw new LedgerError(`Line on ${l.account} must have exactly one side`);
    if (!ACCOUNTS[l.account]) throw new LedgerError(`Unknown ledger account ${l.account}`);
    if (d > 0) lines.push({ account: l.account, debitCents: d });
    else lines.push({ account: l.account, creditCents: c });
    debit += d;
    credit += c;
  }
  if (lines.length === 0) throw new LedgerError('Journal entry needs at least two lines');
  if (debit !== credit) {
    throw new LedgerError(`Unbalanced journal entry: debit ${debit} != credit ${credit}`);
  }
  const entry: JournalEntryRecord = {
    id: `je_${String(store.nextSeq()).padStart(6, '0')}`,
    refType: input.refType,
    refId: input.refId,
    memo: input.memo,
    createdBy: input.createdBy,
    createdAt: input.at ?? new Date().toISOString(),
    lines,
  };
  store.journalEntries.push(entry);
  return entry;
}

export interface TrialBalanceRow {
  account: AccountCode;
  name: string;
  type: AccountDef['type'];
  debitCents: number;
  creditCents: number;
  balanceCents: number; // normal balance (asset/expense: debit-credit, others: credit-debit)
}

export function trialBalance(store: Store): { rows: TrialBalanceRow[]; totalDebitCents: number; totalCreditCents: number; balanced: boolean } {
  const agg = new Map<AccountCode, { d: number; c: number }>();
  for (const code of Object.keys(ACCOUNTS) as AccountCode[]) agg.set(code, { d: 0, c: 0 });
  for (const entry of store.journalEntries) {
    for (const line of entry.lines) {
      const a = agg.get(line.account as AccountCode);
      if (!a) continue;
      a.d += line.debitCents ?? 0;
      a.c += line.creditCents ?? 0;
    }
  }
  let totalDebitCents = 0;
  let totalCreditCents = 0;
  const rows: TrialBalanceRow[] = (Object.keys(ACCOUNTS) as AccountCode[]).map((code) => {
    const def = ACCOUNTS[code];
    const a = agg.get(code)!;
    totalDebitCents += a.d;
    totalCreditCents += a.c;
    const normalDebit = def.type === 'asset' || def.type === 'expense';
    return {
      account: code,
      name: def.name,
      type: def.type,
      debitCents: a.d,
      creditCents: a.c,
      balanceCents: normalDebit ? a.d - a.c : a.c - a.d,
    };
  });
  return { rows, totalDebitCents, totalCreditCents, balanced: totalDebitCents === totalCreditCents };
}

export function accountBalance(store: Store, code: AccountCode): number {
  const row = trialBalance(store).rows.find((r) => r.account === code);
  return row ? row.balanceCents : 0;
}
