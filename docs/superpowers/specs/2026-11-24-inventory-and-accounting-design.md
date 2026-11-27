# Spesifikasi Desain: Manajemen Stok Bahan Baku & Akuntansi Otomatis Serenity

Dokumen desain arsitektural untuk dua subsistem baru di platform Serenity:
1. **Manajemen Bahan Baku & Resep Produk (Inventory & BOM)**
2. **Pencatatan Pemasukan, Pengeluaran & Akuntansi Otomatis**

Tanggal: 2026-11-24  
Status: Disetujui pengguna pada 2026-11-27; siap dibuatkan implementation plan

---

## 1. Latar Belakang & Tujuan

### Masalah yang Diselesaikan:
- **Ketiadaan Visibilitas Bahan**: Saat ini sistem hanya mencatat produk jadi (`prod_pb_bar`, `prod_roasted_milktea`). Jika persediaan susu Greenfields atau botol 300ml habis, sistem tetap menerima pesanan yang berujung pembatalan manual mengecewakan pelanggan.
- **Pencatatan Keuangan Manual**: Pengeluaran operasional dan belanja bahan baku masih tercatat manual di folder struk belanja lokal. Admin tidak memiliki visibilitas otomatis mengenai Harga Pokok Penjualan (HPP / COGS), Laba Kotor, Laba Bersih, dan Titik Impas (BEP) secara harian maupun bulanan.

### Tujuan Sistem:
1. Melacak stok bahan baku berbasis resep produk (*Bill of Materials*). Stok terpotong otomatis saat pesanan dinyatakan lunas (`paid`) dan dikembalikan jika pesanan dibatalkan (`cancelled`).
2. Mencatat pemasukan otomatis dari order yang sudah lunas.
3. Pencatatan pengeluaran operasional (*Opex*) terstruktur dengan URL bukti transaksi.
4. Laporan keuangan terpadu (*Financial Dashboard*): Omset, HPP riil, Laba Kotor, Laba Bersih, dan Break-Even Point (BEP) otomatis dengan opsi ekspor CSV.

**Di luar scope v1:** kasir/POS walk-in, metode transfer khusus kasir, unggah file bukti transaksi, dan integrasi gateway baru.

---

## 2. Subsistem 1: Manajemen Stok Bahan Baku & Resep (Inventory & BOM)

### 2.1 Skema Basis Data

```sql
-- 1. Master Bahan Baku
CREATE TABLE ingredients (
  id VARCHAR(50) PRIMARY KEY, -- misal: 'ing_milk', 'ing_tea', 'ing_stevia', 'ing_bottle_300ml'
  name VARCHAR(100) NOT NULL,
  unit VARCHAR(20) NOT NULL, -- 'ml', 'gram', 'pcs'
  stock_qty NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (stock_qty >= 0), -- stok fisik
  reserved_qty NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  min_threshold NUMERIC(12, 2) NOT NULL DEFAULT 0, -- batas peringatan stok menipis
  cost_per_unit NUMERIC(12, 2) NOT NULL DEFAULT 0, -- harga beli per satuan (untuk kalkulasi HPP)
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 2. Resep Produk (Bill of Materials)
CREATE TABLE recipe_items (
  id SERIAL PRIMARY KEY,
  product_id VARCHAR(50) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  ingredient_id VARCHAR(50) NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  quantity_required NUMERIC(10, 2) NOT NULL CHECK (quantity_required > 0),
  UNIQUE(product_id, ingredient_id)
);

-- 3. Riwayat Mutasi Stok
CREATE TABLE stock_mutations (
  id BIGSERIAL PRIMARY KEY,
  ingredient_id VARCHAR(50) NOT NULL REFERENCES ingredients(id),
  type VARCHAR(20) NOT NULL CHECK (type IN ('in_purchase', 'reserve_order', 'release_order', 'out_order', 'rollback_cancel', 'adjustment')),
  qty_delta NUMERIC(12, 2) NOT NULL, -- positif = bertambah, negatif = berkurang
  balance_after NUMERIC(12, 2) NOT NULL,
  ref_code VARCHAR(100), -- order_id atau id pengeluaran belanja
  notes TEXT,
  actor VARCHAR(64) NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_stock_mutations_ing ON stock_mutations(ingredient_id, created_at DESC);

-- 4. Reservasi stok per order; satu order hanya punya satu baris per bahan.
CREATE TABLE order_ingredient_reservations (
  order_id VARCHAR(50) NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  ingredient_id VARCHAR(50) NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
  quantity NUMERIC(12, 2) NOT NULL CHECK (quantity > 0),
  state VARCHAR(20) NOT NULL CHECK (state IN ('reserved', 'consumed', 'released')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (order_id, ingredient_id)
);
```

### 2.2 Seed Resep Standar Serenity

1. **Roasted Milk Tea (300ml)** (`prod_roasted_milktea`), 3 gelas per batch:
   - `ing_tea`: 13.33 gram per gelas (40 gram per batch)
   - `ing_hot_water`: 33.33 ml per gelas (100 ml per batch)
   - `ing_fresh_milk`: 333.33 ml per gelas (1.000 ml per batch)
   - `ing_stevia_powder`: 6.67 gram per gelas (20 gram per batch)
   - `ing_cup`: 1 pcs per gelas
2. **Peanut Butter Chocolate Bar** (`prod_pb_bar`), 12 bar per batch:
   - `ing_oats`: 11.25 gram per bar (135 gram per batch)
   - `ing_peanut_butter`: 21.33 gram per bar (256 gram per batch)
   - `ing_honey`: 5.33 gram per bar (64 gram per batch)
   - `ing_butter`: 3.58 gram per bar (43 gram per batch)
   - `ing_vanilla`: 0.42 ml per bar (5 ml per batch)
   - `ing_dark_choco`: 14.17 gram per bar (170 gram per batch)
   - `ing_salt`: 0.08 gram per bar (1 gram per batch)
   - `ing_wrapper`: 1 pcs per bar (12 pcs per batch)

Nilai Peanut Butter Bar adalah konversi estimasi resep sumber ke 12 bar; admin dapat mengoreksi resep.

### 2.3 Logika Bisnis & Transaksi Stok

- **Reservasi saat order dibuat**:
  - Dalam transaksi yang sama dengan pembuatan order, sistem menghitung kebutuhan resep, mengunci baris bahan dengan `FOR UPDATE`, dan memastikan `stock_qty - reserved_qty >= kebutuhan`.
  - Jika resep kosong/tidak lengkap atau stok tersedia kurang, order ditolak dan tidak ada order/reservasi parsial.
  - Reservasi berlaku sampai order dibayar atau maksimal 2 jam.
- **Konversi reservasi saat order `paid`**:
  - Saat `mark-paid`/settlement berhasil, `reserved_qty` berkurang dan `stock_qty` berkurang dengan jumlah yang sama.
  - Reservasi menjadi `consumed`; mutasi `out_order` dicatat sekali secara idempoten.
- **Pelepasan saat `expired`/`cancelled`**:
  - Reservasi aktif dilepas dengan mengurangi `reserved_qty`; `stock_qty` fisik tidak berubah.
  - Mutasi `release_order` atau `rollback_cancel` dicatat sekali.
- **Order lama sebelum fitur stok**: tidak memiliki reservasi dan tidak dipaksa memiliki resep retroaktif.
- **Peringatan Stok Menipis**:
  - Jika `stock_qty <= min_threshold`, indikator di dashboard admin berubah menjadi kuning/merah dan memberi peringatan.

### 2.4 Resep Produk Sample yang Disetujui

Resep sumber publik dan takaran produksi berikut disetujui untuk implementasi. Takaran
produksi disimpan sebagai resep Serenity dan dapat dikoreksi admin; resep sumber tidak
dianggap sebagai data inventori mentah.

1. **Grilled Chicken Quinoa Salad** (`samp_001`), 8 porsi per batch:
   - olive oil 4 sdm, quinoa kering 1 cup, chicken tanpa tulang 454 gram,
     chicken broth 480 ml, jagung 2 tongkol, paprika merah 1 buah,
     pine nuts 1/4 cup, feta 1/3 cup, basil 1 ikat kecil, lemon 1/2 buah,
     garam 2,5 sdt, lada hitam 1/4 sdt.
   - Sumber: `https://www.completelydelicious.com/grilled-chicken-quinoa-bowls/`.
2. **Dark Chocolate Avocado Brownie** (`samp_002`), 9 potong per batch:
   - alpukat 2 buah, cocoa powder tanpa gula 50 gram, maple syrup 60 gram,
     garam 0,5 gram, dark chocolate chips 60 gram.
   - Dark chocolate chips adalah standardisasi Serenity yang disetujui; sumber
     hanya mencantumkannya sebagai bahan opsional.
   - Sumber: `https://mattsfitchef.com/avocado-brownies/`.
3. **Green Apple Cucumber Juice** (`samp_003`), 2 porsi per batch:
   - Granny Smith apple 4 buah, timun 2 buah, jahe 28 gram.
   - Target produksi 2 x 300 ml; hasil volume wajib diverifikasi melalui uji dapur.
   - Sumber: `https://newhopesurgical.com/recipes/green-apple-cucumber-juice/`.
4. **Red Rice Basil Chicken** (`samp_004`), 6 porsi per batch:
   - red rice kering 250 gram, chicken thigh 6 buah atau sekitar 900 gram,
     olive oil 1 sdm, bawang putih 2 siung, bawang bombai 1 buah,
     paprika merah 1 buah, sun-dried tomato 1/3 cup, crushed tomato 411 gram,
     chicken broth 550 ml, garam 1-2 sdt, lada hitam 1/2 sdt,
     basil kering 1 sdt, basil segar 1/4 cup.
   - Ini adaptasi Serenity dari resep tomato-basil chicken rice; rasio red rice,
     cairan, waktu masak, dan berat porsi wajib diuji sebelum produk dapat dipesan.
   - Sumber dasar: `https://cafedelites.com/one-pan-tomato-basil-chicken-rice/`.
5. **Mango Chia Pudding** (`samp_005`), 2 cup per batch:
   - light coconut milk 240 ml, chia seeds 36 gram, maple syrup 20 gram,
     mangga kecil 1 buah, toasted coconut flakes 8 gram.
   - Target produksi sekitar 250 ml per cup; volume final wajib diverifikasi melalui uji dapur.
   - Sumber: `https://www.eatingbirdfood.com/mango-chia-pudding/`.

Produk sample tidak boleh dipesan sebelum resep lengkap tersimpan. `samp_004` juga
memerlukan status uji produksi lulus sebelum diaktifkan untuk pemesanan.

### 2.5 API Endpoints Inventory

- `GET /api/v1/admin/ingredients` — Daftar semua bahan baku, stok fisik, stok tersedia (`stock_qty - reserved_qty`), status threshold, dan HPP per unit.
- `POST /api/v1/admin/ingredients` — Tambah master bahan baku baru.
- `PUT /api/v1/admin/ingredients/:id` — Ubah data bahan baku (nama, threshold, unit, cost).
- `POST /api/v1/admin/ingredients/:id/adjust` — Penyesuaian stok manual / restock belanja (input `qty_add`, `cost_per_unit`, `notes`).
- `GET /api/v1/admin/products/:id/recipe` — Ambil rincian resep produk.
- `PUT /api/v1/admin/products/:id/recipe` — Atur daftar bahan dan takaran per produk.

---

## 3. Subsistem 2: Pencatatan Pemasukan, Pengeluaran & Akuntansi Otomatis

### 3.1 Skema Basis Data Keuangan

```sql
-- 1. Pengeluaran Operasional / Belanja Bahan (Opex)
CREATE TABLE expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  category VARCHAR(50) NOT NULL CHECK (category IN ('raw_material', 'packaging', 'operational', 'transport', 'marketing', 'other')),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  description TEXT NOT NULL,
  vendor VARCHAR(100),
  receipt_image_url VARCHAR(500), -- URL bukti transaksi; upload file di luar scope v1
  created_by VARCHAR(64) NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_expenses_date ON expenses(expense_date DESC);

-- 2. Buku Kas & Entri Jurnal Keuangan (Accounting Ledger)
CREATE TABLE accounting_entries (
  id BIGSERIAL PRIMARY KEY,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  type VARCHAR(20) NOT NULL CHECK (type IN ('revenue', 'cogs', 'expense')),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  ref_type VARCHAR(50) NOT NULL, -- 'order', 'expense'
  ref_id VARCHAR(100) NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_accounting_entries_date ON accounting_entries(entry_date DESC);
```

### 3.2 Akuntansi Otomatis & Perhitungan Laba / BEP

1. **Pendapatan Kotor (Gross Revenue)**:
   - Dijumlahkan secara otomatis dari seluruh pesanan `paid` dalam rentang tanggal yang dipilih.
2. **HPP (Harga Pokok Penjualan / COGS)**:
    - Terhitung otomatis saat pesanan menjadi `paid`:
     $$\text{HPP Produk} = \sum (\text{Takaran Bahan}_i \times \text{Cost per Satuan}_i)$$
   - Menghasilkan **Laba Kotor (Gross Profit)** = Omset - HPP.
3. **Pengeluaran Operasional (Opex)**:
   - Diambil dari data tabel `expenses`.
4. **Laba Bersih (Net Profit)**:
   $$\text{Laba Bersih} = \text{Laba Kotor} - \text{Total Pengeluaran Operasional}$$
5. **Titik Impas (Break-Even Point / BEP)**:
    - **BEP Nominal (Rp)** = $\frac{\text{Total Opex}}{\text{Margin Kontribusi \%}}$
    - **BEP Volume (Porsi Menu)**: memakai margin kontribusi produk yang dipilih; tanpa pilihan produk, laporan menampilkan BEP nominal.
6. **Ekspor Laporan**:
   - Ekspor tabel rekap harian/bulanan ke format `.csv` yang kompatibel dengan Microsoft Excel dan Google Sheets.

### 3.3 API Endpoints Accounting

- `GET /api/v1/admin/accounting/summary?month=YYYY-MM` — Ringkasan Laba/Rugi, Total Omset, HPP, Opex, Laba Bersih, dan BEP.
- `GET /api/v1/admin/accounting/export?month=YYYY-MM` — Download rekapitulasi CSV.
- `GET /api/v1/admin/expenses` — Daftar pengeluaran operasional.
- `POST /api/v1/admin/expenses` — Tambah catatan pengeluaran baru beserta URL foto struk.
- `DELETE /api/v1/admin/expenses/:id` — Batalkan pengeluaran dengan audit log; data tidak dihapus permanen.

---

## 4. Keamanan & Kontrol Integritas

- **Autentikasi & Otorisasi**: Seluruh endpoint inventory dan akuntansi dilindungi oleh middleware sesi admin (`admin_session`) dan validasi CSRF double-submit token.
- **Konsistensi Mutasi Stok**: Transaksi database Postgres dengan level isolasi atomik (`BEGIN ... COMMIT`) disertai *lock* baris bahan baku agar perhitungan stok bersamaan tidak pernah minus atau hilang (*no lost updates*).
- **Audit Logging**: Setiap penambahan pengeluaran, koreksi stok, dan pembatalan transaksi dicatat permanen di tabel `audit_logs`.

---

## 5. Rencana Tahap Implementasi

1. **Fase 1 (selesai)**: Nomor antrean pembayaran, rekening transfer, dan stabilisasi halaman Thanks.
2. **Fase 2**: Migrasi bahan baku, resep, reservasi, mutasi stok, integrasi reservasi pada checkout, serta UI tab Stok/Resep di Admin.
3. **Fase 3**: Migrasi pemasukan/pengeluaran, ledger akuntansi, dashboard Laba/Rugi & BEP, ekspor CSV, serta UI tab Pengeluaran/Laporan.
4. **Ditunda**: Kasir/POS walk-in dan metode transfer khusus kasir.

## 6. Keputusan Implementasi yang Mengikat

- Migration inventory/accounting adalah `032` dan wajib memiliki `032.down.sql`.
- Semua perubahan stok, reservasi, konsumsi, pelepasan, revenue, dan COGS harus atomik
  dalam transaksi PostgreSQL serta idempoten terhadap retry payment/status.
- Endpoint admin memakai middleware sesi admin, CSRF double-submit, query terparameterisasi,
  dan validasi Zod. Tidak ada ORM atau dependensi baru.
- Pengeluaran tidak menghapus data permanen; pembatalan memakai status/audit log sesuai
  pola audit yang sudah ada.
- Tidak ada POS, upload file bukti, perubahan gateway pembayaran, atau penghapusan data lama.
