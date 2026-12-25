import { useCallback, useEffect, useState } from 'react';
import { ApiError, api, downloadFile } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import { dateShort, dateTime, money, timeAgo } from '../lib/format';
import { cryptoStatusChip, kycChip, payoutStatusChip } from '../lib/labels';
import { Button, Card, EmptyState, ErrorNote, Icon, Modal, SectionHeader, Skeleton, Tabs, useToast } from '../components/ui';

interface Rail {
  rail: string;
  count: number;
  grossCents: number;
  refundedCents: number;
  disputedCents: number;
  processorFeesCents: number;
  netCents: number;
}
interface Invoice {
  id: string;
  network: string;
  address: string;
  amountCents: number;
  amountCrypto: number;
  receivedCents: number;
  confirmations: number;
  requiredConfirmations: number;
  status: string;
  createdAt: string;
  expiresAt: string;
}
interface Reconciliation {
  rails: Rail[];
  crypto: { pending: number; confirming: number; settled: number; expired: number; underpaid: number; pendingCents: number; settledCents: number; invoices: Invoice[] };
  payouts: { pendingCents: number; heldCents: number; releasedCents: number; inBatchCents: number; paidCents: number };
  ledger: { balanced: boolean; totalDebitCents: number; totalCreditCents: number };
  chargebacks: { count: number; amountCents: number };
}
interface PayoutRow {
  id: string;
  creatorId: string;
  creatorName: string;
  creatorHandle: string;
  amountCents: number;
  status: string;
  holdReason?: string;
  batchId?: string;
  rail: string;
  kycStatus: string;
  creatorStatus: string;
  payoutBlocked: boolean;
  createdAt: string;
}
interface Batch {
  id: string;
  status: string;
  totalCents: number;
  payoutCount: number;
  createdAt: string;
  paidAt?: string;
}
interface LedgerLine {
  account: string;
  debitCents?: number;
  creditCents?: number;
}
interface LedgerEntry {
  id: string;
  refType: string;
  refId: string;
  memo: string;
  createdAt: string;
  lines: LedgerLine[];
}
interface LedgerData {
  entries: LedgerEntry[];
  total: number;
  limit: number;
  offset: number;
  trialBalance: { rows: Array<{ account: string; debitCents: number; creditCents: number; balanceCents?: number }>; balanced: boolean; totalDebitCents: number; totalCreditCents: number };
}
interface SimResult {
  result: { grossCents: number; platformFeeCents: number; processorFeeCents: number; creatorNetCents: number; platformNetCents?: number };
  defaults: { platformFeeBps: number; processorFeeBps: number; processorFeeFixedCents: number };
}

const RAIL_LABEL: Record<string, [string, string]> = {
  card: ['بطاقة', 'Card'],
  crypto: ['عملات رقمية', 'Crypto'],
  wallet: ['محفظة', 'Wallet'],
};

export function AdminFinance() {
  const { t, lang } = useI18n();
  const { has } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<'recon' | 'payouts' | 'ledger' | 'sim' | 'export'>('recon');
  const [recon, setRecon] = useState<Reconciliation | null>(null);
  const [payouts, setPayouts] = useState<PayoutRow[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [flagEnabled, setFlagEnabled] = useState(true);
  const [ledger, setLedger] = useState<LedgerData | null>(null);
  const [ledgerAccount, setLedgerAccount] = useState('');
  const [ledgerPage, setLedgerPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState<{ kind: 'hold' | 'release' | 'refund'; id: string; title: string; max?: number } | null>(null);
  const [reason, setReason] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [simAmount, setSimAmount] = useState('25.00');
  const [simRail, setSimRail] = useState('card');
  const [simResult, setSimResult] = useState<SimResult | null>(null);
  const [exportDataset, setExportDataset] = useState('ledger');
  const [exportFormat, setExportFormat] = useState<'csv' | 'json'>('csv');

  const loadRecon = useCallback(async () => {
    try {
      setRecon(await api<Reconciliation>('/api/admin/finance/reconciliation'));
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل التسوية', 'Could not load reconciliation'));
    }
  }, [t]);

  const loadPayouts = useCallback(async () => {
    try {
      const res = await api<{ payouts: PayoutRow[]; batches: Batch[]; flagEnabled: boolean }>('/api/admin/payouts');
      setPayouts(res.payouts);
      setBatches(res.batches);
      setFlagEnabled(res.flagEnabled);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل التحويلات', 'Could not load payouts'));
    }
  }, [t]);

  const loadLedger = useCallback(async () => {
    try {
      const res = await api<LedgerData>('/api/admin/ledger', { query: { account: ledgerAccount, limit: 40, offset: ledgerPage * 40 } });
      setLedger(res);
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('تعذّر تحميل الدفتر', 'Could not load the ledger'));
    }
  }, [ledgerAccount, ledgerPage, t]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      if (tab === 'recon') await loadRecon();
      else if (tab === 'payouts') await loadPayouts();
      else if (tab === 'ledger') await loadLedger();
      if (alive) setLoading(false);
    })();
    return () => { alive = false; };
  }, [tab, loadRecon, loadPayouts, loadLedger]);

  const canPayout = has('finance.payouts.manage');
  const canRefund = has('finance.refund');

  const runPayoutAction = async (id: string, kind: 'hold' | 'release') => {
    setBusy(true);
    try {
      await api(`/api/admin/payouts/${id}/${kind}`, { method: 'POST', body: kind === 'hold' ? { reason } : {} });
      toast.push('ok', kind === 'hold' ? t('تم إيقاف التحويل', 'Payout held') : t('تم تحرير التحويل', 'Payout released'));
      setModal(null);
      setReason('');
      await loadPayouts();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الإجراء', 'Action failed'));
    } finally {
      setBusy(false);
    }
  };

  const submitModal = async () => {
    if (!modal) return;
    if (modal.kind === 'refund') {
      setBusy(true);
      try {
        const cents = Math.round(Number(refundAmount) * 100);
        await api(`/api/admin/payments/${modal.id}/refund`, { method: 'POST', body: Number.isFinite(cents) && cents > 0 ? { amountCents: cents } : {} });
        toast.push('ok', t('تم الاسترداد وقيده في الدفتر', 'Refund posted to the ledger'));
        setModal(null);
        setRefundAmount('');
        await loadRecon();
      } catch (e) {
        toast.push('err', e instanceof ApiError ? e.message : t('فشل الاسترداد', 'Refund failed'));
      } finally {
        setBusy(false);
      }
    } else {
      await runPayoutAction(modal.id, modal.kind);
    }
  };

  const createBatch = async () => {
    setBusy(true);
    try {
      const ids = selected.size > 0 ? [...selected] : undefined;
      const res = await api<{ batch: Batch }>('/api/admin/payouts/batch', { method: 'POST', body: ids ? { payoutIds: ids } : {} });
      toast.push('ok', t(`أُنشئت دفعة ${res.batch.id} بمبلغ ${money(res.batch.totalCents)}`, `Batch ${res.batch.id} created for ${money(res.batch.totalCents)}`));
      setSelected(new Set());
      await loadPayouts();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل إنشاء الدفعة', 'Could not create the batch'));
    } finally {
      setBusy(false);
    }
  };

  const payBatch = async (id: string) => {
    setBusy(true);
    try {
      await api(`/api/admin/payouts/batches/${id}/pay`, { method: 'POST' });
      toast.push('ok', t('تم دفع الدفعة وقيدها في الدفتر', 'Batch paid and posted to the ledger'));
      await loadPayouts();
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الدفع', 'Payment failed'));
    } finally {
      setBusy(false);
    }
  };

  const runSim = async () => {
    setBusy(true);
    try {
      const cents = Math.round(Number(simAmount) * 100);
      const res = await api<SimResult>('/api/admin/simulator/fee-split', { method: 'POST', body: { amountCents: cents, rail: simRail } });
      setSimResult(res);
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل الحساب', 'Calculation failed'));
    } finally {
      setBusy(false);
    }
  };

  const doExport = async () => {
    setBusy(true);
    try {
      await downloadFile('/api/admin/export', { dataset: exportDataset, format: exportFormat }, `shohra-${exportDataset}.${exportFormat}`);
      toast.push('ok', t('بدأ تنزيل الملف', 'Download started'));
    } catch (e) {
      toast.push('err', e instanceof ApiError ? e.message : t('فشل التصدير', 'Export failed'));
    } finally {
      setBusy(false);
    }
  };

  const toggleSel = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const railName = (r: string) => (RAIL_LABEL[r] ? t(RAIL_LABEL[r][0], RAIL_LABEL[r][1]) : r);
  const releasable = payouts.filter((p) => p.status === 'released');

  return (
    <div className="space-y-4 anim-in">
      <SectionHeader
        icon="banknote"
        title={t('المالية والدفاتر', 'Finance & ledger')}
        sub={t('تسوية القنوات، العملات الرقمية، التحويلات، القيود المزدوجة والتصدير.', 'Rail reconciliation, crypto settlement, payouts, double-entry ledger and exports.')}
        actions={<Button size="sm" icon="refresh" onClick={() => { setLoading(true); void (tab === 'recon' ? loadRecon() : tab === 'payouts' ? loadPayouts() : loadLedger()).finally(() => setLoading(false)); }}>{t('تحديث', 'Refresh')}</Button>}
      />
      {error && <ErrorNote>{error}</ErrorNote>}

      <Tabs
        tabs={[
          { id: 'recon' as const, label: t('التسوية', 'Reconciliation'), icon: 'banknote' },
          { id: 'payouts' as const, label: t('التحويلات', 'Payouts'), icon: 'coins' },
          { id: 'ledger' as const, label: t('الدفتر', 'Ledger'), icon: 'scroll' },
          { id: 'sim' as const, label: t('حاسبة العمولة', 'Fee calculator'), icon: 'sparkles' },
          { id: 'export' as const, label: t('التصدير', 'Export'), icon: 'download' },
        ]}
        value={tab}
        onChange={setTab}
      />

      {loading && <div className="space-y-3"><Skeleton className="h-24 w-full" /><Skeleton className="h-48 w-full" /></div>}

      {!loading && tab === 'recon' && recon && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="p-4">
              <div className="text-xs text-slate-400">{t('الدفتر متوازن', 'Ledger balanced')}</div>
              <div className={`text-2xl font-extrabold mt-1 ${recon.ledger.balanced ? 'text-emerald-300' : 'text-rose-300'}`}>{recon.ledger.balanced ? t('نعم', 'Yes') : t('لا', 'No')}</div>
              <div className="text-[11px] text-slate-400 mt-1 num">{money(recon.ledger.totalDebitCents)} = {money(recon.ledger.totalCreditCents)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-slate-400">{t('تحويلات معلّقة', 'Payouts pending')}</div>
              <div className="text-2xl font-extrabold text-white mt-1 num">{money(recon.payouts.pendingCents)}</div>
              <div className="text-[11px] text-slate-400 mt-1">{t('موقوف', 'Held')} {money(recon.payouts.heldCents)} · {t('جاهز', 'Released')} {money(recon.payouts.releasedCents)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-slate-400">{t('عملات معلّقة', 'Crypto open')}</div>
              <div className="text-2xl font-extrabold text-sky-300 mt-1 num">{money(recon.crypto.pendingCents)}</div>
              <div className="text-[11px] text-slate-400 mt-1">{recon.crypto.pending} {t('بانتظار', 'pending')} · {recon.crypto.confirming} {t('قيد التأكيد', 'confirming')} · {t('مسوّاة', 'settled')} {money(recon.crypto.settledCents)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-slate-400">{t('النزاعات', 'Chargebacks')}</div>
              <div className="text-2xl font-extrabold text-rose-300 mt-1 num">{money(recon.chargebacks.amountCents)}</div>
              <div className="text-[11px] text-slate-400 mt-1">{recon.chargebacks.count} {t('نزاع', 'dispute(s)')}</div>
            </Card>
          </div>

          <Card className="overflow-hidden">
            <div className="p-4 pb-2"><h3 className="font-bold text-white">{t('تسوية القنوات', 'Rail reconciliation')}</h3></div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>{t('القناة', 'Rail')}</th><th>{t('العملية', 'Count')}</th><th>{t('إجمالي', 'Gross')}</th><th>{t('مسترد', 'Refunded')}</th><th>{t('نزاع', 'Disputed')}</th><th>{t('رسوم المعالج', 'Processor fees')}</th><th>{t('صافي', 'Net')}</th>
                  </tr>
                </thead>
                <tbody>
                  {recon.rails.map((r) => (
                    <tr key={r.rail}>
                      <td className="font-semibold text-white">{railName(r.rail)}</td>
                      <td className="num text-slate-300">{r.count}</td>
                      <td className="num text-slate-100">{money(r.grossCents)}</td>
                      <td className="num text-sky-300">{money(r.refundedCents)}</td>
                      <td className="num text-rose-300">{money(r.disputedCents)}</td>
                      <td className="num text-amber-300">{money(r.processorFeesCents)}</td>
                      <td className="num font-bold text-emerald-300">{money(r.netCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="p-4 pb-2"><h3 className="font-bold text-white">{t('فواتير العملات الرقمية', 'Crypto invoices')}</h3></div>
            {recon.crypto.invoices.length === 0 ? (
              <EmptyState icon="coins" title={t('لا فواتير', 'No invoices')} />
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr><th>{t('الفاتورة', 'Invoice')}</th><th>{t('الشبكة', 'Network')}</th><th>{t('المبلغ', 'Amount')}</th><th>{t('المستلم', 'Received')}</th><th>{t('التأكيدات', 'Confirmations')}</th><th>{t('الحالة', 'Status')}</th><th>{t('تنتهي', 'Expires')}</th></tr>
                  </thead>
                  <tbody>
                    {recon.crypto.invoices.map((inv) => {
                      const st = cryptoStatusChip(inv.status, lang);
                      return (
                        <tr key={inv.id}>
                          <td className="font-mono text-[11px] text-brand-300">{inv.id}</td>
                          <td className="text-slate-200">{inv.network}</td>
                          <td className="num text-white">{money(inv.amountCents)}<div className="text-[11px] text-slate-400">{inv.amountCrypto} {inv.network}</div></td>
                          <td className="num text-slate-300">{money(inv.receivedCents)}</td>
                          <td className="num text-slate-300">{inv.confirmations}/{inv.requiredConfirmations}</td>
                          <td><span className={`chip ${st.cls}`}>{st.text}</span></td>
                          <td className="text-xs text-slate-400 whitespace-nowrap">{timeAgo(inv.expiresAt, lang)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {!loading && tab === 'payouts' && (
        <div className="space-y-4">
          {!flagEnabled && <ErrorNote>{t('ميزة التحويلات متوقفة بمفتاح الميزات. لن تُحرَّر التحويلات.', 'The creator payouts flag is off. Payouts cannot be released.')}</ErrorNote>}
          <Card className="p-4 flex flex-wrap items-center gap-2">
            <div className="text-sm text-slate-300">
              {t('جاهز للدفع:', 'Ready to batch:')} <span className="font-bold text-white num">{releasable.length}</span> · <span className="num">{money(releasable.reduce((a, p) => a + p.amountCents, 0))}</span>
              {selected.size > 0 && <> · {t('محدد', 'Selected')} <span className="font-bold text-white">{selected.size}</span></>}
            </div>
            {canPayout && (
              <Button size="sm" variant="primary" icon="plus" loading={busy} disabled={!flagEnabled || (selected.size === 0 && releasable.length === 0)} onClick={() => void createBatch()} className="ms-auto">
                {t('إنشاء دفعة', 'Create batch')}
              </Button>
            )}
          </Card>

          <Card className="overflow-hidden">
            <div className="p-4 pb-2"><h3 className="font-bold text-white">{t('طلبات التحويل', 'Payout requests')}</h3></div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr><th />
                    <th>{t('المبدع', 'Creator')}</th><th>{t('المبلغ', 'Amount')}</th><th>{t('الحالة', 'Status')}</th><th>{t('التوثيق', 'KYC')}</th><th>{t('أُنشئ', 'Created')}</th><th>{t('الدفعة', 'Batch')}</th><th />
                  </tr>
                </thead>
                <tbody>
                  {payouts.map((p) => {
                    const st = payoutStatusChip(p.status, lang);
                    const kc = kycChip(p.kycStatus, lang);
                    const selectable = p.status === 'released';
                    return (
                      <tr key={p.id}>
                        <td>{selectable && <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggleSel(p.id)} aria-label={p.id} className="accent-brand-500 w-4 h-4" />}</td>
                        <td>
                          <div className="font-semibold text-white">{p.creatorName}</div>
                          <div className="text-[11px] text-slate-400">@{p.creatorHandle}{p.payoutBlocked ? ` · ${t('محظور تحويله', 'payouts blocked')}` : ''}</div>
                        </td>
                        <td className="num font-bold text-white">{money(p.amountCents)}</td>
                        <td>
                          <span className={`chip ${st.cls}`}>{st.text}</span>
                          {p.holdReason && <div className="text-[11px] text-amber-300 mt-1 max-w-[180px]">{p.holdReason}</div>}
                        </td>
                        <td><span className={`chip ${kc.cls}`}>{kc.text}</span></td>
                        <td className="text-xs text-slate-400 whitespace-nowrap">{dateShort(p.createdAt, lang)}</td>
                        <td className="font-mono text-[11px] text-slate-400">{p.batchId ?? '—'}</td>
                        <td>
                          {canPayout && (p.status === 'pending' || p.status === 'released') && (
                            <Button size="sm" icon="alert" onClick={() => { setReason(''); setModal({ kind: 'hold', id: p.id, title: `${p.creatorName} — ${money(p.amountCents)}` }); }}>{t('إيقاف', 'Hold')}</Button>
                          )}
                          {canPayout && p.status === 'held' && (
                            <Button size="sm" variant="primary" icon="check" disabled={!flagEnabled} onClick={() => { setReason(''); setModal({ kind: 'release', id: p.id, title: `${p.creatorName} — ${money(p.amountCents)}` }); }}>{t('تحرير', 'Release')}</Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="p-4 pb-2"><h3 className="font-bold text-white">{t('دفعات التحويل', 'Payout batches')}</h3></div>
            {batches.length === 0 ? <EmptyState icon="coins" title={t('لا دفعات', 'No batches')} /> : (
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>{t('الدفعة', 'Batch')}</th><th>{t('الحالة', 'Status')}</th><th>{t('عدد التحويلات', 'Payouts')}</th><th>{t('الإجمالي', 'Total')}</th><th>{t('أُنشئت', 'Created')}</th><th>{t('دُفعت', 'Paid')}</th><th /></tr></thead>
                  <tbody>
                    {batches.map((b) => (
                      <tr key={b.id}>
                        <td className="font-mono text-[11.5px] text-brand-300">{b.id}</td>
                        <td><span className={`chip ${b.status === 'paid' ? 'chip-emerald' : 'chip-amber'}`}>{b.status}</span></td>
                        <td className="num text-slate-300">{b.payoutCount}</td>
                        <td className="num font-bold text-white">{money(b.totalCents)}</td>
                        <td className="text-xs text-slate-400 whitespace-nowrap">{dateTime(b.createdAt, lang)}</td>
                        <td className="text-xs text-slate-400 whitespace-nowrap">{b.paidAt ? dateTime(b.paidAt, lang) : '—'}</td>
                        <td>
                          {canPayout && b.status === 'processing' && (
                            <Button size="sm" variant="gold" icon="banknote" loading={busy} disabled={!flagEnabled} onClick={() => void payBatch(b.id)}>{t('دفع', 'Pay')}</Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {!loading && tab === 'ledger' && ledger && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="p-4">
              <div className="text-xs text-slate-400">{t('حالة التوازن', 'Balance status')}</div>
              <div className={`text-xl font-extrabold mt-1 ${ledger.trialBalance.balanced ? 'text-emerald-300' : 'text-rose-300'}`}>{ledger.trialBalance.balanced ? t('متوازن', 'Balanced') : t('غير متوازن', 'Unbalanced')}</div>
            </Card>
            <Card className="p-4"><div className="text-xs text-slate-400">{t('إجمالي المدين', 'Total debit')}</div><div className="text-xl font-extrabold text-white mt-1 num">{money(ledger.trialBalance.totalDebitCents)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-400">{t('إجمالي الدائن', 'Total credit')}</div><div className="text-xl font-extrabold text-white mt-1 num">{money(ledger.trialBalance.totalCreditCents)}</div></Card>
          </div>

          <Card className="overflow-hidden">
            <div className="p-4 pb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-white">{t('ميزان المراجعة', 'Trial balance')}</h3>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>{t('الحساب', 'Account')}</th><th>{t('مدين', 'Debit')}</th><th>{t('دائن', 'Credit')}</th><th>{t('الرصيد', 'Balance')}</th></tr></thead>
                <tbody>
                  {ledger.trialBalance.rows.map((r) => (
                    <tr key={r.account}>
                      <td className="font-mono text-xs text-slate-200">{r.account}</td>
                      <td className="num text-slate-300">{money(r.debitCents)}</td>
                      <td className="num text-slate-300">{money(r.creditCents)}</td>
                      <td className="num font-bold text-white">{money(r.balanceCents ?? r.debitCents - r.creditCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="p-4 pb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-white">{t('القيود', 'Journal entries')} <span className="text-xs font-normal text-slate-400">({ledger.total})</span></h3>
              <select className="input !w-auto !min-h-[36px] text-xs py-1.5" value={ledgerAccount} onChange={(e) => { setLedgerAccount(e.target.value); setLedgerPage(0); }} aria-label={t('الحساب', 'Account')}>
                <option value="">{t('كل الحسابات', 'All accounts')}</option>
                {ledger.trialBalance.rows.map((r) => <option key={r.account} value={r.account}>{r.account}</option>)}
              </select>
            </div>
            <div className="divide-y divide-white/5">
              {ledger.entries.map((e) => (
                <div key={e.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-brand-300">{e.id}</span>
                    <span className="chip chip-slate !py-0">{e.refType}</span>
                    <span className="text-slate-400">{e.memo}</span>
                    <span className="ms-auto text-slate-500">{dateTime(e.createdAt, lang)}</span>
                  </div>
                  <div className="mt-2 grid gap-1 sm:grid-cols-2">
                    {e.lines.map((l, i) => (
                      <div key={i} className="flex items-center gap-2 rounded-lg bg-white/[0.03] border border-white/5 px-2.5 py-1.5 text-xs">
                        <span className="font-mono text-slate-300 truncate flex-1">{l.account}</span>
                        {l.debitCents ? <span className="num text-emerald-300">{t('مدين', 'Dr')} {money(l.debitCents)}</span> : null}
                        {l.creditCents ? <span className="num text-sky-300">{t('دائن', 'Cr')} {money(l.creditCents)}</span> : null}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-white/8">
              <Button size="sm" disabled={ledgerPage === 0} onClick={() => setLedgerPage((p) => Math.max(0, p - 1))}>{t('السابق', 'Previous')}</Button>
              <span className="text-xs text-slate-400">{t('صفحة', 'Page')} {ledgerPage + 1}</span>
              <Button size="sm" disabled={(ledgerPage + 1) * ledger.limit >= ledger.total} onClick={() => setLedgerPage((p) => p + 1)}>{t('التالي', 'Next')}</Button>
            </div>
          </Card>
        </div>
      )}

      {tab === 'sim' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="p-4 sm:p-5 space-y-3">
            <h3 className="font-bold text-white">{t('حاسبة توزيع العمولة', 'Fee split calculator')}</h3>
            <div>
              <label className="label" htmlFor="sim-amount">{t('المبلغ بالدولار', 'Amount (USD)')}</label>
              <input id="sim-amount" className="input" inputMode="decimal" value={simAmount} onChange={(e) => setSimAmount(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="sim-rail">{t('القناة', 'Rail')}</label>
              <select id="sim-rail" className="input" value={simRail} onChange={(e) => setSimRail(e.target.value)}>
                {(['card', 'crypto', 'wallet'] as const).map((r) => <option key={r} value={r}>{railName(r)}</option>)}
              </select>
            </div>
            <Button variant="primary" icon="sparkles" loading={busy} onClick={() => void runSim()}>{t('احسب', 'Calculate')}</Button>
          </Card>
          <Card className="p-4 sm:p-5">
            <h3 className="font-bold text-white mb-3">{t('النتيجة', 'Result')}</h3>
            {!simResult ? (
              <p className="text-sm text-slate-400">{t('أدخل مبلغاً واضغط احسب لعرض التوزيع.', 'Enter an amount and press Calculate.')}</p>
            ) : (
              <div className="space-y-2 text-sm">
                <Row label={t('الإجمالي', 'Gross')} value={money(simResult.result.grossCents)} />
                <Row label={t('رسوم معالج البطاقة', 'Processor fee')} value={`- ${money(simResult.result.processorFeeCents)}`} tone="text-amber-300" />
                <div className="hairline" />
                <Row label={t('صافي المبدع', 'Creator net')} value={money(simResult.result.creatorNetCents)} tone="text-emerald-300" strong />
                <Row label={t('عمولة المنصة', 'Platform fee')} value={money(simResult.result.platformFeeCents)} tone="text-brand-300" />
                {simResult.result.platformNetCents !== undefined && <Row label={t('صافي المنصة بعد الرسوم', 'Platform net after fees')} value={money(simResult.result.platformNetCents)} strong />}
                <p className="text-[11px] text-slate-500 pt-2">{t('الإعدادات الافتراضية', 'Defaults')}: {simResult.defaults.platformFeeBps} bps + {simResult.defaults.processorFeeBps} bps + {money(simResult.defaults.processorFeeFixedCents)}</p>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'export' && (
        <Card className="p-4 sm:p-5 max-w-xl space-y-4">
          <h3 className="font-bold text-white">{t('تصدير البيانات المالية', 'Export financial data')}</h3>
          <p className="text-sm text-slate-400 leading-relaxed">{t('تُسجَّل كل عملية تصدير في سجل التدقيق. الصيغ: CSV أو JSON.', 'Every export is written to the audit log. Formats: CSV or JSON.')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="exp-ds">{t('مجموعة البيانات', 'Dataset')}</label>
              <select id="exp-ds" className="input" value={exportDataset} onChange={(e) => setExportDataset(e.target.value)}>
                {['ledger', 'payments', 'payouts', 'users', 'audit', 'crypto_invoices'].map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="exp-fmt">{t('الصيغة', 'Format')}</label>
              <select id="exp-fmt" className="input" value={exportFormat} onChange={(e) => setExportFormat(e.target.value as 'csv' | 'json')}>
                <option value="csv">CSV</option>
                <option value="json">JSON</option>
              </select>
            </div>
          </div>
          {has('finance.export') ? (
            <Button variant="primary" icon="download" loading={busy} onClick={() => void doExport()}>{t('تنزيل الملف', 'Download')}</Button>
          ) : (
            <ErrorNote>{t('لا تملك صلاحية التصدير.', 'You do not have export permission.')}</ErrorNote>
          )}
        </Card>
      )}

      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        title={modal?.kind === 'hold' ? t('إيقاف التحويل', 'Hold payout') : modal?.kind === 'release' ? t('تحرير التحويل', 'Release payout') : t('استرداد دفعة', 'Refund payment')}
        footer={
          <>
            <Button onClick={() => setModal(null)}>{t('إلغاء', 'Cancel')}</Button>
            <Button variant={modal?.kind === 'hold' ? 'danger' : 'primary'} loading={busy} disabled={modal?.kind === 'hold' && reason.trim().length < 3} onClick={() => void submitModal()}>
              {t('تأكيد', 'Confirm')}
            </Button>
          </>
        }
      >
        <div className="text-sm font-semibold text-white mb-3">{modal?.title}</div>
        {modal?.kind === 'hold' && (
          <>
            <label className="label" htmlFor="hold-reason">{t('سبب الإيقاف', 'Hold reason')}</label>
            <input id="hold-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('مثال: مراجعة التوثيق', 'e.g. KYC review')} />
          </>
        )}
        {modal?.kind === 'release' && (
          <p className="text-sm text-slate-300">{t('يجب أن يكون التوثيق مقبولاً وألا يكون هناك حظر على المبدع. يُسمح بالتحرير فقط إذا كانت الميزة مفعّلة.', 'KYC must be approved and the creator must not be blocked. The feature flag must be on.')}</p>
        )}
        {modal?.kind === 'refund' && (
          <>
            <p className="text-sm text-slate-300 mb-3">{t('اكتب المبلغ بالدولار أو اتركه فارغاً لاسترداد كامل.', 'Enter an amount in USD, or leave empty for a full refund.')}</p>
            <label className="label" htmlFor="refund-amount">{t('المبلغ', 'Amount')}</label>
            <input id="refund-amount" className="input" inputMode="decimal" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} placeholder={t('كامل', 'Full')} />
          </>
        )}
      </Modal>
    </div>
  );
}

function Row({ label, value, tone = 'text-white', strong }: { label: string; value: string; tone?: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-slate-400">{label}</span>
      <span className={`num ${strong ? 'font-extrabold' : 'font-semibold'} ${tone}`}>{value}</span>
    </div>
  );
}
