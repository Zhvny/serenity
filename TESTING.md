# TESTING.md — Strategi Testing, Coverage Targets & Menjalankan Tes Lokal

Dokumen ini menjelaskan strategi pengujian untuk proyek **Serenity (Healthy Pre-Order)** — jenis tes, target coverage, matriks kasus per endpoint/komponen/keamanan, cara menjalankan tes lokal, dan aturan pengujian yang wajib diikuti. Source of truth stack: Node 22 + Hono + TS / QRIS GoPay Merchant (tanpa gateway berbayar) / PostgreSQL 15 / Azure + Docker.

---

## 1. Prinsip Testing

Semua kode wajib memiliki minimal satu tes yang memverifikasi perilaku utama — sesuai dengan `SPEC.md` bagian 7 (`Testing Requirement`) dan `AGENTS.md` aturan "Satu runnable check untuk logika non-trivial".

Prinsip utama:
- **Tidak ada kode yang belum terverifikasi** — setiap cabang logika wajib memiliki tes.
- **Tidak ada tes yang hanya memverifikasi kode jelas** — tes wajib memverifikasi perilaku yang memiliki risiko gagal. Contoh dilarang: test body kosong hanya berisi komentar (lihat §5.4).
- **Tidak menggunakan framework tes besar** — `Vitest` (frontend) dan `node --test` + `tsx` (backend) sudah cukup. E2E: Playwright (lihat §2.4).
- **Tanpa test = belum selesai** — berlaku untuk tiap poin Gap Security (`docs/task-backlog-sorted.md`).

---

## 2. Jenis Tes

### 2.1 Unit Test (Frontend)

- **Tujuan**: Memverifikasi komponen React bekerja dengan benar dalam isolasi.
- **Alat**: `Vitest` + `React Testing Library` + `jsdom` (lihat `frontend/vitest.config.ts`: `pool singleFork` + `isolate:false` karena import modul lambat di Windows).
- **Target Coverage**: `>= 70%` baris (`line coverage`) untuk semua komponen utama; `>= 50%` untuk pages (minimal satu tes per halaman).
- **File**: `frontend/src/services/api.test.ts`, `frontend/src/components/*.test.tsx`, `frontend/src/pages/*.test.tsx`, dll. (total **33 file test**).

### 2.2 Unit Test (Backend)

- **Tujuan**: Memverifikasi route, service, dan repo bekerja dengan benar (via `app.request`, tanpa server hidup).
- **Alat**: `node --test` + `tsx` (`node --import tsx --test "tests/*.test.ts"`).
- **Target Coverage**: `>= 80%` fungsi untuk semua route utama; `>= 70%` untuk repo.
- **File**: `backend/tests/*.test.ts` (total **30 file test**: `admin`, `cart`, `orders`, `qris`, `inventory*`, `accounting*`, `security*`, `cors`, `migrations`, `e2e*`, dll.).

### 2.3 Integration Test (Database)

- **Tujuan**: migrasi terurut + idempoten, constraint CHECK, seed repeatable, query repo terhadap PostgreSQL nyata.
- **Alat**: PostgreSQL lokal atau container `postgres:15`; runner `backend/scripts/migrate.js` (lock `schema_migrations` + advisory lock).
- **Kasus wajib**: apply semua migrasi berurutan → `count` tabel sesuai seed; jalankan 2× (skip + count tetap); down file ada untuk tiap up; `CHECK` menolak status ilegal; `seed_dev*.sql` idempoten (`ON CONFLICT DO NOTHING`).

### 2.4 End-to-End (E2E) Test

- **Tujuan**: alur kritis penuh melawan backend + DB nyata (bukan mock): menu → detail → cart → checkout → QRIS thanks → admin mark-paid → status paid → restart → status tetap.
- **Alat**: Playwright. Target: `>= 1` tes per alur kritis (`instant`, `scheduled`, `delivery`, `mark-paid`).
- **Contoh Tes E2E** (Playwright, tanpa iframe gateway — QRIS quasi-statis):

```typescript
import { test, expect } from '@playwright/test';

test('instant order sampai paid via mark-paid admin', async ({ page, request }) => {
  await page.goto('http://localhost:5173');
  await page.click('text=Salad Quinoa');
  await page.click('button:has-text("Tambahkan ke Keranjang")');
  await page.click('a[href="/cart"]');
  await page.click('button:has-text("Lanjut ke Pembayaran")');
  await expect(page.locator('text=Pesanan disiapkan')).toBeVisible();
});
```

---

## 3. Matriks Kasus Backend (per endpoint — semua wajib ada)

### 3.1 Menu (`routes/menu.ts`)

| Kasus | Ekspektasi |
|---|---|
| `GET /products` tanpa filter | 200, `data` array produk aktif + nutrisi + alergen |
| `GET /products?category=cat_food` | 200, hanya kategori tersebut |
| `GET /products?tag=X` (regex valid) | 200, filter `ANY(tags)` |
| Query `category`/`tag` pola ilegal | 400 `VALIDATION_ERROR` |
| `GET /products/:id` ada + aktif | 200 bentuk `Product` |
| `GET /products/:id` unknown / nonaktif | 404 `PRODUCT_NOT_FOUND` |
| `GET /categories` | 200 array `{id,name,description}` terurut nama |

### 3.2 Cart (`routes/cart.ts`, cookie `cart_id` HttpOnly/`SameSite=None; Secure` + `x-cart-id`)

| Kasus | Ekspektasi |
|---|---|
| `POST /cart/add` valid → `Set-Cookie cart_id` | 200 item (+ `cart_id`); request berikut kirim cookie/`x-cart-id` → `GET /cart` berisi item |
| `quantity` 0 / negatif / >10 | 400 (Review Focus) |
| `product_id` unknown / nonaktif | 404 `PRODUCT_NOT_FOUND` |
| `PUT /cart/items/:id` qty + note | 200 berubah; unknown → 404 |
| `DELETE /cart/items/:id` | 200 `{removed:true}`; unknown → 404 |
| `POST /cart/checkout` instant + `scheduled_at` terisi | 400 `INVALID_SCHEDULE` |
| scheduled ≤ sekarang | 400 `INVALID_SCHEDULE` |
| delivery tanpa address valid | 400 `INVALID_ADDRESS`; pickup + address → 400; kontak invalid → 400 `INVALID_CONTACT` |
| Tanpa cookie | cart baru kosong `[]`, bukan error |

### 3.3 Orders (`routes/orders.ts`, `x-internal-key` fail-closed)

| Kasus | Ekspektasi |
|---|---|
| `POST /orders` legacy | Dihapus; jalur buat order hanya lewat `POST /orders/generate-code` |
| `GET /orders/mine` tanpa sesi | 200 `[]` (dengan sesi: daftar order sesi; filter `status` invalid → 400 `INVALID_STATUS`) |
| Tanpa/keliru `x-internal-key` di `PUT .../status` | 403 `INTERNAL_ONLY` (termasuk saat env unset) |
| Transisi dari non-pending | idempoten, tetap (200, tanpa audit baru) |
| `GET /orders/:id` unknown / sesi lain | 404 `ORDER_NOT_FOUND` |

### 3.4 QRIS (`routes/qris.ts` + `routes/admin.ts` + thanks)

| Kasus | Ekspektasi |
|---|---|
| `POST /orders/generate-code` tanpa Turnstile / honeypot terisi | 403 `TURNSTILE_FAILED` |
| `POST /orders/generate-code` tanpa `cart_id` / cart kosong | 400 `NO_CART` / `400 CART_EMPTY` |
| `POST /orders/generate-code` dengan `Idempotency-Key` sama | replay respons 200 (atau `409 IDEMPOTENT_RETRY` bila sedang proses) |
| `POST /orders/generate-code` throttle (>3 pending/sesi, <30s, atau batas global) | 429 `RATE_LIMITED` |
| Login salah ≥5× (atau saat terkunci) | `401 INVALID_CREDS` seragam (anti-oracle) |
| `unique_code` 128-bit + cek UNIQUE + retry | unik, tak tertebak |
| Double mark-paid | sekali catat audit, ledger & konsumsi stok |
| `GET thanks?ref=` sesi lain | 404 `NOT_FOUND` seragam (ADR-0001); sesi pemilik 200 |
| `qr_url` / nominal dari input klien | diabaikan (env & kalkulasi server otoritatif) |

### 3.5 Security middleware (`middleware/security.ts`)

| Kasus | Ekspektasi |
|---|---|
| Tier `GET 120 / POST 20 / PUT 10 / DELETE 10` | 121st GET / 21st POST / 11th PUT/DELETE → 429 `RATE_LIMITED`; bucket per method+IP |
| `X-Forwarded-For` di luar `development`/`test` | diabaikan kecuali `TRUST_PROXY=true` |
| `assertInternalKeyConfig()` di luar `development` | throw fail-fast saat `INTERNAL_KEY` kosong atau `dev-internal-key` |
| CORS origin dev | `access-control-allow-credentials: true` + origin eksak |
| Route hilang | 404 `NOT_FOUND` bentuk `ApiError` |
| Exception tak terduga | 500 `INTERNAL` tanpa stack trace (kecuali header `x-debug-key` cocok) |
| `PORT` NaN/negatif | throw fail-fast saat boot |

### 3.6 Inventory & Recipe — Stage 2A/2B (`b9a25e1`)

| Area | Kasus | Ekspektasi |
|---|---|---|
| Admin auth | `GET /admin/ingredients` tanpa sesi | 401 `UNAUTH` |
| Ingredient create | input valid | 201 dengan data bahan |
| Ingredient validation | unit/angka tidak valid | 400 `VALIDATION_ERROR` |
| Stock adjustment | `qty_add = 0` | 400 `VALIDATION_ERROR` |
| Stock adjustment | pengurangan melebihi stok fisik | 409 `INSUFFICIENT_STOCK`; stok tidak berubah |
| Stock adjustment | restock valid | 200; mutation + audit tercatat atomik |
| Recipe validation | ingredient ID tidak ada | 404 `INGREDIENT_NOT_FOUND`; resep lama tetap |
| Recipe validation | ingredient ID duplikat | 400 `VALIDATION_ERROR`; resep lama tetap |
| Recipe update | daftar valid | 200; replace atomik; audit tercatat |
| Checkout reservation | resep kosong / stok kurang | 409 (`RECIPE_NOT_FOUND` / `INSUFFICIENT_STOCK`); tidak ada order/reservation parsial |
| Checkout reservation | stok cukup | 200; `reserved_qty` naik; mutation `reserve_order` tercatat |
| Paid transition | `pending_payment → paid` | stok fisik + reserved turun sekali; `out_order` idempoten |
| Expiry/failure | order basi atau gagal | reserved kembali; stok fisik tetap |
| Admin cancellation | order dibatalkan (`POST /admin/orders/:code/cancel`) | status, release/rollback, audit satu transaksi |
| Concurrent payment | dua mark-paid bersamaan | tepat satu transisi efektif; stok tidak ganda |

### 3.7 Admin Inventory UI — Stage 2B (Terimplementasi di `b9a25e1`)

Tab Stok dan Resep sudah terimplementasi di `AdminPage` dan diuji di `AdminPage.test.tsx`:

| State / interaction | Ekspektasi |
|---|---|
| Loading / empty | skeleton; pesan kosong + aksi tambah |
| Ingredient list | stok fisik, reserved, available, unit, threshold, HPP, low-stock terbaca |
| Add/edit ingredient | label terhubung; validasi inline; sukses refresh; error dapat retry |
| Stock adjustment | qty, cost, notes; tombol disabled saat submit; saldo baru tampil |
| Recipe selector | keyboard accessible; recipe aktif terlihat |
| Recipe rows | tambah/hapus; unit terbaca; duplicate ingredient dicegah |
| Recipe save | payload benar; sukses message; error mempertahankan draft |
| Session expiry | 401 kembali ke form login, bukan error loop |
| Responsive/a11y | tanpa overflow; focus-visible; `aria-live` error/success |

### 3.8 Accounting backend — Stage 3 (`b9a25e1`)

| Area | Kasus | Ekspektasi |
|---|---|---|
| Cost snapshot | HPP berubah setelah checkout | COGS memakai biaya reservation lama |
| Paid ledger | mark-paid/settlement retry | satu revenue + satu COGS per order |
| Revenue | overpayment | revenue memakai `total_amount`, bukan `paid_amount` |
| Expense input | tanggal, nominal, kategori, URL invalid | 400 `VALIDATION_ERROR` |
| Expense lifecycle | create (201) → void (200) → void ulang | row tetap ada; summary mengecualikan; second void 409 |
| Summary | month half-open | revenue, COGS, Opex, profit, BEP tepat (month invalid → 400 `INVALID_MONTH`) |
| CSV | header, escaping, disposition | Excel/Sheets-compatible `text/csv` |

### 3.9 Stage 4 Security Hardening (`b9a25e1`)

| Area | Kasus | Ekspektasi |
|---|---|---|
| `adminLogin` lockout | akun terkunci | tetap kembalikan `401 INVALID_CREDS` (tanpa bocor `429 LOCKED`) |
| `clientIp()` | header `X-Forwarded-For` | diabaikan di production kecuali `TRUST_PROXY=true` |
| `assertInternalKeyConfig()` | boot non-dev | lempar error bila `INTERNAL_KEY` kosong atau `dev-internal-key` |
| `RATE_LIMIT_STORE=memory` | tanpa Redis / paksa memori | fallback ke `memRateCount` sesuai tier |

---

## 4. Matriks Kasus Frontend (per komponen/page)

### 4.1 `services/api.ts`

| Kasus | Ekspektasi |
|---|---|
| Non-2xx | throw `ApiError {code,message}` dari body |
| Network gagal | throw `ApiError NETWORK` |
| Query builder | `category`+`tag` ter-encode |
| Semua mutasi | `credentials: "include"` terkirim |

### 4.2 `ProductCard` / `Header` / `FilterBar`

| Kasus | Ekspektasi |
|---|---|
| Render produk | nama, `Rp 45.000` (`rupiah`), tag terlihat |
| `image_url` null / gagal load | placeholder (tanpa `img` rusak) |
| Badge cart | jumlah dari `GET /cart`; gagal fetch → badge disembunyikan (bukan 0) |
| Chip filter | `aria-pressed` sesuai state |

### 4.3 `MenuPage`

| Kasus | Ekspektasi |
|---|---|
| Backend 500 | pesan + tombol Coba lagi; retry sukses → list tampil |
| Filter cepat beruntun | hasil terakhir menang (abaikan basi) |
| Categories kosong | chip Semua tetap ada |
| Products kosong | "Belum ada menu" + reset filter |
| `?category=` di URL | fetch mengandung kategori + chip aktif sinkron dua arah |

### 4.4 `DetailPage` / `CartPage` / `AdminPage`

| Kasus | Ekspektasi |
|---|---|
| ID unknown | tidak-ketemu + Kembali ke Menu (bukan spinner abadi) |
| Tambah keranjang sukses/gagal | "Ditambahkan" / pesan error |
| Cart: `+`, `X`, checkout | PUT terkirim + qty naik; item hilang; body checkout benar; success tampil |
| Cart: gagal update | error inline, state utuh; `note: ""` tak tampil |
| Admin: belum login / sesi habis | form login (bukan list) |
| Nutrisi/alergen | 6 sel + ikon `⚠ #D4A843` + nama |

### 4.4 `AdminPage` inventory tabs — Stage 2B

| Kasus | Ekspektasi |
|---|---|
| Tab Stok dipilih | fetch ingredients; list atau empty state tampil |
| GET ingredients gagal | error inline + retry; draft/form tidak hilang |
| Submit adjustment | fetch CSRF lalu POST dengan `qty_add`, `cost_per_unit`, `notes` |
| Tab Resep dipilih | product selector + recipe GET tampil |
| Simpan recipe | PUT berisi `items: [{ ingredient_id, quantity_required }]` |
| Duplicate row / invalid quantity | submit disabled atau validation message |
| Mutation 401/409 | error terbaca; draft tetap dapat dipulihkan |

---

## 5. Matriks Kasus Keamanan (Gap Security — tanpa test = belum selesai)

| Poin | Test wajib |
|---|---|
| Webhook/callback | form + JSON lolos; tanpa `Content-Type` ditolak (bila gateway hidup; moot bila QRIS) |
| BOLA/order visibility | baca order sesi lain → 403/404; ID tak tertebak; `delivery_address` tak muncul di GET |
| PII | respons tanpa address; data > TTL hilang; log termask |
| Sesi | mutasi tanpa CSRF → 403; rotasi (cookie lama mati); TTL → sesi baru; logout hapus sesi |
| Rate-limit | tier per method + isolasi bucket antar-IP |
| Admin | brute-force terkunci; secret lama → 403; tiap aksi di audit |
| Storage bersama | restart → cart/order/audit/limit utuh |
| Header | CSP/HSTS/DENY/nosniff ada; framing ditolak |
| Validasi | body > batas → 413; `Content-Type` salah → 415; error tak bocorkan skema |
| Posture | CI gagal saat `npm audit` high+; pin eksak; `statement_timeout` bunuh query lama |
| QRIS | kode unik + tak tertebak; enumerasi → 404/403; double mark-paid sekali; nominal/input diabaikan; thanks sesi lain 404 |

---

## 6. Target Coverage Lengkap

| Lapisan | Alat | Target Coverage | Keterangan |
|---|---|---|---|
| Frontend (Components) | Vitest + RTL | `>= 70%` line | `ProductCard`, `Header`, `FilterBar` |
| Frontend (Pages) | Vitest | `>= 50%` line + semua state | `Menu/Detail/Cart/Admin` (loading/empty/error/success) |
| Frontend (Services) | Vitest | `>= 90%` fungsi | `api.ts` (kontrak + error mapping) |
| Backend (Route) | `node --test` + `tsx` | `>= 80%` fungsi | Setiap endpoint + cabang error (§3) |
| Backend (Service) | `node --test` + `tsx` | `>= 80%` fungsi | Bisnis + auth + signature |
| Backend (Repo) | `node --test` + `tsx` | `>= 70%` fungsi | Query + `create/deactivate/listAll` |
| Integration (DB) | DB nyata + runner | `100%` migrasi | Apply/rollback/seed idempoten |
| E2E | Playwright | `>= 1` per alur kritis | `instant`, `scheduled`, `delivery`, `mark-paid` |
| Security | Lihat §5 | 100% poin Gap Security | Tanpa test = belum selesai |

---

## 7. Cara Menjalankan Tes Lokal

### 7.1 Frontend

```bash
cd frontend/
npm test              # vitest run (singleFork, isolate:false — import lambat di Windows)
npx tsc -b            # wajib bersih
npm run lint          # wajib bersih
npm run build         # wajib sukses
```

### 7.2 Backend

```bash
cd backend/
npm test              # node --import tsx --test "tests/*.test.ts"
npx tsc -p tsconfig.json --noEmit
```

### 7.3 Database (Migrasi + seed)

```bash
npm run migrate                    # runner terkunci (idempoten, 2× aman)
# seed: migrations/seed_dev.sql + seed_demo_{products,posts,orders}.sql (ON CONFLICT DO NOTHING)
# verifikasi: products=5 (dev) / 8 (+demo), categories=3, posts=6 (demo)
```

### 7.4 Gotcha lingkungan (wajib dibaca sebelum debug)

- **Backend tanpa dotenv**: `backend/src/index.ts` memuat `backend/.env` saat boot via `loadDotenvOverride()`, tetapi `npm test` (`tsx`) hanya membaca env shell ambient. Shell yang mewarisi URL salah → test bisa gagal.
- **Runner `scripts/run-tests.js`**: tiap file test proses terpisah (isolasi singleton Redis); Redis di-flush **sekali** di awal (`rl:*`). Rate-limit POST 20/IP/60 dtk dibagi seluruh suite → test yang `POST` wajib header `x-forwarded-for` unik per test, kalau tidak 429 palsu baik standalone maupun full-suite.
- **Checksum migrasi = byte file**: CRLF Windows merusak checksum (insiden 011–013). File `*.sql` wajib LF (`.gitattributes`); jangan edit migrasi applied — tulis migrasi baru.
- **Frontend Vitest di mesin agent**: pool forks bisa timeout/OOM — bukti hijau frontend sah dari mesin dev atau CI. `singleFork` + `isolate:false`; timeout ≥300 dtk per perintah berat, jangan paralel.

---

## 8. Aturan Tes yang Wajib Diikuti

### 8.1 Tidak Ada Tes yang Hanya Memverifikasi Kode Jelas

- Tes wajib memverifikasi perilaku berisiko — dilarang test body kosong berkomentar. Contoh benar: `expect(screen.getByText('Salad Quinoa')).toBeInTheDocument()` + harga + perilaku error.

### 8.2 Setiap Cabang Logika Wajib Memiliki Tes

- `mode === 'scheduled' && !scheduled_at` → `400`.
- `quantity > 10` → `400`.
- Signature/callback invalid → `403` (atau moot bila QRIS — hapus tesnya, jangan biarkan basi).
- Tes basi (untuk kode yang sudah dihapus, mis. iPaymu) wajib dihapus bersama kodenya.

### 8.3 Tes Wajib Menggunakan Data yang Realistis

- ID dari seed (`prod_001`, `cat_food`); tanpa `fake_123`.
- Harga negatif → `400`; `CHECK` DB sebagai jaring kedua, bukan andalan.

---

## 9. Testing untuk Proses Alergen

- `GET /products/:id` mengembalikan `allergens` yang benar.
- Tidak ada `cross_contamination_warning` di respons manapun.
- Ikon `⚠ #D4A843` + nama tampil di Detail (test komponen).

---

## 10. Catatan Penting untuk Developer

- **Baca `SPEC.md` bagian 7 + Gap Security `docs/task-backlog-sorted.md`** sebelum menulis tes.
- **Tidak ada `console.log` produksi**; tanpa `any`; `ARCHITECTURE.md` modul independen teruji independen.
- **Pendekatan A (Minimal)** — add-on (`calorie tracker`, `meal plan`) butuh tes tambahan tersendiri.
- **Kecepatan mesin**: import modul lambat di Windows — `singleFork` + `isolate:false`; beri timeout ≥300 dtk per perintah berat, jangan paralel.
