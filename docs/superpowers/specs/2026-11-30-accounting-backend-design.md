# Stage 3 Backend Accounting Design

Tanggal: 2026-11-30  
Status: Disetujui pengguna pada 2026-11-30  
Scope: backend accounting only; tidak menyentuh Azure atau production data.

## 1. Tujuan

Menambahkan pencatatan keuangan yang dapat diaudit tanpa mengubah alur pembayaran:

- snapshot biaya bahan saat order dibuat/reservasi;
- revenue dan COGS otomatis saat order menjadi `paid`;
- pencatatan, pembatalan, dan daftar pengeluaran admin;
- ringkasan bulanan laba-rugi dan BEP nominal;
- ekspor CSV.

Stage ini tidak mencakup UI, POS walk-in, upload bukti, gateway baru, atau backfill paksa untuk order lama.

## 2. Invariants finansial

1. Revenue memakai `orders.total_amount`, bukan `paid_amount`.
2. Order `underpaid` tidak menghasilkan revenue atau COGS ledger.
3. Overpayment tidak menambah revenue; selisih tetap donasi sesuai aturan payment existing.
4. COGS memakai biaya snapshot pada saat reservasi, bukan `ingredients.cost_per_unit` saat pembayaran.
5. Satu order menghasilkan paling banyak satu entry `revenue` dan satu entry `cogs`.
6. Satu expense aktif menghasilkan paling banyak satu entry `expense`.
7. Void expense tidak menghapus baris; laporan memakai expense aktif, sedangkan perubahan tetap diaudit.
8. Order lama tanpa reservation tidak dibuatkan COGS sintetis.
9. Semua operasi multi-baris menggunakan satu transaksi PostgreSQL.

## 3. Database migration `033_accounting_snapshot.sql`

Migration baru, reversible melalui `033_accounting_snapshot.down.sql`.

Tambahkan pada `order_ingredient_reservations`:

```sql
unit_cost NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
cogs_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (cogs_amount >= 0)
```

`reserveOrder()` mengambil `cost_per_unit` ketika ingredient rows dikunci, lalu menyimpan `unit_cost = cost_per_unit` dan `cogs_amount = quantity × unit_cost`.

Migration tidak mengubah nilai historical reservation yang sudah ada; default `0` menjaga kompatibilitas baris lama.

Tambahkan index berikut bila belum tercakup:

```sql
CREATE INDEX IF NOT EXISTS idx_accounting_entries_ref
  ON accounting_entries (ref_type, ref_id, type);
```

Unique constraint existing `(type, ref_type, ref_id)` tetap menjadi kunci idempotensi.

## 4. Accounting service

File baru `backend/src/services/accounting.ts` menjadi seam tunggal yang menerima `PoolClient` aktif.

### `recordPaidOrder(client, orderId)`

Dalam transaksi payment yang sudah mengunci order:

1. Ambil order `id`, `total_amount`, dan tanggal pembayaran.
2. Insert revenue dengan `ref_type = 'order'`, `ref_id = orderId`, `ON CONFLICT DO NOTHING`.
3. Jumlahkan `cogs_amount` dari reservation order yang state-nya `consumed`.
4. Insert COGS dengan ref yang sama, idempoten.

`consumeOrder()` tetap menjadi sumber perubahan stok; service ledger mencatat setelah konsumsi sukses dalam transaksi yang sama. Jika salah satu gagal, seluruh transaksi payment rollback.

### Expense helpers

- `recordExpense(client, expenseId, date, amount, description)`: insert ledger `expense`, idempoten.
- `voidExpense(client, expenseId, actor, reason)`: lock expense, reject jika sudah void, set metadata void. Summary memakai `expenses` aktif sehingga expense void tidak dihitung; ledger asli tetap menjadi audit trail.

## 5. Integrasi order

Tambahkan `recordPaidOrder(client, orderId)` setelah `consumeOrder()` pada:

- `markPaid()`;
- `settleParent()`;
- `setStatus()` untuk internal paid.

Tidak menambah route pembayaran baru. Panggilan berulang tidak menggandakan revenue/COGS.

## 6. Repository dan admin routes

File baru `backend/src/repos/accounting.ts`.

### `GET /api/v1/admin/expenses`

Query `month=YYYY-MM` opsional; `include_voided=true|false` opsional, default `false`; hasil bounded maksimal 500. Numeric dinormalisasi menjadi `number`.

### `POST /api/v1/admin/expenses`

Body:

```json
{
  "expense_date": "2026-11-30",
  "category": "raw_material",
  "amount": 125000,
  "vendor": "Toko Bahan",
  "description": "Susu dan oat",
  "evidence_url": "https://example.test/receipt/1"
}
```

Zod memvalidasi tanggal, enum kategori, amount integer rupiah `> 0`, batas panjang teks, dan evidence URL `https://` atau path `/...` maksimal 500. Insert expense, ledger, audit log satu transaksi. Response `201`.

### `POST /api/v1/admin/expenses/:id/void`

Body `{ "reason": "Duplikat pembelian" }`, reason minimal 3 dan maksimal 500 karakter. Missing `404`, already void `409`, sukses `200`. Tidak ada `DELETE` permanen.

## 7. Summary dan CSV

### `GET /api/v1/admin/accounting/summary?month=YYYY-MM`

`month` wajib `YYYY-MM`, memakai rentang half-open `[month_start, next_month_start)`.

Response fields:

```json
{
  "month": "2026-11",
  "revenue": 395000,
  "cogs": 86211,
  "gross_profit": 308789,
  "opex": 717068,
  "net_profit": -408279,
  "contribution_margin": null,
  "break_even_nominal": null,
  "paid_order_count": 3,
  "expense_count": 4
}
```

`gross_profit = revenue - cogs`; `net_profit = gross_profit - opex`; margin adalah `(revenue - cogs) / revenue` bila revenue > 0; BEP nominal adalah `opex / margin` bila margin > 0, selain itu `null`. BEP volume di luar scope karena perlu produk target.

### `GET /api/v1/admin/accounting/export?month=YYYY-MM`

Response `text/csv; charset=utf-8`, `Content-Disposition: attachment`, header:

`date,revenue,cogs,gross_profit,opex,net_profit,paid_order_count,expense_count`

CSV mengikuti escaping RFC 4180 sederhana; nominal tanpa pemisah ribuan.

## 8. Keamanan dan error

- Semua endpoint berada di `adminRoutes`: session admin wajib.
- Mutation memakai CSRF/origin middleware existing.
- Body divalidasi Zod; query parameterized.
- Error codes: `VALIDATION_ERROR`, `EXPENSE_NOT_FOUND`, `EXPENSE_ALREADY_VOID`, `INVALID_MONTH`, `INTERNAL`.
- Tidak ada stack trace atau secret di response.

## 9. Testing

Integration tests DB lokal wajib mencakup:

1. Reservation menyimpan snapshot `unit_cost` dan `cogs_amount`.
2. Perubahan HPP setelah checkout tidak mengubah COGS order.
3. Mark paid menghasilkan satu revenue dan satu COGS.
4. Retry mark paid/settlement tidak menggandakan ledger.
5. Underpaid tidak menghasilkan ledger.
6. Create expense membuat expense, ledger, audit secara atomik.
7. Void menjaga row, menandai void, dan tidak masuk summary aktif.
8. Duplicate void ditolak.
9. Summary menghitung bulan tepat dan BEP.
10. CSV header, escaping, content type benar.
11. Auth, invalid month, amount, dan URL ditolak.

Verification gate: `npm run build`, targeted accounting tests, full backend `npm test`, `git diff --check`.

## 10. Di luar scope

- UI Admin Pengeluaran/Laporan.
- Backfill COGS order sebelum reservation.
- Upload bukti transaksi.
- BEP volume tanpa produk target.
- Perubahan Azure, production DB, payment gateway, atau data finansial aktual.
