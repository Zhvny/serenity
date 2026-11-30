import { useState, type FormEvent, type ReactNode } from "react";
import type { AccountingSummary, AdminExpense, AdminExpenseInput } from "../services/api.ts";
import { rupiah } from "../utils/format.ts";

type ExpenseCategory = AdminExpenseInput["category"];

export type AdminFinancePanelProps = {
  month: string;
  setMonth?: (month: string) => void;
  onMonthChange?: (month: string) => void;
  summary: AccountingSummary | null;
  expenses: AdminExpense[];
  loading: boolean;
  error: string;
  message: string;
  includeVoided: boolean;
  setIncludeVoided?: (includeVoided: boolean) => void;
  onIncludeVoidedChange?: (includeVoided: boolean) => void;
  onRefresh: () => void | Promise<void>;
  onCreate: (input: AdminExpenseInput) => void | Promise<void>;
  onVoid: (id: string, reason: string) => void | Promise<void>;
  onExport?: () => void | Promise<void>;
  exportUrl?: string;
};

type ExpenseDraft = {
  expense_date: string;
  category: ExpenseCategory;
  amount: string;
  vendor: string;
  description: string;
  evidence_url: string;
};

const CATEGORIES: Array<{ value: ExpenseCategory; label: string }> = [
  { value: "raw_material", label: "Bahan baku" },
  { value: "packaging", label: "Kemasan" },
  { value: "operational", label: "Operasional" },
  { value: "transport", label: "Transportasi" },
  { value: "marketing", label: "Pemasaran" },
  { value: "other", label: "Lainnya" },
];

const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((item) => [item.value, item.label])) as Record<ExpenseCategory, string>;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function emptyDraft(): ExpenseDraft {
  return { expense_date: today(), category: "operational", amount: "", vendor: "", description: "", evidence_url: "" };
}

function dateLabel(value: string): string {
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

function safeEvidenceUrl(value: string): string | null {
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function metric(label: string, value: string): ReactNode {
  return <p className="admin-detail-row admin-finance-metric"><span>{label}</span><strong>{value}</strong></p>;
}

export function AdminFinancePanel({
  month,
  setMonth,
  onMonthChange,
  summary,
  expenses,
  loading,
  error,
  message,
  includeVoided,
  setIncludeVoided,
  onIncludeVoidedChange,
  onRefresh,
  onCreate,
  onVoid,
  onExport,
  exportUrl,
}: AdminFinancePanelProps) {
  const [draft, setDraft] = useState<ExpenseDraft>(emptyDraft);
  const [voidId, setVoidId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const busy = loading || submitting;

  async function exportCsv(): Promise<void> {
    if (onExport === undefined) return;
    setExporting(true);
    try { await onExport(); } finally { setExporting(false); }
  }

  async function submitExpense(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const amount = Number(draft.amount);
    if (!Number.isFinite(amount) || amount <= 0) return;
    setSubmitting(true);
    try {
      await onCreate({ ...draft, amount });
      setDraft(emptyDraft());
    } finally {
      setSubmitting(false);
    }
  }

  async function submitVoid(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (voidId === null || voidReason.trim() === "") return;
    setSubmitting(true);
    try {
      await onVoid(voidId, voidReason.trim());
      setVoidId(null);
      setVoidReason("");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="admin-section" aria-labelledby="finance-title">
      <div className="admin-head">
        <div>
          <h2 id="finance-title" className="admin-subhead">Keuangan</h2>
          <label htmlFor="finance-month">Bulan laporan</label>
            <input id="finance-month" type="month" value={month} onChange={(event) => (setMonth ?? onMonthChange)?.(event.target.value)} disabled={loading} />
        </div>
        <div className="admin-form-actions">
          <button type="button" className="admin-btn admin-btn--ghost" onClick={() => void onRefresh()} disabled={loading}>
            {loading ? "Memuat…" : "Muat ulang"}
          </button>
            {onExport !== undefined ? <button type="button" className="admin-btn" onClick={() => void exportCsv()} disabled={loading || exporting || month === ""}>{exporting ? "Menyiapkan CSV…" : "Ekspor CSV"}</button> : exportUrl !== undefined ? <a className="admin-btn" href={exportUrl} download={`serenity-accounting-${month}.csv`}>Ekspor CSV</a> : null}
        </div>
      </div>

      {error !== "" ? (
        <div role="alert">
          <p className="admin-error">{error}</p>
          <button type="button" className="admin-btn admin-btn--ghost" onClick={() => void onRefresh()} disabled={loading}>Coba lagi</button>
        </div>
      ) : null}
      {message !== "" ? <p className="admin-success" role="status" aria-live="polite">{message}</p> : null}

      <div className="admin-orders">
        <section className="admin-detail" aria-labelledby="finance-summary-title">
          <h3 id="finance-summary-title" className="admin-subhead">Ringkasan {month || "bulan"}</h3>
          {loading && summary === null ? <p className="admin-empty" role="status">Memuat ringkasan…</p> : summary === null ? <p className="admin-empty">Ringkasan belum tersedia.</p> : (
            <div aria-live="polite">
              {metric("Pendapatan", rupiah(summary.revenue))}
              {metric("HPP", rupiah(summary.cogs))}
              {metric("Laba kotor", rupiah(summary.gross_profit))}
              {metric("Biaya operasional", rupiah(summary.opex))}
              {metric("Laba bersih", rupiah(summary.net_profit))}
               {metric("Margin kontribusi", summary.contribution_margin === null ? "—" : `${(summary.contribution_margin * 100).toFixed(1)}%`)}
              {metric("Titik impas", summary.break_even_nominal === null ? "—" : rupiah(summary.break_even_nominal))}
              {metric("Pesanan lunas", String(summary.paid_order_count))}
              {metric("Jumlah biaya", String(summary.expense_count))}
            </div>
          )}
        </section>

        <section className="admin-detail" aria-labelledby="expense-form-title">
          <h3 id="expense-form-title" className="admin-subhead">Tambah pengeluaran</h3>
          <form className="admin-form" onSubmit={(event) => void submitExpense(event)}>
            <label htmlFor="expense-date">Tanggal</label>
            <input id="expense-date" type="date" value={draft.expense_date} onChange={(event) => setDraft({ ...draft, expense_date: event.target.value })} required disabled={busy} />
            <label htmlFor="expense-category">Kategori</label>
            <select id="expense-category" value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value as ExpenseCategory })} disabled={busy}>
              {CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}
            </select>
            <label htmlFor="expense-amount">Nominal (rupiah)</label>
            <input id="expense-amount" type="number" min="1" step="1" inputMode="numeric" value={draft.amount} onChange={(event) => setDraft({ ...draft, amount: event.target.value })} required disabled={busy} />
            <label htmlFor="expense-vendor">Vendor</label>
            <input id="expense-vendor" type="text" value={draft.vendor} onChange={(event) => setDraft({ ...draft, vendor: event.target.value })} required disabled={busy} />
            <label htmlFor="expense-description">Deskripsi</label>
            <textarea id="expense-description" value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} required disabled={busy} rows={3} />
            <label htmlFor="expense-evidence">URL bukti</label>
            <input id="expense-evidence" type="url" value={draft.evidence_url} onChange={(event) => setDraft({ ...draft, evidence_url: event.target.value })} required disabled={busy} placeholder="https://…" />
            <button type="submit" className="admin-btn" disabled={busy || draft.amount === ""}>{submitting ? "Menyimpan…" : "Simpan pengeluaran"}</button>
          </form>
        </section>
      </div>

      <section className="admin-section" aria-labelledby="expense-list-title">
        <div className="admin-head">
          <h3 id="expense-list-title" className="admin-subhead">Daftar pengeluaran</h3>
            <label><input type="checkbox" checked={includeVoided} onChange={(event) => (setIncludeVoided ?? onIncludeVoidedChange)?.(event.target.checked)} disabled={loading} /> Tampilkan yang dibatalkan</label>
        </div>
        {loading && expenses.length === 0 ? <p className="admin-empty" role="status">Memuat pengeluaran…</p> : expenses.length === 0 ? <p className="admin-empty">Belum ada pengeluaran pada bulan ini.</p> : (
          <div className="admin-table-wrap" tabIndex={0} role="region" aria-label="Tabel pengeluaran, geser horizontal">
            <table className="admin-table">
              <caption className="sr-only">Pengeluaran bulan {month}</caption>
              <thead><tr><th scope="col">Tanggal</th><th scope="col">Kategori</th><th scope="col">Nominal</th><th scope="col">Vendor / deskripsi</th><th scope="col">Bukti</th><th scope="col">Status</th><th scope="col">Aksi</th></tr></thead>
              <tbody>
                {expenses.map((expense) => {
                  const evidenceUrl = safeEvidenceUrl(expense.evidence_url);
                  const isVoiding = voidId === expense.id;
                  return (
                    <tr key={expense.id}>
                      <td>{dateLabel(expense.expense_date)}</td>
                      <td>{CATEGORY_LABEL[expense.category]}</td>
                      <td className="admin-price">{rupiah(expense.amount)}</td>
                      <td><strong>{expense.vendor}</strong><br />{expense.description}</td>
                      <td>{evidenceUrl === null ? "—" : <a href={evidenceUrl} target="_blank" rel="noopener noreferrer">Buka</a>}</td>
                      <td>{expense.is_voided ? <><span className="status-badge">Dibatalkan</span>{expense.void_reason ? <><br /><small>{expense.void_reason}</small></> : null}</> : <span className="status-badge status-badge--ok">Aktif</span>}</td>
                      <td>
                        {expense.is_voided ? "—" : isVoiding ? (
                          <form className="admin-form" onSubmit={(event) => void submitVoid(event)}>
                            <label htmlFor={`void-reason-${expense.id}`}>Alasan pembatalan</label>
                            <textarea id={`void-reason-${expense.id}`} value={voidReason} onChange={(event) => setVoidReason(event.target.value)} required rows={2} disabled={submitting} autoFocus />
                            <div className="admin-form-actions"><button type="submit" className="admin-btn admin-btn--danger" disabled={submitting || voidReason.trim() === ""}>{submitting ? "Membatalkan…" : "Konfirmasi"}</button><button type="button" className="admin-btn admin-btn--ghost" onClick={() => { setVoidId(null); setVoidReason(""); }} disabled={submitting}>Batal</button></div>
                          </form>
                        ) : <button type="button" className="admin-btn admin-btn--ghost-danger" onClick={() => { setVoidId(expense.id); setVoidReason(""); }} disabled={busy}>Batalkan</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}
