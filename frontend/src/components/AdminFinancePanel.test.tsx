import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminFinancePanel } from "./AdminFinancePanel.tsx";
import type { AdminExpense, AccountingSummary } from "../services/api.ts";

afterEach(() => cleanup());

const summary: AccountingSummary = {
  month: "2026-11", revenue: 395000, cogs: 86211, gross_profit: 308789, opex: 717068,
  net_profit: -408279, contribution_margin: 0.78, break_even_nominal: 919318, paid_order_count: 3, expense_count: 1,
};

const expense: AdminExpense = {
  id: "expense-1", expense_date: "2026-11-30", category: "operational", amount: 125000,
  vendor: "Toko Bahan", description: "Susu", evidence_url: "/receipt/1", voided_at: null,
  voided_by: null, void_reason: null, created_by: "admin", created_at: "2026-11-30T00:00:00Z", is_voided: false,
};

function renderPanel(overrides: Partial<React.ComponentProps<typeof AdminFinancePanel>> = {}) {
  return render(<AdminFinancePanel
    month="2026-11" onMonthChange={vi.fn()} summary={summary} expenses={[expense]} loading={false}
    error="" message="" includeVoided={false} onIncludeVoidedChange={vi.fn()} onRefresh={vi.fn()}
    onCreate={vi.fn()} onVoid={vi.fn()} exportUrl="/api/v1/admin/accounting/export?month=2026-11" {...overrides}
  />);
}

describe("AdminFinancePanel", () => {
  it("menampilkan ringkasan, daftar, dan status aktif", () => {
    renderPanel();
    expect(screen.getByText("Rp 395.000")).toBeInTheDocument();
    expect(screen.getByText("Toko Bahan")).toBeInTheDocument();
    expect(screen.getByText("Aktif")).toBeInTheDocument();
  });

  it("submit expense mengirim nominal number dan field form", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    renderPanel({ onCreate });
    await user.type(screen.getByLabelText("Vendor"), " Vendor Baru");
    await user.type(screen.getByLabelText("Deskripsi"), " Belanja harian");
    await user.type(screen.getByLabelText("URL bukti"), "https://example.test/receipt");
    await user.type(screen.getByLabelText("Nominal (rupiah)"), "25000");
    await user.click(screen.getAllByRole("button", { name: "Simpan pengeluaran" })[0]);
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ amount: 25000, vendor: " Vendor Baru", description: " Belanja harian" }));
  });

  it("void meminta alasan lalu mengirim ID", async () => {
    const user = userEvent.setup();
    const onVoid = vi.fn();
    renderPanel({ onVoid });
    await user.click(screen.getAllByRole("button", { name: "Batalkan" })[0]);
    await user.type(screen.getByLabelText("Alasan pembatalan"), "Duplikat");
    await user.click(screen.getByRole("button", { name: "Konfirmasi" }));
    expect(onVoid).toHaveBeenCalledWith("expense-1", "Duplikat");
  });

  it("menampilkan error dengan aksi retry dan state kosong", () => {
    const onRefresh = vi.fn();
    const { rerender } = renderPanel({ error: "Gagal memuat", onRefresh });
    expect(screen.getByRole("alert")).toHaveTextContent("Gagal memuat");
    expect(screen.getByRole("button", { name: "Coba lagi" })).toBeInTheDocument();
    rerender(<AdminFinancePanel
      month="2026-11" onMonthChange={vi.fn()} summary={null} expenses={[]} loading={false} error="" message=""
      includeVoided={false} onIncludeVoidedChange={vi.fn()} onRefresh={onRefresh} onCreate={vi.fn()}
      onVoid={vi.fn()} exportUrl="/export"
    />);
    expect(screen.getByText("Belum ada pengeluaran pada bulan ini.")).toBeInTheDocument();
  });
});
